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
 */

import { handleVoiceRoute } from './voice.js';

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

const ALLOWED_BADGES = new Set([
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

const MOD_ASSIGNABLE_BADGES = new Set([
  'CONTRIB',
  'YT',
  'TW',
  'CREATOR',
  'COACH',
  'SUPPORTER',
  'VIP',
]);

const FORBIDDEN_CHESS_TITLES = new Set([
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

const VALID_REPORT_CATEGORIES = new Set<ReportCategory>(['pfp', 'theme', 'plugin', 'badge', 'voice', 'other']);
const VALID_REPORT_STATUSES = new Set<ReportStatus>(['open', 'resolved', 'dismissed']);
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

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

const MAX_AVATAR_BYTES = 128 * 1024;
const MAX_BATCH_USERS = 40;
const MAX_REPORTS_STORED = 300;
const MAX_REPORTS_PAGE = 30;
const MAX_AUDIT_ENTRIES = 150;
const USERNAME_RE = /^[a-z0-9][a-z0-9_-]{1,29}$/;

// Isolate-level bounded TTL cache to slash Cloudflare KV read amplification on batch lookups
const USER_CACHE_TTL_MS = 60_000;
const MAX_USER_CACHE_ENTRIES = 2_000;

interface UserProfileRecord {
  meta?: AvatarMeta | null;
  manualBadges?: string[] | null;
  roleRec?: StaffRoleRecord | null;
}

const userProfileCache = new Map<string, { record: UserProfileRecord | null; expiresAt: number }>();

// Per-isolate sliding-window rate limiter (0 KV reads/writes)
const MAX_RATE_LIMIT_BUCKETS = 4_000;
const rateLimitBuckets = new Map<string, number[]>();

export function _resetWorkerCachesForTests(): void {
  userProfileCache.clear();
  rateLimitBuckets.clear();
  registryIdCache = null;
}

function getCachedUserProfile(username: string): { hit: true; record: UserProfileRecord | null } | { hit: false } {
  const entry = userProfileCache.get(username);
  if (!entry) return { hit: false };
  if (Date.now() > entry.expiresAt) {
    userProfileCache.delete(username);
    return { hit: false };
  }
  return { hit: true, record: entry.record };
}

function setCachedUserProfile(username: string, record: UserProfileRecord | null): void {
  if (userProfileCache.has(username)) {
    userProfileCache.delete(username);
  } else if (userProfileCache.size >= MAX_USER_CACHE_ENTRIES) {
    const oldest = userProfileCache.keys().next().value;
    if (oldest !== undefined) userProfileCache.delete(oldest);
  }
  userProfileCache.set(username, { record, expiresAt: Date.now() + USER_CACHE_TTL_MS });
}

function invalidateUserProfileCache(username: string): void {
  userProfileCache.delete(username);
}

function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = rateLimitBuckets.get(bucketKey) ?? [];
  const recent = existing.filter((ts) => ts > cutoff);
  if (recent.length >= maxRequests) {
    const oldestInWindow = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000));
    rateLimitBuckets.set(bucketKey, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  if (!rateLimitBuckets.has(bucketKey) && rateLimitBuckets.size >= MAX_RATE_LIMIT_BUCKETS) {
    const oldestKey = rateLimitBuckets.keys().next().value;
    if (oldestKey !== undefined) rateLimitBuckets.delete(oldestKey);
  }
  rateLimitBuckets.set(bucketKey, recent);
  return { allowed: true };
}

function getClientIp(request: Request): string {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function rateLimitedResponse(retryAfterSec: number, message: string): Response {
  return jsonResponse({ error: message }, 429, { 'Retry-After': String(retryAfterSec) });
}

function getEdgeCache(): Cache | null {
  try {
    const c = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
    return c ?? null;
  } catch {
    return null;
  }
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const ba = new Uint8Array(ha);
  const bb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0 && a.length === b.length;
}

async function isAuthorizedAdminSecret(authHeader: string | null, secret?: string): Promise<boolean> {
  if (!secret || secret.length < 16 || !authHeader || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const provided = authHeader.slice('Bearer '.length).trim();
  return constantTimeEqual(provided, secret);
}

async function readBoundedArrayBuffer(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; buffer: ArrayBuffer } | { ok: false; status: number; error: string }> {
  const cl = Number(request.headers.get('Content-Length') || 0);
  if (Number.isFinite(cl) && cl > maxBytes) {
    return { ok: false, status: 413, error: `Avatar exceeds ${Math.round(maxBytes / 1024)} KB limit.` };
  }
  if (!request.body) {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      return { ok: false, status: 413, error: `Avatar exceeds ${Math.round(maxBytes / 1024)} KB limit.` };
    }
    return { ok: true, buffer: buf };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        return { ok: false, status: 413, error: `Avatar exceeds ${Math.round(maxBytes / 1024)} KB limit.` };
      }
      chunks.push(value);
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, buffer: out.buffer };
}

export function normalizeUsername(raw: string): string | null {
  const cleaned = raw.trim().replace(/^@/, '').toLowerCase();
  if (!USERNAME_RE.test(cleaned)) return null;
  return cleaned;
}

export function detectSafeImageType(bytes: Uint8Array): 'image/webp' | 'image/png' | 'image/jpeg' | null {
  if (bytes.length < 12) return null;
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16);
}

async function verifyLichessToken(
  authHeader: string | null,
  lichessApiBase = 'https://lichess.org'
): Promise<{ id: string; username: string } | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length < 8) return null;

  const resp = await fetch(`${lichessApiBase.replace(/\/+$/, '')}/api/account`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(8_000),
  });
  if (!resp.ok) return null;
  const data = (await resp.json()) as { id?: string; username?: string };
  if (typeof data.id !== 'string' || typeof data.username !== 'string') return null;
  const id = normalizeUsername(data.id);
  if (!id) return null;
  return { id, username: data.username };
}

