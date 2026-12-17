/** Worker bindings and the shared record types stored in KV. */

export interface Env {
  AVATARS_KV: KVNamespace;
  AVATARS_R2?: R2Bucket;
  LICHESS_API_BASE?: string;
  /** Optional maintainer CLI secret for headless admin requests */
  ADMIN_SECRET?: string;
  /** Plugin directory used to check that likes and downloads name a real plugin. */
  PLUGIN_REGISTRY_URL?: string;
  /** Voice chat rooms, one per game (Durable Object). */
  VOICE_ROOMS?: DurableObjectNamespace;
  /** Plugin download and like counters (one Durable Object, so updates are never lost). */
  PLUGIN_STATS?: DurableObjectNamespace;
  /** Signs voice chat join tickets. Set with `wrangler secret put VOICE_TICKET_SECRET`. */
  VOICE_TICKET_SECRET?: string;
  /** Cloudflare Realtime TURN key, so voice audio is relayed and players' IPs stay hidden. */
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
}

export const OWNER_USERNAME = 'brizzad';
export type StaffRole = 'owner' | 'moderator' | 'helper' | 'user';
export type ReportCategory = 'pfp' | 'theme' | 'plugin' | 'badge' | 'voice' | 'other';
export type ReportQueue = 'user' | 'helper';
export type ReportStatus = 'open' | 'resolved' | 'dismissed';

export interface AvatarMeta {
  username: string;
  contentType: 'image/webp' | 'image/png' | 'image/jpeg';
  hash: string;
  updatedAt: string;
  size: number;
  storage: 'kv' | 'r2';
}

export interface AvatarBanRecord {
  username: string;
  reason: string;
  bannedAt: string;
  bannedBy?: string;
}

export interface StaffRoleRecord {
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

export interface LivePluginRevocation {
  id: string;
  versions?: string[];
  fileHashes?: Record<string, string>;
  caseId: string;
  reason: string;
  revokedAt: string;
  by: string;
}
