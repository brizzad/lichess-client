/**
 * Outpost Staff Roles, Permissions, and In-App Reporting Types
 *
 * Zero-spoofing model:
 *  - Owner (`brizzad`) and assigned `moderator` / `helper` roles are always verified
 *    server-side against the caller's Lichess OAuth Bearer token via lichess.org/api/account.
 *  - Reports are strictly for Outpost items (profile pictures, themes, plugins, badges).
 *    Chess cheating and Lichess chat/fair-play reports belong on lichess.org/report.
 */

export const OWNER_USERNAME = 'brizzad';

export type StaffRole = 'owner' | 'moderator' | 'helper' | 'user';

export type ReportCategory = 'pfp' | 'theme' | 'plugin' | 'badge' | 'voice' | 'other';
export type ReportQueue = 'user' | 'helper';
export type ReportStatus = 'open' | 'resolved' | 'dismissed';

export const REPORT_CATEGORIES: ReadonlyArray<{
  id: ReportCategory;
  label: string;
  targetPlaceholder: string;
  description: string;
}> = [
  {
    id: 'pfp',
    label: 'Profile Picture (PFP)',
    targetPlaceholder: 'Lichess username (e.g. some_user)',
    description: 'Inappropriate, offensive, or NSFW Outpost profile picture.',
  },
  {
    id: 'theme',
    label: 'Theme Pack',
    targetPlaceholder: 'Theme name or ID',
    description: 'Broken, deceptive, or rule-breaking community theme pack.',
  },
  {
    id: 'plugin',
    label: 'Plugin',
    targetPlaceholder: 'Plugin ID (e.g. my-plugin)',
    description: 'Fair-play violation, malicious code, or broken community plugin.',
  },
  {
    id: 'badge',
    label: 'Custom Badge',
    targetPlaceholder: 'Lichess username',
    description: 'Badge abuse or impersonation issue.',
  },
  {
    id: 'voice',
    label: 'Voice Chat',
    targetPlaceholder: 'Lichess username',
    description: 'Harassment or abuse in Outpost voice chat. Mention the game link if you have it.',
  },
  {
    id: 'other',
    label: 'Other Outpost Issue',
    targetPlaceholder: 'Username, plugin ID, or topic',
    description: 'Any other Outpost-specific moderation issue.',
  },
];

export const REPORT_NO_CHEATING_NOTICE =
  'Do NOT report players for chess cheating, sandbagging, or Lichess chat abuse here — Lichess handles all fair-play and chess moderation directly at lichess.org/report. Only use this form for Outpost profile pictures (PFPs), themes, plugins, badges, or voice chat.';

export interface StaffPermissions {
  manageRoles: boolean;
  manageAnyPfp: boolean;
  banUsers: boolean;
  revokePlugins: boolean;
  unrevokePlugins: boolean;
  manageAllBadges: boolean;
  manageCommunityBadges: boolean;
  viewUserReports: boolean;
  viewHelperReports: boolean;
  submitHelperReports: boolean;
  toggleModTag: boolean;
  toggleHelperTag: boolean;
  viewAuditLog: boolean;
}

export interface StaffProfile {
  username: string;
  role: StaffRole;
  permissions: StaffPermissions;
  modBadgeVisible: boolean;
  helperBadgeVisible: boolean;
  badges: string[];
  discordPermsNote?: string;
}

export interface StaffMemberRecord {
  username: string;
  role: 'owner' | 'moderator' | 'helper';
  modBadgeVisible?: boolean;
  helperBadgeVisible?: boolean;
  assignedBy?: string;
  assignedAt?: string;
}

export interface ModerationReport {
  id: string;
  queue: ReportQueue;
  category: ReportCategory;
  target: string;
  reason: string;
  reporterUsername: string;
  reporterRole: StaffRole;
  status: ReportStatus;
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNote?: string;
}

export interface StaffAuditEntry {
  id: string;
  actor: string;
  actorRole: StaffRole;
  action: string;
  target: string;
  detail?: string;
  createdAt: string;
}

export interface StaffUserLookup {
  username: string;
  role: StaffRole;
  avatarUrl: string | null;
  badges: string[];
  banned: boolean;
  banReason?: string;
  bannedAt?: string;
}

export function getPermissionsForRole(role: StaffRole): StaffPermissions {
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
