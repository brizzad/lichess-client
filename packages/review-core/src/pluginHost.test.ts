import { describe, expect, it, vi } from 'vitest';
import {
  buildPluginPageRuntimeScript,
  createAndroidPluginHostTransport,
  createPluginHostApi,
  isValidPluginHostPattern,
  pluginHostAllowsUrl,
  sanitizePluginRequestHeaders,
  type PluginHostEvent,
  type PluginHostTransport,
} from './pluginHost.js';
import { buildEasyPluginApiRuntimeScript, buildPluginInjectionScript } from './easyPluginApi.js';
import { computeDefaultPluginEntry, validatePluginManifest } from './plugins.js';

describe('host patterns', () => {
  it('accepts host names, wildcards, local tools and ports', () => {
    for (const ok of ['api.example.com', '*.example.com', 'localhost', 'localhost:4455', '127.0.0.1', '192.168.1.20:8080', 'API.Twitch.TV']) {
      expect(isValidPluginHostPattern(ok), ok).toBe(true);
    }
  });
  it('rejects schemes, paths, bare wildcards and TLD wildcards', () => {
    for (const bad of ['https://api.example.com', 'example.com/api', '*', '*.com', 'com', '*.localhost', 'exa mple.com', '', 'example.com:99999', '*.1.2.3.4']) {
      expect(isValidPluginHostPattern(bad), bad).toBe(false);
    }
  });
  it('matches URLs against declared hosts', () => {
    const hosts = ['api.example.com', '*.twitch.tv', 'localhost:4455', '192.168.1.20'];
    expect(pluginHostAllowsUrl('https://api.example.com/v1?q=1', hosts)).toBe(true);
    expect(pluginHostAllowsUrl('https://example.com/', hosts)).toBe(false);
    expect(pluginHostAllowsUrl('https://evil-api.example.com/', hosts)).toBe(false);
    expect(pluginHostAllowsUrl('wss://irc-ws.chat.twitch.tv/', hosts)).toBe(true);
    expect(pluginHostAllowsUrl('https://twitch.tv/', hosts)).toBe(false);
    expect(pluginHostAllowsUrl('ws://localhost:4455', hosts)).toBe(true);
    expect(pluginHostAllowsUrl('ws://localhost:4456', hosts)).toBe(false);
    expect(pluginHostAllowsUrl('http://192.168.1.20:8080/x', hosts)).toBe(true);
    // Public hosts must be encrypted.
    expect(pluginHostAllowsUrl('http://api.example.com/', hosts)).toBe(false);
    expect(pluginHostAllowsUrl('https://user:pw@api.example.com/', hosts)).toBe(false);
    expect(pluginHostAllowsUrl('file:///etc/passwd', hosts)).toBe(false);
    expect(pluginHostAllowsUrl('https://api.example.com/', [])).toBe(false);
  });
  it('drops identity and hop-by-hop headers', () => {
    expect(
      sanitizePluginRequestHeaders({ Cookie: 'a=b', Authorization: 'Bearer x', 'Content-Type': 'text/plain', Host: 'x', 'Sec-Fetch-Mode': 'cors', bad: 'a\r\nb' })
    ).toEqual({ authorization: 'Bearer x', 'content-type': 'text/plain' });
  });
});

describe('manifest: network, background, libraries', () => {
  const base = {
    id: 'stream-tools',
    name: 'Stream Tools',
    version: '1.0.0',
    author: 'me',
    description: 'Sends finished games to my overlay.',
    category: 'utility',
  };
  it('accepts a full plugin', () => {
    const res = validatePluginManifest({
      ...base,
      permissions: ['lichess-dom', 'network', 'background', 'notifications'],
      hosts: ['localhost:4455', 'API.example.com'],
      entry: { script: 'content.js', background: 'background.js', libraries: ['lib/chart.js'] },
    });
    expect(res.errors).toEqual([]);
    expect(res.manifest?.hosts).toEqual(['localhost:4455', 'api.example.com']);
    expect(res.manifest?.entry?.libraries).toEqual(['lib/chart.js']);
    expect(res.manifest?.entry?.background).toBe('background.js');
  });
  it('requires hosts for network, network for hosts, and background for entry.background', () => {
    expect(validatePluginManifest({ ...base, permissions: ['network'] }).errors.join(' ')).toMatch(/hosts/);
    expect(validatePluginManifest({ ...base, permissions: [], hosts: ['a.example.com'] }).errors.join(' ')).toMatch(/network/);
    expect(validatePluginManifest({ ...base, permissions: [], entry: { background: 'bg.js' } }).errors.join(' ')).toMatch(/background/);
    expect(validatePluginManifest({ ...base, permissions: ['network'], hosts: ['https://x.com'] }).valid).toBe(false);
    expect(validatePluginManifest({ ...base, permissions: [], entry: { libraries: ['../x.js'] } }).valid).toBe(false);
  });
  it('scaffolds background.js for background plugins', () => {
    expect(computeDefaultPluginEntry(['background'])?.background).toBe('background.js');
  });
});

