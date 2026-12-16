/**
 * Plugin "host" capabilities: what a full JavaScript plugin can do beyond the page it runs in.
 *
 *   Outpost.net.fetch / Outpost.net.socket   internet access to the hosts the manifest declares
 *   Outpost.data                             persistent storage shared by all of a plugin's parts
 *   Outpost.messages                         messaging between its Lichess script, page and background
 *   Outpost.notify / Outpost.openUrl         OS notifications, links in the system browser
 *   Outpost.assets                           read bundled files; blob: URLs for images/sounds on lichess.org
 *
 * The app (desktop main process, Android) enforces every rule; the checks here only give plugin
 * authors clear errors early. Plugin scripts on one page share a JavaScript world, so a plugin can
 * act as another installed plugin there: the effective limit is "what the installed, enabled
 * plugins were allowed", which is what the user approved.
 */

/** Most hosts one plugin may declare. */
export const MAX_PLUGIN_HOSTS = 32;

export const PLUGIN_NET_LIMITS = {
  maxRequestBytes: 4 * 1024 * 1024,
  maxResponseBytes: 16 * 1024 * 1024,
  timeoutMs: 30_000,
  maxRedirects: 5,
  maxSocketsPerPlugin: 8,
  maxSocketMessageBytes: 1024 * 1024,
} as const;

/** Total size of one plugin's Outpost.data (JSON), and of one value. */
export const PLUGIN_DATA_MAX_BYTES = 5 * 1024 * 1024;

/** Request headers a plugin may not set (the app owns them, or they carry the user's identity). */
export const FORBIDDEN_PLUGIN_REQUEST_HEADERS: readonly string[] = [
  'cookie',
  'cookie2',
  'host',
  'connection',
  'content-length',
  'keep-alive',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'origin',
  'referer',
  'via',
];

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const HOSTNAME_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

interface ParsedHostPattern {
  wildcard: boolean;
  host: string;
  port: string | null;
}

function parseHostPattern(raw: string): ParsedHostPattern | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (!s || s.length > 253) return null;
  const m = /^(\*\.)?([^:/\s]+)(?::(\d{1,5}))?$/.exec(s);
  if (!m) return null;
  const wildcard = Boolean(m[1]);
  const host = m[2];
  const port = m[3] ?? null;
  if (port !== null && (Number(port) < 1 || Number(port) > 65535)) return null;
  if (IPV4.test(host)) return wildcard ? null : { wildcard, host, port };
  if (host === 'localhost') return wildcard ? null : { wildcard, host, port };
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((l) => HOSTNAME_LABEL.test(l))) return null;
  // "*.com" or "*.co" would mean "most of the internet"; a wildcard needs a real domain under it.
  if (wildcard && labels.length < 2) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null;
  return { wildcard, host, port };
}

/**
 * A manifest `hosts` entry: "api.example.com", "*.example.com", "localhost:4455",
 * "192.168.1.20:8080". No schemes, paths or bare wildcards.
 */
export function isValidPluginHostPattern(raw: string): boolean {
  return parseHostPattern(raw) !== null;
}

function isLocalOrIpHost(host: string): boolean {
  return LOCAL_HOSTS.has(host) || IPV4.test(host);
}

/**
 * Whether a plugin that declared `hosts` may reach `rawUrl` through Outpost.net.
 * https/wss reach any declared host; plain http/ws only localhost and IP addresses (local tools
 * such as OBS, a stream deck or a dev server), since the public internet should be encrypted.
 */
export function pluginHostAllowsUrl(rawUrl: string, hosts: readonly string[] | undefined): boolean {
  if (!hosts || hosts.length === 0) return false;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  const secure = url.protocol === 'https:' || url.protocol === 'wss:';
  const plain = url.protocol === 'http:' || url.protocol === 'ws:';
  if (!secure && !plain) return false;
  const host = url.hostname.toLowerCase();
  if (plain && !isLocalOrIpHost(host)) return false;
  const port = url.port || (secure ? '443' : '80');
  for (const raw of hosts) {
    const p = parseHostPattern(raw);
    if (!p) continue;
    if (p.port !== null && p.port !== port) continue;
    if (p.wildcard ? host.endsWith('.' + p.host) : host === p.host || (p.host === '::1' && host === '[::1]')) {
      return true;
    }
  }
  return false;
}

