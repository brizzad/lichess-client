/** Badge rules (effective badges, validation) and the badge routes. */

import { appendAuditLog } from './audit.js';
import { jsonResponse } from './http.js';
import { badgesKey } from './keys.js';
import { normalizeUsername, resolveCaller } from './lichessAuth.js';
import { patchUserProfile, readUserProfile } from './profiles.js';
import { canModerateTarget, getPermissionsForRole, getUserRole } from './roles.js';
import { OWNER_USERNAME, type Env, type StaffRoleRecord } from './types.js';

export const ALLOWED_BADGES = new Set([
  'DEV',
  'MOD',
  'HELPER',
  'CONTRIB',
  'YT',
  'TW',
  'CREATOR',
  'COACH',
  'SUPPORTER',
  'VIP',
]);

export const MOD_ASSIGNABLE_BADGES = new Set([
  'CONTRIB',
  'YT',
  'TW',
  'CREATOR',
  'COACH',
  'SUPPORTER',
  'VIP',
]);

export const FORBIDDEN_CHESS_TITLES = new Set([
  'GM',
  'IM',
  'FM',
  'CM',
  'NM',
  'WGM',
  'WIM',
  'WFM',
  'WCM',
  'WNM',
  'LM',
  'BOT',
]);

export function computeEffectiveBadges(
  username: string,
  manualBadges: string[] | null,
  roleRec: StaffRoleRecord | null
): string[] {
  const out: string[] = [];
  const add = (b: string) => {
    if (ALLOWED_BADGES.has(b) && !FORBIDDEN_CHESS_TITLES.has(b) && !out.includes(b)) {
      out.push(b);
    }
  };

  if (username === OWNER_USERNAME) {
    add('DEV');
    if (roleRec?.modBadgeVisible) add('MOD');
    if (roleRec?.helperBadgeVisible) add('HELPER');
  } else if (roleRec?.role === 'moderator') {
    if (roleRec.modBadgeVisible !== false) add('MOD');
  } else if (roleRec?.role === 'helper') {
    if (roleRec.helperBadgeVisible !== false) add('HELPER');
  }

  if (Array.isArray(manualBadges)) {
    for (const b of manualBadges) {
      if (typeof b !== 'string') continue;
      // Don't let stale manual MOD/HELPER override a mod/helper's explicit toggle-off
      if (b === 'MOD' && roleRec?.role === 'moderator' && roleRec.modBadgeVisible === false) continue;
      if (b === 'HELPER' && roleRec?.role === 'helper' && roleRec.helperBadgeVisible === false) continue;
      add(b);
    }
  }
  return out;
}

export function validateBadgeList(
  raw: unknown,
  allowedSet: Set<string> = ALLOWED_BADGES
): { ok: true; badges: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Expected "badges" to be an array of badge IDs.' };
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      return { ok: false, error: 'Each badge must be a string.' };
    }
    const id = item.trim().toUpperCase();
    if (FORBIDDEN_CHESS_TITLES.has(id)) {
      return {
        ok: false,
        error: `Title "${id}" is an official chess title managed by Lichess and cannot be granted as a custom badge.`,
      };
    }
    if (!allowedSet.has(id)) {
      return {
        ok: false,
        error: `Badge "${id}" is not permitted for your role. Allowed: ${Array.from(allowedSet).join(', ')}.`,
      };
    }
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return { ok: true, badges: out };
}

/** GET /v1/badges/:username */
export async function handleSingleBadgesRoute(request: Request, env: Env, path: string): Promise<Response | null> {
  // Get single user's custom badges: GET /v1/badges/:username
  const singleBadgesMatch = path.match(/^\/v1\/badges\/([^/]+)$/);
  if (request.method === 'GET' && singleBadgesMatch) {
    const username = normalizeUsername(decodeURIComponent(singleBadgesMatch[1]));
    if (!username) return jsonResponse({ error: 'Invalid username.' }, 400);
    const profile = await readUserProfile(env, username, true);
    const roleRec =
      username === OWNER_USERNAME
        ? {
            username: OWNER_USERNAME,
            role: 'owner' as const,
            modBadgeVisible: profile?.roleRec?.modBadgeVisible ?? false,
            helperBadgeVisible: profile?.roleRec?.helperBadgeVisible ?? false,
            assignedBy: 'system',
          }
        : profile?.roleRec ?? null;
    const clean = computeEffectiveBadges(username, profile?.manualBadges ?? null, roleRec);
    return jsonResponse({ username, badges: clean }, 200, { 'Cache-Control': 'public, max-age=60' });
  }
  return null;
}

