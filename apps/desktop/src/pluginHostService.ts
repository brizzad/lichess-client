import { BrowserWindow, ipcMain, Notification, shell, type WebContents } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  PLUGIN_DATA_MAX_BYTES,
  PLUGIN_NET_LIMITS,
  isValidPluginId,
  pluginHostAllowsUrl,
  sanitizePluginRequestHeaders,
  type InstalledPlugin,
  type PluginHostEvent,
} from '@lichessreview/review-core';
import type { PluginManager } from './pluginManager';

/**
 * The desktop side of Outpost.net / .data / .messages / .notify / .openUrl / background pages.
 * Every call is checked here: the plugin must be installed, enabled and not taken down, must have
 * declared the permission, and network calls may only reach the manifest's "hosts".
 *
 * Who is calling:
 *  - a plugin page or background page (lichessclient://plugin/<id>/...): the id comes from the
 *    address, so it can't be faked;
 *  - lichess.org or Game Review: plugin scripts share one JavaScript world there, so the id is the
 *    one the script's runtime was created with. A script could claim another installed plugin's id,
 *    which is why that plugin must also be enabled and actually inject a script into that page.
 */

interface Deps {
  scheme: string;
  pluginHost: string;
  appHost: string;
  lichessOrigin: string;
  partition: string;
  preloadPath: string;
  userDataDir: string;
  getPluginManager: () => PluginManager;
  getMainWindow: () => BrowserWindow | null;
  mimeTypes: Record<string, string>;
}

interface Caller {
  plugin: InstalledPlugin;
  wc: WebContents;
  from: 'lichess' | 'review' | 'page' | 'background';
}

interface OpenSocket {
  ws: WebSocket;
  pluginId: string;
  owner: WebContents;
}

export class PluginHostService {
  private readonly dataCache = new Map<string, Record<string, unknown>>();
  private readonly sockets = new Map<string, OpenSocket>();
  private readonly backgrounds = new Map<string, { win: BrowserWindow; crashes: number[] }>();
  private readonly lastNotify = new Map<string, number>();
  private readonly lastOpenUrl = new Map<string, number>();
  private socketSeq = 0;
  private readonly trackedOwners = new WeakSet<WebContents>();

  constructor(private readonly deps: Deps) {}

  register(): void {
    ipcMain.handle('plugin-host:call', async (event, rawId: unknown, rawMethod: unknown, rawArgs: unknown) => {
      const method = typeof rawMethod === 'string' ? rawMethod : '';
      const args = rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : {};
      try {
        const caller = this.resolveCaller(event, typeof rawId === 'string' ? rawId : '');
        return await this.dispatch(caller, method, args);
      } catch (err) {
        // Shown in the terminal when you run Outpost from source, so plugin authors see why a call failed.
        console.warn(`[plugin ${String(rawId) || '?'}] ${method} failed: ${err instanceof Error ? err.message : String(err)}`);
        throw err;
      }
    });
  }

  // ---------------------------------------------------------------- callers

  private resolveCaller(event: Electron.IpcMainInvokeEvent, claimedId: string): Caller {
    const wc = event.sender;
    if (!event.senderFrame || event.senderFrame !== wc.mainFrame) throw new Error('Plugin calls must come from the top page.');
    const mainWin = this.deps.getMainWindow();
    const isMain = Boolean(mainWin && !mainWin.isDestroyed() && mainWin.webContents === wc);
    const bgEntry = [...this.backgrounds.entries()].find(([, b]) => !b.win.isDestroyed() && b.win.webContents === wc);
    if (!isMain && !bgEntry) throw new Error('Unknown caller.');

    let url: URL;
    try {
      url = new URL(event.senderFrame.url);
    } catch {
      throw new Error('Unknown caller.');
    }
    const { scheme, pluginHost, appHost, lichessOrigin } = this.deps;
    let pluginId = claimedId;
    let from: Caller['from'];
    if (url.protocol === `${scheme}:` && url.hostname === pluginHost) {
      pluginId = decodeURIComponent(url.pathname.split('/').filter(Boolean)[0] || '');
      from = bgEntry ? 'background' : 'page';
      if (bgEntry && bgEntry[0] !== pluginId) throw new Error('Unknown caller.');
    } else if (isMain && url.origin === lichessOrigin) {
      from = 'lichess';
    } else if (isMain && url.protocol === `${scheme}:` && url.hostname === appHost && url.pathname === '/review.html') {
      from = 'review';
    } else {
      throw new Error('Plugins can only call Outpost from Lichess, Game Review or their own pages.');
    }

    if (!isValidPluginId(pluginId)) throw new Error('Unknown plugin.');
    const plugin = this.deps.getPluginManager().listPlugins().find((p) => p.manifest.id === pluginId);
    if (!plugin || plugin.builtin || !plugin.enabled || plugin.revoked) {
      throw new Error(`Plugin "${pluginId}" is not installed and enabled.`);
    }
    if (from === 'lichess' || from === 'review') {
      const perm = from === 'lichess' ? 'lichess-dom' : 'review-hook';
      if (!plugin.manifest.permissions.includes(perm) || !plugin.manifest.entry?.script) {
        throw new Error(`Plugin "${pluginId}" doesn't run on this page.`);
      }
    }
    return { plugin, wc, from };
  }