/** Drops headers a plugin may not set and anything that isn't a plain string header. */
export function sanitizePluginRequestHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  const entries: Array<[unknown, unknown]> = Array.isArray(raw)
    ? (raw as Array<[unknown, unknown]>)
    : Object.entries(raw as Record<string, unknown>);
  for (const pair of entries.slice(0, 64)) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const [k, v] = pair;
    if (typeof k !== 'string' || typeof v !== 'string') continue;
    const name = k.trim().toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]{1,100}$/.test(name)) continue;
    if (FORBIDDEN_PLUGIN_REQUEST_HEADERS.includes(name) || name.startsWith('sec-') || name.startsWith('proxy-')) continue;
    if (/[\r\n\0]/.test(v) || v.length > 8192) continue;
    out[name] = v;
  }
  return out;
}

/** The app side of the plugin host, as exposed to pages (desktop preload, or the Android adapter). */
export interface PluginHostTransport {
  call(pluginId: string, method: string, args: unknown): Promise<unknown>;
  subscribe(listener: (event: PluginHostEvent) => void): () => void;
  assetBase(pluginId: string): string | null;
  platform: string;
  capabilities: string[];
}

export type PluginHostEvent =
  | { type: 'message'; pluginId: string; data: unknown; from: string }
  | { type: 'data'; pluginId: string; key: string; value: unknown }
  | {
      type: 'socket';
      pluginId: string;
      socketId: string;
      event: 'open' | 'message' | 'close' | 'error';
      data?: unknown;
      code?: number;
      reason?: string;
      protocol?: string;
    };

/**
 * Builds a plugin's host API (Outpost.net, .data, .messages, ...). SELF-CONTAINED: it is
 * serialized with Function.prototype.toString() into page runtimes, so it must not reference
 * anything outside its own body (no imports, no module constants).
 *
 * `permissions` null means "unknown here, the host decides" (plugin pages and background pages).
 */
