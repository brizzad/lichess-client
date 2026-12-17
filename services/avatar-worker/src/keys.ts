/** KV / R2 key builders and fixed KV keys. */

export function userKey(username: string): string {
  return `user:${username}`;
}
export function metaKey(username: string): string {
  return `meta:${username}`;
}
export function blobKey(username: string): string {
  return `img:${username}`;
}
export function badgesKey(username: string): string {
  return `badges:${username}`;
}
export function banKey(username: string): string {
  return `ban:${username}`;
}
export function roleKey(username: string): string {
  return `role:${username}`;
}
export function reportKey(id: string): string {
  return `report:${id}`;
}

export const REPORT_KEY_PREFIX = 'report:';
export const STAFF_ROSTER_KEY = 'staff:roster';
export const REPORTS_INDEX_KEY = 'reports:index';
export const AUDIT_LOG_KEY = 'staff:audit';
export const LIVE_REVOKED_KEY = 'plugins:revoked';
