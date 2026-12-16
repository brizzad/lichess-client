import { describe, it, expect, vi, afterEach } from 'vitest';
import { handleRequest, _resetWorkerCachesForTests, type Env } from '../src/index.js';
import { PluginStats, type StatsStorage } from '../src/pluginStats.js';

function createMockKv() {
  const store = new Map<string, string | ArrayBuffer>();
  let getCount = 0;
  const kv = {
    get _getCount() {
      return getCount;
    },
    _resetGetCount() {
      getCount = 0;
    },
    async get(key: string, type?: string) {
      getCount++;
      const val = store.get(key);
      if (val === undefined) return null;
      if (type === 'json') return typeof val === 'string' ? JSON.parse(val) : null;
      if (type === 'arrayBuffer') return val instanceof ArrayBuffer ? val : null;
      return val;
    },
    async put(key: string, value: string | ArrayBuffer) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list(opts?: { prefix?: string; limit?: number }) {
      const prefix = opts?.prefix ?? '';
      const limit = opts?.limit ?? 1000;
      const keys = Array.from(store.keys())
        .filter((k) => k.startsWith(prefix))
        .sort()
        .slice(0, limit)
        .map((name) => ({ name }));
      return { keys, list_complete: true, cacheStatus: null };
    },
  };
  return kv as unknown as KVNamespace & { _getCount: number; _resetGetCount: () => void };
}

const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

afterEach(() => {
  vi.restoreAllMocks();
  _resetWorkerCachesForTests();
});

