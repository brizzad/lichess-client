/** Staff user inspection, PFP override/removal and bans. */

import { appendAuditLog } from './audit.js';
import { avatarPublicUrl, deleteAvatarAssets, MAX_AVATAR_BYTES, storeAvatarBytes } from './avatarStore.js';
import { computeEffectiveBadges } from './badges.js';
import { jsonResponse, readBoundedArrayBuffer } from './http.js';
import { badgesKey, banKey, metaKey } from './keys.js';
import { normalizeUsername, resolveCaller } from './lichessAuth.js';
import { canModerateTarget, getPermissionsForRole, getRoleRecord, getUserRole } from './roles.js';
import { OWNER_USERNAME, type AvatarBanRecord, type AvatarMeta, type Env } from './types.js';

/** GET /v1/staff/users/:username, PUT/DELETE /v1/staff/avatars/:username, GET/PUT/DELETE /v1/staff/bans/:username */
export async function handleStaffModerationRoutes(request: Request, env: Env, path: string, url: URL): Promise<Response | null> {
  // =========================================================================
  // Staff User Inspection, PFP Override/Removal, Bans, Badges, Plugin Takedowns, Roles, Audit
  // =========================================================================

  // GET /v1/staff/users/:username — inspect a user's PFP, badges, role, and ban status
  const staffUserMatch = path.match(/^\/v1\/staff\/users\/([^/]+)$/);
  if (request.method === 'GET' && staffUserMatch) {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    if (!getPermissionsForRole(caller.role).manageAnyPfp) {
      return jsonResponse({ error: 'Moderator or Owner permissions required.' }, 403);
    }
    const username = normalizeUsername(decodeURIComponent(staffUserMatch[1]));
    if (!username) return jsonResponse({ error: 'Invalid username.' }, 400);
    const [meta, manualBadges, roleRec, ban] = await Promise.all([
      env.AVATARS_KV.get<AvatarMeta>(metaKey(username), 'json'),
      env.AVATARS_KV.get<string[]>(badgesKey(username), 'json'),
      getRoleRecord(env, username),
      env.AVATARS_KV.get<AvatarBanRecord>(banKey(username), 'json'),
    ]);
    return jsonResponse({
      username,
      role: username === OWNER_USERNAME ? 'owner' : (roleRec?.role ?? 'user'),
      avatarUrl: meta?.hash ? avatarPublicUrl(url.origin, username, meta.hash) : null,
      badges: computeEffectiveBadges(username, manualBadges, roleRec),
      banned: Boolean(ban),
      banReason: ban?.reason,
      bannedAt: ban?.bannedAt,
    });
  }

  // PUT / DELETE /v1/staff/avatars/:username (and legacy /v1/admin/avatars/:username)
  const staffAvatarMatch = path.match(/^\/v1\/(?:staff|admin)\/avatars\/([^/]+)$/);
  if ((request.method === 'PUT' || request.method === 'DELETE') && staffAvatarMatch) {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Unauthorized request.' }, 401);
    if (!getPermissionsForRole(caller.role).manageAnyPfp) {
      return jsonResponse({ error: 'Moderator or Owner permissions required.' }, 403);
    }
    const username = normalizeUsername(decodeURIComponent(staffAvatarMatch[1]));
    if (!username) return jsonResponse({ error: 'Invalid username.' }, 400);
    const targetRole = await getUserRole(env, username);
    if (!canModerateTarget(caller.role, targetRole)) {
      return jsonResponse({ error: 'You cannot modify the profile picture of the Owner or another Moderator.' }, 403);
    }
    if (request.method === 'DELETE') {
      await deleteAvatarAssets(env, username);
      await appendAuditLog(env, {
        actor: caller.id,
        actorRole: caller.role,
        action: 'avatar:remove',
        target: username,
      });
      return jsonResponse({ ok: true, username, removed: true });
    }
    const bodyRes = await readBoundedArrayBuffer(request, MAX_AVATAR_BYTES);
    if (!bodyRes.ok) return jsonResponse({ error: bodyRes.error }, bodyRes.status);
    const stored = await storeAvatarBytes(env, url.origin, username, bodyRes.buffer);
    if (!stored.ok) return jsonResponse({ error: stored.error }, stored.status);
    await appendAuditLog(env, {
      actor: caller.id,
      actorRole: caller.role,
      action: 'avatar:set',
      target: username,
    });
    return jsonResponse({
      ok: true,
      username,
      url: stored.url,
      hash: stored.meta.hash,
      updatedAt: stored.meta.updatedAt,
    });
  }

  // GET / PUT / DELETE /v1/staff/bans/:username (and legacy /v1/admin/bans/:username)
  const staffBanMatch = path.match(/^\/v1\/(?:staff|admin)\/bans\/([^/]+)$/);
  if ((request.method === 'GET' || request.method === 'PUT' || request.method === 'DELETE') && staffBanMatch) {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Unauthorized request.' }, 401);
    if (!getPermissionsForRole(caller.role).banUsers) {
      return jsonResponse({ error: 'Moderator or Owner permissions required.' }, 403);
    }
    const username = normalizeUsername(decodeURIComponent(staffBanMatch[1]));
    if (!username) return jsonResponse({ error: 'Invalid username.' }, 400);
    if (request.method === 'GET') {
      const record = await env.AVATARS_KV.get<AvatarBanRecord>(banKey(username), 'json');
      return jsonResponse({ username, banned: Boolean(record), record: record ?? null });
    }
    if (username === OWNER_USERNAME) {
      return jsonResponse({ error: 'The Owner account cannot be banned.' }, 403);
    }
    const targetRole = await getUserRole(env, username);
    if (!canModerateTarget(caller.role, targetRole)) {
      return jsonResponse({ error: 'You cannot ban the Owner or another Moderator.' }, 403);
    }
    if (request.method === 'DELETE') {
      await env.AVATARS_KV.delete(banKey(username));
      await appendAuditLog(env, {
        actor: caller.id,
        actorRole: caller.role,
        action: 'user:unban',
        target: username,
      });
      return jsonResponse({ ok: true, username, banned: false });
    }
    let reason = 'Violated avatar guidelines.';
    try {
      const rawText = await request.text();
      if (rawText.trim()) {
        const body = JSON.parse(rawText) as { reason?: unknown };
        if (typeof body.reason === 'string' && body.reason.trim()) {
          reason = body.reason.trim().slice(0, 240);
        }
      }
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const record: AvatarBanRecord = {
      username,
      reason,
      bannedAt: new Date().toISOString(),
      bannedBy: caller.id,
    };
    await env.AVATARS_KV.put(banKey(username), JSON.stringify(record));
    await deleteAvatarAssets(env, username);
    await appendAuditLog(env, {
      actor: caller.id,
      actorRole: caller.role,
      action: 'user:ban',
      target: username,
      detail: reason,
    });
    return jsonResponse({ ok: true, username, banned: true, reason });
  }

  return null;
}
