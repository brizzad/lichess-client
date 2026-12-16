/**
 * Outpost voice chat: eligibility checks, join tickets, relay credentials and the per-game room.
 *
 * Safety model (see VOICE_CHAT.md at the repo root):
 *  - Off by default. A player only joins a room when their settings allow requests.
 *  - Only the two players of a game can join its room: the ticket is issued after Lichess's own
 *    game export confirms the signed-in account is one of them and the opponent is a real account.
 *  - Nothing connects until one player asks and the other accepts (rules in voiceRoom.ts).
 *  - Lichess kid-mode accounts, new accounts, accounts with few rated games, accounts Lichess
 *    marked for ToS violations and accounts Outpost banned are refused.
 *  - Audio is forced through Cloudflare's TURN relay, so neither player learns the other's IP.
 *  - Audio never passes through or is stored by this worker; it only relays the connection setup.
 */

import type { Env } from './index.js';
import {
  applyAction,
  applyLeave,
  expireRinging,
  parseClientMessage,
  RING_TIMEOUT_MS,
  sanitizeRoomState,
  viewFor,
  type RoomMember,
  type RoomOutput,
  type RoomState,
} from './voiceRoom.js';

export const VOICE_MIN_ACCOUNT_AGE_DAYS = 7;
export const VOICE_MIN_RATED_GAMES = 10;
/** Voice stays available this long after the game ends, for a post-game chat. */
export const VOICE_POST_GAME_MS = 10 * 60_000;
const TICKET_TTL_MS = 2 * 60_000;
const TURN_TTL_SEC = 4 * 60 * 60;
/** An empty room (and its "declined" memory) is forgotten after this long. */
const ROOM_FORGET_MS = 60 * 60_000;
const MAX_FOLLOWING_LINES = 20_000;
const GAME_ID_RE = /^[a-zA-Z0-9]{8}$/;
const ACTIVE_STATUSES = new Set(['created', 'started']);

export type VoiceMode = 'following' | 'everyone';

export interface VoiceDeps {
  jsonResponse(body: unknown, status?: number): Response;
  checkRateLimit(key: string, max: number, windowMs: number): { allowed: true } | { allowed: false; retryAfterSec: number };
  getClientIp(request: Request): string;
  isBanned(env: Env, userId: string): Promise<boolean>;
}

export type EligibilityCode = 'signin' | 'reauth' | 'kid' | 'new-account' | 'few-games' | 'flagged' | 'banned' | 'unavailable';

const ELIGIBILITY_MESSAGES: Record<EligibilityCode, string> = {
  signin: 'Sign in with Lichess to use voice chat.',
  reauth: 'Sign out and sign in with Lichess again to allow the voice chat safety checks.',
  kid: 'Voice chat is turned off for Lichess kid-mode accounts.',
  'new-account': `Voice chat needs a Lichess account at least ${VOICE_MIN_ACCOUNT_AGE_DAYS} days old.`,
  'few-games': `Voice chat needs at least ${VOICE_MIN_RATED_GAMES} rated games on Lichess.`,
  flagged: 'Voice chat is not available for this account.',
  banned: 'Voice chat is not available for this account.',
  unavailable: 'Lichess could not be reached. Try again in a moment.',
};

function apiBase(env: Env): string {
  return (env.LICHESS_API_BASE || 'https://lichess.org').replace(/\/+$/, '');
}

function bearer(request: Request): string | null {
  const h = request.headers.get('Authorization');
  if (!h || !h.startsWith('Bearer ')) return null;
  const t = h.slice(7).trim();
  return t.length >= 8 ? t : null;
}

/* ------------------------------------------------------------------ */
/* Eligibility                                                         */
/* ------------------------------------------------------------------ */

export type Eligibility =
  | { ok: true; id: string; username: string }
  | { ok: false; code: EligibilityCode; error: string; status: number };

function refuse(code: EligibilityCode, status = 403): Eligibility {
  return { ok: false, code, error: ELIGIBILITY_MESSAGES[code], status };
}