describe('Avatar Cloudflare Worker', () => {
  it('verifies Lichess OAuth token, uploads PNG, serves it, batches, and deletes it', async () => {
    const env: Env = { AVATARS_KV: createMockKv() };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ id: 'drnykterstein', username: 'DrNykterstein' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    // 1. Rejects unauthenticated upload
    const unauth = await handleRequest(
      new Request('https://avatars.example/v1/avatar', { method: 'PUT', body: VALID_PNG }),
      env
    );
    expect(unauth.status).toBe(401);

    // 2. Rejects SVG upload even with valid token
    const svgRes = await handleRequest(
      new Request('https://avatars.example/v1/avatar', {
        method: 'PUT',
        headers: { Authorization: 'Bearer lip_valid_token_12345' },
        body: '<svg onload="alert(1)"></svg>',
      }),
      env
    );
    expect(svgRes.status).toBe(415);

    // 3. Accepts valid PNG upload
    const putRes = await handleRequest(
      new Request('https://avatars.example/v1/avatar', {
        method: 'PUT',
        headers: { Authorization: 'Bearer lip_valid_token_12345', 'Content-Type': 'image/png' },
        body: VALID_PNG,
      }),
      env
    );
    expect(putRes.status).toBe(200);
    const putJson = (await putRes.json()) as { ok: boolean; username: string; url: string };
    expect(putJson.ok).toBe(true);
    expect(putJson.username).toBe('drnykterstein');
    expect(putJson.url).toContain('/v1/avatars/drnykterstein?v=');

    // 4. Batch lookup returns the uploaded avatar and omits unknown users
    const batchRes = await handleRequest(
      new Request('https://avatars.example/v1/avatars/batch?users=DrNykterstein,unknown_user'),
      env
    );
    expect(batchRes.status).toBe(200);
    const batchJson = (await batchRes.json()) as { avatars: Record<string, { url: string }> };
    expect(batchJson.avatars.drnykterstein?.url).toBe(putJson.url);
    expect(batchJson.avatars.unknown_user).toBeUndefined();

    // 5. GET single image serves PNG bytes with safe headers
    const getRes = await handleRequest(new Request(putJson.url), env);
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('Content-Type')).toBe('image/png');
    expect(getRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

    // 6. DELETE removes avatar
    const delRes = await handleRequest(
      new Request('https://avatars.example/v1/avatar', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer lip_valid_token_12345' },
      }),
      env
    );
    expect(delRes.status).toBe(200);

    const afterDel = await handleRequest(new Request('https://avatars.example/v1/avatars/drnykterstein'), env);
    expect(afterDel.status).toBe(404);
  });

  it('supports granting 3+ custom badges, rejects official chess titles (GM/IM), and returns them in batch', async () => {
    const env: Env = {
      AVATARS_KV: createMockKv(),
      ADMIN_SECRET: 'super-secret-admin-key-123456',
    };

    // Unauthenticated admin request rejected
    const unauth = await handleRequest(
      new Request('https://avatars.example/v1/admin/badges/brizzad', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ badges: ['DEV'] }),
      }),
      env
    );
    expect(unauth.status).toBe(401);

    // Rejects official chess titles handled by Lichess
    const gmAttempt = await handleRequest(
      new Request('https://avatars.example/v1/admin/badges/brizzad', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer super-secret-admin-key-123456',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ badges: ['IM', 'YT'] }),
      }),
      env
    );
    expect(gmAttempt.status).toBe(400);

    // Grants 3+ custom badges (DEV, YT, TW, COACH)
    const grantRes = await handleRequest(
      new Request('https://avatars.example/v1/admin/badges/brizzad', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer super-secret-admin-key-123456',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ badges: ['dev', 'YT', 'TW', 'COACH'] }),
      }),
      env
    );
    expect(grantRes.status).toBe(200);
    const grantJson = (await grantRes.json()) as { badges: string[] };
    expect(grantJson.badges).toEqual(['DEV', 'YT', 'TW', 'COACH']);

    // Batch lookup returns all 4 badges
    const batchRes = await handleRequest(
      new Request('https://avatars.example/v1/avatars/batch?users=brizzad,someoneelse'),
      env
    );
    expect(batchRes.status).toBe(200);
    const batchJson = (await batchRes.json()) as { badges: Record<string, string[]> };
    expect(batchJson.badges.brizzad).toEqual(['DEV', 'YT', 'TW', 'COACH']);
    expect(batchJson.badges.someoneelse).toBeUndefined();
  });

  it('supports admin avatar takedown and banning/unbanning abusive accounts', async () => {
    const env: Env = {
      AVATARS_KV: createMockKv(),
      ADMIN_SECRET: 'super-secret-admin-key-123456',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ id: 'badactor', username: 'BadActor' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    // User uploads an avatar
    const upload1 = await handleRequest(
      new Request('https://avatars.example/v1/avatar', {
        method: 'PUT',
        headers: { Authorization: 'Bearer lip_valid_token_12345' },
        body: VALID_PNG,
      }),
      env
    );
    expect(upload1.status).toBe(200);

    // Unauthenticated admin delete is rejected
    const unauthDel = await handleRequest(
      new Request('https://avatars.example/v1/admin/avatars/badactor', { method: 'DELETE' }),
      env
    );
    expect(unauthDel.status).toBe(401);

    // Admin removes the avatar
    const adminDel = await handleRequest(
      new Request('https://avatars.example/v1/admin/avatars/badactor', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super-secret-admin-key-123456' },
      }),
      env
    );
    expect(adminDel.status).toBe(200);
    const afterTakedown = await handleRequest(
      new Request('https://avatars.example/v1/avatars/badactor'),
      env
    );
    expect(afterTakedown.status).toBe(404);

    // User re-uploads, then admin bans them (which also removes their avatar)
    const upload2 = await handleRequest(
      new Request('https://avatars.example/v1/avatar', {
        method: 'PUT',
        headers: { Authorization: 'Bearer lip_valid_token_12345' },
        body: VALID_PNG,
      }),
      env
    );
    expect(upload2.status).toBe(200);

    const banRes = await handleRequest(
      new Request('https://avatars.example/v1/admin/bans/badactor', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer super-secret-admin-key-123456',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ reason: 'NSFW image' }),
      }),
      env
    );
    expect(banRes.status).toBe(200);

    // Avatar was purged on ban
    const afterBanGet = await handleRequest(
      new Request('https://avatars.example/v1/avatars/badactor'),
      env
    );
    expect(afterBanGet.status).toBe(404);

    // Further uploads are rejected with 403
    const blockedUpload = await handleRequest(
      new Request('https://avatars.example/v1/avatar', {
        method: 'PUT',
        headers: { Authorization: 'Bearer lip_valid_token_12345' },
        body: VALID_PNG,
      }),
      env
    );
    expect(blockedUpload.status).toBe(403);

    // Admin unbans user -> uploads work again
    const unbanRes = await handleRequest(
      new Request('https://avatars.example/v1/admin/bans/badactor', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super-secret-admin-key-123456' },
      }),
      env
    );
    expect(unbanRes.status).toBe(200);

    const upload3 = await handleRequest(
      new Request('https://avatars.example/v1/avatar', {
        method: 'PUT',
        headers: { Authorization: 'Bearer lip_valid_token_12345' },
        body: VALID_PNG,
      }),
      env
    );
    expect(upload3.status).toBe(200);
  });

  it('enforces owner (brizzad), moderator (toggleable MOD tag & limits), helper (helper reports), PFP override, and plugin takedowns', async () => {
    const env: Env = { AVATARS_KV: createMockKv() };

    // Map bearer tokens to different Lichess accounts
    const tokenUsers: Record<string, { id: string; username: string }> = {
      'Bearer tok_owner_1234': { id: 'brizzad', username: 'brizzad' },
      'Bearer tok_mod_1234': { id: 'moduser', username: 'ModUser' },
      'Bearer tok_helper_1234': { id: 'helperuser', username: 'HelperUser' },
      'Bearer tok_regular_1234': { id: 'regularjoe', username: 'RegularJoe' },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization ?? '';
      const u = tokenUsers[auth];
      if (!u) return new Response('Unauthorized', { status: 401 });
      return new Response(JSON.stringify(u), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    // 1. brizzad automatically has owner role & full permissions
    const ownerMe = await handleRequest(
      new Request('https://avatars.example/v1/staff/me', { headers: { Authorization: 'Bearer tok_owner_1234' } }),
      env
    );
    expect(ownerMe.status).toBe(200);
    const ownerProfile = (await ownerMe.json()) as { role: string; permissions: { manageRoles: boolean; manageAnyPfp: boolean; revokePlugins: boolean } };
    expect(ownerProfile.role).toBe('owner');
    expect(ownerProfile.permissions.manageRoles).toBe(true);
    expect(ownerProfile.permissions.manageAnyPfp).toBe(true);
    expect(ownerProfile.permissions.revokePlugins).toBe(true);

    // 2. Owner assigns moderator and helper roles
    const assignMod = await handleRequest(
      new Request('https://avatars.example/v1/staff/roles/moduser', {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok_owner_1234', 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'moderator' }),
      }),
      env
    );
    expect(assignMod.status).toBe(200);

    const assignHelper = await handleRequest(
      new Request('https://avatars.example/v1/staff/roles/helperuser', {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok_owner_1234', 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'helper' }),
      }),
      env
    );
    expect(assignHelper.status).toBe(200);

    // 3. Moderator gets MOD badge by default and can toggle it off & back on
    const batch1 = await (
      await handleRequest(new Request('https://avatars.example/v1/avatars/batch?users=brizzad,moduser,helperuser'), env)
    ).json() as { badges: Record<string, string[]> };
    expect(batch1.badges.brizzad).toContain('DEV');
    expect(batch1.badges.moduser).toContain('MOD');
    expect(batch1.badges.helperuser).toContain('HELPER');

    const toggleOff = await handleRequest(
      new Request('https://avatars.example/v1/staff/tag', {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok_mod_1234', 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag: 'MOD', visible: false }),
      }),
      env
    );
    expect(toggleOff.status).toBe(200);

    const batch2 = await (
      await handleRequest(new Request('https://avatars.example/v1/avatars/batch?users=moduser'), env)
    ).json() as { badges: Record<string, string[]> };
    expect(batch2.badges.moduser).toBeUndefined();

    // 4. Moderator can change/remove regular user's PFP, but CANNOT touch owner's PFP or assign roles
    const modSetRegularPfp = await handleRequest(
      new Request('https://avatars.example/v1/staff/avatars/regularjoe', {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok_mod_1234' },
        body: VALID_PNG,
      }),
      env
    );
    expect(modSetRegularPfp.status).toBe(200);

    const modTouchOwner = await handleRequest(
      new Request('https://avatars.example/v1/staff/avatars/brizzad', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer tok_mod_1234' },
      }),
      env
    );
    expect(modTouchOwner.status).toBe(403);

    const modPromoteAttempt = await handleRequest(
      new Request('https://avatars.example/v1/staff/roles/regularjoe', {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok_mod_1234', 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'moderator' }),
      }),
      env
    );
    expect(modPromoteAttempt.status).toBe(403);

    // 5. Regular user submits a PFP report; Helper submits a Helper Report; Helper cannot see user reports
    const userRep = await handleRequest(
      new Request('https://avatars.example/v1/reports', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_regular_1234', 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'pfp', target: 'regularjoe', reason: 'Inappropriate profile picture' }),
      }),
      env
    );
    expect(userRep.status).toBe(201);

    const helperRep = await handleRequest(
      new Request('https://avatars.example/v1/reports', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_helper_1234', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queue: 'helper',
          category: 'plugin',
          target: 'bad-plugin',
          reason: 'Suspicious script reported in Discord',
        }),
      }),
      env
    );
    expect(helperRep.status).toBe(201);

    const helperList = (await (
      await handleRequest(new Request('https://avatars.example/v1/reports?queue=all'), env)
    ).status);
    expect(helperList).toBe(401);

    const helperQueueRes = (await (
      await handleRequest(
        new Request('https://avatars.example/v1/reports?queue=all', {
          headers: { Authorization: 'Bearer tok_helper_1234' },
        }),
        env
      )
    ).json()) as { reports: Array<{ queue: string }> };
    expect(helperQueueRes.reports).toHaveLength(1);
    expect(helperQueueRes.reports[0].queue).toBe('helper');

    // 6. Owner revokes a plugin live and it appears in /v1/plugins/revoked
    const revokeRes = await handleRequest(
      new Request('https://avatars.example/v1/staff/plugins/revoke', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner_1234', 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'bad-plugin', reason: 'Fair-play violation' }),
      }),
      env
    );
    expect(revokeRes.status).toBe(200);

    const liveRevoked = (await (
      await handleRequest(new Request('https://avatars.example/v1/plugins/revoked'), env)
    ).json()) as { revoked: Array<{ id: string }> };
    expect(liveRevoked.revoked.some((r) => r.id === 'bad-plugin')).toBe(true);
  });

  it('uses 1 KV read per uncached user in batch, 0 on warm cache, and rate-limits spam bursts', async () => {
    const kv = createMockKv();
    const env: Env = { AVATARS_KV: kv };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ id: 'spammer', username: 'Spammer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    // Cold batch lookup for 5 users should do at most 5 KV reads (1 per user, not 3 per user)
    kv._resetGetCount();
    const batchCold = await handleRequest(
      new Request('https://avatars.example/v1/avatars/batch?users=alice,bob,carol,dave,eve'),
      env
    );
    expect(batchCold.status).toBe(200);
    expect(kv._getCount).toBe(5);

    // Second batch lookup for the same users hits isolate cache: 0 KV reads
    kv._resetGetCount();
    const batchWarm = await handleRequest(
      new Request('https://avatars.example/v1/avatars/batch?users=eve,alice,bob,carol,dave'),
      env
    );
    expect(batchWarm.status).toBe(200);
    expect(kv._getCount).toBe(0);

    // Rate-limit reports after 5 submissions from a regular user
    for (let i = 0; i < 5; i++) {
      const r = await handleRequest(
        new Request('https://avatars.example/v1/reports', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok_spammer_1234', 'Content-Type': 'application/json' },
          body: JSON.stringify({ category: 'pfp', target: `user_${i}`, reason: `Report number ${i}` }),
        }),
        env
      );
      expect(r.status).toBe(201);
    }
    const r6 = await handleRequest(
      new Request('https://avatars.example/v1/reports', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_spammer_1234', 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'pfp', target: 'user_6', reason: 'Too many reports' }),
      }),
      env
    );
    expect(r6.status).toBe(429);
    expect(Number(r6.headers.get('Retry-After'))).toBeGreaterThan(0);

    // Rate-limit avatar uploads after 6 uploads from a regular user
    for (let i = 0; i < 6; i++) {
      const up = await handleRequest(
        new Request('https://avatars.example/v1/avatar', {
          method: 'PUT',
          headers: { Authorization: 'Bearer tok_spammer_1234', 'Content-Type': 'image/png' },
          body: VALID_PNG,
        }),
        env
      );
      expect(up.status).toBe(200);
    }
    const up7 = await handleRequest(
      new Request('https://avatars.example/v1/avatar', {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok_spammer_1234', 'Content-Type': 'image/png' },
        body: VALID_PNG,
      }),
      env
    );
    expect(up7.status).toBe(429);
  });
});