function userKey(username: string): string {
  return `user:${username}`;
}
function metaKey(username: string): string {
  return `meta:${username}`;
}
function blobKey(username: string): string {
  return `img:${username}`;
}
function badgesKey(username: string): string {
  return `badges:${username}`;
}
function banKey(username: string): string {
  return `ban:${username}`;
}
function roleKey(username: string): string {
  return `role:${username}`;
}
function reportKey(id: string): string {
  return `report:${id}`;
}

const REPORT_KEY_PREFIX = 'report:';
const STAFF_ROSTER_KEY = 'staff:roster';
const REPORTS_INDEX_KEY = 'reports:index';
const AUDIT_LOG_KEY = 'staff:audit';
const LIVE_REVOKED_KEY = 'plugins:revoked';

function avatarPublicUrl(origin: string, username: string, hash: string): string {
  return `${origin}/v1/avatars/${encodeURIComponent(username)}?v=${encodeURIComponent(hash)}`;
}

async function readUserProfile(env: Env, username: string, useCache = true): Promise<UserProfileRecord | null> {
  if (useCache) {
    const cached = getCachedUserProfile(username);
    if (cached.hit) return cached.record;
  }
  const unified = await env.AVATARS_KV.get<UserProfileRecord>(userKey(username), 'json');
  if (useCache) {
    setCachedUserProfile(username, unified ?? null);
  }
  return unified ?? null;
}

