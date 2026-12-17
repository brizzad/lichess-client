/** Caller identity: Lichess OAuth token verification and the maintainer admin secret. */

import { checkRateLimit } from './rateLimit.js';
import { getUserRole } from './roles.js';
import { OWNER_USERNAME, type Env, type StaffRole } from './types.js';

const USERNAME_RE = /^[a-z0-9][a-z0-9_-]{1,29}$/;

export function normalizeUsername(raw: string): string | null {
  const cleaned = raw.trim().replace(/^@/, '').toLowerCase();
  if (!USERNAME_RE.test(cleaned)) return null;
  return cleaned;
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

export async function verifyLichessToken(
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

export async function resolveCaller(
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
