/**
 * Spotify launch mod (desktop). Shows what's playing in the player's own Spotify app in a mini
 * player on Lichess (spotifyWidget.ts) and sends play/pause/skip.
 *
 * - Sign-in is Spotify's Authorization Code + PKCE flow in the system browser, with a one-shot
 *   loopback server on 127.0.0.1 (Spotify accepts any port for a registered loopback URI).
 * - Each player uses their own Spotify app's Client ID: Spotify's Personal tier only allows the
 *   app owner plus five users, so one shared Outpost app couldn't serve everyone.
 * - The refresh token is encrypted with the OS keychain (safeStorage) and never reaches a web page.
 * - Lichess's page policy blocks outside images, so album art is fetched here and sent as bytes.
 */

import { app, BrowserWindow, ipcMain, safeStorage, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  EMPTY_NOW_PLAYING,
  isSafeSpotifyImageUrl,
  isValidSpotifyClientId,
  normalizeSpotifyPlayback,
  SPOTIFY_REDIRECT_PATH,
  SPOTIFY_SCOPES,
  type SpotifyNowPlaying,
} from '@lichessreview/review-core';

/**
 * Leave empty unless Outpost gets Spotify's Business tier: until then each player pastes the
 * Client ID of their own (free) Spotify app.
 */
const DEFAULT_SPOTIFY_CLIENT_ID = '';
const REGISTERED_PORT = 43821;
const POLL_FOCUSED_MS = 4_000;
const POLL_BACKGROUND_MS = 15_000;
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const MAX_ART_BYTES = 512 * 1024;

type Command = 'play' | 'pause' | 'next' | 'previous';

interface Persisted {
  clientId?: string;
  refreshEncB64?: string;
  /** Plain refresh token, only when the OS has no keychain (same trade-off as the Lichess sign-in). */
  refreshPlain?: string;
  displayName?: string;
  compactDuringGames?: boolean;
}

export interface SpotifyWidgetState {
  enabled: boolean;
  connected: boolean;
  nowPlaying: SpotifyNowPlaying;
  /** Short, user-facing problem, e.g. Premium needed for controls. */
  message?: string;
  compactDuringGames: boolean;
}