function fakeHost(overrides: Partial<PluginHostTransport> = {}) {
  const subs = new Set<(e: PluginHostEvent) => void>();
  const calls: Array<{ pluginId: string; method: string; args: any }> = [];
  const host: PluginHostTransport = {
    platform: 'desktop',
    capabilities: ['net', 'socket', 'data', 'messages', 'notify', 'assets'],
    assetBase: (id) => `lichessclient://plugin/${id}/`,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    async call(pluginId, method, args) {
      calls.push({ pluginId, method, args });
      if (method === 'net.fetch') {
        return { status: 200, statusText: 'OK', headers: [['content-type', 'application/json']], body: new TextEncoder().encode('{"ok":true}'), url: (args as any).url };
      }
      if (method === 'socket.open') return { socketId: 's1' };
      if (method === 'data.get') return 42;
      return true;
    },
    ...overrides,
  };
  const emit = (e: PluginHostEvent) => subs.forEach((fn) => fn(e));
  return { host, calls, emit, subs };
}

describe('createPluginHostApi', () => {
  it('fetches through the host and returns a real Response', async () => {
    const { host, calls } = fakeHost();
    const api: any = createPluginHostApi('p1', ['network'], host, () => {});
    const res = await api.net.fetch('https://api.example.com/x', { method: 'post', json: { a: 1 }, headers: { 'X-Key': 'k' } });
    expect(await res.json()).toEqual({ ok: true });
    expect(res.url).toBe('https://api.example.com/x');
    expect(calls[0]).toMatchObject({ pluginId: 'p1', method: 'net.fetch', args: { method: 'POST', body: '{"a":1}', headers: { 'X-Key': 'k', 'content-type': 'application/json' } } });
  });
  it('explains a missing permission or platform', async () => {
    const { host } = fakeHost();
    const api: any = createPluginHostApi('p1', ['storage'], host, () => {});
    await expect(api.net.fetch('https://x.example.com')).rejects.toThrow(/"network" permission/);
    const web: any = createPluginHostApi('p1', ['network'], null, () => {});
    await expect(web.net.fetch('https://x.example.com')).rejects.toThrow(/desktop app and Android/);
    const android: any = createPluginHostApi('p1', ['network'], { ...host, platform: 'android', capabilities: ['net', 'data'] }, () => {});
    expect(() => android.net.socket('wss://x.example.com')).toThrow(/not supported on this platform \(android\)/);
  });
  it('routes messages and data changes to the right plugin and cleans up', () => {
    const { host, emit, subs } = fakeHost();
    const cleanups: Array<() => void> = [];
    const api: any = createPluginHostApi('p1', null, host, (fn) => cleanups.push(fn));
    const got: unknown[] = [];
    api.messages.on((d: unknown, from: string) => got.push([d, from]));
    api.data.onChange((k: string, v: unknown) => got.push([k, v]));
    emit({ type: 'message', pluginId: 'other', data: 'nope', from: 'page' });
    emit({ type: 'message', pluginId: 'p1', data: { hi: 1 }, from: 'background' });
    emit({ type: 'data', pluginId: 'p1', key: 'score', value: 3 });
    expect(got).toEqual([[{ hi: 1 }, 'background'], ['score', 3]]);
    cleanups.forEach((fn) => fn());
    expect(subs.size).toBe(0);
  });
  it('gives sockets a WebSocket-like interface and queues sends until open', async () => {
    const { host, calls, emit } = fakeHost();
    const api: any = createPluginHostApi('p1', ['network'], host, () => {});
    const sock = api.net.socket('ws://localhost:4455');
    const seen: string[] = [];
    sock.onopen = () => seen.push('open');
    sock.addEventListener('message', (e: any) => seen.push('msg:' + e.data));
    sock.onclose = (e: any) => seen.push('close:' + e.code);
    sock.send('early');
    await new Promise((r) => setTimeout(r, 0));
    emit({ type: 'socket', pluginId: 'p1', socketId: 's1', event: 'open' });
    emit({ type: 'socket', pluginId: 'p1', socketId: 's1', event: 'message', data: 'hello' });
    emit({ type: 'socket', pluginId: 'p1', socketId: 's1', event: 'close', code: 1000 });
    expect(seen).toEqual(['open', 'msg:hello', 'close:1000']);
    expect(calls.find((c) => c.method === 'socket.send')?.args).toEqual({ socketId: 's1', data: 'early' });
    expect(sock.readyState).toBe(3);
  });
  it('reads bundled assets and makes blob URLs', async () => {
    const { host, calls } = fakeHost({
      async call(_id, method, args) {
        calls.push({ pluginId: _id, method, args });
        return { bytes: new TextEncoder().encode('{"a":1}'), type: 'application/json' };
      },
    });
    const api: any = createPluginHostApi('p1', null, host, () => {});
    expect(await api.assets.json('data/x.json')).toEqual({ a: 1 });
    expect(calls[0]).toMatchObject({ method: 'assets.read', args: { path: 'data/x.json' } });
    const url = await api.assets.blobUrl('./data/x.json');
    expect(url.startsWith('blob:')).toBe(true);
    expect(await api.assets.blobUrl('data/x.json')).toBe(url);
    await expect(api.assets.read('../secret')).rejects.toThrow(/relative to the plugin folder/);
  });
  it('builds asset URLs inside the plugin folder only', () => {
    const { host } = fakeHost();
    const api: any = createPluginHostApi('p1', null, host, () => {});
    expect(api.assets.url('img/logo one.png')).toBe('lichessclient://plugin/p1/img/logo%20one.png');
    expect(api.assets.url('../other/x.png')).toBeNull();
  });
});

