/* ------------------------------------------------------------------ */
/* Plugin downloads and likes                                          */
/* ------------------------------------------------------------------ */

import { sha256Hex } from './avatarStore.js';
import { getClientIp, jsonResponse, rateLimitedResponse } from './http.js';
import { banKey } from './keys.js';
import { resolveCaller } from './lichessAuth.js';
import { PLUGIN_ID_RE } from './pluginRevocation.js';
import { PLUGIN_STATS_OBJECT_NAME, type PluginStatsRecord } from './pluginStats.js';
import { checkRateLimit } from './rateLimit.js';
import type { Env } from './types.js';

const DEFAULT_PLUGIN_REGISTRY_URL =
  'https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/registry.json';
const REGISTRY_CACHE_TTL_MS = 5 * 60_000;
const MAX_LIKES_PER_USER = 1_000;
const INSTALL_ID_RE = /^[a-f0-9]{32}$/;

let registryIdCache: { ids: Set<string>; expiresAt: number } | null = null;

export function resetRegistryIdCache(): void {
  registryIdCache = null;
}

/** Ids in the public plugin directory, so counts can't be created for made-up plugins. */
async function getRegistryPluginIds(env: Env): Promise<Set<string> | null> {
  if (registryIdCache && registryIdCache.expiresAt > Date.now()) return registryIdCache.ids;
  try {
    const resp = await fetch(env.PLUGIN_REGISTRY_URL || DEFAULT_PLUGIN_REGISTRY_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
    if (!resp.ok) return registryIdCache?.ids ?? null;
    const data = (await resp.json()) as { plugins?: Array<{ manifest?: { id?: unknown } }> };
    const ids = new Set<string>();
    for (const p of Array.isArray(data.plugins) ? data.plugins : []) {
      const id = p?.manifest?.id;
      if (typeof id === 'string' && PLUGIN_ID_RE.test(id)) ids.add(id);
    }
    registryIdCache = { ids, expiresAt: Date.now() + REGISTRY_CACHE_TTL_MS };
    return ids;
  } catch {
    return registryIdCache?.ids ?? null;
  }
}

/**
 * Calls the PluginStats Durable Object, which owns every download and like counter and applies
 * updates one at a time (KV has no atomic increment, so counting there lost concurrent updates).
 */
async function callPluginStats<T>(env: Env, op: 'stats' | 'install' | 'likes' | 'like', body?: unknown): Promise<T | null> {
  if (!env.PLUGIN_STATS) return null;
  try {
    const stub = env.PLUGIN_STATS.get(env.PLUGIN_STATS.idFromName(PLUGIN_STATS_OBJECT_NAME));
    const resp = await stub.fetch(`https://plugin-stats.internal/${op}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return resp.ok ? ((await resp.json()) as T) : null;
  } catch {
    return null;
  }
}

const statsUnavailable = () => jsonResponse({ error: 'Plugin stats are unavailable. Try again later.' }, 503);

export async function handleCommunityRoute(request: Request, env: Env, path: string): Promise<Response | null> {
  // Public totals for the whole directory: GET /v1/plugins/stats
  if (request.method === 'GET' && path === '/v1/plugins/stats') {
    const res = await callPluginStats<{ stats: Record<string, PluginStatsRecord> }>(env, 'stats');
    if (!res) return statsUnavailable();
    return jsonResponse({ stats: res.stats }, 200, { 'Cache-Control': 'public, max-age=60' });
  }

  // Anonymous download count: POST /v1/plugins/:id/install { installId }
  const installMatch = /^\/v1\/plugins\/([^/]+)\/install$/.exec(path);
  if (request.method === 'POST' && installMatch) {
    const id = decodeURIComponent(installMatch[1]).toLowerCase();
    if (!PLUGIN_ID_RE.test(id)) return jsonResponse({ error: 'Invalid plugin id.' }, 400);
    const rl = checkRateLimit(`install-ip:${getClientIp(request)}`, 30, 60_000);
    if (!rl.allowed) return rateLimitedResponse(rl.retryAfterSec, 'Too many requests.');
    let installId = '';
    try {
      const body = (await request.json()) as { installId?: unknown };
      installId = typeof body.installId === 'string' ? body.installId : '';
    } catch {
      installId = '';
    }
    if (!INSTALL_ID_RE.test(installId)) return jsonResponse({ error: 'Invalid install id.' }, 400);
    const ids = await getRegistryPluginIds(env);
    if (!ids) return jsonResponse({ error: 'Plugin directory unavailable. Try again later.' }, 503);
    if (!ids.has(id)) return jsonResponse({ error: 'Not a directory plugin.' }, 404);
    // Only a hash of the random install id is kept, and only to count each device once.
    const deviceHash = await sha256Hex(new TextEncoder().encode(installId));
    const res = await callPluginStats<{ counted: boolean; stats?: PluginStatsRecord }>(env, 'install', { id, deviceHash });
    if (!res) return statsUnavailable();
    return jsonResponse(res.counted ? { ok: true, counted: true, stats: res.stats } : { ok: true, counted: false });
  }

  // The caller's likes: GET /v1/plugins/likes/me
  if (request.method === 'GET' && path === '/v1/plugins/likes/me') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    const res = await callPluginStats<{ liked: string[] }>(env, 'likes', { userId: caller.id });
    if (!res) return statsUnavailable();
    return jsonResponse({ liked: res.liked });
  }

  // Like / unlike: PUT or DELETE /v1/plugins/:id/like
  const likeMatch = /^\/v1\/plugins\/([^/]+)\/like$/.exec(path);
  if ((request.method === 'PUT' || request.method === 'DELETE') && likeMatch) {
    const id = decodeURIComponent(likeMatch[1]).toLowerCase();
    if (!PLUGIN_ID_RE.test(id)) return jsonResponse({ error: 'Invalid plugin id.' }, 400);
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    const rl = checkRateLimit(`like:${caller.id}`, 30, 60_000);
    if (!rl.allowed) return rateLimitedResponse(rl.retryAfterSec, 'Too many likes. Slow down a little.');
    if (caller.role !== 'owner' && (await env.AVATARS_KV.get(banKey(caller.id)))) {
      return jsonResponse({ error: 'This account is banned from community features.' }, 403);
    }
    const like = request.method === 'PUT';
    if (like) {
      const ids = await getRegistryPluginIds(env);
      if (!ids) return jsonResponse({ error: 'Plugin directory unavailable. Try again later.' }, 503);
      if (!ids.has(id)) return jsonResponse({ error: 'Not a directory plugin.' }, 404);
    }
    const res = await callPluginStats<{ changed: boolean; limit?: boolean; stats?: PluginStatsRecord }>(env, 'like', {
      userId: caller.id,
      id,
      like,
      maxLikes: MAX_LIKES_PER_USER,
    });
    if (!res) return statsUnavailable();
    if (res.limit) return jsonResponse({ error: 'Like limit reached.' }, 400);
    return jsonResponse(res.changed ? { ok: true, liked: like, changed: true, stats: res.stats } : { ok: true, liked: like, changed: false });
  }

  return null;
}