export interface SpotifyDeps {
  getMainWindow(): BrowserWindow | null;
  isEnabled(): boolean;
  isLichessSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean;
  isPluginsSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean;
}

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class SpotifyController {
  private readonly file: string;
  private data: Persisted = {};
  private accessToken: string | null = null;
  private accessExpiresAt = 0;
  private refreshing: Promise<string | null> | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private backoffUntil = 0;
  private nowPlaying: SpotifyNowPlaying = { ...EMPTY_NOW_PLAYING };
  private message: string | undefined;
  private lastArtUrl: string | null = null;
  private artCache = new Map<string, Uint8Array>();
  private signIn: { server: http.Server; timer: NodeJS.Timeout } | null = null;

  constructor(private readonly deps: SpotifyDeps) {
    this.file = path.join(app.getPath('userData'), 'spotify.json');
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Persisted;
      this.data = {
        clientId: isValidSpotifyClientId(raw.clientId) ? raw.clientId.trim() : undefined,
        refreshEncB64: typeof raw.refreshEncB64 === 'string' ? raw.refreshEncB64 : undefined,
        refreshPlain: typeof raw.refreshPlain === 'string' ? raw.refreshPlain : undefined,
        displayName: typeof raw.displayName === 'string' ? raw.displayName.slice(0, 80) : undefined,
        compactDuringGames: raw.compactDuringGames !== false,
      };
    } catch {
      this.data = { compactDuringGames: true };
    }
  }

  /* ----------------------------- storage ----------------------------- */

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch (err) {
      console.warn('[spotify] could not save settings', err);
    }
  }

  private clientId(): string | null {
    return this.data.clientId ?? (isValidSpotifyClientId(DEFAULT_SPOTIFY_CLIENT_ID) ? DEFAULT_SPOTIFY_CLIENT_ID : null);
  }

  private getRefreshToken(): string | null {
    if (this.data.refreshEncB64 && safeStorage.isEncryptionAvailable()) {
      try {
        return safeStorage.decryptString(Buffer.from(this.data.refreshEncB64, 'base64'));
      } catch {
        return null;
      }
    }
    return this.data.refreshPlain ?? null;
  }

  private setRefreshToken(token: string | null): void {
    delete this.data.refreshEncB64;
    delete this.data.refreshPlain;
    if (token) {
      if (safeStorage.isEncryptionAvailable()) this.data.refreshEncB64 = safeStorage.encryptString(token).toString('base64');
      else this.data.refreshPlain = token;
    }
    this.save();
  }

  isConnected(): boolean {
    return Boolean(this.clientId() && this.getRefreshToken());
  }

  /* ------------------------------ wiring ----------------------------- */

  register(): void {
    ipcMain.on('spotify:cmd', (event, raw: unknown) => {
      const main = this.deps.getMainWindow();
      if (!main || event.sender !== main.webContents || !this.deps.isLichessSender(event)) return;
      if (raw === 'play' || raw === 'pause' || raw === 'next' || raw === 'previous') void this.command(raw);
      else if (raw === 'open-track' && this.nowPlaying.url) void shell.openExternal(this.nowPlaying.url);
      else if (raw === 'hello') this.push(true);
    });

    ipcMain.handle('spotify:get', (event) => {
      if (!this.deps.isPluginsSender(event)) throw new Error('Forbidden');
      return {
        connected: this.isConnected(),
        clientId: this.data.clientId ?? '',
        usingDefaultClient: !this.data.clientId && Boolean(this.clientId()),
        displayName: this.data.displayName ?? null,
        compactDuringGames: this.data.compactDuringGames !== false,
        enabled: this.deps.isEnabled(),
        nowPlaying: this.nowPlaying,
        message: this.message ?? null,
      };
    });

    ipcMain.handle('spotify:set-client-id', (event, raw: unknown) => {
      if (!this.deps.isPluginsSender(event)) throw new Error('Forbidden');
      const id = typeof raw === 'string' ? raw.trim() : '';
      if (id && !isValidSpotifyClientId(id)) return { ok: false, error: 'A Client ID is 32 letters and numbers, from your Spotify app’s settings.' };
      if (id !== (this.data.clientId ?? '')) {
        // Tokens belong to one Client ID.
        this.data.clientId = id || undefined;
        this.disconnect();
      }
      return { ok: true };
    });

    ipcMain.handle('spotify:set-compact', (event, raw: unknown) => {
      if (!this.deps.isPluginsSender(event)) throw new Error('Forbidden');
      this.data.compactDuringGames = raw !== false;
      this.save();
      this.push();
      return { ok: true };
    });

    ipcMain.handle('spotify:connect', async (event) => {
      if (!this.deps.isPluginsSender(event)) throw new Error('Forbidden');
      return this.connect();
    });

    ipcMain.handle('spotify:disconnect', (event) => {
      if (!this.deps.isPluginsSender(event)) throw new Error('Forbidden');
      this.disconnect();
      return { ok: true };
    });
  }

  /** Call when the plugin is toggled, the window changes focus, or Lichess (re)loads. */
  refresh(): void {
    if (!this.deps.isEnabled() || !this.isConnected()) {
      this.stopPolling();
      this.push();
      return;
    }
    this.schedule(0);
  }

  dispose(): void {
    this.stopPolling();
    this.closeSignIn();
  }

  /* ------------------------------ sign-in ----------------------------- */

  private closeSignIn(): void {
    if (!this.signIn) return;
    clearTimeout(this.signIn.timer);
    this.signIn.server.close();
    this.signIn = null;
  }

  private async connect(): Promise<{ ok: boolean; error?: string }> {
    const clientId = this.clientId();
    if (!clientId) return { ok: false, error: 'Paste your Spotify app’s Client ID first.' };
    this.closeSignIn();

    const verifier = b64url(crypto.randomBytes(64));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(16));

    return new Promise((resolve) => {
      let redirectUri = '';
      const finish = (result: { ok: boolean; error?: string }) => {
        this.closeSignIn();
        resolve(result);
      };
      const page = (res: http.ServerResponse, title: string, body: string) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
        res.end(
          `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="background:#161512;color:#e8e6e3;font:15px system-ui;padding:32px"><h2>${title}</h2><p>${body}</p></body>`
        );
      };

      const server = http.createServer(async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (url.pathname !== SPOTIFY_REDIRECT_PATH) {
          res.writeHead(404, { Connection: 'close' }).end();
          return;
        }
        if (url.searchParams.get('state') !== state) {
          page(res, 'Sign-in failed', 'This link has expired. Start again from Outpost.');
          return finish({ ok: false, error: 'Sign-in expired. Try again.' });
        }
        const code = url.searchParams.get('code');
        if (!code) {
          page(res, 'Spotify not linked', 'You can close this tab.');
          return finish({ ok: false, error: url.searchParams.get('error') === 'access_denied' ? 'You cancelled the Spotify sign-in.' : 'Spotify sign-in failed.' });
        }
        try {
          const tokenResp = await fetch('https://accounts.spotify.com/api/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'authorization_code',
              code,
              redirect_uri: redirectUri,
              client_id: clientId,
              code_verifier: verifier,
            }),
            signal: AbortSignal.timeout(12_000),
          });
          const json = (await tokenResp.json().catch(() => ({}))) as {
            access_token?: string;
            refresh_token?: string;
            expires_in?: number;
            error?: string;
          };
          if (!tokenResp.ok || !json.access_token || !json.refresh_token) {
            page(res, 'Sign-in failed', 'Spotify did not accept the sign-in. Check the Client ID and Redirect URI in your Spotify app.');
            return finish({ ok: false, error: json.error === 'invalid_client' ? 'Spotify doesn’t recognise that Client ID.' : 'Spotify did not accept the sign-in.' });
          }
          this.accessToken = json.access_token;
          this.accessExpiresAt = Date.now() + (json.expires_in ?? 3600) * 1000 - 60_000;
          this.setRefreshToken(json.refresh_token);
          void this.fetchDisplayName();
          page(res, 'Spotify linked to Outpost', 'You can close this tab and go back to Outpost.');
          this.message = undefined;
          this.refresh();
          finish({ ok: true });
        } catch {
          page(res, 'Sign-in failed', 'Could not reach Spotify. Check your connection and try again.');
          finish({ ok: false, error: 'Could not reach Spotify.' });
        }
      });

      const listen = (port: number) => {
        server.once('error', () => (port !== 0 ? listen(0) : finish({ ok: false, error: 'Could not open a local port for sign-in.' })));
        server.listen(port, '127.0.0.1', () => {
          const addr = server.address();
          const actualPort = typeof addr === 'object' && addr ? addr.port : port;
          redirectUri = `http://127.0.0.1:${actualPort}${SPOTIFY_REDIRECT_PATH}`;
          const auth = new URL('https://accounts.spotify.com/authorize');
          auth.searchParams.set('client_id', clientId);
          auth.searchParams.set('response_type', 'code');
          auth.searchParams.set('redirect_uri', redirectUri);
          auth.searchParams.set('code_challenge_method', 'S256');
          auth.searchParams.set('code_challenge', challenge);
          auth.searchParams.set('state', state);
          auth.searchParams.set('scope', SPOTIFY_SCOPES.join(' '));
          void shell.openExternal(auth.toString());
        });
      };
      this.signIn = {
        server,
        timer: setTimeout(() => finish({ ok: false, error: 'Sign-in timed out.' }), SIGN_IN_TIMEOUT_MS),
      };
      // Prefer the registered port; any free port also works with PKCE.
      listen(REGISTERED_PORT);
    });
  }

  private disconnect(): void {
    this.accessToken = null;
    this.accessExpiresAt = 0;
    this.data.displayName = undefined;
    this.setRefreshToken(null);
    this.nowPlaying = { ...EMPTY_NOW_PLAYING };
    this.message = undefined;
    this.lastArtUrl = null;
    this.stopPolling();
    this.push(true);
  }

  private async token(): Promise<string | null> {
    if (this.accessToken && Date.now() < this.accessExpiresAt) return this.accessToken;
    if (!this.refreshing) {
      this.refreshing = this.refreshAccessToken().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async refreshAccessToken(): Promise<string | null> {
    const clientId = this.clientId();
    const refresh = this.getRefreshToken();
    if (!clientId || !refresh) return null;
    try {
      const resp = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId }),
        signal: AbortSignal.timeout(12_000),
      });
      const json = (await resp.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
      if (!resp.ok || !json.access_token) {
        if (json.error === 'invalid_grant' || json.error === 'invalid_client') {
          // Revoked, expired (180 days) or replaced: the player has to link again.
          this.disconnect();
          this.message = 'Spotify was unlinked. Link it again in Client Settings → Spotify.';
        }
        return null;
      }
      this.accessToken = json.access_token;
      this.accessExpiresAt = Date.now() + (json.expires_in ?? 3600) * 1000 - 60_000;
      // Spotify sometimes rotates the refresh token; the old one then stops working.
      if (json.refresh_token && json.refresh_token !== refresh) this.setRefreshToken(json.refresh_token);
      return this.accessToken;
    } catch {
      return null;
    }
  }

  private async api(method: 'GET' | 'PUT' | 'POST', apiPath: string): Promise<Response | null> {
    if (Date.now() < this.backoffUntil) return null;
    const token = await this.token();
    if (!token) return null;
    try {
      let resp = await fetch(`https://api.spotify.com/v1${apiPath}`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (resp.status === 401) {
        this.accessToken = null;
        const again = await this.token();
        if (!again) return null;
        resp = await fetch(`https://api.spotify.com/v1${apiPath}`, {
          method,
          headers: { Authorization: `Bearer ${again}` },
          signal: AbortSignal.timeout(10_000),
        });
      }
      if (resp.status === 429) {
        const wait = Number(resp.headers.get('Retry-After'));
        this.backoffUntil = Date.now() + (Number.isFinite(wait) && wait > 0 ? Math.min(wait, 3600) : 30) * 1000;
      }
      return resp;
    } catch {
      return null;
    }
  }

  private async fetchDisplayName(): Promise<void> {
    const resp = await this.api('GET', '/me');
    if (!resp?.ok) return;
    const me = (await resp.json().catch(() => ({}))) as { display_name?: unknown; id?: unknown };
    const name = typeof me.display_name === 'string' ? me.display_name : typeof me.id === 'string' ? me.id : '';
    if (name) {
      this.data.displayName = name.slice(0, 80);
      this.save();
    }
  }

  /* ------------------------------ polling ----------------------------- */

  private stopPolling(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  private schedule(delay: number): void {
    this.stopPolling();
    this.pollTimer = setTimeout(() => void this.poll(), Math.max(delay, this.backoffUntil - Date.now(), 0));
  }

  private async poll(): Promise<void> {
    this.pollTimer = null;
    const main = this.deps.getMainWindow();
    if (!this.deps.isEnabled() || !this.isConnected() || !main || main.isDestroyed()) return;
    const resp = await this.api('GET', '/me/player?additional_types=episode');
    if (resp?.status === 204) this.nowPlaying = { ...EMPTY_NOW_PLAYING };
    else if (resp?.ok) this.nowPlaying = normalizeSpotifyPlayback(await resp.json().catch(() => null));
    await this.push();
    if (!this.deps.isEnabled() || !this.isConnected()) return;
    const visible = main.isVisible() && !main.isMinimized();
    this.schedule(visible && main.isFocused() ? POLL_FOCUSED_MS : visible ? POLL_BACKGROUND_MS : POLL_BACKGROUND_MS * 2);
  }

  private async command(cmd: Command): Promise<void> {
    if (!this.isConnected()) return;
    const route = {
      play: ['PUT', '/me/player/play'],
      pause: ['PUT', '/me/player/pause'],
      next: ['POST', '/me/player/next'],
      previous: ['POST', '/me/player/previous'],
    } as const;
    const [method, apiPath] = route[cmd];
    // Show the change straight away; the next poll corrects it if Spotify disagrees.
    if (cmd === 'play' || cmd === 'pause') {
      this.nowPlaying = { ...this.nowPlaying, isPlaying: cmd === 'play' };
      void this.push();
    }
    const resp = await this.api(method, apiPath);
    if (resp && !resp.ok && resp.status !== 429) {
      const body = (await resp.json().catch(() => ({}))) as { error?: { reason?: string; message?: string } };
      const reason = body.error?.reason ?? '';
      this.message =
        resp.status === 403 && /PREMIUM/i.test(reason + (body.error?.message ?? ''))
          ? 'Play, pause and skip need Spotify Premium.'
          : resp.status === 404 || /NO_ACTIVE_DEVICE/i.test(reason)
            ? 'Start Spotify on any device first.'
            : resp.status === 403
              ? 'Spotify refused that on this device.'
              : 'Spotify didn’t respond. Try again.';
      void this.push();
      setTimeout(() => {
        this.message = undefined;
        void this.push();
      }, 6_000);
    }
    this.schedule(cmd === 'next' || cmd === 'previous' ? 600 : 1_500);
  }

  /* --------------------------- push to Lichess --------------------------- */

  private async artBytes(url: string): Promise<Uint8Array | null> {
    const cached = this.artCache.get(url);
    if (cached) return cached;
    if (!isSafeSpotifyImageUrl(url)) return null;
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(8_000), redirect: 'error' });
      const type = resp.headers.get('content-type') ?? '';
      if (!resp.ok || !/^image\/(jpeg|png|webp)/.test(type)) return null;
      const buf = new Uint8Array(await resp.arrayBuffer());
      if (buf.byteLength > MAX_ART_BYTES) return null;
      if (this.artCache.size > 30) this.artCache.delete(this.artCache.keys().next().value as string);
      this.artCache.set(url, buf);
      return buf;
    } catch {
      return null;
    }
  }

  private async push(forceArt = false): Promise<void> {
    const main = this.deps.getMainWindow();
    if (!main || main.isDestroyed()) return;
    const state: SpotifyWidgetState = {
      enabled: this.deps.isEnabled(),
      connected: this.isConnected(),
      nowPlaying: this.nowPlaying,
      compactDuringGames: this.data.compactDuringGames !== false,
      ...(this.message ? { message: this.message } : {}),
    };
    const artUrl = this.nowPlaying.artUrl;
    let art: Uint8Array | null | undefined;
    if (artUrl !== this.lastArtUrl || forceArt) {
      art = artUrl ? await this.artBytes(artUrl) : null;
      this.lastArtUrl = artUrl;
    }
    main.webContents.send('spotify:state', state, art);
  }
}
