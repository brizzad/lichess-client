/**
 * Voice chat room rules, kept free of Cloudflare APIs so they can be tested on their own.
 *
 * A room is one Lichess game. Only its two players can join (the join ticket proves it).
 * Nothing connects until one player asks and the other accepts, like chess.com's
 * "request to chat":
 * - you can only ask someone who is in the room and accepts requests from you;
 * - a request rings for RING_TIMEOUT_MS, then lapses;
 * - each player can ask at most MAX_REQUESTS_PER_GAME times per game;
 * - after a decline, the person who was declined can't ask again in that game;
 * - audio signalling is only relayed while a call is live.
 */

export const RING_TIMEOUT_MS = 30_000;
export const MAX_REQUESTS_PER_GAME = 2;
export const MAX_SIGNAL_BYTES = 16_384;

export type RoomPhase = 'idle' | 'ringing' | 'live';

export interface RoomState {
  phase: RoomPhase;
  /** Who asked, while ringing or live. */
  requester: string | null;
  ringingSince: number | null;
  /** Requests each player has made in this game. */
  requestsUsed: Record<string, number>;
  /** Players who declined a request in this game. Their opponent can't ask again. */
  declinedBy: string[];
}

export interface RoomMember {
  user: string;
  /** False when this player's settings don't accept requests from this opponent. */
  canReceive: boolean;
}

export type ClientAction = 'request' | 'cancel' | 'accept' | 'decline' | 'end';

/** What each player sees. The peer is reported "absent" when they don't accept requests, so nothing leaks. */
export interface RoomView {
  t: 'state';
  peer: 'absent' | 'present';
  phase: 'idle' | 'outgoing' | 'incoming' | 'live';
  canRequest: boolean;
  /** Why canRequest is false while the peer is present. */
  blockedReason?: 'declined' | 'limit';
}

export type RoomNotice =
  | { t: 'declined' }
  | { t: 'no-answer' }
  | { t: 'cancelled' }
  | { t: 'ended' }
  | { t: 'error'; code: string };

export interface RoomOutput {
  state: RoomState;
  /** Per-user one-off notices to send in addition to fresh views. */
  notices: Array<{ to: string; notice: RoomNotice }>;
  /** True when the call has just been accepted: the room must hand out relay servers and start it. */
  startCall: boolean;
}

export function emptyRoomState(): RoomState {
  return { phase: 'idle', requester: null, ringingSince: null, requestsUsed: {}, declinedBy: [] };
}

export function sanitizeRoomState(raw: unknown): RoomState {
  const base = emptyRoomState();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<RoomState>;
  const phase: RoomPhase = r.phase === 'ringing' || r.phase === 'live' ? r.phase : 'idle';
  const requestsUsed: Record<string, number> = {};
  if (r.requestsUsed && typeof r.requestsUsed === 'object') {
    for (const [k, v] of Object.entries(r.requestsUsed)) {
      if (typeof v === 'number' && Number.isFinite(v)) requestsUsed[k] = v;
    }
  }
  return {
    phase,
    requester: phase !== 'idle' && typeof r.requester === 'string' ? r.requester : null,
    ringingSince: phase === 'ringing' && typeof r.ringingSince === 'number' ? r.ringingSince : null,
    requestsUsed,
    declinedBy: Array.isArray(r.declinedBy) ? r.declinedBy.filter((x): x is string => typeof x === 'string') : [],
  };
}

function peerOf(members: RoomMember[], user: string): RoomMember | undefined {
  return members.find((m) => m.user !== user);
}

export function canRequest(state: RoomState, members: RoomMember[], user: string): { ok: boolean; reason?: 'declined' | 'limit' } {
  const peer = peerOf(members, user);
  if (!peer || !peer.canReceive || !members.some((m) => m.user === user)) return { ok: false };
  if (state.phase !== 'idle') return { ok: false };
  if (state.declinedBy.includes(peer.user)) return { ok: false, reason: 'declined' };
  if ((state.requestsUsed[user] ?? 0) >= MAX_REQUESTS_PER_GAME) return { ok: false, reason: 'limit' };
  return { ok: true };
}

export function viewFor(state: RoomState, members: RoomMember[], user: string): RoomView {
  const peer = peerOf(members, user);
  // A peer who doesn't accept requests looks absent, unless they're the one calling.
  const peerVisible = Boolean(peer && (peer.canReceive || state.requester === peer.user));
  let phase: RoomView['phase'] = 'idle';
  if (state.phase === 'live') phase = 'live';
  else if (state.phase === 'ringing') phase = state.requester === user ? 'outgoing' : 'incoming';
  const check = canRequest(state, members, user);
  const view: RoomView = { t: 'state', peer: peerVisible ? 'present' : 'absent', phase, canRequest: check.ok };
  if (peerVisible && !check.ok && check.reason) view.blockedReason = check.reason;
  return view;
}