export async function checkVoiceEligibility(token: string, env: Env, deps: VoiceDeps, now = Date.now()): Promise<Eligibility> {
  const base = apiBase(env);
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  let account: {
    id?: unknown;
    username?: unknown;
    createdAt?: unknown;
    count?: { rated?: unknown };
    tosViolation?: unknown;
    disabled?: unknown;
  };
  try {
    const resp = await fetch(`${base}/api/account`, { headers, signal: AbortSignal.timeout(8_000) });
    if (resp.status === 401) return refuse('signin', 401);
    if (!resp.ok) return refuse('unavailable', 503);
    account = (await resp.json()) as typeof account;
  } catch {
    return refuse('unavailable', 503);
  }
  if (typeof account.id !== 'string' || typeof account.username !== 'string') return refuse('signin', 401);
  const id = account.id.toLowerCase();
  if (account.tosViolation === true || account.disabled === true) return refuse('flagged');
  if (await deps.isBanned(env, id)) return refuse('banned');
  // Fail closed: if Lichess stops sending these fields, voice chat stays off rather than unchecked.
  if (typeof account.createdAt !== 'number' || now - account.createdAt < VOICE_MIN_ACCOUNT_AGE_DAYS * 86_400_000) {
    return refuse('new-account');
  }
  if (typeof account.count?.rated !== 'number' || account.count.rated < VOICE_MIN_RATED_GAMES) {
    return refuse('few-games');
  }

  // Kid mode needs the preference:read scope. Tokens from before voice chat existed don't have it.
  try {
    const resp = await fetch(`${base}/api/account/kid`, { headers, signal: AbortSignal.timeout(8_000) });
    if (resp.status === 401 || resp.status === 403) return refuse('reauth');
    if (!resp.ok) return refuse('unavailable', 503);
    const kid = (await resp.json()) as { kid?: unknown };
    if (kid.kid !== false) return refuse('kid');
  } catch {
    return refuse('unavailable', 503);
  }
  return { ok: true, id, username: account.username };
}

/* ------------------------------------------------------------------ */
/* Game and follow checks                                              */
/* ------------------------------------------------------------------ */

export type GameCheck =
  | { ok: true; opponentId: string; opponentName: string }
  | { ok: false; error: string; status: number };

