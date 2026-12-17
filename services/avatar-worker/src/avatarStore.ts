/** Avatar image validation and storage (KV, or R2 when bound). */

import { blobKey, metaKey } from './keys.js';
import { patchUserProfile } from './profiles.js';
import type { AvatarMeta, Env } from './types.js';

export const MAX_AVATAR_BYTES = 128 * 1024;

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

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16);
}

export function avatarPublicUrl(origin: string, username: string, hash: string): string {
  return `${origin}/v1/avatars/${encodeURIComponent(username)}?v=${encodeURIComponent(hash)}`;
}

export async function deleteAvatarAssets(env: Env, username: string): Promise<void> {
  await Promise.all([
    env.AVATARS_KV.delete(metaKey(username)),
    env.AVATARS_KV.delete(blobKey(username)),
    patchUserProfile(env, username, { meta: null }),
    ...(env.AVATARS_R2 ? [env.AVATARS_R2.delete(blobKey(username))] : []),
  ]);
}

export async function storeAvatarBytes(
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
