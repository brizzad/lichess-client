/** Staff identity, tag toggles, role assignment and the audit log view. */

import { computeEffectiveBadges } from './badges.js';
import { jsonResponse } from './http.js';
import { badgesKey, roleKey, STAFF_ROSTER_KEY, AUDIT_LOG_KEY } from './keys.js';
import { normalizeUsername, resolveCaller } from './lichessAuth.js';
import { patchUserProfile, readUserProfile } from './profiles.js';
import { getPermissionsForRole, getRoleRecord } from './roles.js';
import { appendAuditLog } from './audit.js';
import { OWNER_USERNAME, type Env, type StaffAuditEntry, type StaffRoleRecord } from './types.js';

/** GET /v1/staff/me, PUT /v1/staff/tag */
export async function handleStaffSelfRoutes(request: Request, env: Env, path: string): Promise<Response | null> {
  // =========================================================================
  // Staff Identity & Tag Toggle
  // =========================================================================

  // GET /v1/staff/me — returns caller's verified role, permissions, and tag visibility
  if (request.method === 'GET' && path === '/v1/staff/me') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    const [roleRec, manualBadges] = await Promise.all([
      getRoleRecord(env, caller.id),
      env.AVATARS_KV.get<string[]>(badgesKey(caller.id), 'json'),
    ]);
    const modBadgeVisible =
      caller.role === 'owner'
        ? Boolean(roleRec?.modBadgeVisible)
        : caller.role === 'moderator'
          ? roleRec?.modBadgeVisible !== false
          : false;
    const helperBadgeVisible =
      caller.role === 'owner'
        ? Boolean(roleRec?.helperBadgeVisible)
        : caller.role === 'helper'
          ? roleRec?.helperBadgeVisible !== false
          : false;
    return jsonResponse({
      username: caller.id,
      role: caller.role,
      permissions: getPermissionsForRole(caller.role),
      modBadgeVisible,
      helperBadgeVisible,
      badges: computeEffectiveBadges(caller.id, manualBadges, roleRec),
      ...(caller.role === 'helper'
        ? {
            discordPermsNote:
              'As an Outpost Helper, you can escalate issues directly to staff via Helper Reports and hold special Helper permissions in the Outpost Discord server.',
          }
        : {}),
    });
  }

  // PUT /v1/staff/tag — toggle MOD or HELPER badge visibility for yourself
  if (request.method === 'PUT' && path === '/v1/staff/tag') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    const perms = getPermissionsForRole(caller.role);
    let body: { tag?: unknown; visible?: unknown };
    try {
      body = (await request.json()) as { tag?: unknown; visible?: unknown };
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const tag = typeof body.tag === 'string' ? body.tag.trim().toUpperCase() : '';
    if (typeof body.visible !== 'boolean') {
      return jsonResponse({ error: 'Expected boolean "visible".' }, 400);
    }
    if (tag === 'MOD' && !perms.toggleModTag) {
      return jsonResponse({ error: 'Your role cannot toggle the MOD tag.' }, 403);
    }
    if (tag === 'HELPER' && !perms.toggleHelperTag) {
      return jsonResponse({ error: 'Your role cannot toggle the HELPER tag.' }, 403);
    }
    if (tag !== 'MOD' && tag !== 'HELPER') {
      return jsonResponse({ error: 'Tag must be "MOD" or "HELPER".' }, 400);
    }
    const existing = (await getRoleRecord(env, caller.id)) ?? {
      username: caller.id,
      role: caller.role as 'owner' | 'moderator' | 'helper',
    };
    const updated: StaffRoleRecord = {
      ...existing,
      ...(tag === 'MOD' ? { modBadgeVisible: body.visible } : { helperBadgeVisible: body.visible }),
    };
    await Promise.all([
      env.AVATARS_KV.put(roleKey(caller.id), JSON.stringify(updated)),
      patchUserProfile(env, caller.id, { roleRec: updated }),
    ]);
    const profile = await readUserProfile(env, caller.id, true);
    const manualBadges = profile?.manualBadges ?? null;
    return jsonResponse({
      ok: true,
      tag,
      visible: body.visible,
      badges: computeEffectiveBadges(caller.id, manualBadges, updated),
    });
  }

  return null;
}

