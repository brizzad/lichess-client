// Minimal GitHub REST helper (no dependencies). Uses GITHUB_TOKEN from the Actions runner.

export function createGitHub({ token, repo, fetchImpl = globalThis.fetch }) {
  if (!token) throw new Error('GITHUB_TOKEN is not set.');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new Error('GITHUB_REPOSITORY is not set (owner/repo).');
  const api = 'https://api.github.com';

  async function request(method, urlPath, body, { allow404 = false } = {}) {
    const resp = await fetchImpl(urlPath.startsWith('http') ? urlPath : `${api}${urlPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'lichess-client-moderation',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    if (allow404 && resp.status === 404) return null;
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      const err = new Error(`GitHub ${method} ${urlPath} failed: HTTP ${resp.status} ${text.slice(0, 200)}`);
      err.status = resp.status;
      throw err;
    }
    if (resp.status === 204) return null;
    return resp.json();
  }

  async function paginate(urlPath) {
    const out = [];
    for (let page = 1; page <= 10; page++) {
      const sep = urlPath.includes('?') ? '&' : '?';
      const items = await request('GET', `${urlPath}${sep}per_page=100&page=${page}`);
      if (!Array.isArray(items) || items.length === 0) break;
      out.push(...items);
      if (items.length < 100) break;
    }
    return out;
  }

  return {
    repo,
    request,
    async listOpenIssues(label) {
      const items = await paginate(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&sort=created&direction=asc`);
      return items.filter((i) => !i.pull_request);
    },
    async getIssue(number) {
      return request('GET', `/repos/${repo}/issues/${number}`);
    },
    async comment(number, body) {
      return request('POST', `/repos/${repo}/issues/${number}/comments`, { body });
    },
    async addLabels(number, labels) {
      return request('POST', `/repos/${repo}/issues/${number}/labels`, { labels });
    },
    async removeLabel(number, label) {
      return request('DELETE', `/repos/${repo}/issues/${number}/labels/${encodeURIComponent(label)}`, undefined, { allow404: true });
    },
    async closeIssue(number, reason = 'completed') {
      return request('PATCH', `/repos/${repo}/issues/${number}`, { state: 'closed', state_reason: reason });
    },
    async reopenIssue(number) {
      return request('PATCH', `/repos/${repo}/issues/${number}`, { state: 'open' });
    },
    async ensureLabel(name, color, description) {
      try {
        await request('POST', `/repos/${repo}/labels`, { name, color, description });
      } catch (err) {
        if (err.status !== 422) throw err; // 422 = already exists
      }
    },
    /** Login of whoever most recently applied `label` to the issue, or null. */
    async whoAddedLabel(number, label) {
      const events = await paginate(`/repos/${repo}/issues/${number}/events`);
      const hits = events.filter((e) => e.event === 'labeled' && e.label?.name === label);
      return hits.length ? hits[hits.length - 1].actor?.login ?? null : null;
    },
    async hasWriteAccess(login) {
      if (!login) return false;
      const res = await request('GET', `/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`, undefined, { allow404: true });
      return Boolean(res && ['admin', 'maintain', 'write'].includes(res.permission));
    },
    // ---- reading submitted repositories (public github.com repos only) ----
    async getRepo(owner, name) {
      return request('GET', `/repos/${owner}/${name}`, undefined, { allow404: true });
    },
    async resolveCommit(owner, name, ref) {
      const res = await request('GET', `/repos/${owner}/${name}/commits/${encodeURIComponent(ref)}`, undefined, { allow404: true });
      return res?.sha ?? null;
    },
    async getTree(owner, name, sha) {
      return request('GET', `/repos/${owner}/${name}/git/trees/${sha}?recursive=1`);
    },
    async downloadRaw(owner, name, sha, filePath, maxBytes) {
      const url = `https://raw.githubusercontent.com/${owner}/${name}/${sha}/${filePath.split('/').map(encodeURIComponent).join('/')}`;
      const resp = await fetchImpl(url, { signal: AbortSignal.timeout(30000) });
      if (!resp.ok) throw new Error(`Could not download ${filePath} (HTTP ${resp.status}).`);
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.byteLength > maxBytes) throw new Error(`${filePath} is larger than allowed.`);
      return buf;
    },
  };
}
