// NVIDIA API (OpenAI-compatible) chat client with automatic model fallback.
//
// Fallback behaviour:
//  - Models are tried in the order given in config.nvidia.models.
//  - If the live model catalog (GET /models) can be read, configured models that no longer
//    exist are skipped up front, and (when autoDiscoverFallbacks is on) any other chat-capable
//    models in the catalog are appended as last-resort fallbacks.
//  - A model that answers "not found / deprecated / unavailable" is marked dead for the run.
//  - Rate limits, 5xx and timeouts are retried with backoff, then the next model is tried.
//  - A 401 (bad / missing API key) stops immediately: no other model would work either.

const NON_CHAT_MODEL_PATTERN =
  /(embed|rerank|retriev|guard|safety|clip|video|translate|pii|starcoder|cosmos|calibration|reward|parse|ocr|asr|tts|whisper|detector|vlm-embed|gliner|topic-control)/i;

export class FatalModelError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FatalModelError';
  }
}

export class AllModelsFailedError extends Error {
  constructor(message, attempts) {
    super(message);
    this.name = 'AllModelsFailedError';
    this.attempts = attempts;
  }
}

function isModelGoneResponse(status, bodyText) {
  if (status === 404 || status === 410) return true;
  if (status === 400 || status === 422 || status === 403) {
    return /model|function/i.test(bodyText) &&
      /(not found|does not exist|deprecated|unknown|not available|unavailable|no longer|invalid model|not supported)/i.test(
        bodyText
      );
  }
  return false;
}

function isRetryable(status) {
  return status === 408 || status === 409 || status === 429 || (status >= 500 && status <= 599);
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function filterChatModels(ids) {
  return ids.filter((id) => typeof id === 'string' && !NON_CHAT_MODEL_PATTERN.test(id));
}

export function createNvidiaClient({
  apiKey,
  baseUrl,
  models,
  autoDiscoverFallbacks = true,
  requestTimeoutMs = 180000,
  maxRetriesPerModel = 3,
  maxOutputTokens = 4096,
  fetchImpl = globalThis.fetch,
  sleep = defaultSleep,
  log = (msg) => console.log(msg),
}) {
  if (!apiKey) {
    throw new FatalModelError('NVIDIA_API_KEY is not set. Add it as a repository secret named NVIDIA_API_KEY.');
  }
  const root = baseUrl.replace(/\/+$/, '');
  const deadModels = new Set();
  let candidateList = null;

  async function discoverCatalog() {
    try {
      const resp = await fetchImpl(`${root}/models`, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(20000),
      });
      if (!resp.ok) return null;
      const data = await resp.json();
      if (!data || !Array.isArray(data.data)) return null;
      return data.data.map((m) => m && m.id).filter((id) => typeof id === 'string');
    } catch {
      return null;
    }
  }

  async function getCandidates() {
    if (candidateList) return candidateList;
    const configured = [...new Set(models)];
    const catalog = await discoverCatalog();
    if (!catalog) {
      log('[moderation] Could not read the NVIDIA model catalog; trying configured models in order.');
      candidateList = configured;
      return candidateList;
    }
    const available = new Set(catalog);
    const kept = configured.filter((m) => {
      if (available.has(m)) return true;
      log(`[moderation] Configured model "${m}" is no longer in the NVIDIA catalog; skipping it.`);
      return false;
    });
    const extras = autoDiscoverFallbacks
      ? filterChatModels(catalog).filter((m) => !kept.includes(m) && !configured.includes(m))
      : [];
    if (extras.length > 0 && kept.length === 0) {
      log(`[moderation] All configured models are gone; falling back to discovered models: ${extras.join(', ')}`);
    }
    candidateList = [...kept, ...extras];
    return candidateList;
  }

  async function callModel(model, messages) {
    const resp = await fetchImpl(`${root}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0,
        top_p: 1,
        max_tokens: maxOutputTokens,
        stream: false,
      }),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    const text = await resp.text();
    return { status: resp.status, ok: resp.ok, text, retryAfter: resp.headers?.get?.('retry-after') };
  }

  /**
   * Sends a chat request, falling back across models.
   * @param {Array<{role: string, content: string}>} messages
   * @param {{ exclude?: string[], validate?: (content: string) => boolean }} [opts]
   *   validate: return false to treat a reply as unusable and move to the next model.
   * @returns {Promise<{ model: string, content: string }>}
   */
  async function chat(messages, opts = {}) {
    const exclude = new Set(opts.exclude || []);
    const attempts = [];
    const candidates = (await getCandidates()).filter((m) => !exclude.has(m) && !deadModels.has(m));

    for (const model of candidates) {
      let invalidReplies = 0;
      for (let attempt = 1; attempt <= maxRetriesPerModel; attempt++) {
        let result;
        try {
          result = await callModel(model, messages);
        } catch (err) {
          attempts.push({ model, error: `network/timeout: ${err && err.message ? err.message : err}` });
          if (attempt < maxRetriesPerModel) await sleep(2000 * attempt);
          continue;
        }

        if (result.status === 401) {
          throw new FatalModelError('NVIDIA API rejected the API key (HTTP 401). Check the NVIDIA_API_KEY secret.');
        }
        if (isModelGoneResponse(result.status, result.text)) {
          deadModels.add(model);
          attempts.push({ model, error: `model unavailable (HTTP ${result.status})` });
          log(`[moderation] Model "${model}" is unavailable (HTTP ${result.status}); falling back.`);
          break;
        }
        if (!result.ok) {
          attempts.push({ model, error: `HTTP ${result.status}` });
          if (isRetryable(result.status) && attempt < maxRetriesPerModel) {
            const retryAfterSec = Number(result.retryAfter);
            const wait = Number.isFinite(retryAfterSec) && retryAfterSec > 0
              ? Math.min(retryAfterSec * 1000, 60000)
              : 3000 * attempt;
            await sleep(wait);
            continue;
          }
          break;
        }

        let content = '';
        try {
          const data = JSON.parse(result.text);
          content = data?.choices?.[0]?.message?.content ?? '';
        } catch {
          content = '';
        }
        if (typeof content !== 'string' || !content.trim() || (opts.validate && !opts.validate(content))) {
          invalidReplies += 1;
          attempts.push({ model, error: 'unusable reply' });
          if (invalidReplies >= 2) break;
          continue;
        }
        return { model, content };
      }
    }

    throw new AllModelsFailedError(
      `No NVIDIA model produced a usable answer (${attempts.length} attempts).`,
      attempts
    );
  }

  return { chat, getCandidates };
}