/** GET /v1/staff/roles, PUT /v1/staff/roles/:username, GET /v1/staff/audit */
export async function handleStaffRoleRoutes(request: Request, env: Env, path: string): Promise<Response | null> {
  // GET /v1/staff/roles — list staff roster (Owner & Moderator)
  if (request.method === 'GET' && path === '/v1/staff/roles') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Unauthorized request.' }, 401);
    if (!getPermissionsForRole(caller.role).viewUserReports) {
      return jsonResponse({ error: 'Moderator or Owner permissions required.' }, 403);
    }
    const roster = (await env.AVATARS_KV.get<StaffRoleRecord[]>(STAFF_ROSTER_KEY, 'json')) ?? [];
    const ownerRec = (await getRoleRecord(env, OWNER_USERNAME))!;
    const members = [ownerRec, ...(Array.isArray(roster) ? roster.filter((r) => r.username !== OWNER_USERNAME) : [])];
    return jsonResponse({ members });
  }

  // PUT /v1/staff/roles/:username — assign/remove moderator or helper role (Owner ONLY)
  const staffRoleMatch = path.match(/^\/v1\/staff\/roles\/([^/]+)$/);
  if (request.method === 'PUT' && staffRoleMatch) {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Unauthorized request.' }, 401);
    if (!getPermissionsForRole(caller.role).manageRoles) {
      return jsonResponse({ error: 'Owner permissions required to assign or remove staff roles.' }, 403);
    }
    const username = normalizeUsername(decodeURIComponent(staffRoleMatch[1]));
    if (!username) return jsonResponse({ error: 'Invalid username.' }, 400);
    if (username === OWNER_USERNAME) {
      return jsonResponse({ error: 'Owner role cannot be modified.' }, 400);
    }
    let body: { role?: unknown };
    try {
      body = (await request.json()) as { role?: unknown };
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const nextRole = typeof body.role === 'string' ? body.role.trim().toLowerCase() : '';
    if (nextRole !== 'moderator' && nextRole !== 'helper' && nextRole !== 'user') {
      return jsonResponse({ error: 'Role must be "moderator", "helper", or "user".' }, 400);
    }

    const roster = (await env.AVATARS_KV.get<StaffRoleRecord[]>(STAFF_ROSTER_KEY, 'json')) ?? [];
    const filteredRoster = (Array.isArray(roster) ? roster : []).filter((r) => r.username !== username);

    if (nextRole === 'user') {
      await Promise.all([
        env.AVATARS_KV.delete(roleKey(username)),
        patchUserProfile(env, username, { roleRec: null }),
        env.AVATARS_KV.put(STAFF_ROSTER_KEY, JSON.stringify(filteredRoster)),
      ]);
    } else {
      const rec: StaffRoleRecord = {
        username,
        role: nextRole,
        modBadgeVisible: nextRole === 'moderator',
        helperBadgeVisible: nextRole === 'helper',
        assignedBy: caller.id,
        assignedAt: new Date().toISOString(),
      };
      await Promise.all([
        env.AVATARS_KV.put(roleKey(username), JSON.stringify(rec)),
        patchUserProfile(env, username, { roleRec: rec }),
        env.AVATARS_KV.put(STAFF_ROSTER_KEY, JSON.stringify([...filteredRoster, rec])),
      ]);
    }

    await appendAuditLog(env, {
      actor: caller.id,
      actorRole: caller.role,
      action: 'role:set',
      target: username,
      detail: nextRole,
    });
    return jsonResponse({ ok: true, username, role: nextRole });
  }

  // GET /v1/staff/audit — view recent staff audit log (Owner & Moderator)
  if (request.method === 'GET' && path === '/v1/staff/audit') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Unauthorized request.' }, 401);
    if (!getPermissionsForRole(caller.role).viewAuditLog) {
      return jsonResponse({ error: 'Moderator or Owner permissions required.' }, 403);
    }
    const entries = (await env.AVATARS_KV.get<StaffAuditEntry[]>(AUDIT_LOG_KEY, 'json')) ?? [];
    return jsonResponse({ entries: Array.isArray(entries) ? entries : [] });
  }

  return null;
}
