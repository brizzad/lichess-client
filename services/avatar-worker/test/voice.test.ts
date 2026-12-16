import { describe, it, expect, vi, afterEach } from 'vitest';
import { handleRequest, _resetWorkerCachesForTests, type Env } from '../src/index.js';
import { signTicket, verifyTicket, sanitizeIceServers } from '../src/voice.js';
import {
  applyAction,
  applyLeave,
  emptyRoomState,
  expireRinging,
  parseClientMessage,
  viewFor,
  RING_TIMEOUT_MS,
  type RoomMember,
} from '../src/voiceRoom.js';

afterEach(() => {
  vi.restoreAllMocks();
  _resetWorkerCachesForTests();
});

const both: RoomMember[] = [
  { user: 'alice', canReceive: true },
  { user: 'bob', canReceive: true },
];

describe('voice room rules', () => {
  it('rings only after a request and connects only after the other player accepts', () => {
    let state = emptyRoomState();
    expect(viewFor(state, both, 'alice')).toMatchObject({ peer: 'present', phase: 'idle', canRequest: true });

    const req = applyAction(state, both, 'alice', 'request', 1000);
    state = req.state;
    expect(req.startCall).toBe(false);
    expect(viewFor(state, both, 'alice').phase).toBe('outgoing');
    expect(viewFor(state, both, 'bob').phase).toBe('incoming');

    // The requester can't accept their own request.
    expect(applyAction(state, both, 'alice', 'accept', 1001).startCall).toBe(false);

    const acc = applyAction(state, both, 'bob', 'accept', 1002);
    expect(acc.startCall).toBe(true);
    expect(viewFor(acc.state, both, 'alice').phase).toBe('live');
  });

  it('stops the declined player from asking again in that game', () => {
    let state = applyAction(emptyRoomState(), both, 'alice', 'request', 0).state;
    const dec = applyAction(state, both, 'bob', 'decline', 1);
    state = dec.state;
    expect(dec.notices).toEqual([{ to: 'alice', notice: { t: 'declined' } }]);
    expect(viewFor(state, both, 'alice')).toMatchObject({ canRequest: false, blockedReason: 'declined' });
    expect(applyAction(state, both, 'alice', 'request', 2).notices[0].notice).toEqual({ t: 'error', code: 'cannot-request' });
    // The player who declined can still ask later if they change their mind.
    expect(viewFor(state, both, 'bob').canRequest).toBe(true);
  });

  it('limits requests per game and lets unanswered requests lapse', () => {
    let state = applyAction(emptyRoomState(), both, 'alice', 'request', 0).state;
    expect(expireRinging(state, RING_TIMEOUT_MS - 1).state.phase).toBe('ringing');
    const lapsed = expireRinging(state, RING_TIMEOUT_MS);
    expect(lapsed.notices).toEqual([{ to: 'alice', notice: { t: 'no-answer' } }]);
    state = applyAction(lapsed.state, both, 'alice', 'request', RING_TIMEOUT_MS + 1).state;
    state = applyAction(state, both, 'alice', 'cancel', RING_TIMEOUT_MS + 2).state;
    expect(viewFor(state, both, 'alice')).toMatchObject({ canRequest: false, blockedReason: 'limit' });
  });

  it('hides a player who does not accept requests, but they can still ask', () => {
    const members: RoomMember[] = [
      { user: 'alice', canReceive: true },
      { user: 'bob', canReceive: false },
    ];
    const state = emptyRoomState();
    expect(viewFor(state, members, 'alice')).toMatchObject({ peer: 'absent', canRequest: false });
    expect(applyAction(state, members, 'alice', 'request', 0).notices[0].notice.t).toBe('error');
    const bobAsks = applyAction(state, members, 'bob', 'request', 0);
    expect(viewFor(bobAsks.state, members, 'alice')).toMatchObject({ peer: 'present', phase: 'incoming' });
  });

  it('ends the call when a player leaves', () => {
    let state = applyAction(emptyRoomState(), both, 'alice', 'request', 0).state;
    state = applyAction(state, both, 'bob', 'accept', 1).state;
    const left = applyLeave(state, [both[1]], 'alice');
    expect(left.state.phase).toBe('idle');
    expect(left.notices).toEqual([{ to: 'bob', notice: { t: 'ended' } }]);
  });

  it('only accepts known messages and WebRTC signals', () => {
    expect(parseClientMessage('{"t":"request"}')).toEqual({ kind: 'action', action: 'request' });
    expect(parseClientMessage('{"t":"signal","data":{"type":"offer","sdp":"v=0"}}')?.kind).toBe('signal');
    expect(parseClientMessage('{"t":"signal","data":{"type":"chat","text":"hi"}}')).toBeNull();
    expect(parseClientMessage('{"t":"signal","data":{"type":"offer","sdp":"' + 'x'.repeat(20_000) + '"}}')).toBeNull();
    expect(parseClientMessage('not json')).toBeNull();
  });
});

