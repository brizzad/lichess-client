/** Public avatar routes: batch lookup, single avatar, and self-service upload/delete. */

import { avatarPublicUrl, deleteAvatarAssets, MAX_AVATAR_BYTES, storeAvatarBytes } from './avatarStore.js';
import { computeEffectiveBadges } from './badges.js';
import {
  CORS_HEADERS,
  getClientIp,
  getEdgeCache,
  jsonResponse,
  rateLimitedResponse,
  readBoundedArrayBuffer,
} from './http.js';
import { banKey, blobKey, metaKey } from './keys.js';
import { normalizeUsername, verifyLichessToken } from './lichessAuth.js';
import { readUserProfile } from './profiles.js';
import { checkRateLimit } from './rateLimit.js';
import { OWNER_USERNAME, type AvatarBanRecord, type AvatarMeta, type Env, type StaffRoleRecord } from './types.js';

const MAX_BATCH_USERS = 40;

/** GET /v1/avatars/batch */
export async function handleAvatarBatchRoute(request: Request, env: Env, path: string, url: URL): Promise<Response | null> {
  // Batch lookup: GET /v1/avatars/batch?users=alice,bob
  if (request.method === 'GET' && path === '/v1/avatars/batch') {
    const rl = checkRateLimit(`batch:${getClientIp(request)}`, 60, 60_000);
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, 'Too many batch requests. Please slow down.');
    }

    const rawUsers = url.searchParams.get('users') || '';
    const unique = Array.from(
      new Set(
        rawUsers
          .split(',')
          .map((u) => normalizeUsername(u))
          .filter((u): u is string => Boolean(u))
      )
    )
      .slice(0, MAX_BATCH_USERS)
      .sort();

    if (unique.length === 0) {
      return jsonResponse({ avatars: {}, badges: {} }, 200, { 'Cache-Control': 'public, max-age=60' });
    }

    const edgeCache = getEdgeCache();
    const canonicalCacheKey = edgeCache
      ? new Request(`${url.origin}/v1/avatars/batch?users=${encodeURIComponent(unique.join(','))}`, { method: 'GET' })
      : null;
    if (edgeCache && canonicalCacheKey) {
      const cached = await edgeCache.match(canonicalCacheKey);
      if (cached) return cached;
    }

    const avatars: Record<string, { url: string; hash: string; updatedAt: string }> = {};
    const badges: Record<string, string[]> = {};
    await Promise.all(
      unique.map(async (username) => {
        const profile = await readUserProfile(env, username, true);
        const meta = profile?.meta ?? null;
        const manualBadges = profile?.manualBadges ?? null;
        const roleRec: StaffRoleRecord | null =
          username === OWNER_USERNAME
            ? {
                username: OWNER_USERNAME,
                role: 'owner',
                modBadgeVisible: profile?.roleRec?.modBadgeVisible ?? false,
                helperBadgeVisible: profile?.roleRec?.helperBadgeVisible ?? false,
                assignedBy: 'system',
              }
            : profile?.roleRec && (profile.roleRec.role === 'moderator' || profile.roleRec.role === 'helper')
              ? profile.roleRec
              : null;

        if (meta && meta.hash) {
          avatars[username] = {
            url: avatarPublicUrl(url.origin, username, meta.hash),
            hash: meta.hash,
            updatedAt: meta.updatedAt,
          };
        }
        const effective = computeEffectiveBadges(username, manualBadges, roleRec);
        if (effective.length > 0) {
          badges[username] = effective;
        }
      })
    );

    const resp = jsonResponse({ avatars, badges }, 200, { 'Cache-Control': 'public, max-age=60' });
    if (edgeCache && canonicalCacheKey) {
      try {
        await edgeCache.put(canonicalCacheKey, resp.clone());
      } catch {
        // ignore edge cache errors
      }
    }
    return resp;
  }
  return null;
}