  private requirePermission(caller: Caller, permission: string, what: string): void {
    if (!caller.plugin.manifest.permissions.includes(permission as never)) {
      throw new Error(`${what} needs the "${permission}" permission in manifest.json.`);
    }
  }

  private async dispatch(caller: Caller, method: string, args: Record<string, unknown>): Promise<unknown> {
    const id = caller.plugin.manifest.id;
    switch (method) {
      case 'net.fetch':
        this.requirePermission(caller, 'network', 'Outpost.net.fetch');
        return this.fetch(caller, args);
      case 'socket.open':
        this.requirePermission(caller, 'network', 'Outpost.net.socket');
        return this.openSocket(caller, args);
      case 'socket.send':
        return this.socketSend(caller, args);
      case 'socket.close':
        return this.socketClose(caller, args);
      case 'data.get':
        return this.readData(id)[String(args.key ?? '')] ?? null;
      case 'data.all':
        return { ...this.readData(id) };
      case 'data.set':
        return this.writeData(id, String(args.key ?? ''), args.value ?? null);
      case 'data.remove':
        return this.writeData(id, String(args.key ?? ''), undefined);
      case 'messages.send':
        this.broadcast(id, { type: 'message', pluginId: id, data: args.data ?? null, from: caller.from }, caller.wc);
        return true;
      case 'notify':
        this.requirePermission(caller, 'notifications', 'Outpost.notify');
        return this.notify(caller, args);
      case 'openUrl':
        return this.openUrl(caller, args);
      case 'assets.read':
        return this.readAsset(caller, args);
      default:
        throw new Error(`Unknown Outpost call "${method}".`);
    }
  }

  // ---------------------------------------------------------------- network

  private hostError(id: string, rawUrl: string): Error {
    let host = rawUrl;
    try {
      host = new URL(rawUrl).host;
    } catch {
      /* keep raw */
    }
    return new Error(
      `${id}: ${host} isn't in this plugin's "hosts" list (or uses plain http:// for a public server). Add it to manifest.json.`
    );
  }