export async function checkGameForVoice(gameId: string, userId: string, env: Env, now = Date.now()): Promise<GameCheck> {
  let game: {
    status?: unknown;
    lastMoveAt?: unknown;
    players?: Record<'white' | 'black', { user?: { id?: unknown; name?: unknown } } | undefined>;
  };
  try {
    const resp = await fetch(`${apiBase(env)}/game/export/${gameId}?moves=false&clocks=false&evals=false&opening=false`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
    if (resp.status === 404) return { ok: false, error: 'Game not found.', status: 404 };
    if (!resp.ok) return { ok: false, error: 'Lichess could not be reached. Try again in a moment.', status: 503 };
    game = (await resp.json()) as typeof game;
  } catch {
    return { ok: false, error: 'Lichess could not be reached. Try again in a moment.', status: 503 };
  }
  const white = game.players?.white?.user;
  const black = game.players?.black?.user;
  const whiteId = typeof white?.id === 'string' ? white.id.toLowerCase() : null;
  const blackId = typeof black?.id === 'string' ? black.id.toLowerCase() : null;
  let opponent: { id?: unknown; name?: unknown } | undefined;
  if (whiteId === userId) opponent = black;
  else if (blackId === userId) opponent = white;
  else return { ok: false, error: 'Voice chat is only for the two players of a game.', status: 403 };
  if (!opponent || typeof opponent.id !== 'string' || typeof opponent.name !== 'string') {
    return { ok: false, error: 'Voice chat needs two signed-in players.', status: 403 };
  }
  if (opponent.id.toLowerCase() === userId) return { ok: false, error: 'Voice chat needs two different players.', status: 403 };
  const status = typeof game.status === 'string' ? game.status : '';
  if (!ACTIVE_STATUSES.has(status)) {
    const lastMoveAt = typeof game.lastMoveAt === 'number' ? game.lastMoveAt : 0;
    if (now - lastMoveAt > VOICE_POST_GAME_MS) {
      return { ok: false, error: 'Voice chat closes 10 minutes after the game ends.', status: 410 };
    }
  }
  return { ok: true, opponentId: opponent.id.toLowerCase(), opponentName: opponent.name };
}

/** Whether the signed-in account follows `targetId` on Lichess. Null when the token lacks follow:read. */
export async function followsOnLichess(token: string, targetId: string, env: Env): Promise<boolean | null> {
  const resp = await fetch(`${apiBase(env)}/api/rel/following`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/x-ndjson' },
    signal: AbortSignal.timeout(10_000),
  });
  if (resp.status === 401 || resp.status === 403) return null;
  if (!resp.ok || !resp.body) throw new Error('following unavailable');
  const reader = resp.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = '';
  let lines = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (value) buffered += value;
      const parts = buffered.split('\n');
      buffered = done ? '' : parts.pop() ?? '';
      for (const line of parts) {
        if (!line.trim()) continue;
        if (++lines > MAX_FOLLOWING_LINES) return false;
        try {
          const u = JSON.parse(line) as { id?: unknown };
          if (typeof u.id === 'string' && u.id.toLowerCase() === targetId) return true;
        } catch {
          /* skip malformed line */
        }
      }
      if (done) return false;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ */
/* Join tickets (HMAC-signed, short-lived)                             */
/* ------------------------------------------------------------------ */

export interface TicketPayload {
  /** Game id */
  g: string;
  /** Player id (lowercase) */
  u: string;
  /** Opponent id (lowercase) */
  o: string;
  /** Whether this player accepts requests from this opponent */
  r: boolean;
  /** Expiry, ms since epoch */
  e: number;
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signTicket(payload: TicketPayload, secret: string): Promise<string> {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function verifyTicket(ticket: string, secret: string, now = Date.now()): Promise<TicketPayload | null> {
  if (typeof ticket !== 'string' || ticket.length > 1024) return null;
  const [body, sig, extra] = ticket.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const sigBytes = fromB64url(sig);
  const bodyBytes = fromB64url(body);
  if (!sigBytes || !bodyBytes) return null;
  const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), sigBytes, new TextEncoder().encode(body));
  if (!valid) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(bodyBytes)) as Partial<TicketPayload>;
    if (
      typeof p.g !== 'string' ||
      !GAME_ID_RE.test(p.g) ||
      typeof p.u !== 'string' ||
      typeof p.o !== 'string' ||
      typeof p.r !== 'boolean' ||
      typeof p.e !== 'number' ||
      p.e < now
    ) {
      return null;
    }
    return { g: p.g, u: p.u, o: p.o, r: p.r, e: p.e };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* TURN relay credentials (Cloudflare Realtime)                        */
/* ------------------------------------------------------------------ */

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export function sanitizeIceServers(raw: unknown): IceServer[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  const out: IceServer[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as { urls?: unknown; username?: unknown; credential?: unknown };
    const urls = (Array.isArray(e.urls) ? e.urls : [e.urls]).filter(
      (u): u is string => typeof u === 'string' && /^(stun|turns?):[^\s]+$/.test(u)
    );
    if (!urls.length) continue;
    const server: IceServer = { urls };
    if (typeof e.username === 'string') server.username = e.username;
    if (typeof e.credential === 'string') server.credential = e.credential;
    out.push(server);
  }
  return out;
}

export async function generateIceServers(env: Env): Promise<IceServer[] | null> {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return null;
  try {
    const resp = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: TURN_TTL_SEC }),
        signal: AbortSignal.timeout(8_000),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as { iceServers?: unknown };
    const servers = sanitizeIceServers(data.iceServers);
    // Relay-only calls are useless without a TURN entry.
    return servers.some((s) => s.urls.some((u) => u.startsWith('turn')) && s.username && s.credential) ? servers : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* HTTP routes                                                          */
/* ------------------------------------------------------------------ */

export async function handleVoiceRoute(request: Request, env: Env, path: string, deps: VoiceDeps): Promise<Response | null> {
  if (!path.startsWith('/v1/voice/')) return null;
  const json = deps.jsonResponse;
  if (!env.VOICE_ROOMS || !env.VOICE_TICKET_SECRET) {
    return json({ error: 'Voice chat is not set up on this server yet.', code: 'unavailable' }, 503);
  }

  const ipRl = deps.checkRateLimit(`voice-ip:${deps.getClientIp(request)}`, 40, 60_000);
  if (!ipRl.allowed) return json({ error: 'Too many voice chat requests. Wait a moment.' }, 429);

  if (path === '/v1/voice/eligibility' && request.method === 'POST') {
    const token = bearer(request);
    if (!token) return json({ ok: false, code: 'signin', error: ELIGIBILITY_MESSAGES.signin }, 401);
    const result = await checkVoiceEligibility(token, env, deps);
    if (!result.ok) return json({ ok: false, code: result.code, error: result.error }, result.status);
    return json({ ok: true, username: result.username });
  }

  if (path === '/v1/voice/ticket' && request.method === 'POST') {
    const token = bearer(request);
    if (!token) return json({ ok: false, code: 'signin', error: ELIGIBILITY_MESSAGES.signin }, 401);
    let body: { gameId?: unknown; mode?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: 'Invalid JSON body.' }, 400);
    }
    const gameId = typeof body.gameId === 'string' ? body.gameId.slice(0, 8) : '';
    if (!GAME_ID_RE.test(gameId)) return json({ error: 'Invalid game id.' }, 400);
    const mode: VoiceMode | null = body.mode === 'everyone' || body.mode === 'following' ? body.mode : null;
    if (!mode) return json({ error: 'Invalid voice chat mode.' }, 400);

    const eligibility = await checkVoiceEligibility(token, env, deps);
    if (!eligibility.ok) {
      return json({ ok: false, code: eligibility.code, error: eligibility.error }, eligibility.status);
    }
    const userRl = deps.checkRateLimit(`voice-ticket:${eligibility.id}`, 20, 60_000);
    if (!userRl.allowed) return json({ error: 'Too many voice chat requests. Wait a moment.' }, 429);

    const game = await checkGameForVoice(gameId, eligibility.id, env);
    if (!game.ok) return json({ ok: false, code: 'game', error: game.error }, game.status);

    let canReceive = mode === 'everyone';
    if (mode === 'following') {
      try {
        const follows = await followsOnLichess(token, game.opponentId, env);
        if (follows === null) return json({ ok: false, code: 'reauth', error: ELIGIBILITY_MESSAGES.reauth }, 403);
        canReceive = follows;
      } catch {
        return json({ ok: false, code: 'unavailable', error: ELIGIBILITY_MESSAGES.unavailable }, 503);
      }
    }

    const expiresAt = Date.now() + TICKET_TTL_MS;
    const ticket = await signTicket(
      { g: gameId, u: eligibility.id, o: game.opponentId, r: canReceive, e: expiresAt },
      env.VOICE_TICKET_SECRET
    );
    return json({
      ok: true,
      ticket,
      expiresAt,
      gameId,
      opponent: { id: game.opponentId, name: game.opponentName },
      canReceive,
    });
  }

  if (path === '/v1/voice/ws' && request.method === 'GET') {
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return json({ error: 'Expected a WebSocket upgrade.' }, 426);
    }
    const ticket = new URL(request.url).searchParams.get('ticket') || '';
    const payload = await verifyTicket(ticket, env.VOICE_TICKET_SECRET);
    if (!payload) return json({ error: 'Invalid or expired voice ticket.' }, 401);
    const stub = env.VOICE_ROOMS.get(env.VOICE_ROOMS.idFromName(payload.g));
    const headers = new Headers({
      Upgrade: 'websocket',
      'X-Voice-User': payload.u,
      'X-Voice-Opponent': payload.o,
      'X-Voice-Receive': payload.r ? '1' : '0',
    });
    return stub.fetch(new Request('https://voice-room/connect', { headers }));
  }

  return json({ error: 'Not Found' }, 404);
}