describe('Android transport', () => {
  it('round-trips calls with bytes as base64', async () => {
    const w: any = {};
    vi.stubGlobal('window', w);
    const sent: any[] = [];
    const bridge = {
      call: (reqId: string, pluginId: string, method: string, argsJson: string) => sent.push({ reqId, pluginId, method, args: JSON.parse(argsJson) }),
      capabilities: () => '["net","data"]',
    };
    const t = createAndroidPluginHostTransport(bridge);
    expect(t.capabilities).toEqual(['net', 'data']);
    const p = t.call('p1', 'net.fetch', { body: new Uint8Array([104, 105]) });
    expect(sent[0].args.body).toEqual({ __b64: 'aGk=' });
    w.__outpostAndroidHost.resolve(sent[0].reqId, true, JSON.stringify({ status: 200, body: { __b64: 'aGk=' } }));
    const res: any = await p;
    expect(Array.from(res.body)).toEqual([104, 105]);
    const failed = t.call('p1', 'data.get', {});
    w.__outpostAndroidHost.resolve(sent[1].reqId, false, JSON.stringify('nope'));
    await expect(failed).rejects.toThrow('nope');
    vi.unstubAllGlobals();
  });
});

describe('runtimes still compile', () => {
  it('Lichess runtime, injection wrapper and page runtime are valid JavaScript', () => {
    expect(() => new Function(buildEasyPluginApiRuntimeScript())).not.toThrow();
    expect(() => new Function(buildPluginInjectionScript({ id: 'p1', script: 'Outpost.net', permissions: ['network'], allowDuringLiveGames: false }))).not.toThrow();
    expect(() => new Function(buildPluginPageRuntimeScript('p1'))).not.toThrow();
  });
});

describe('validated (inline) plugin scripts', () => {
  const params = ['Outpost', 'LC', 'LichessPlugin', 'window', 'document'];
  const isBody = (src: string) => {
    try {
      new Function(...params, src);
      return true;
    } catch {
      return false;
    }
  };
  it('rejects sources that try to close the wrapper early', () => {
    for (const escape of [
      '}); window.pwned = 1; (function(){',
      '}).call(window); window.pwned = 1; (function(){',
      '} window.pwned = 1; {',
      'x = 1 // }\n}); pwned(); ({',
      '`',
      '/*',
    ]) {
      expect(isBody(escape), escape).toBe(false);
    }
    expect(isBody('// ends in a comment')).toBe(true);
    expect(isBody('const x = "}"; return x')).toBe(true);
  });
  it('embeds a validated source as code, still inside the gate', () => {
    const script = buildPluginInjectionScript({ id: 'p1', script: 'window.__ran = typeof Outpost;', permissions: [], allowDuringLiveGames: false, sourceValidated: true });
    expect(script).not.toContain('new Function');
    expect(script).toContain('__lichessClientRunWhenSafe("p1", false, () => {');
    const w: any = {
      __lichessClientRunWhenSafe: (_id: string, _live: boolean, fn: () => void) => fn(),
      __lichessClientCreateEasyApi: () => ({ sdk: {} }),
    };
    new Function('window', 'document', script.replace('(() => {', '((window) => {').replace(/\}\)\(\);$/, '})(window);'))(w, {});
    expect(w.__ran).toBe('object');
  });
});