  private async fetch(caller: Caller, args: Record<string, unknown>): Promise<unknown> {
    const id = caller.plugin.manifest.id;
    const hosts = caller.plugin.manifest.hosts ?? [];
    let url = typeof args.url === 'string' ? args.url : '';
    let method = typeof args.method === 'string' && /^[A-Z]{1,16}$/.test(args.method) ? args.method : 'GET';
    if (method === 'CONNECT' || method === 'TRACE' || method === 'TRACK') throw new Error(`Method ${method} is not allowed.`);
    const headers = sanitizePluginRequestHeaders(args.headers);
    if (!headers['user-agent']) headers['user-agent'] = `Outpost-Plugin/${id}`;
    let body: string | Uint8Array | undefined =
      typeof args.body === 'string' || args.body instanceof Uint8Array ? (args.body as string | Uint8Array) : undefined;
    const bodySize = typeof body === 'string' ? Buffer.byteLength(body) : body?.byteLength ?? 0;
    if (bodySize > PLUGIN_NET_LIMITS.maxRequestBytes) throw new Error('Request body is too large (4 MB max).');
    const timeoutMs = Math.min(
      PLUGIN_NET_LIMITS.timeoutMs * 4,
      Math.max(1000, typeof args.timeoutMs === 'number' ? args.timeoutMs : PLUGIN_NET_LIMITS.timeoutMs)
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      for (let redirects = 0; ; redirects++) {
        if (!pluginHostAllowsUrl(url, hosts)) throw this.hostError(id, url);
        const res = await fetch(url, {
          method,
          headers,
          body: method === 'GET' || method === 'HEAD' ? undefined : (body as BodyInit | undefined),
          redirect: 'manual',
          signal: controller.signal,
        });
        const location = res.headers.get('location');
        if ([301, 302, 303, 307, 308].includes(res.status) && location) {
          if (redirects >= PLUGIN_NET_LIMITS.maxRedirects) throw new Error('Too many redirects.');
          void res.body?.cancel().catch(() => {});
          url = new URL(location, url).href;
          if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
            method = 'GET';
            body = undefined;
          }
          continue;
        }
        const bytes = await readLimited(res, PLUGIN_NET_LIMITS.maxResponseBytes);
        return {
          status: res.status,
          statusText: res.statusText,
          headers: [...res.headers.entries()].filter(([k]) => k !== 'set-cookie'),
          body: bytes,
          url,
          redirected: redirects > 0,
        };
      }
    } catch (err) {
      if (controller.signal.aborted) throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s.`);
      throw err instanceof Error ? err : new Error(String(err));
    } finally {
      clearTimeout(timer);
    }
  }

  private openSocket(caller: Caller, args: Record<string, unknown>): unknown {
    const id = caller.plugin.manifest.id;
    const url = typeof args.url === 'string' ? args.url : '';
    if (!/^wss?:/i.test(url) || !pluginHostAllowsUrl(url, caller.plugin.manifest.hosts ?? [])) throw this.hostError(id, url);
    const open = [...this.sockets.values()].filter((s) => s.pluginId === id).length;
    if (open >= PLUGIN_NET_LIMITS.maxSocketsPerPlugin) throw new Error('Too many open sockets for this plugin.');
    const protocols = Array.isArray(args.protocols)
      ? args.protocols.filter((p): p is string => typeof p === 'string' && /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/.test(p)).slice(0, 8)
      : [];

    const socketId = `s${++this.socketSeq}`;
    const ws = new WebSocket(url, protocols);
    ws.binaryType = 'arraybuffer';
    const entry: OpenSocket = { ws, pluginId: id, owner: caller.wc };
    this.sockets.set(socketId, entry);
    this.trackOwner(caller.wc);
    const emit = (ev: Omit<Extract<PluginHostEvent, { type: 'socket' }>, 'type' | 'pluginId' | 'socketId'>) => {
      if (!entry.owner.isDestroyed()) {
        entry.owner.send('plugin-host:event', { type: 'socket', pluginId: id, socketId, ...ev });
      }
    };
    ws.addEventListener('open', () => emit({ event: 'open', protocol: ws.protocol }));
    ws.addEventListener('message', (e) => {
      const data = typeof e.data === 'string' ? e.data : e.data instanceof ArrayBuffer ? new Uint8Array(e.data) : null;
      if (data === null) return;
      const size = typeof data === 'string' ? data.length : data.byteLength;
      if (size > PLUGIN_NET_LIMITS.maxSocketMessageBytes) return;
      emit({ event: 'message', data });
    });
    ws.addEventListener('error', () => emit({ event: 'error', reason: 'Connection error' }));
    ws.addEventListener('close', (e) => {
      this.sockets.delete(socketId);
      emit({ event: 'close', code: e.code, reason: e.reason });
    });
    return { socketId };
  }

  private socketFor(caller: Caller, args: Record<string, unknown>): OpenSocket | null {
    const s = this.sockets.get(String(args.socketId ?? ''));
    if (!s || s.pluginId !== caller.plugin.manifest.id || s.owner !== caller.wc) return null;
    return s;
  }

  private socketSend(caller: Caller, args: Record<string, unknown>): boolean {
    const s = this.socketFor(caller, args);
    if (!s || s.ws.readyState !== WebSocket.OPEN) return false;
    const data = args.data;
    if (typeof data === 'string') {
      if (data.length > PLUGIN_NET_LIMITS.maxSocketMessageBytes) throw new Error('Socket message is too large.');
      s.ws.send(data);
    } else if (data instanceof Uint8Array) {
      if (data.byteLength > PLUGIN_NET_LIMITS.maxSocketMessageBytes) throw new Error('Socket message is too large.');
      s.ws.send(data);
    }
    return true;
  }

  private socketClose(caller: Caller, args: Record<string, unknown>): boolean {
    const s = this.socketFor(caller, args);
    if (!s) return false;
    const code = typeof args.code === 'number' && (args.code === 1000 || (args.code >= 3000 && args.code <= 4999)) ? args.code : 1000;
    const reason = typeof args.reason === 'string' ? args.reason.slice(0, 120) : '';
    try {
      s.ws.close(code, reason);
    } catch {
      s.ws.close();
    }
    return true;
  }

  /** Sockets belong to one page: they close when it navigates or goes away. */
  private trackOwner(wc: WebContents): void {
    if (this.trackedOwners.has(wc)) return;
    this.trackedOwners.add(wc);
    const closeAll = () => {
      for (const [sid, s] of this.sockets) {
        if (s.owner === wc) {
          this.sockets.delete(sid);
          try {
            s.ws.close(1001, 'page closed');
          } catch {
            /* already closed */
          }
        }
      }
    };
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) closeAll();
    });
    wc.once('destroyed', closeAll);
  }

  // ---------------------------------------------------------------- data

  private dataFile(id: string): string {
    return path.join(this.deps.userDataDir, 'plugin-data', `${id}.json`);
  }

  private readData(id: string): Record<string, unknown> {
    const cached = this.dataCache.get(id);
    if (cached) return cached;
    let data: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.dataFile(id), 'utf-8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
    } catch {
      /* no data yet */
    }
    this.dataCache.set(id, data);
    return data;
  }

  private writeData(id: string, key: string, value: unknown): boolean {
    if (!key || key.length > 200) throw new Error('Data keys must be 1-200 characters.');
    const next = { ...this.readData(id) };
    if (value === undefined) delete next[key];
    else next[key] = value;
    const json = JSON.stringify(next);
    if (Buffer.byteLength(json) > PLUGIN_DATA_MAX_BYTES) throw new Error('Outpost.data is full (5 MB per plugin).');
    const file = this.dataFile(id);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, json, 'utf-8');
    fs.renameSync(tmp, file);
    this.dataCache.set(id, next);
    this.broadcast(id, { type: 'data', pluginId: id, key, value: value === undefined ? null : value });
    return true;
  }

  /** Called when a plugin is uninstalled. */
  deleteData(id: string): void {
    this.dataCache.delete(id);
    try {
      fs.rmSync(this.dataFile(id), { force: true });
    } catch {
      /* ignore */
    }
  }

  /** A file from the plugin's own folder (Outpost.assets.read / .blobUrl). */
  private readAsset(caller: Caller, args: Record<string, unknown>): { bytes: Uint8Array; type: string } {
    const rel = typeof args.path === 'string' ? args.path : '';
    const file = rel ? this.deps.getPluginManager().resolvePluginAssetFile(caller.plugin.manifest.id, rel) : null;
    if (!file) throw new Error(`"${rel}" is not a file in this plugin.`);
    const stat = fs.statSync(file);
    if (stat.size > PLUGIN_NET_LIMITS.maxResponseBytes) throw new Error('Asset is too large.');
    const type = (this.deps.mimeTypes[path.extname(file).toLowerCase()] ?? 'application/octet-stream').split(';')[0];
    return { bytes: new Uint8Array(fs.readFileSync(file)), type };
  }

  // ---------------------------------------------------------------- messaging, notify, links

  /** Sends an event to every context of a plugin: the main window and its background page. */
  private broadcast(id: string, event: PluginHostEvent, except?: WebContents): void {
    const targets: WebContents[] = [];
    const main = this.deps.getMainWindow();
    if (main && !main.isDestroyed()) targets.push(main.webContents);
    const bg = this.backgrounds.get(id);
    if (bg && !bg.win.isDestroyed()) targets.push(bg.win.webContents);
    for (const wc of targets) {
      if (wc !== except && !wc.isDestroyed()) wc.send('plugin-host:event', event);
    }
  }

  private notify(caller: Caller, args: Record<string, unknown>): boolean {
    const id = caller.plugin.manifest.id;
    const now = Date.now();
    if (now - (this.lastNotify.get(id) ?? 0) < 3000) return false;
    this.lastNotify.set(id, now);
    if (!Notification.isSupported()) return false;
    const title = String(args.title ?? '').slice(0, 100) || caller.plugin.manifest.name;
    const body = String(args.body ?? '').slice(0, 300);
    new Notification({ title, body, subtitle: caller.plugin.manifest.name }).show();
    return true;
  }

  private openUrl(caller: Caller, args: Record<string, unknown>): boolean {
    const id = caller.plugin.manifest.id;
    let url: URL;
    try {
      url = new URL(String(args.url ?? ''));
    } catch {
      throw new Error('openUrl needs a full https:// address.');
    }
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('openUrl only opens https:// links.');
    const now = Date.now();
    if (now - (this.lastOpenUrl.get(id) ?? 0) < 2000) return false;
    this.lastOpenUrl.set(id, now);
    void shell.openExternal(url.href);
    return true;
  }

  // ---------------------------------------------------------------- background pages

  /** Starts background pages for enabled plugins that have one, and stops the rest. */
  syncBackgrounds(): void {
    const wanted = new Map<string, InstalledPlugin>();
    for (const p of this.deps.getPluginManager().listPlugins()) {
      if (p.builtin || !p.enabled || p.revoked) continue;
      if (!p.manifest.permissions.includes('background') || !p.manifest.entry?.background) continue;
      wanted.set(p.manifest.id, p);
    }
    for (const [id, bg] of this.backgrounds) {
      if (!wanted.has(id)) {
        this.backgrounds.delete(id);
        if (!bg.win.isDestroyed()) bg.win.destroy();
      }
    }
    for (const id of wanted.keys()) {
      if (!this.backgrounds.has(id)) this.startBackground(id);
    }
  }

  /** Reloads one plugin's background page (after its files change). */
  reloadBackground(id: string): void {
    const bg = this.backgrounds.get(id);
    if (bg && !bg.win.isDestroyed()) bg.win.webContents.reloadIgnoringCache();
  }

  inspectBackground(id: string): boolean {
    const bg = this.backgrounds.get(id);
    if (!bg || bg.win.isDestroyed()) return false;
    bg.win.webContents.openDevTools({ mode: 'detach' });
    return true;
  }

  hasBackground(id: string): boolean {
    const bg = this.backgrounds.get(id);
    return Boolean(bg && !bg.win.isDestroyed());
  }

  stopAll(): void {
    for (const bg of this.backgrounds.values()) if (!bg.win.isDestroyed()) bg.win.destroy();
    this.backgrounds.clear();
    for (const s of this.sockets.values()) {
      try {
        s.ws.close(1001, 'app closing');
      } catch {
        /* ignore */
      }
    }
    this.sockets.clear();
  }

  private startBackground(id: string): void {
    const win = new BrowserWindow({
      show: false,
      width: 400,
      height: 300,
      title: `Outpost background: ${id}`,
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: this.deps.partition,
        backgroundThrottling: false,
      },
    });
    const record = { win, crashes: [] as number[] };
    this.backgrounds.set(id, record);
    const wc = win.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) void shell.openExternal(url);
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('console-message', (details) => {
      const d = details as unknown as { message?: string; level?: string | number };
      console.log(`[plugin ${id} background] ${d.message ?? ''}`);
    });
    wc.on('render-process-gone', (_e, details) => {
      if (this.backgrounds.get(id) !== record) return;
      const now = Date.now();
      record.crashes = record.crashes.filter((t) => now - t < 10 * 60_000);
      record.crashes.push(now);
      console.warn(`[plugins] background page of ${id} stopped (${details.reason})`);
      if (details.reason !== 'clean-exit' && record.crashes.length <= 3 && !win.isDestroyed()) {
        setTimeout(() => !win.isDestroyed() && wc.reload(), 2000);
      }
    });
    win.on('closed', () => {
      if (this.backgrounds.get(id) === record) this.backgrounds.delete(id);
    });
    void win.loadURL(`${this.deps.scheme}://${this.deps.pluginHost}/${encodeURIComponent(id)}/__outpost__/background.html`);
  }
}

