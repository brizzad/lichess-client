/** Unified per-user KV record (avatar meta, manual badges, role) with an isolate-level cache. */

import { userKey } from './keys.js';
import type { AvatarMeta, Env, StaffRoleRecord } from './types.js';

// Isolate-level bounded TTL cache to slash Cloudflare KV read amplification on batch lookups
const USER_CACHE_TTL_MS = 60_000;
const MAX_USER_CACHE_ENTRIES = 2_000;

export interface UserProfileRecord {
  meta?: AvatarMeta | null;
  manualBadges?: string[] | null;
  roleRec?: StaffRoleRecord | null;
}

const userProfileCache = new Map<string, { record: UserProfileRecord | null; expiresAt: number }>();

export function resetUserProfileCache(): void {
  userProfileCache.clear();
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

export async function readUserProfile(env: Env, username: string, useCache = true): Promise<UserProfileRecord | null> {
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

export async function patchUserProfile(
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