export function createPluginHostApi(
  pluginId: string,
  permissions: readonly string[] | null,
  host: PluginHostTransport | null | undefined,
  registerCleanup: (fn: () => void) => void
): Record<string, unknown> {
  const granted = permissions ? new Set(permissions) : null;
  const caps = host && Array.isArray(host.capabilities) ? host.capabilities : [];

  function fail(message: string): never {
    throw new Error('[Outpost] ' + pluginId + ': ' + message);
  }
  function need(permission: string, what: string): void {
    if (!host) fail(what + ' is not available here (desktop app and Android only).');
    if (granted && !granted.has(permission)) {
      fail(what + ' needs the "' + permission + '" permission in manifest.json.');
    }
  }
  function needCap(cap: string, what: string): void {
    if (!caps.includes(cap)) fail(what + ' is not supported on this platform (' + (host ? host.platform : 'web') + ').');
  }

  const listeners = { message: new Set<(d: unknown, from: string) => void>(), data: new Set<(k: string, v: unknown) => void>() };
  const sockets = new Map<string, any>();
  const blobUrls = new Map<string, Promise<string>>();
  let unsubscribe: (() => void) | null = null;
  function ensureSubscribed(): void {
    if (unsubscribe || !host) return;
    unsubscribe = host.subscribe((ev: any) => {
      if (!ev || ev.pluginId !== pluginId) return;
      if (ev.type === 'message') {
        for (const fn of Array.from(listeners.message)) {
          try { fn(ev.data, ev.from); } catch (e) { console.error('[Outpost]', e); }
        }
      } else if (ev.type === 'data') {
        for (const fn of Array.from(listeners.data)) {
          try { fn(ev.key, ev.value); } catch (e) { console.error('[Outpost]', e); }
        }
      } else if (ev.type === 'socket') {
        const s = sockets.get(ev.socketId);
        if (s) s.__dispatch(ev);
      }
    });
    registerCleanup(() => {
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
      for (const s of Array.from(sockets.values())) {
        try { s.close(); } catch {}
      }
    });
  }

  function cleanAssetPath(relPath: unknown): string {
    const clean = String(relPath || '').replace(/^\.?\/+/, '');
    if (!clean || clean.split('/').some((seg) => seg === '..' || seg === '')) fail('asset paths are relative to the plugin folder, e.g. "img/logo.png".');
    return clean;
  }
  async function readAsset(relPath: unknown): Promise<{ bytes: Uint8Array; type: string }> {
    needCap('assets', 'Outpost.assets');
    const res: any = await host!.call(pluginId, 'assets.read', { path: cleanAssetPath(relPath) });
    return { bytes: res.bytes, type: res.type || 'application/octet-stream' };
  }

  async function toBytes(body: unknown): Promise<Uint8Array | string | null> {
    if (body === undefined || body === null) return null;
    if (typeof body === 'string') return body;
    if (body instanceof Uint8Array) return body;
    if (body instanceof ArrayBuffer) return new Uint8Array(body);
    if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
    if (typeof Blob !== 'undefined' && body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return body.toString();
    return fail('net.fetch body must be a string, ArrayBuffer, typed array, Blob or URLSearchParams.');
  }

  function headersToObject(h: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    if (!h) return out;
    if (typeof Headers !== 'undefined' && h instanceof Headers) {
      h.forEach((v, k) => { out[k] = v; });
    } else if (Array.isArray(h)) {
      for (const pair of h) if (Array.isArray(pair) && pair.length >= 2) out[String(pair[0])] = String(pair[1]);
    } else if (typeof h === 'object') {
      for (const [k, v] of Object.entries(h as Record<string, unknown>)) if (v !== undefined) out[k] = String(v);
    }
    return out;
  }

  async function netFetch(input: unknown, init?: Record<string, any>): Promise<Response> {
    need('network', 'Outpost.net.fetch');
    const opts = init || {};
    const url = typeof input === 'string' ? input : input && typeof (input as any).url === 'string' ? (input as any).url : String(input);
    const headers = headersToObject(opts.headers);
    let body = await toBytes(opts.body);
    if (opts.json !== undefined) {
      body = JSON.stringify(opts.json);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
    }
    const res: any = await host!.call(pluginId, 'net.fetch', {
      url,
      method: typeof opts.method === 'string' ? opts.method.toUpperCase() : 'GET',
      headers,
      body,
      timeoutMs: typeof opts.timeout === 'number' ? opts.timeout : undefined,
    });
    const nullBody = [101, 204, 205, 304].includes(res.status);
    const response = new Response(nullBody ? null : res.body, {
      status: res.status >= 200 && res.status <= 599 ? res.status : 502,
      statusText: res.statusText || '',
      headers: res.headers || [],
    });
    try {
      Object.defineProperty(response, 'url', { value: res.url || url });
      Object.defineProperty(response, 'redirected', { value: Boolean(res.redirected) });
    } catch {}
    return response;
  }

  function netSocket(url: string, protocols?: string | string[]): any {
    need('network', 'Outpost.net.socket');
    needCap('socket', 'Outpost.net.socket');
    ensureSubscribed();
    const handlers: Record<string, Set<(e: any) => void>> = { open: new Set(), message: new Set(), close: new Set(), error: new Set() };
    let socketId: string | null = null;
    const queue: unknown[] = [];
    const sock: any = {
      url: String(url),
      readyState: 0,
      protocol: '',
      binaryType: 'arraybuffer',
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      CONNECTING: 0,
      OPEN: 1,
      CLOSING: 2,
      CLOSED: 3,
      addEventListener(type: string, fn: (e: any) => void) { if (handlers[type]) handlers[type].add(fn); },
      removeEventListener(type: string, fn: (e: any) => void) { if (handlers[type]) handlers[type].delete(fn); },
      send(data: unknown) {
        if (sock.readyState >= 2) fail('socket is closed.');
        const payload = typeof data === 'string' ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : String(data);
        if (sock.readyState === 0 || !socketId) queue.push(payload);
        else void host!.call(pluginId, 'socket.send', { socketId, data: payload }).catch(() => {});
      },
      close(code?: number, reason?: string) {
        if (sock.readyState >= 2) return;
        sock.readyState = 2;
        if (socketId) void host!.call(pluginId, 'socket.close', { socketId, code, reason }).catch(() => {});
      },
      __dispatch(ev: any) {
        let event: any;
        if (ev.event === 'open') {
          sock.readyState = 1;
          sock.protocol = ev.protocol || '';
          event = { type: 'open', target: sock };
          for (const m of queue.splice(0)) sock.send(m);
        } else if (ev.event === 'message') {
          let data = ev.data;
          if (data instanceof Uint8Array && sock.binaryType === 'blob') data = new Blob([data as BlobPart]);
          else if (data instanceof Uint8Array) data = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
          event = { type: 'message', data, target: sock };
        } else if (ev.event === 'close') {
          sock.readyState = 3;
          if (socketId) sockets.delete(socketId);
          event = { type: 'close', code: ev.code || 1006, reason: ev.reason || '', wasClean: ev.code === 1000, target: sock };
        } else {
          event = { type: 'error', message: ev.reason || 'socket error', target: sock };
        }
        const prop = sock['on' + event.type];
        if (typeof prop === 'function') {
          try { prop.call(sock, event); } catch (e) { console.error('[Outpost]', e); }
        }
        for (const fn of Array.from(handlers[event.type] || [])) {
          try { fn.call(sock, event); } catch (e) { console.error('[Outpost]', e); }
        }
      },
    };
    host!
      .call(pluginId, 'socket.open', { url: String(url), protocols: protocols === undefined ? [] : ([] as string[]).concat(protocols) })
      .then((res: any) => {
        socketId = String(res.socketId);
        sockets.set(socketId, sock);
        if (sock.readyState === 2) void host!.call(pluginId, 'socket.close', { socketId }).catch(() => {});
        if (res.pending) for (const ev of res.pending) sock.__dispatch(ev);
      })
      .catch((err: unknown) => {
        sock.__dispatch({ event: 'error', reason: err instanceof Error ? err.message : String(err) });
        sock.__dispatch({ event: 'close', code: 1006, reason: 'connect failed' });
      });
    return sock;
  }

  function on<T extends (...a: any[]) => void>(set: Set<T>, fn: T): () => void {
    if (typeof fn !== 'function') return () => {};
    ensureSubscribed();
    set.add(fn);
    const off = () => { set.delete(fn); };
    registerCleanup(off);
    return off;
  }

  const call = (method: string, args?: unknown): Promise<any> => {
    if (!host) return Promise.reject(new Error('[Outpost] ' + method + ' is not available here (desktop app and Android only).'));
    return host.call(pluginId, method, args === undefined ? {} : args);
  };

  return {
    pluginId,
    host: { platform: host ? host.platform : 'web', capabilities: caps.slice() },
    net: {
      fetch: netFetch,
      socket: netSocket,
    },
    data: {
      get: (key: string) => call('data.get', { key: String(key) }),
      set: (key: string, value: unknown) => call('data.set', { key: String(key), value: value === undefined ? null : JSON.parse(JSON.stringify(value)) }),
      remove: (key: string) => call('data.remove', { key: String(key) }),
      all: () => call('data.all'),
      onChange: (fn: (key: string, value: unknown) => void) => on(listeners.data, fn),
    },
    messages: {
      send: (data: unknown) => {
        if (!caps.includes('messages')) return Promise.resolve(false);
        return call('messages.send', { data: data === undefined ? null : JSON.parse(JSON.stringify(data)) });
      },
      on: (fn: (data: unknown, from: string) => void) => on(listeners.message, fn),
    },
    notify: (title: unknown, body?: unknown) => {
      need('notifications', 'Outpost.notify');
      return call('notify', { title: String(title ?? ''), body: body === undefined ? '' : String(body) });
    },
    openUrl: (url: unknown) => call('openUrl', { url: String(url ?? '') }),
    assets: {
      /** Direct URL, for the plugin's own pages and background page (not lichess.org: use blobUrl). */
      url: (relPath: string) => {
        const base = host ? host.assetBase(pluginId) : null;
        if (!base) return null;
        let clean: string;
        try { clean = cleanAssetPath(relPath); } catch { return null; }
        return base + clean.split('/').map(encodeURIComponent).join('/');
      },
      read: async (relPath: string) => (await readAsset(relPath)).bytes,
      text: async (relPath: string) => new TextDecoder().decode((await readAsset(relPath)).bytes),
      json: async (relPath: string) => JSON.parse(new TextDecoder().decode((await readAsset(relPath)).bytes)),
      /** A blob: URL for <img>, <audio>, CSS backgrounds: works on lichess.org too. */
      blobUrl: (relPath: string) => {
        const key = cleanAssetPath(relPath);
        let p = blobUrls.get(key);
        if (!p) {
          p = readAsset(key).then(({ bytes, type }) => URL.createObjectURL(new Blob([bytes as BlobPart], { type })));
          blobUrls.set(key, p);
          p.catch(() => blobUrls.delete(key));
          registerCleanup(() => { void p!.then((u) => URL.revokeObjectURL(u)).catch(() => {}); blobUrls.delete(key); });
        }
        return p;
      },
    },
  };
}

/**
 * Adapter for Android: a @JavascriptInterface object with call(reqId, pluginId, method, argsJson);
 * the app answers through window.__outpostAndroidHost.resolve(reqId, ok, json). Bytes travel as
 * {"__b64": "..."}. SELF-CONTAINED (serialized into the Lichess runtime).
 */
export function createAndroidPluginHostTransport(bridge: {
  call(reqId: string, pluginId: string, method: string, argsJson: string): void;
  capabilities?(): string;
}): PluginHostTransport {
  const w = window as any;
  const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const subs = new Set<(e: any) => void>();
  let seq = 0;
  const toB64 = (u8: Uint8Array): string => {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + 0x8000)));
    return btoa(s);
  };
  const fromB64 = (b64: string): Uint8Array => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const encode = (v: any): any => {
    if (v instanceof Uint8Array) return { __b64: toB64(v) };
    if (Array.isArray(v)) return v.map(encode);
    if (v && typeof v === 'object') {
      const o: any = {};
      for (const k of Object.keys(v)) o[k] = encode(v[k]);
      return o;
    }
    return v;
  };
  const decode = (v: any): any => {
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.__b64 === 'string' && Object.keys(v).length === 1) return fromB64(v.__b64);
    if (Array.isArray(v)) return v.map(decode);
    if (v && typeof v === 'object') {
      const o: any = {};
      for (const k of Object.keys(v)) o[k] = decode(v[k]);
      return o;
    }
    return v;
  };
  if (!w.__outpostAndroidHost) {
    w.__outpostAndroidHost = {
      resolve(reqId: string, ok: boolean, json: string) {
        const p = pending.get(reqId);
        if (!p) return;
        pending.delete(reqId);
        let value: any = null;
        try { value = decode(JSON.parse(json)); } catch {}
        if (ok) p.resolve(value);
        else p.reject(new Error(typeof value === 'string' ? value : 'Request failed'));
      },
      emit(json: string) {
        let ev: any;
        try { ev = decode(JSON.parse(json)); } catch { return; }
        for (const fn of Array.from(subs)) { try { fn(ev); } catch {} }
      },
    };
  }
  let caps: string[] = ['data'];
  try { caps = JSON.parse(bridge.capabilities ? bridge.capabilities() : '["data"]'); } catch {}
  return {
    platform: 'android',
    capabilities: caps,
    assetBase: () => null,
    subscribe(fn) {
      subs.add(fn);
      return () => { subs.delete(fn); };
    },
    call(pluginId, method, args) {
      return new Promise((resolve, reject) => {
        const reqId = 'r' + ++seq + '_' + Date.now();
        pending.set(reqId, { resolve, reject });
        try {
          bridge.call(reqId, pluginId, method, JSON.stringify(encode(args)));
        } catch (e) {
          pending.delete(reqId);
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      });
    },
  };
}