function toIdle(state: RoomState): RoomState {
  return { ...state, phase: 'idle', requester: null, ringingSince: null };
}

export function applyAction(
  state: RoomState,
  members: RoomMember[],
  user: string,
  action: ClientAction,
  now: number
): RoomOutput {
  const out: RoomOutput = { state, notices: [], startCall: false };
  const peer = peerOf(members, user);
  const fail = (code: string): RoomOutput => ({ ...out, notices: [{ to: user, notice: { t: 'error', code } }] });

  switch (action) {
    case 'request': {
      if (!canRequest(state, members, user).ok || !peer) return fail('cannot-request');
      out.state = {
        ...state,
        phase: 'ringing',
        requester: user,
        ringingSince: now,
        requestsUsed: { ...state.requestsUsed, [user]: (state.requestsUsed[user] ?? 0) + 1 },
      };
      return out;
    }
    case 'cancel': {
      if (state.phase !== 'ringing' || state.requester !== user) return fail('not-ringing');
      out.state = toIdle(state);
      if (peer) out.notices.push({ to: peer.user, notice: { t: 'cancelled' } });
      return out;
    }
    case 'decline': {
      if (state.phase !== 'ringing' || state.requester === user || !state.requester) return fail('not-ringing');
      out.state = { ...toIdle(state), declinedBy: [...new Set([...state.declinedBy, user])] };
      out.notices.push({ to: state.requester, notice: { t: 'declined' } });
      return out;
    }
    case 'accept': {
      if (state.phase !== 'ringing' || state.requester === user || !state.requester) return fail('not-ringing');
      if (!members.some((m) => m.user === state.requester)) {
        out.state = toIdle(state);
        return fail('peer-left');
      }
      out.state = { ...state, phase: 'live', ringingSince: null };
      out.startCall = true;
      return out;
    }
    case 'end': {
      if (state.phase === 'idle') return out;
      out.state = toIdle(state);
      if (peer) out.notices.push({ to: peer.user, notice: { t: 'ended' } });
      return out;
    }
    default:
      return fail('unknown-action');
  }
}

/** A player's last connection closed. */
export function applyLeave(state: RoomState, remaining: RoomMember[], user: string): RoomOutput {
  if (state.phase === 'idle') return { state, notices: [], startCall: false };
  const notices: RoomOutput['notices'] = remaining
    .filter((m) => m.user !== user)
    .map((m) => ({ to: m.user, notice: { t: state.phase === 'live' ? 'ended' : 'cancelled' } as RoomNotice }));
  return { state: toIdle(state), notices, startCall: false };
}

/** Lapses a request that rang too long. */
export function expireRinging(state: RoomState, now: number): RoomOutput {
  if (state.phase !== 'ringing' || state.ringingSince === null || now - state.ringingSince < RING_TIMEOUT_MS) {
    return { state, notices: [], startCall: false };
  }
  const notices: RoomOutput['notices'] = state.requester ? [{ to: state.requester, notice: { t: 'no-answer' } }] : [];
  return { state: toIdle(state), notices, startCall: false };
}

/** Accepts only WebRTC session descriptions and ICE candidates, within a size limit. */
export function validateSignal(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  if (d.type === 'offer' || d.type === 'answer') {
    if (typeof d.sdp !== 'string') return false;
  } else if (d.type === 'candidate') {
    if (d.candidate !== null && (typeof d.candidate !== 'object' || d.candidate === null)) return false;
  } else {
    return false;
  }
  try {
    return JSON.stringify(d).length <= MAX_SIGNAL_BYTES;
  } catch {
    return false;
  }
}

export type ParsedClientMessage =
  | { kind: 'action'; action: ClientAction }
  | { kind: 'signal'; data: unknown }
  | { kind: 'ping' }
  | null;

export function parseClientMessage(raw: unknown): ParsedClientMessage {
  if (typeof raw !== 'string' || raw.length > MAX_SIGNAL_BYTES + 256) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object') return null;
  const m = msg as { t?: unknown; data?: unknown };
  if (m.t === 'ping') return { kind: 'ping' };
  if (m.t === 'signal') return validateSignal(m.data) ? { kind: 'signal', data: m.data } : null;
  if (m.t === 'request' || m.t === 'cancel' || m.t === 'accept' || m.t === 'decline' || m.t === 'end') {
    return { kind: 'action', action: m.t };
  }
  return null;
}