/** PUT / DELETE /v1/staff/badges/:username */
export async function handleStaffBadgesRoute(request: Request, env: Env, path: string): Promise<Response | null> {
  // PUT / DELETE /v1/staff/badges/:username (and legacy /v1/admin/badges/:username)
  const staffBadgesMatch = path.match(/^\/v1\/(?:staff|admin)\/badges\/([^/]+)$/);
  if ((request.method === 'PUT' || request.method === 'DELETE') && staffBadgesMatch) {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Unauthorized request.' }, 401);
    const perms = getPermissionsForRole(caller.role);
    if (!perms.manageAllBadges && !perms.manageCommunityBadges) {
      return jsonResponse({ error: 'Moderator or Owner permissions required.' }, 403);
    }
    const username = normalizeUsername(decodeURIComponent(staffBadgesMatch[1]));
    if (!username) return jsonResponse({ error: 'Invalid username.' }, 400);
    const targetRole = await getUserRole(env, username);
    if (!canModerateTarget(caller.role, targetRole)) {
      return jsonResponse({ error: 'You cannot edit badges for the Owner or another Moderator.' }, 403);
    }
    const existingProfile = await readUserProfile(env, username, false);
    const existingManual = Array.isArray(existingProfile?.manualBadges)
      ? existingProfile.manualBadges
      : ((await env.AVATARS_KV.get<string[]>(badgesKey(username), 'json')) ?? []);
    const preservedOwnerBadges = perms.manageAllBadges
      ? []
      : existingManual.filter((b) => !MOD_ASSIGNABLE_BADGES.has(b));

    if (request.method === 'DELETE') {
      if (preservedOwnerBadges.length > 0) {
        await Promise.all([
          env.AVATARS_KV.put(badgesKey(username), JSON.stringify(preservedOwnerBadges)),
          patchUserProfile(env, username, { manualBadges: preservedOwnerBadges }),
        ]);
      } else {
        await Promise.all([
          env.AVATARS_KV.delete(badgesKey(username)),
          patchUserProfile(env, username, { manualBadges: null }),
        ]);
      }
      await appendAuditLog(env, {
        actor: caller.id,
        actorRole: caller.role,
        action: 'badges:clear',
        target: username,
      });
      return jsonResponse({ ok: true, username, badges: preservedOwnerBadges });
    }
    let body: { badges?: unknown };
    try {
      body = (await request.json()) as { badges?: unknown };
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const allowedSet = perms.manageAllBadges ? ALLOWED_BADGES : MOD_ASSIGNABLE_BADGES;
    const validated = validateBadgeList(body.badges, allowedSet);
    if (!validated.ok) return jsonResponse({ error: validated.error }, 400);
    const mergedBadges = Array.from(new Set([...preservedOwnerBadges, ...validated.badges]));
    if (mergedBadges.length === 0) {
      await Promise.all([
        env.AVATARS_KV.delete(badgesKey(username)),
        patchUserProfile(env, username, { manualBadges: null }),
      ]);
    } else {
      await Promise.all([
        env.AVATARS_KV.put(badgesKey(username), JSON.stringify(mergedBadges)),
        patchUserProfile(env, username, { manualBadges: mergedBadges }),
      ]);
    }
    await appendAuditLog(env, {
      actor: caller.id,
      actorRole: caller.role,
      action: 'badges:set',
      target: username,
      detail: mergedBadges.join(', ') || '(none)',
    });
    return jsonResponse({ ok: true, username, badges: mergedBadges });
  }
  return null;
}
