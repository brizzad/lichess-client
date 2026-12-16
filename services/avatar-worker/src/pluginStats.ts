/**
 * Plugin download and like counters.
 *
 * One Durable Object instance ("global") owns every counter. All its operations run strictly one
 * after another (see `serial`), so concurrent installs or likes can never overwrite each other's
 * increments, which the old KV read-modify-write could. It also moves the writes off KV's free-plan
 * limit of 1,000 writes a day (SQLite-backed Durable Objects allow 100,000 row writes a day).
 *
 * Storage (Durable Object key/value API, one row each):
 *   t:<pluginId>               { downloads, likes }
 *   d:<pluginId>:<deviceHash>  1   (a device already counted for that plugin)
 *   u:<userId>                 string[] of liked plugin ids
 *   meta:legacy-imported       true once the old KV totals were copied in
 *
 * Migration from KV (the previous storage): the totals blob `plugin-stats:v1` is imported once.
 * Device and like records are imported lazily, the first time that device or account shows up,
 * so nothing is double counted and no KV list operations are needed. Nothing is written to KV.
 *
 * The Worker does all authentication, rate limiting, ban and registry checks before calling in.
 */

export interface PluginStatsRecord {
  downloads: number;
  likes: number;
}

/** The subset of DurableObjectStorage this class uses (lets tests pass a Map-backed fake). */
export interface StatsStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  put<T>(entries: Record<string, T>): Promise<void>;
  list<T = unknown>(options?: { prefix?: string }): Promise<Map<string, T>>;
}

interface StatsEnv {
  /** Read only, for the one-time import of counts kept in KV before this object existed. */
  AVATARS_KV?: KVNamespace;
}

export const LEGACY_PLUGIN_STATS_KEY = 'plugin-stats:v1';
export const PLUGIN_STATS_OBJECT_NAME = 'global';

const ID_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
/** The Worker's sha256Hex keeps the first 16 hex characters; allow up to a full digest. */
const HASH_RE = /^[a-f0-9]{16,64}$/;
const USER_RE = /^[a-z0-9][a-z0-9_-]{0,29}$/;

function cleanRecord(raw: unknown): PluginStatsRecord {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<PluginStatsRecord>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return { downloads: n(r.downloads), likes: n(r.likes) };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export class PluginStats {
  private readonly storage: StatsStorage;
  private totals: Map<string, PluginStatsRecord> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    ctx: { storage: StatsStorage } | DurableObjectState,
    private readonly env: StatsEnv
  ) {
    this.storage = ctx.storage as unknown as StatsStorage;
  }

  /**
   * Runs operations one at a time. Durable Objects already serialize storage calls, but awaiting
   * KV (the legacy import) would let another request interleave between our read and write.
   */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async loadTotals(): Promise<Map<string, PluginStatsRecord>> {
    if (this.totals) return this.totals;
    if (!(await this.storage.get<boolean>('meta:legacy-imported'))) {
      const legacy = this.env.AVATARS_KV
        ? await this.env.AVATARS_KV.get<Record<string, unknown>>(LEGACY_PLUGIN_STATS_KEY, 'json').catch(() => null)
        : null;
      const entries: Record<string, unknown> = { 'meta:legacy-imported': true };
      if (legacy && typeof legacy === 'object') {
        for (const [id, rec] of Object.entries(legacy)) if (ID_RE.test(id)) entries[`t:${id}`] = cleanRecord(rec);
      }
      await this.storage.put(entries);
    }
    const rows = await this.storage.list<PluginStatsRecord>({ prefix: 't:' });
    this.totals = new Map([...rows].map(([k, v]) => [k.slice(2), cleanRecord(v)]));
    return this.totals;
  }

  private async bump(id: string, field: keyof PluginStatsRecord, delta: number): Promise<PluginStatsRecord> {
    const totals = await this.loadTotals();
    const current = totals.get(id) ?? { downloads: 0, likes: 0 };
    const next = { ...current, [field]: Math.max(0, current[field] + delta) };
    await this.storage.put(`t:${id}`, next);
    totals.set(id, next);
    return next;
  }

  private async readLikes(userId: string): Promise<string[]> {
    const stored = await this.storage.get<string[]>(`u:${userId}`);
    if (Array.isArray(stored)) return stored;
    // First time we see this account: bring over likes saved in KV (already in the imported totals).
    const legacy = this.env.AVATARS_KV
      ? await this.env.AVATARS_KV.get<unknown>(`plugin-likes:${userId}`, 'json').catch(() => null)
      : null;
    const likes = Array.isArray(legacy) ? legacy.filter((x): x is string => typeof x === 'string' && ID_RE.test(x)) : [];
    await this.storage.put(`u:${userId}`, likes);
    return likes;
  }

  async stats(): Promise<Record<string, PluginStatsRecord>> {
    return this.serial(async () => Object.fromEntries(await this.loadTotals()));
  }

  async install(id: string, deviceHash: string): Promise<{ counted: boolean; stats?: PluginStatsRecord }> {
    return this.serial(async () => {
      await this.loadTotals();
      const key = `d:${id}:${deviceHash}`;
      if (await this.storage.get(key)) return { counted: false };
      const legacy = this.env.AVATARS_KV
        ? await this.env.AVATARS_KV.get(`plugin-dl:${id}:${deviceHash}`).catch(() => null)
        : null;
      await this.storage.put(key, 1);
      if (legacy) return { counted: false };
      return { counted: true, stats: await this.bump(id, 'downloads', 1) };
    });
  }

  async likes(userId: string): Promise<string[]> {
    return this.serial(() => this.readLikes(userId));
  }

  async setLike(
    userId: string,
    id: string,
    like: boolean,
    maxLikes: number
  ): Promise<{ changed: boolean; limit?: boolean; stats?: PluginStatsRecord }> {
    return this.serial(async () => {
      await this.loadTotals();
      const liked = await this.readLikes(userId);
      const has = liked.includes(id);
      if (has === like) return { changed: false };
      if (like && liked.length >= maxLikes) return { changed: false, limit: true };
      await this.storage.put(`u:${userId}`, like ? [...liked, id] : liked.filter((x) => x !== id));
      return { changed: true, stats: await this.bump(id, 'likes', like ? 1 : -1) };
    });
  }

  /** Internal RPC over fetch, called only by this Worker through the Durable Object binding. */
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const body = request.method === 'POST' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    switch (url.pathname) {
      case '/stats':
        return json({ stats: await this.stats() });
      case '/install': {
        const id = str(body.id);
        const hash = str(body.deviceHash);
        if (!ID_RE.test(id) || !HASH_RE.test(hash)) return json({ error: 'bad request' }, 400);
        return json(await this.install(id, hash));
      }
      case '/likes': {
        const user = str(body.userId);
        if (!USER_RE.test(user)) return json({ error: 'bad request' }, 400);
        return json({ liked: await this.likes(user) });
      }
      case '/like': {
        const user = str(body.userId);
        const id = str(body.id);
        const max = typeof body.maxLikes === 'number' ? body.maxLikes : 0;
        if (!USER_RE.test(user) || !ID_RE.test(id) || typeof body.like !== 'boolean') return json({ error: 'bad request' }, 400);
        return json(await this.setLike(user, id, body.like, max));
      }
      default:
        return json({ error: 'Not Found' }, 404);
    }
  }
}
