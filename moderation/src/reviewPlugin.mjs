import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isTextPath, runStaticAnalysis, summarizeStatic, RULE_TEXT } from './staticAnalysis.mjs';
import { runAiReview } from './aiReviewer.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '../..');

export function loadConfig() {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'moderation/config.json'), 'utf-8'));
}

let validatorPromise = null;
/** Uses the exact same manifest validator the clients use (packages/review-core). */
export async function getManifestValidator() {
  if (!validatorPromise) {
    const distFile = path.join(REPO_ROOT, 'packages/review-core/dist/plugins.js');
    if (!fs.existsSync(distFile)) {
      throw new Error('packages/review-core is not built. Run "npm run build:core" first.');
    }
    validatorPromise = import(pathToFileURL(distFile).href).then((m) => m.validatePluginManifest);
  }
  return validatorPromise;
}

export function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Reads a plugin folder without following symlinks. Dotfiles/dot-folders are ignored (never published).
 * @returns {Array<{ path: string, size: number, text?: string, bytes?: Buffer, isSymlink?: boolean, hasNullBytes?: boolean, sha256?: string }>}
 */
export function loadPluginFiles(dir, limits) {
  const out = [];
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const childAbs = path.join(abs, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const st = fs.lstatSync(childAbs);
      if (st.isSymbolicLink()) {
        out.push({ path: childRel, size: 0, isSymlink: true });
        continue;
      }
      if (st.isDirectory()) {
        if (entry.name === 'node_modules') {
          out.push({ path: `${childRel}/`, size: 0, isSymlink: false, text: undefined });
          continue;
        }
        walk(childAbs, childRel);
        continue;
      }
      if (!st.isFile()) continue;
      if (out.length > limits.maxFiles * 4) return; // don't read absurd trees
      const record = { path: childRel, size: st.size };
      if (st.size <= limits.maxFileBytes) {
        const bytes = fs.readFileSync(childAbs);
        record.bytes = bytes;
        record.sha256 = sha256Hex(bytes);
        if (isTextPath(childRel)) {
          record.hasNullBytes = bytes.includes(0);
          if (!record.hasNullBytes) record.text = bytes.toString('utf-8');
        }
      }
      out.push(record);
    }
  };
  walk(dir, '');
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export function makeCaseId(now = new Date()) {
  const d = now.toISOString().slice(0, 10).replace(/-/g, '');
  return `LCM-${d}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

/**
 * Full moderation review of one plugin folder.
 * Final decision rules (code-enforced; the AI can only make things stricter):
 *   any static "block" finding        -> reject (AI not consulted)
 *   source too large to review fully   -> needs_human
 *   AI unavailable                     -> defer (retry next run)
 *   AI reject (with verified evidence) -> reject
 *   AI approve + static "review" flags -> needs_human
 *   AI approve + permission on the human-review list -> needs_human
 *   AI approve (consensus)             -> approve
 *   anything else                      -> needs_human
 */
export async function reviewPluginDir({ dir, client, config, caseId = makeCaseId(), expectedId }) {
  const limits = config.limits;
  const files = loadPluginFiles(dir, limits);
  const validate = await getManifestValidator();

  let manifest = null;
  let manifestErrors = [];
  const manifestFile = files.find((f) => f.path === 'manifest.json');
  if (!manifestFile || typeof manifestFile.text !== 'string') {
    manifestErrors = ['manifest.json not found at the plugin folder root'];
  } else {
    try {
      const res = validate(JSON.parse(manifestFile.text));
      if (res.valid) manifest = res.manifest;
      else manifestErrors = res.errors;
    } catch {
      manifestErrors = ['manifest.json is not valid JSON'];
    }
  }
  if (manifest && manifest.id === 'game-review') {
    manifest = null;
    manifestErrors = ['"game-review" is a reserved plugin ID'];
  }
  if (manifest && expectedId && manifest.id !== expectedId) {
    manifestErrors = [`manifest id "${manifest.id}" does not match the submitted plugin ID "${expectedId}"`];
    manifest = null;
  }

  const staticFindings = runStaticAnalysis({ files, manifest, manifestErrors, limits });
  const grouped = summarizeStatic(staticFindings);
  const base = {
    caseId,
    manifest,
    files: files.map(({ path: p, size, sha256 }) => ({ path: p, size, sha256 })),
    staticFindings,
    reviewedAt: new Date().toISOString(),
    rulesVersion: config.rulesVersion,
  };

  if (grouped.block.length > 0) {
    return { ...base, decision: 'reject', decidedBy: 'static', reasons: grouped.block.map(findingToReason), ai: null };
  }

  const sourceChars = files.reduce((n, f) => n + (typeof f.text === 'string' ? f.text.length : 0), 0);
  if (sourceChars > config.review.maxReviewableSourceChars) {
    return {
      ...base,
      decision: 'needs_human',
      decidedBy: 'static',
      reasons: [`The plugin's source (${sourceChars} characters) is too large for automated review; a maintainer will review it.`],
      ai: null,
    };
  }

  const ai = await runAiReview({ client, caseId, manifest, files, staticFindings, config });
  if (ai.status === 'unavailable') {
    return { ...base, decision: 'defer', decidedBy: 'ai', reasons: [`AI reviewer unavailable: ${ai.reason}`], ai };
  }

  const verified = ai.results.flatMap((r) => r.verifiedViolations || []);
  if (ai.verdict === 'reject') {
    return {
      ...base,
      decision: 'reject',
      decidedBy: 'ai',
      reasons: verified.map((v) => `${RULE_TEXT[v.rule] || v.rule} (${v.file}:${v.line}) — ${v.explanation}`),
      ai,
    };
  }

  if (ai.verdict === 'approve') {
    const humanPerms = (manifest.permissions || []).filter((p) => config.review.requireHumanForPermissions.includes(p));
    if (grouped.review.length > 0) {
      return {
        ...base,
        decision: 'needs_human',
        decidedBy: 'static',
        reasons: grouped.review.map(findingToReason),
        ai,
      };
    }
    if (humanPerms.length > 0) {
      return {
        ...base,
        decision: 'needs_human',
        decidedBy: 'policy',
        reasons: [`Plugins with the ${humanPerms.map((p) => `"${p}"`).join(', ')} permission are checked by a maintainer before publishing.`],
        ai,
      };
    }
    return { ...base, decision: 'approve', decidedBy: 'ai', reasons: [], ai };
  }

  const aiNotes = ai.results.map((r) => r.summary).filter(Boolean);
  return {
    ...base,
    decision: 'needs_human',
    decidedBy: 'ai',
    reasons: [
      ...grouped.review.map(findingToReason),
      ...(ai.reason ? [ai.reason] : []),
      ...(aiNotes.length ? [`AI notes: ${aiNotes.join(' / ')}`] : ['The AI reviewer was not confident enough to decide.']),
    ],
    ai,
  };
}

function findingToReason(f) {
  return `${RULE_TEXT[f.rule] || f.rule} (${f.file}:${f.line}) — ${f.message}`;
}

/** Strips raw file bytes before a result is written to the public moderation log. */
export function toLogRecord(result, extra = {}) {
  return {
    caseId: result.caseId,
    decision: result.decision,
    decidedBy: result.decidedBy,
    reasons: result.reasons,
    pluginId: result.manifest?.id ?? extra.pluginId ?? null,
    version: result.manifest?.version ?? null,
    files: result.files,
    staticFindings: result.staticFindings.map(({ rule, severity, file, line, message }) => ({ rule, severity, file, line, message })),
    ai: result.ai
      ? {
          verdict: result.ai.verdict ?? null,
          models: result.ai.models,
          results: (result.ai.results || []).map((r) => ({
            model: r.model,
            verdict: r.verdict,
            confidence: r.confidence,
            summary: r.summary,
            liveGameBehavior: r.liveGameBehavior,
            violations: r.violations,
          })),
        }
      : null,
    rulesVersion: result.rulesVersion,
    reviewedAt: result.reviewedAt,
    ...extra,
  };
}