/* ------------------------------------------------------------------ */
/* Durable Object: one room per game                                    */
/* ------------------------------------------------------------------ */

interface SocketInfo {
  user: string;
  opponent: string;
  canReceive: boolean;
}

const USER_RE = /^[a-z0-9][a-z0-9_-]{0,29}$/;

export class VoiceRoom {
  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env
  ) {
    const Pair = (globalThis as { WebSocketRequestResponsePair?: typeof WebSocketRequestResponsePair })
      .WebSocketRequestResponsePair;
    if (Pair) this.ctx.setWebSocketAutoResponse(new Pair('{"t":"ping"}', '{"t":"pong"}'));
  }

  private sockets(): Array<{ ws: WebSocket; info: SocketInfo }> {
    const out: Array<{ ws: WebSocket; info: SocketInfo }> = [];
    for (const ws of this.ctx.getWebSockets()) {
      const info = ws.deserializeAttachment() as SocketInfo | null;
      if (info && typeof info.user === 'string') out.push({ ws, info });
    }
    return out;
  }

  private members(exclude?: WebSocket): RoomMember[] {
    const byUser = new Map<string, RoomMember>();
    for (const { ws, info } of this.sockets()) {
      if (ws === exclude) continue;
      byUser.set(info.user, { user: info.user, canReceive: info.canReceive });
    }
    return [...byUser.values()];
  }

  private async loadState(): Promise<RoomState> {
    return sanitizeRoomState(await this.ctx.storage.get('room'));
  }

  private send(ws: WebSocket, msg: unknown): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* socket already closing */
    }
  }

  private sendTo(user: string, msg: unknown): void {
    for (const { ws, info } of this.sockets()) if (info.user === user) this.send(ws, msg);
  }

  private broadcastViews(state: RoomState, exclude?: WebSocket): void {
    const members = this.members(exclude);
    for (const { ws, info } of this.sockets()) {
      if (ws === exclude) continue;
      this.send(ws, viewFor(state, members, info.user));
    }
  }

  private async commit(out: RoomOutput, exclude?: WebSocket): Promise<void> {
    let state = out.state;
    for (const n of out.notices) this.sendTo(n.to, n.notice);
    if (out.startCall) {
      const members = this.members(exclude);
      const servers = await Promise.all(members.map(() => generateIceServers(this.env)));
      if (servers.some((s) => !s)) {
        state = { ...state, phase: 'idle', requester: null, ringingSince: null };
        for (const m of members) this.sendTo(m.user, { t: 'error', code: 'relay-unavailable' });
      } else {
        members.forEach((m, i) =>
          this.sendTo(m.user, { t: 'start', iceServers: servers[i], initiator: m.user === state.requester })
        );
      }
    }
    await this.ctx.storage.put('room', state);
    if (state.phase === 'ringing' && state.ringingSince !== null) {
      await this.ctx.storage.setAlarm(state.ringingSince + RING_TIMEOUT_MS + 250);
    }
    this.broadcastViews(state, exclude);
  }

  async fetch(request: Request): Promise<Response> {
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const user = request.headers.get('X-Voice-User') || '';
    const opponent = request.headers.get('X-Voice-Opponent') || '';
    if (!USER_RE.test(user) || !USER_RE.test(opponent)) return new Response('Bad request', { status: 400 });
    // Tickets only go to the game's two players, but a room never holds anyone else.
    const others = this.members().filter((m) => m.user !== user && m.user !== opponent);
    if (others.length) return new Response('Room full', { status: 403 });

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    const previous = this.sockets().filter((s) => s.info.user === user);
    this.ctx.acceptWebSocket(server, [user]);
    server.serializeAttachment({ user, opponent, canReceive: request.headers.get('X-Voice-Receive') === '1' } satisfies SocketInfo);
    // One connection per player: a newer one (a reload, a second window) replaces the older.
    for (const p of previous) {
      try {
        p.ws.close(4000, 'Replaced by a newer connection');
      } catch {
        /* already closed */
      }
    }
    let state = await this.loadState();
    if (previous.length && state.phase !== 'idle') {
      const out = applyLeave(state, this.members(), user);
      await this.commit(out);
      state = out.state;
    }
    this.broadcastViews(state);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const info = ws.deserializeAttachment() as SocketInfo | null;
    if (!info) return;
    const parsed = parseClientMessage(typeof message === 'string' ? message : null);
    if (!parsed) {
      this.send(ws, { t: 'error', code: 'bad-message' });
      return;
    }
    if (parsed.kind === 'ping') {
      this.send(ws, { t: 'pong' });
      return;
    }
    const state = await this.loadState();
    if (parsed.kind === 'signal') {
      if (state.phase !== 'live') return;
      for (const s of this.sockets()) if (s.info.user !== info.user) this.send(s.ws, { t: 'signal', data: parsed.data });
      return;
    }
    await this.commit(applyAction(state, this.members(), info.user, parsed.action, Date.now()));
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.handleGone(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleGone(ws);
  }

  private async handleGone(ws: WebSocket): Promise<void> {
    const info = ws.deserializeAttachment() as SocketInfo | null;
    if (!info) return;
    const remaining = this.members(ws);
    // A replaced connection: the player is still here on a newer socket.
    if (remaining.some((m) => m.user === info.user)) return;
    const state = await this.loadState();
    await this.commit(applyLeave(state, remaining, info.user), ws);
    if (!remaining.length) await this.ctx.storage.setAlarm(Date.now() + ROOM_FORGET_MS);
  }

  /** Fires when a request should lapse, and an hour after the room empties (to forget it). */
  async alarm(): Promise<void> {
    const state = await this.loadState();
    const out = expireRinging(state, Date.now());
    if (out.state !== state) await this.commit(out);
    if (!this.ctx.getWebSockets().length) await this.ctx.storage.deleteAll();
  }
}