async function patchUserProfile(
  env: Env,
  username: string,
  patch: Partial<UserProfileRecord>
): Promise<UserProfileRecord | null> {
  const existing = (await env.AVATARS_KV.get<UserProfileRecord>(userKey(username), 'json')) ?? {};
  const next: UserProfileRecord = {
    ...existing,
    ...patch,
  };
  const hasMeta = Boolean(next.meta);
  const hasBadges = Array.isArray(next.manualBadges) && next.manualBadges.length > 0;
  const hasRole = Boolean(next.roleRec);
  if (!hasMeta && !hasBadges && !hasRole) {
    await env.AVATARS_KV.delete(userKey(username));
    invalidateUserProfileCache(username);
    return null;
  }
  const cleaned: UserProfileRecord = {
    ...(hasMeta ? { meta: next.meta } : {}),
    ...(hasBadges ? { manualBadges: next.manualBadges } : {}),
    ...(hasRole ? { roleRec: next.roleRec } : {}),
  };
  await env.AVATARS_KV.put(userKey(username), JSON.stringify(cleaned));
  setCachedUserProfile(username, cleaned);
  return cleaned;
}

async function deleteAvatarAssets(env: Env, username: string): Promise<void> {
  await Promise.all([
    env.AVATARS_KV.delete(metaKey(username)),
    env.AVATARS_KV.delete(blobKey(username)),
    patchUserProfile(env, username, { meta: null }),
    ...(env.AVATARS_R2 ? [env.AVATARS_R2.delete(blobKey(username))] : []),
  ]);
}

