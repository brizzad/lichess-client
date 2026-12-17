/** Staff audit log (newest first, bounded). */

import { AUDIT_LOG_KEY } from './keys.js';
import type { Env, StaffAuditEntry } from './types.js';

const MAX_AUDIT_ENTRIES = 150;

export async function appendAuditLog(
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