/** GET /v1/avatars/:username, PUT /v1/avatar, DELETE /v1/avatar */
export async function handleAvatarRoutes(request: Request, env: Env, path: string, url: URL): Promise<Response | null> {
  // =========================================================================
  // Public Single Avatar & Self-Service Avatar Upload/Delete
  // =========================================================================

  const singleMatch = path.match(/^\/v1\/avatars\/([^/]+)$/);
  if (request.method === 'GET' && singleMatch) {
    const username = normalizeUsername(decodeURIComponent(singleMatch[1]));
    if (!username) return jsonResponse({ error: 'Invalid username.' }, 400);

    const profile = await readUserProfile(env, username, true);
    const meta = profile?.meta ?? (await env.AVATARS_KV.get<AvatarMeta>(metaKey(username), 'json'));
    if (!meta) {
      return new Response('Not Found', {
        status: 404,
        headers: { ...CORS_HEADERS, 'Cache-Control': 'public, max-age=60' },
      });
    }

    const etag = `"${meta.hash}"`;
    if (request.headers.get('If-None-Match') === etag) {
      return new Response(null, {
        status: 304,
        headers: { ...CORS_HEADERS, ETag: etag, 'Cache-Control': 'public, max-age=300' },
      });
    }

    let body: ArrayBuffer | ReadableStream | null = null;
    if (meta.storage === 'r2' && env.AVATARS_R2) {
      const obj = await env.AVATARS_R2.get(blobKey(username));
      body = obj ? obj.body : null;
    } else {
      body = await env.AVATARS_KV.get(blobKey(username), 'arrayBuffer');
    }

    if (!body) {
      return new Response('Not Found', { status: 404, headers: CORS_HEADERS });
    }

    return new Response(body, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': meta.contentType,
        'Cache-Control':
          url.searchParams.get('v') === meta.hash
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=300',
        ETag: etag,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // Upload own avatar: PUT /v1/avatar
  if (request.method === 'PUT' && path === '/v1/avatar') {
    const ip =
      request.headers.get('CF-Connecting-IP') ||
      request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
    if (ip) {
      const authRl = checkRateLimit(`auth-ip:${ip}`, 60, 60_000);
      if (!authRl.allowed) {
        return rateLimitedResponse(authRl.retryAfterSec, 'Too many requests. Please try again shortly.');
      }
    }
    const account = await verifyLichessToken(request.headers.get('Authorization'), env.LICHESS_API_BASE);
    if (!account) {
      return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    }

    if (account.id !== OWNER_USERNAME) {
      const rl = checkRateLimit(`avatar:${account.id}`, 6, 10 * 60_000);
      if (!rl.allowed) {
        return rateLimitedResponse(rl.retryAfterSec, 'Too many avatar updates. Please wait a few minutes before uploading again.');
      }
    }

    const ban = await env.AVATARS_KV.get<AvatarBanRecord>(banKey(account.id), 'json');
    if (ban && account.id !== OWNER_USERNAME) {
      return jsonResponse({ error: 'This account is banned from uploading profile pictures.' }, 403);
    }

    const bodyRes = await readBoundedArrayBuffer(request, MAX_AVATAR_BYTES);
    if (!bodyRes.ok) return jsonResponse({ error: bodyRes.error }, bodyRes.status);
    const stored = await storeAvatarBytes(env, url.origin, account.id, bodyRes.buffer);
    if (!stored.ok) return jsonResponse({ error: stored.error }, stored.status);

    return jsonResponse({
      ok: true,
      username: account.id,
      url: stored.url,
      hash: stored.meta.hash,
      updatedAt: stored.meta.updatedAt,
    });
  }

  // Delete own avatar: DELETE /v1/avatar
  if (request.method === 'DELETE' && path === '/v1/avatar') {
    const ip =
      request.headers.get('CF-Connecting-IP') ||
      request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
    if (ip) {
      const authRl = checkRateLimit(`auth-ip:${ip}`, 60, 60_000);
      if (!authRl.allowed) {
        return rateLimitedResponse(authRl.retryAfterSec, 'Too many requests. Please try again shortly.');
      }
    }
    const account = await verifyLichessToken(request.headers.get('Authorization'), env.LICHESS_API_BASE);
    if (!account) {
      return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    }

    if (account.id !== OWNER_USERNAME) {
      const rl = checkRateLimit(`avatar:${account.id}`, 6, 10 * 60_000);
      if (!rl.allowed) {
        return rateLimitedResponse(rl.retryAfterSec, 'Too many avatar changes. Please wait a few minutes.');
      }
    }

    await deleteAvatarAssets(env, account.id);
    return jsonResponse({ ok: true, username: account.id, removed: true });
  }

  return null;
}