describe('voice tickets and relay servers', () => {
  it('rejects tampered and expired tickets', async () => {
    const t = await signTicket({ g: 'abcdEFGH', u: 'alice', o: 'bob', r: true, e: 10_000 }, 'secret');
    expect(await verifyTicket(t, 'secret', 5_000)).toEqual({ g: 'abcdEFGH', u: 'alice', o: 'bob', r: true, e: 10_000 });
    expect(await verifyTicket(t, 'other-secret', 5_000)).toBeNull();
    expect(await verifyTicket(t, 'secret', 10_001)).toBeNull();
    const [body, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ g: 'abcdEFGH', u: 'mallory', o: 'bob', r: true, e: 10_000 }))
      .toString('base64url');
    expect(await verifyTicket(`${forged}.${sig}`, 'secret', 5_000)).toBeNull();
    expect(await verifyTicket(`${body}.${sig}.x`, 'secret', 5_000)).toBeNull();
  });

  it('keeps only STUN/TURN entries', () => {
    expect(
      sanitizeIceServers([
        { urls: ['stun:stun.cloudflare.com:3478'] },
        { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'https://evil'], username: 'u', credential: 'c' },
        { urls: 'javascript:alert(1)' },
      ])
    ).toEqual([
      { urls: ['stun:stun.cloudflare.com:3478'] },
      { urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'u', credential: 'c' },
    ]);
  });
});