async function getRoleRecord(env: Env, username: string): Promise<StaffRoleRecord | null> {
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

async function getUserRole(env: Env, username: string): Promise<StaffRole> {
  if (username === OWNER_USERNAME) return 'owner';
  const rec = await getRoleRecord(env, username);
  return rec?.role ?? 'user';
}

function getPermissionsForRole(role: StaffRole) {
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

function computeEffectiveBadges(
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

function validateBadgeList(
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

async function resolveCaller(
  request: Request,
  env: Env
): Promise<{ id: string; username: string; role: StaffRole } | null> {
  const auth = request.headers.get('Authorization');
  if (await isAuthorizedAdminSecret(auth, env.ADMIN_SECRET)) {
    return { id: OWNER_USERNAME, username: OWNER_USERNAME, role: 'owner' };
  }
  const ip =
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  if (ip) {
    const authRl = checkRateLimit(`auth-ip:${ip}`, 60, 60_000);
    if (!authRl.allowed) return null;
  }
  const account = await verifyLichessToken(auth, env.LICHESS_API_BASE);
  if (!account) return null;
  const role = await getUserRole(env, account.id);
  return { id: account.id, username: account.username, role };
}

function canModerateTarget(actorRole: StaffRole, targetRole: StaffRole): boolean {
  if (actorRole === 'owner') return true;
  if (actorRole === 'moderator') {
    return targetRole === 'user' || targetRole === 'helper';
  }
  return false;
}

async function appendAuditLog(
  env: Env,
  entry: Omit<StaffAuditEntry, 'id' | 'createdAt'>
): Promise<void> {
  const existing = (await env.AVATARS_KV.get<StaffAuditEntry[]>(AUDIT_LOG_KEY, 'json')) ?? [];
  const next: StaffAuditEntry = {
    ...entry,
    id: `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  };
  const updated = [next, ...(Array.isArray(existing) ? existing : [])].slice(0, MAX_AUDIT_ENTRIES);
  await env.AVATARS_KV.put(AUDIT_LOG_KEY, JSON.stringify(updated));
}

async function storeAvatarBytes(
  env: Env,
  origin: string,
  username: string,
  buf: ArrayBuffer
): Promise<{ ok: true; meta: AvatarMeta; url: string } | { ok: false; status: number; error: string }> {
  if (buf.byteLength === 0) {
    return { ok: false, status: 400, error: 'Empty image payload.' };
  }
  if (buf.byteLength > MAX_AVATAR_BYTES) {
    return { ok: false, status: 413, error: `Avatar exceeds ${Math.round(MAX_AVATAR_BYTES / 1024)} KB limit.` };
  }
  const bytes = new Uint8Array(buf);
  const contentType = detectSafeImageType(bytes);
  if (!contentType) {
    return { ok: false, status: 415, error: 'Unsupported image format. Use PNG, JPEG, or WebP.' };
  }

  const hash = await sha256Hex(bytes);
  const updatedAt = new Date().toISOString();
  const storage: 'kv' | 'r2' = env.AVATARS_R2 ? 'r2' : 'kv';

  if (storage === 'r2' && env.AVATARS_R2) {
    await env.AVATARS_R2.put(blobKey(username), bytes, { httpMetadata: { contentType } });
  } else {
    await env.AVATARS_KV.put(blobKey(username), buf);
  }

  const meta: AvatarMeta = {
    username,
    contentType,
    hash,
    updatedAt,
    size: bytes.byteLength,
    storage,
  };
  await Promise.all([
    env.AVATARS_KV.put(metaKey(username), JSON.stringify(meta)),
    patchUserProfile(env, username, { meta }),
  ]);
  return { ok: true, meta, url: avatarPublicUrl(origin, username, hash) };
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

  // Public live plugin revocations list (merged by Desktop/Extension/Android clients with GitHub revoked.json)
  if (request.method === 'GET' && path === '/v1/plugins/revoked') {
    const list = (await env.AVATARS_KV.get<LivePluginRevocation[]>(LIVE_REVOKED_KEY, 'json')) ?? [];
    return jsonResponse(
      {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        revoked: Array.isArray(list) ? list : [],
      },
      200,
      { 'Cache-Control': 'public, max-age=60' }
    );
  }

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

  // =========================================================================
  // In-App Reporting System (User Reports & Helper Reports)
  // =========================================================================

  // POST /v1/reports — submit a report (PFPs, themes, plugins, badges — NOT chess cheating)
  if (request.method === 'POST' && path === '/v1/reports') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Sign in with Lichess to submit a report.' }, 401);
    if (caller.role === 'user') {
      const rl = checkRateLimit(`report:${caller.id}`, 5, 15 * 60_000);
      if (!rl.allowed) {
        return rateLimitedResponse(rl.retryAfterSec, 'Too many reports submitted recently. Please wait before submitting another.');
      }
    }
    let body: { category?: unknown; target?: unknown; reason?: unknown; queue?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const category = typeof body.category === 'string' ? (body.category.trim().toLowerCase() as ReportCategory) : 'other';
    if (!VALID_REPORT_CATEGORIES.has(category)) {
      return jsonResponse({ error: 'Invalid report category.' }, 400);
    }
    const target = typeof body.target === 'string' ? body.target.trim().slice(0, 120) : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';
    if (!target || reason.length < 5) {
      return jsonResponse({ error: 'Please provide a target and a brief reason (at least 5 characters).' }, 400);
    }
    const requestedQueue: ReportQueue = body.queue === 'helper' ? 'helper' : 'user';
    if (requestedQueue === 'helper' && !getPermissionsForRole(caller.role).submitHelperReports) {
      return jsonResponse({ error: 'Only Helpers, Moderators, and the Owner can post to Helper Reports.' }, 403);
    }

    // Reverse-timestamped ID ensures lexicographical KV.list() returns newest reports first
    const revTs = String(9_999_999_999_999 - Date.now()).padStart(13, '0');
    const report: ModerationReport = {
      id: `rep_${revTs}_${Math.random().toString(36).slice(2, 7)}`,
      queue: requestedQueue,
      category,
      target,
      reason,
      reporterUsername: caller.id,
      reporterRole: caller.role,
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    // Atomic single-key write (no read-modify-write race on a shared index)
    await env.AVATARS_KV.put(reportKey(report.id), JSON.stringify(report));
    return jsonResponse({ ok: true, report }, 201);
  }

  // GET /v1/reports — list reports (Owner/Mod see all; Helpers see Helper Reports queue)
  if (request.method === 'GET' && path === '/v1/reports') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    const perms = getPermissionsForRole(caller.role);
    if (!perms.viewUserReports && !perms.viewHelperReports) {
      return jsonResponse({ error: 'Staff permissions required to view reports.' }, 403);
    }
    const queueFilter = (url.searchParams.get('queue') || 'all').toLowerCase();
    const statusFilter = (url.searchParams.get('status') || 'all').toLowerCase();

    const perKeyReports: ModerationReport[] = [];
    if (typeof env.AVATARS_KV.list === 'function') {
      const listed = await env.AVATARS_KV.list({ prefix: REPORT_KEY_PREFIX, limit: MAX_REPORTS_PAGE });
      const fetched = await Promise.all(
        listed.keys.map((k) => env.AVATARS_KV.get<ModerationReport>(k.name, 'json'))
      );
      for (const r of fetched) {
        if (r && typeof r.id === 'string') perKeyReports.push(r);
      }
    }
    const legacy = (await env.AVATARS_KV.get<ModerationReport[]>(REPORTS_INDEX_KEY, 'json')) ?? [];
    const seenIds = new Set(perKeyReports.map((r) => r.id));
    const all: ModerationReport[] = [...perKeyReports];
    for (const r of Array.isArray(legacy) ? legacy : []) {
      if (r && typeof r.id === 'string' && !seenIds.has(r.id)) {
        seenIds.add(r.id);
        all.push(r);
      }
    }
    all.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    const filtered = all.slice(0, MAX_REPORTS_STORED).filter((r) => {
      if (!perms.viewUserReports && r.queue !== 'helper') return false;
      if (queueFilter === 'user' && r.queue !== 'user') return false;
      if (queueFilter === 'helper' && r.queue !== 'helper') return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      return true;
    });
    return jsonResponse({ reports: filtered });
  }

  // PATCH /v1/reports/:id — resolve / dismiss / reopen a report (Owner & Moderator)
  const reportPatchMatch = path.match(/^\/v1\/reports\/([^/]+)$/);
  if (request.method === 'PATCH' && reportPatchMatch) {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    if (!getPermissionsForRole(caller.role).viewUserReports) {
      return jsonResponse({ error: 'Moderator or Owner permissions required.' }, 403);
    }
    const reportId = decodeURIComponent(reportPatchMatch[1]);
    let body: { status?: unknown; resolutionNote?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const status = typeof body.status === 'string' ? (body.status.trim().toLowerCase() as ReportStatus) : 'resolved';
    if (!VALID_REPORT_STATUSES.has(status)) {
      return jsonResponse({ error: 'Status must be open, resolved, or dismissed.' }, 400);
    }
    const note = typeof body.resolutionNote === 'string' ? body.resolutionNote.trim().slice(0, 300) : undefined;

    const existingPerKey = await env.AVATARS_KV.get<ModerationReport>(reportKey(reportId), 'json');
    let updatedReport: ModerationReport | null = null;
    if (existingPerKey) {
      updatedReport = {
        ...existingPerKey,
        status,
        resolvedAt: status === 'open' ? undefined : new Date().toISOString(),
        resolvedBy: status === 'open' ? undefined : caller.id,
        ...(note ? { resolutionNote: note } : {}),
      };
      await env.AVATARS_KV.put(reportKey(reportId), JSON.stringify(updatedReport));
    } else {
      const all = (await env.AVATARS_KV.get<ModerationReport[]>(REPORTS_INDEX_KEY, 'json')) ?? [];
      const idx = all.findIndex((r) => r.id === reportId);
      if (idx < 0) return jsonResponse({ error: 'Report not found.' }, 404);
      updatedReport = {
        ...all[idx],
        status,
        resolvedAt: status === 'open' ? undefined : new Date().toISOString(),
        resolvedBy: status === 'open' ? undefined : caller.id,
        ...(note ? { resolutionNote: note } : {}),
      };
      all[idx] = updatedReport;
      await env.AVATARS_KV.put(REPORTS_INDEX_KEY, JSON.stringify(all));
    }
    await appendAuditLog(env, {
      actor: caller.id,
      actorRole: caller.role,
      action: `report:${status}`,
      target: `${updatedReport.category}:${updatedReport.target}`,
      detail: note || updatedReport.id,
    });
    return jsonResponse({ ok: true, report: updatedReport });
  }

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

  // POST /v1/staff/plugins/revoke — immediately take down any plugin for all clients (Owner & Moderator)
  if (request.method === 'POST' && path === '/v1/staff/plugins/revoke') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Unauthorized request.' }, 401);
    if (!getPermissionsForRole(caller.role).revokePlugins) {
      return jsonResponse({ error: 'Moderator or Owner permissions required.' }, 403);
    }
    let body: { id?: unknown; versions?: unknown; reason?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const pluginId = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
    if (!PLUGIN_ID_RE.test(pluginId) || pluginId === 'game-review') {
      return jsonResponse({ error: 'Invalid plugin ID (cannot revoke built-in game-review).' }, 400);
    }
    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 280)
        : 'Removed by Outpost staff.';
    const versions = Array.isArray(body.versions)
      ? body.versions.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : ['*'];

    const existing = (await env.AVATARS_KV.get<LivePluginRevocation[]>(LIVE_REVOKED_KEY, 'json')) ?? [];
    const filtered = (Array.isArray(existing) ? existing : []).filter((r) => r.id !== pluginId);
    const entry: LivePluginRevocation = {
      id: pluginId,
      versions: versions.length > 0 ? versions : ['*'],
      caseId: `staff-${Date.now().toString(36)}`,
      reason,
      revokedAt: new Date().toISOString(),
      by: `${caller.role}:${caller.id}`,
    };
    const next = [entry, ...filtered];
    await env.AVATARS_KV.put(LIVE_REVOKED_KEY, JSON.stringify(next));
    await appendAuditLog(env, {
      actor: caller.id,
      actorRole: caller.role,
      action: 'plugin:revoke',
      target: pluginId,
      detail: reason,
    });
    return jsonResponse({ ok: true, revocation: entry, revoked: next });
  }

  // DELETE /v1/staff/plugins/revoke/:pluginId — lift a live plugin takedown (Owner ONLY)
  const unrevokeMatch = path.match(/^\/v1\/staff\/plugins\/revoke\/([^/]+)$/);
  if (request.method === 'DELETE' && unrevokeMatch) {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Unauthorized request.' }, 401);
    if (!getPermissionsForRole(caller.role).unrevokePlugins) {
      return jsonResponse({ error: 'Owner permissions required to lift a plugin takedown.' }, 403);
    }
    const pluginId = decodeURIComponent(unrevokeMatch[1]).trim().toLowerCase();
    const existing = (await env.AVATARS_KV.get<LivePluginRevocation[]>(LIVE_REVOKED_KEY, 'json')) ?? [];
    const next = (Array.isArray(existing) ? existing : []).filter((r) => r.id !== pluginId);
    await env.AVATARS_KV.put(LIVE_REVOKED_KEY, JSON.stringify(next));
    await appendAuditLog(env, {
      actor: caller.id,
      actorRole: caller.role,
      action: 'plugin:unrevoke',
      target: pluginId,
    });
    return jsonResponse({ ok: true, id: pluginId, revoked: next });
  }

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

  const community = await handleCommunityRoute(request, env, path);
  if (community) return community;

  const voice = await handleVoiceRoute(request, env, path, {
    jsonResponse,
    checkRateLimit,
    getClientIp,
    isBanned: async (e, userId) => Boolean(await e.AVATARS_KV.get(banKey(userId))),
  });
  if (voice) return voice;

  return jsonResponse({ error: 'Not Found' }, 404);
}

/* ------------------------------------------------------------------ */
/* Plugin downloads and likes                                          */
/* ------------------------------------------------------------------ */

const DEFAULT_PLUGIN_REGISTRY_URL =
  'https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/registry.json';
const PLUGIN_STATS_KEY = 'plugin-stats:v1';
const REGISTRY_CACHE_TTL_MS = 5 * 60_000;
const MAX_LIKES_PER_USER = 1_000;
const INSTALL_ID_RE = /^[a-f0-9]{32}$/;

interface PluginStatsRecord {
  downloads: number;
  likes: number;
}

let registryIdCache: { ids: Set<string>; expiresAt: number } | null = null;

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

async function readPluginStats(env: Env): Promise<Record<string, PluginStatsRecord>> {
  const raw = await env.AVATARS_KV.get<Record<string, PluginStatsRecord>>(PLUGIN_STATS_KEY, 'json');
  return raw && typeof raw === 'object' ? raw : {};
}

/**
 * Read-modify-write of the shared totals. KV has no atomic increment, so two updates in the same
 * instant can lose one count; the per-user and per-device keys stay exact and can rebuild totals.
 */
async function bumpPluginStat(env: Env, id: string, field: keyof PluginStatsRecord, delta: number): Promise<PluginStatsRecord> {
  const all = await readPluginStats(env);
  const current = all[id] ?? { downloads: 0, likes: 0 };
  const next = { ...current, [field]: Math.max(0, (current[field] ?? 0) + delta) };
  all[id] = next;
  await env.AVATARS_KV.put(PLUGIN_STATS_KEY, JSON.stringify(all));
  return next;
}

function likesKey(userId: string): string {
  return `plugin-likes:${userId}`;
}

async function readUserLikes(env: Env, userId: string): Promise<string[]> {
  const raw = await env.AVATARS_KV.get<string[]>(likesKey(userId), 'json');
  return Array.isArray(raw) ? raw.filter((id) => typeof id === 'string' && PLUGIN_ID_RE.test(id)) : [];
}

async function handleCommunityRoute(request: Request, env: Env, path: string): Promise<Response | null> {
  // Public totals for the whole directory: GET /v1/plugins/stats
  if (request.method === 'GET' && path === '/v1/plugins/stats') {
    return jsonResponse({ stats: await readPluginStats(env) }, 200, { 'Cache-Control': 'public, max-age=60' });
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
    const deviceKey = `plugin-dl:${id}:${await sha256Hex(new TextEncoder().encode(installId))}`;
    if (await env.AVATARS_KV.get(deviceKey)) return jsonResponse({ ok: true, counted: false });
    await env.AVATARS_KV.put(deviceKey, '1');
    const stats = await bumpPluginStat(env, id, 'downloads', 1);
    return jsonResponse({ ok: true, counted: true, stats });
  }

  // The caller's likes: GET /v1/plugins/likes/me
  if (request.method === 'GET' && path === '/v1/plugins/likes/me') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    return jsonResponse({ liked: await readUserLikes(env, caller.id) });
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
    const liked = await readUserLikes(env, caller.id);
    const has = liked.includes(id);
    if (request.method === 'PUT') {
      if (has) return jsonResponse({ ok: true, liked: true, changed: false });
      const ids = await getRegistryPluginIds(env);
      if (!ids) return jsonResponse({ error: 'Plugin directory unavailable. Try again later.' }, 503);
      if (!ids.has(id)) return jsonResponse({ error: 'Not a directory plugin.' }, 404);
      if (liked.length >= MAX_LIKES_PER_USER) return jsonResponse({ error: 'Like limit reached.' }, 400);
      await env.AVATARS_KV.put(likesKey(caller.id), JSON.stringify([...liked, id]));
      const stats = await bumpPluginStat(env, id, 'likes', 1);
      return jsonResponse({ ok: true, liked: true, changed: true, stats });
    }
    if (!has) return jsonResponse({ ok: true, liked: false, changed: false });
    await env.AVATARS_KV.put(likesKey(caller.id), JSON.stringify(liked.filter((x) => x !== id)));
    const stats = await bumpPluginStat(env, id, 'likes', -1);
    return jsonResponse({ ok: true, liked: false, changed: true, stats });
  }

  return null;
}

export default {
  fetch: handleRequest,
};
