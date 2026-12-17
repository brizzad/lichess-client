/**
 * Outpost Avatar, Badges, Staff Roles & Moderation Worker (Cloudflare Worker + KV / optional R2)
 *
 * Zero-spoofing design:
 *  - Every authenticated action verifies the caller's Lichess OAuth Bearer token directly
 *    against https://lichess.org/api/account and derives the canonical lowercase username
 *    from Lichess itself.
 *  - Owner (`brizzad`) has full owner permissions. Assigned `moderator` and `helper` roles
 *    are stored in KV and enforced server-side with strict hierarchy checks.
 *  - Only raster images (WebP, PNG, JPEG) verified by magic bytes are accepted (SVG rejected).
 *
 * This file is the request router; route handlers live in the modules imported below.
 */

import { handleVoiceRoute } from './voice.js';
import { handleStaffModerationRoutes } from './admin.js';
import { handleAvatarBatchRoute, handleAvatarRoutes } from './avatars.js';
import { handleSingleBadgesRoute, handleStaffBadgesRoute } from './badges.js';
import { CORS_HEADERS, getClientIp, jsonResponse } from './http.js';
import { banKey } from './keys.js';
import { handlePublicRevokedRoute, handleStaffPluginRevocationRoutes } from './pluginRevocation.js';
import { handleCommunityRoute, resetRegistryIdCache } from './pluginsApi.js';
import { resetUserProfileCache } from './profiles.js';
import { checkRateLimit, resetRateLimitBuckets } from './rateLimit.js';
import { handleReportRoutes } from './reports.js';
import { handleStaffRoleRoutes, handleStaffSelfRoutes } from './staff.js';
import { OWNER_USERNAME, type Env } from './types.js';

export {
  OWNER_USERNAME,
  type Env,
  type StaffRole,
  type ReportCategory,
  type ReportQueue,
  type ReportStatus,
  type AvatarMeta,
  type AvatarBanRecord,
  type StaffRoleRecord,
  type ModerationReport,
  type StaffAuditEntry,
  type LivePluginRevocation,
} from './types.js';
export { normalizeUsername } from './lichessAuth.js';
export { detectSafeImageType } from './avatarStore.js';

export function _resetWorkerCachesForTests(): void {
  resetUserProfileCache();
  resetRateLimitBuckets();
  resetRegistryIdCache();
}

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  try {
    return await handleRequestInner(request, env);
  } catch (err) {
    if (err instanceof URIError) {
      return jsonResponse({ error: 'Malformed URL encoding.' }, 400);
    }
    return jsonResponse({ error: 'Internal server error.' }, 500);
  }
}

async function handleRequestInner(request: Request, env: Env): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (request.method === 'GET' && path === '/health') {
    return jsonResponse({
      ok: true,
      service: 'lichess-client-avatars',
      storage: env.AVATARS_R2 ? 'r2+kv' : 'kv',
      owner: OWNER_USERNAME,
    });
  }

  // Route groups are tried in the original order; each returns null when no route matches.
  const routes: Array<() => Promise<Response | null>> = [
    () => handlePublicRevokedRoute(request, env, path),
    () => handleAvatarBatchRoute(request, env, path, url),
    () => handleSingleBadgesRoute(request, env, path),
    () => handleStaffSelfRoutes(request, env, path),
    () => handleReportRoutes(request, env, path, url),
    () => handleStaffModerationRoutes(request, env, path, url),
    () => handleStaffBadgesRoute(request, env, path),
    () => handleStaffPluginRevocationRoutes(request, env, path),
    () => handleStaffRoleRoutes(request, env, path),
    () => handleAvatarRoutes(request, env, path, url),
    () => handleCommunityRoute(request, env, path),
  ];
  for (const route of routes) {
    const resp = await route();
    if (resp) return resp;
  }

  const voice = await handleVoiceRoute(request, env, path, {
    jsonResponse,
    checkRateLimit,
    getClientIp,
    isBanned: async (e, userId) => Boolean(await e.AVATARS_KV.get(banKey(userId))),
  });
  if (voice) return voice;

  return jsonResponse({ error: 'Not Found' }, 404);
}

export default {
  fetch: handleRequest,
};
