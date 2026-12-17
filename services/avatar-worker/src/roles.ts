/** Staff role lookup, permission matrix and moderation hierarchy. */

import { roleKey } from './keys.js';
import { readUserProfile } from './profiles.js';
import { OWNER_USERNAME, type Env, type StaffRole, type StaffRoleRecord } from './types.js';

export async function getRoleRecord(env: Env, username: string): Promise<StaffRoleRecord | null> {
  // Bypass isolate cache for authorization checks so role revocations apply immediately.
  const profile = await readUserProfile(env, username, false);
  const rec = profile?.roleRec ?? (await env.AVATARS_KV.get<StaffRoleRecord>(roleKey(username), 'json'));
  if (username === OWNER_USERNAME) {
    return {
      username: OWNER_USERNAME,
      role: 'owner',
      modBadgeVisible: rec?.modBadgeVisible ?? false,
      helperBadgeVisible: rec?.helperBadgeVisible ?? false,
      assignedBy: 'system',
    };
  }
  if (!rec || (rec.role !== 'moderator' && rec.role !== 'helper')) return null;
  return rec;
}

export async function getUserRole(env: Env, username: string): Promise<StaffRole> {
  if (username === OWNER_USERNAME) return 'owner';
  const rec = await getRoleRecord(env, username);
  return rec?.role ?? 'user';
}

export function getPermissionsForRole(role: StaffRole) {
  switch (role) {
    case 'owner':
      return {
        manageRoles: true,
        manageAnyPfp: true,
        banUsers: true,
        revokePlugins: true,
        unrevokePlugins: true,
        manageAllBadges: true,
        manageCommunityBadges: true,
        viewUserReports: true,
        viewHelperReports: true,
        submitHelperReports: true,
        toggleModTag: true,
        toggleHelperTag: true,
        viewAuditLog: true,
      };
    case 'moderator':
      return {
        manageRoles: false,
        manageAnyPfp: true,
        banUsers: true,
        revokePlugins: true,
        unrevokePlugins: false,
        manageAllBadges: false,
        manageCommunityBadges: true,
        viewUserReports: true,
        viewHelperReports: true,
        submitHelperReports: true,
        toggleModTag: true,
        toggleHelperTag: false,
        viewAuditLog: true,
      };
    case 'helper':
      return {
        manageRoles: false,
        manageAnyPfp: false,
        banUsers: false,
        revokePlugins: false,
        unrevokePlugins: false,
        manageAllBadges: false,
        manageCommunityBadges: false,
        viewUserReports: false,
        viewHelperReports: true,
        submitHelperReports: true,
        toggleModTag: false,
        toggleHelperTag: true,
        viewAuditLog: false,
      };
    default:
      return {
        manageRoles: false,
        manageAnyPfp: false,
        banUsers: false,
        revokePlugins: false,
        unrevokePlugins: false,
        manageAllBadges: false,
        manageCommunityBadges: false,
        viewUserReports: false,
        viewHelperReports: false,
        submitHelperReports: false,
        toggleModTag: false,
        toggleHelperTag: false,
        viewAuditLog: false,
      };
  }
}

export function canModerateTarget(actorRole: StaffRole, targetRole: StaffRole): boolean {
  if (actorRole === 'owner') return true;
  if (actorRole === 'moderator') {
    return targetRole === 'user' || targetRole === 'helper';
  }
  return false;
}