describe('Plugin downloads and likes', () => {
  /** Durable Object storage fake. Each call yields to the event loop, like real I/O. */
  function createMockDoStorage() {
    const store = new Map<string, unknown>();
    const tick = () => new Promise((r) => setTimeout(r, 0));
    return {
      store,
      async get(key: string) {
        await tick();
        return store.has(key) ? structuredClone(store.get(key)) : undefined;
      },
      async put(keyOrEntries: string | Record<string, unknown>, value?: unknown) {
        await tick();
        if (typeof keyOrEntries === 'string') store.set(keyOrEntries, structuredClone(value));
        else for (const [k, v] of Object.entries(keyOrEntries)) store.set(k, structuredClone(v));
      },
      async list(opts?: { prefix?: string }) {
        await tick();
        const prefix = opts?.prefix ?? '';
        return new Map([...store].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b)));
      },
    };
  }

  /** A namespace with one in-process PluginStats object, as the Worker uses it. */
  function createStatsEnv(kv = createMockKv()) {
    const storage = createMockDoStorage();
    const object = new PluginStats({ storage: storage as unknown as StatsStorage }, { AVATARS_KV: kv });
    const ns = {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: (input: string, init?: RequestInit) => object.fetch(new Request(input, init)),
      }),
    } as unknown as DurableObjectNamespace;
    const env: Env = { AVATARS_KV: kv, PLUGIN_STATS: ns };
    return { env, kv, storage };
  }

  const REGISTRY = { plugins: [{ manifest: { id: 'zen-focus-theme' } }, { manifest: { id: 'postgame-notes' } }] };

  function mockFetch(account: { id: string; username: string } | null = { id: 'fan1', username: 'Fan1' }) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('registry.json')) return new Response(JSON.stringify(REGISTRY), { status: 200 });
      if (url.includes('/api/account')) {
        return account ? new Response(JSON.stringify(account), { status: 200 }) : new Response('{}', { status: 401 });
      }
      return new Response('{}', { status: 404 });
    });
  }

  const install = (env: Env, id: string, installId: string, ip = '1.2.3.4') =>
    handleRequest(
      new Request(`https://avatars.example/v1/plugins/${id}/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
        body: JSON.stringify({ installId }),
      }),
      env
    );

  const stats = async (env: Env) =>
    ((await (await handleRequest(new Request('https://avatars.example/v1/plugins/stats'), env)).json()) as {
      stats: Record<string, { downloads: number; likes: number }>;
    }).stats;

  it('counts each device once per plugin and only for directory plugins', async () => {
    const { env } = createStatsEnv();
    mockFetch();
    const a = 'a'.repeat(32);
    const b = 'b'.repeat(32);
    expect((await install(env, 'zen-focus-theme', a)).status).toBe(200);
    expect(((await (await install(env, 'zen-focus-theme', a)).json()) as { counted: boolean }).counted).toBe(false);
    expect((await install(env, 'zen-focus-theme', b)).status).toBe(200);
    expect((await install(env, 'made-up-plugin', a)).status).toBe(404);
    expect((await install(env, 'zen-focus-theme', 'not-hex')).status).toBe(400);
    expect((await stats(env))['zen-focus-theme']).toEqual({ downloads: 2, likes: 0 });
  });

  it('stores only a hash of the install id, and never writes counts to KV', async () => {
    const { env, kv, storage } = createStatsEnv();
    mockFetch();
    const installId = 'c'.repeat(32);
    await install(env, 'postgame-notes', installId);
    const keys = [...storage.store.keys()].filter((k) => k.startsWith('d:'));
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toContain(installId);
    expect((await kv.list()).keys).toHaveLength(0);
  });

  it('does not lose counts when installs and likes arrive at the same time', async () => {
    const { env } = createStatsEnv();
    mockFetch();
    const devices = Array.from({ length: 25 }, (_, i) => i.toString(16).padStart(32, '0'));
    const results = await Promise.all(devices.map((d, i) => install(env, 'zen-focus-theme', d, `10.0.0.${i}`)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    // The same device twice at once still counts once.
    await Promise.all([install(env, 'zen-focus-theme', devices[0]), install(env, 'zen-focus-theme', devices[0])]);
    expect((await stats(env))['zen-focus-theme'].downloads).toBe(25);

    vi.restoreAllMocks();
    let n = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('registry.json')) return new Response(JSON.stringify(REGISTRY), { status: 200 });
      return new Response(JSON.stringify({ id: `fan${n}`, username: `Fan${n++}` }), { status: 200 });
    });
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        handleRequest(
          new Request('https://avatars.example/v1/plugins/zen-focus-theme/like', {
            method: 'PUT',
            headers: { Authorization: `Bearer lip_token_${i}` },
          }),
          env
        )
      )
    );
    expect((await stats(env))['zen-focus-theme']).toEqual({ downloads: 25, likes: 10 });
  });

  it('carries over counts, devices and likes stored in KV before the upgrade', async () => {
    const kv = createMockKv();
    const oldDevice = 'd'.repeat(32);
    const oldHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(oldDevice))))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 16); // same truncated hash the Worker keys devices by
    await kv.put('plugin-stats:v1', JSON.stringify({ 'postgame-notes': { downloads: 7, likes: 2 } }));
    await kv.put(`plugin-dl:postgame-notes:${oldHash}`, '1');
    await kv.put('plugin-likes:fan1', JSON.stringify(['postgame-notes']));
    const { env } = createStatsEnv(kv);
    mockFetch();
    expect((await stats(env))['postgame-notes']).toEqual({ downloads: 7, likes: 2 });
    // A device counted before the upgrade isn't counted again.
    expect(((await (await install(env, 'postgame-notes', oldDevice)).json()) as { counted: boolean }).counted).toBe(false);
    const like = (method: 'PUT' | 'DELETE') =>
      handleRequest(
        new Request('https://avatars.example/v1/plugins/postgame-notes/like', {
          method,
          headers: { Authorization: 'Bearer lip_valid_token_12345' },
        }),
        env
      );
    // fan1 already liked it in KV: liking again changes nothing, unliking removes it.
    expect(((await (await like('PUT')).json()) as { changed: boolean }).changed).toBe(false);
    expect(((await (await like('DELETE')).json()) as { changed: boolean }).changed).toBe(true);
    expect((await stats(env))['postgame-notes']).toEqual({ downloads: 7, likes: 1 });
  });

  it('answers 503 when the stats object is not configured', async () => {
    const env: Env = { AVATARS_KV: createMockKv() };
    mockFetch();
    expect((await handleRequest(new Request('https://avatars.example/v1/plugins/stats'), env)).status).toBe(503);
    expect((await install(env, 'zen-focus-theme', 'e'.repeat(32))).status).toBe(503);
  });

  it('lets signed-in users like and unlike once, and lists their likes', async () => {
    const { env } = createStatsEnv();
    mockFetch();
    const like = (method: 'PUT' | 'DELETE', id = 'postgame-notes', auth = 'Bearer lip_valid_token_12345') =>
      handleRequest(
        new Request(`https://avatars.example/v1/plugins/${id}/like`, { method, headers: auth ? { Authorization: auth } : {} }),
        env
      );
    expect((await like('PUT', 'postgame-notes', '')).status).toBe(401);
    expect((await like('PUT')).status).toBe(200);
    expect(((await (await like('PUT')).json()) as { changed: boolean }).changed).toBe(false);
    expect((await like('PUT', 'made-up-plugin')).status).toBe(404);
    expect((await stats(env))['postgame-notes'].likes).toBe(1);
    const mine = await handleRequest(
      new Request('https://avatars.example/v1/plugins/likes/me', { headers: { Authorization: 'Bearer lip_valid_token_12345' } }),
      env
    );
    expect(((await mine.json()) as { liked: string[] }).liked).toEqual(['postgame-notes']);
    expect((await like('DELETE')).status).toBe(200);
    expect((await stats(env))['postgame-notes'].likes).toBe(0);
  });

  it('refuses likes from banned accounts', async () => {
    const kv = createMockKv();
    await kv.put('ban:fan1', JSON.stringify({ reason: 'spam' }));
    const { env } = createStatsEnv(kv);
    mockFetch();
    const res = await handleRequest(
      new Request('https://avatars.example/v1/plugins/postgame-notes/like', {
        method: 'PUT',
        headers: { Authorization: 'Bearer lip_valid_token_12345' },
      }),
      env
    );
    expect(res.status).toBe(403);
  });
});