describe('voice routes', () => {
  const DAY = 86_400_000;
  type Account = { id: string; username: string; createdAt?: number; count?: { rated: number }; tosViolation?: boolean };
  const goodAccount: Account = { id: 'alice', username: 'Alice', createdAt: Date.now() - 30 * DAY, count: { rated: 50 } };

  function makeEnv(): Env {
    const store = new Map<string, string>();
    const kv = {
      async get(k: string) {
        return store.get(k) ?? null;
      },
      async put(k: string, v: string) {
        store.set(k, v);
      },
      async delete(k: string) {
        store.delete(k);
      },
    } as unknown as KVNamespace;
    return {
      AVATARS_KV: kv,
      VOICE_TICKET_SECRET: 'test-secret',
      VOICE_ROOMS: {} as DurableObjectNamespace,
    };
  }

  function mockLichess(opts: {
    account?: Account;
    kid?: number | boolean;
    game?: unknown;
    following?: string[] | number;
  }) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/api/account')) return new Response(JSON.stringify(opts.account ?? goodAccount), { status: 200 });
      if (url.endsWith('/api/account/kid')) {
        return typeof opts.kid === 'number'
          ? new Response('{}', { status: opts.kid })
          : new Response(JSON.stringify({ kid: opts.kid ?? false }), { status: 200 });
      }
      if (url.includes('/game/export/')) return new Response(JSON.stringify(opts.game ?? {}), { status: 200 });
      if (url.endsWith('/api/rel/following')) {
        if (typeof opts.following === 'number') return new Response('', { status: opts.following });
        return new Response((opts.following ?? []).map((id) => JSON.stringify({ id })).join('\n') + '\n', { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
  }

  const liveGame = {
    status: 'started',
    lastMoveAt: Date.now(),
    players: { white: { user: { id: 'alice', name: 'Alice' } }, black: { user: { id: 'bob', name: 'Bob' } } },
  };

  const post = (env: Env, path: string, body?: unknown) =>
    handleRequest(
      new Request(`https://avatars.example${path}`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_alice_123', 'Content-Type': 'application/json', 'CF-Connecting-IP': '9.9.9.9' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env
    );

  it('refuses kid-mode, new and low-game accounts, and asks old tokens to sign in again', async () => {
    const env = makeEnv();
    const code = async () => ((await (await post(env, '/v1/voice/eligibility')).json()) as { code?: string }).code;

    mockLichess({ kid: true });
    expect(await code()).toBe('kid');
    vi.restoreAllMocks();
    mockLichess({ kid: 403 });
    expect(await code()).toBe('reauth');
    vi.restoreAllMocks();
    mockLichess({ account: { ...goodAccount, createdAt: Date.now() - DAY } });
    expect(await code()).toBe('new-account');
    vi.restoreAllMocks();
    mockLichess({ account: { ...goodAccount, count: { rated: 3 } } });
    expect(await code()).toBe('few-games');
    vi.restoreAllMocks();
    mockLichess({ account: { ...goodAccount, tosViolation: true } });
    expect(await code()).toBe('flagged');
    vi.restoreAllMocks();
    mockLichess({});
    expect((await (await post(env, '/v1/voice/eligibility')).json()) as { ok: boolean }).toMatchObject({ ok: true });
  });

  it('refuses banned accounts', async () => {
    const env = makeEnv();
    await env.AVATARS_KV.put('ban:alice', JSON.stringify({ reason: 'abuse' }));
    mockLichess({});
    expect(((await (await post(env, '/v1/voice/eligibility')).json()) as { code: string }).code).toBe('banned');
  });

  it('issues tickets only to the players of a live or just-finished game', async () => {
    const env = makeEnv();
    mockLichess({ game: liveGame });
    const ok = (await (await post(env, '/v1/voice/ticket', { gameId: 'abcdEFGH', mode: 'everyone' })).json()) as {
      ticket: string;
      opponent: { name: string };
      canReceive: boolean;
    };
    expect(ok.opponent.name).toBe('Bob');
    expect(ok.canReceive).toBe(true);
    expect(await verifyTicket(ok.ticket, 'test-secret')).toMatchObject({ g: 'abcdEFGH', u: 'alice', o: 'bob', r: true });

    vi.restoreAllMocks();
    mockLichess({ game: { ...liveGame, players: { white: { user: { id: 'carol', name: 'Carol' } }, black: liveGame.players.black } } });
    expect((await post(env, '/v1/voice/ticket', { gameId: 'abcdEFGH', mode: 'everyone' })).status).toBe(403);

    vi.restoreAllMocks();
    mockLichess({ game: { ...liveGame, players: { white: liveGame.players.white, black: { aiLevel: 3 } } } });
    expect((await post(env, '/v1/voice/ticket', { gameId: 'abcdEFGH', mode: 'everyone' })).status).toBe(403);

    vi.restoreAllMocks();
    mockLichess({ game: { ...liveGame, status: 'mate', lastMoveAt: Date.now() - 11 * 60_000 } });
    expect((await post(env, '/v1/voice/ticket', { gameId: 'abcdEFGH', mode: 'everyone' })).status).toBe(410);
  });

  it('in "people I follow" mode, only accepts requests from followed players', async () => {
    const env = makeEnv();
    const ticket = async () =>
      (await (await post(env, '/v1/voice/ticket', { gameId: 'abcdEFGH', mode: 'following' })).json()) as {
        canReceive?: boolean;
        code?: string;
      };
    mockLichess({ game: liveGame, following: ['carol', 'bob'] });
    expect((await ticket()).canReceive).toBe(true);
    vi.restoreAllMocks();
    mockLichess({ game: liveGame, following: ['carol'] });
    expect((await ticket()).canReceive).toBe(false);
    vi.restoreAllMocks();
    mockLichess({ game: liveGame, following: 403 });
    expect((await ticket()).code).toBe('reauth');
  });

  it('rejects room connections without a valid ticket', async () => {
    const env = makeEnv();
    const resp = await handleRequest(
      new Request('https://avatars.example/v1/voice/ws?ticket=bogus.ticket', { headers: { Upgrade: 'websocket' } }),
      env
    );
    expect(resp.status).toBe(401);
  });

  it('says voice chat is unavailable until the server is set up', async () => {
    const env: Env = { AVATARS_KV: makeEnv().AVATARS_KV };
    expect((await post(env, '/v1/voice/eligibility')).status).toBe(503);
  });
});