/** Served for every plugin: the page runtime (window.Outpost). Added to the top of each plugin HTML page. */
export const PLUGIN_SDK_PATH = '__outpost__/sdk.js';

/** Puts the SDK script first in a plugin's HTML page, so window.Outpost exists before the page's own scripts. */
export function injectPluginSdkTag(html: string, pluginId: string): string {
  const tag = `<script src="/${encodeURIComponent(pluginId)}/${PLUGIN_SDK_PATH}"></script>`;
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  const doctype = /<!doctype[^>]*>/i.exec(html);
  if (doctype) return html.slice(0, doctype.index + doctype[0].length) + tag + html.slice(doctype.index + doctype[0].length);
  return tag + html;
}

/** The page that hosts a plugin's background script: its libraries, then the script itself. */
export function buildBackgroundPageHtml(plugin: InstalledPlugin): string {
  const id = encodeURIComponent(plugin.manifest.id);
  const files = [...(plugin.manifest.entry?.libraries ?? []), plugin.manifest.entry?.background].filter(
    (f): f is string => typeof f === 'string' && f.length > 0
  );
  const srcs = [PLUGIN_SDK_PATH, ...files.map((f) => f.split('/').map(encodeURIComponent).join('/'))];
  const tags = srcs.map((src) => `<script src="/${id}/${src}"></script>`).join('\n');
  const title = plugin.manifest.name.replace(/[<>&"]/g, '');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title} (background)</title></head><body>\n${tags}\n</body></html>`;
}

async function readLimited(res: Response, max: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    void res.body?.cancel().catch(() => {});
    throw new Error('Response is too large (16 MB max).');
  }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      void reader.cancel().catch(() => {});
      throw new Error('Response is too large (16 MB max).');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}