/** JS that defines window.__outpostCreateHostApi (and the Android adapter) in a page runtime. */
export function buildPluginHostApiRuntimeSource(): string {
  return `
window.__outpostCreateHostApi = ${createPluginHostApi.toString()};
window.__outpostCreateAndroidHostTransport = ${createAndroidPluginHostTransport.toString()};
window.__outpostGetPluginHost = function() {
  if (window.__outpostPluginHost) return window.__outpostPluginHost;
  if (window.OutpostPluginHostAndroid && typeof window.OutpostPluginHostAndroid.call === 'function') {
    if (!window.__outpostAndroidTransport) window.__outpostAndroidTransport = window.__outpostCreateAndroidHostTransport(window.OutpostPluginHostAndroid);
    return window.__outpostAndroidTransport;
  }
  return null;
};
`;
}

/**
 * Runtime for a plugin's own pages and its background page (desktop): defines window.Outpost
 * (and window.OutpostSDK.definePlugin) with the host API. The app decides the plugin from the
 * page's address, so the id here is informational.
 */
export function buildPluginPageRuntimeScript(pluginId: string): string {
  return `(() => {
  if (window.Outpost && window.Outpost.__pageRuntime) return;
  ${buildPluginHostApiRuntimeSource()}
  const id = ${JSON.stringify(pluginId)};
  const cleanups = [];
  const api = window.__outpostCreateHostApi(id, null, window.__outpostGetPluginHost(), (fn) => cleanups.push(fn));
  api.__pageRuntime = true;
  api.back = () => { try { window.lichessReviewDesktop && window.lichessReviewDesktop.backToLichess(); } catch {} };
  window.Outpost = api;
  window.OutpostSDK = {
    definePlugin(manifest, setup) {
      try {
        const teardown = typeof setup === 'function' ? setup(Object.assign({ manifest }, api)) : undefined;
        if (typeof teardown === 'function') cleanups.push(teardown);
      } catch (e) { console.error('[OutpostSDK]', e); }
    },
  };
  window.addEventListener('pagehide', () => { for (const fn of cleanups.splice(0)) { try { fn(); } catch {} } });
})();`;
}
