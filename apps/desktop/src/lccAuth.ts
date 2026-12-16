import { app, BrowserWindow, safeStorage, shell } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  DEFAULT_AVATAR_SERVICE_URL,
  decodeAvatarDataUrl,
  isSafeAvatarServiceUrl,
  type AvatarSettings,
  type LccAccount,
} from '@lichessreview/review-core';

const LICHESS_OAUTH_AUTHORIZE = 'https://lichess.org/oauth';
const LICHESS_OAUTH_TOKEN = 'https://lichess.org/api/token';
const LICHESS_API_ACCOUNT = 'https://lichess.org/api/account';
const OAUTH_CLIENT_ID = 'lichess-client-desktop';

interface PersistedLccAuth {
  account: LccAccount;
  tokenEncryptedB64?: string;
}

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isTrustedTokenAvatarHost(serviceUrl: string): boolean {
  try {
    const u = new URL(serviceUrl);
    const defaultOrigin = new URL(DEFAULT_AVATAR_SERVICE_URL).origin;
    if (u.origin === defaultOrigin) return true;
    if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return true;
    return false;
  } catch {
    return false;
  }
}

export class LccAuthManager {
  private readonly authPath: string;
  private readonly avatarSettingsPath: string;
  private readonly partition: string;
  private cachedAccount: LccAccount | null = null;
  private cachedTokenEncryptedB64: string | undefined;
  private sessionAccessToken: string | null = null;
  private signInPromise: Promise<LccAccount> | null = null;
  private cachedAvatarSettings: AvatarSettings;

  constructor(partition: string) {
    this.partition = partition;
    this.authPath = path.join(app.getPath('userData'), 'lcc-account.json');
    this.avatarSettingsPath = path.join(app.getPath('userData'), 'avatar-settings.json');
    const loaded = this.loadPersisted();
    this.cachedAccount = loaded?.account ?? null;
    this.cachedTokenEncryptedB64 = loaded?.tokenEncryptedB64;
    this.cachedAvatarSettings = this.loadAvatarSettings();
  }

  private loadPersisted(): PersistedLccAuth | null {
    try {
      if (!fs.existsSync(this.authPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(this.authPath, 'utf-8')) as PersistedLccAuth;
      if (parsed?.account?.lichessId && parsed?.account?.username) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  private loadAvatarSettings(): AvatarSettings {
    const defaults: AvatarSettings = {
      enabled: true,
      showBadges: true,
      serviceUrl: DEFAULT_AVATAR_SERVICE_URL,
    };
    try {
      if (!fs.existsSync(this.avatarSettingsPath)) return defaults;
      const parsed = JSON.parse(fs.readFileSync(this.avatarSettingsPath, 'utf-8')) as Partial<AvatarSettings>;
      return {
        enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
        showBadges: typeof parsed.showBadges === 'boolean' ? parsed.showBadges : true,
        serviceUrl:
          typeof parsed.serviceUrl === 'string' &&
          (parsed.serviceUrl === '' || isSafeAvatarServiceUrl(parsed.serviceUrl))
            ? parsed.serviceUrl.trim().replace(/\/+$/, '')
            : DEFAULT_AVATAR_SERVICE_URL,
      };
    } catch {
      return defaults;
    }
  }

  private saveAccount(account: LccAccount, accessToken?: string): void {
    const payload: PersistedLccAuth = { account };
    if (accessToken) {
      this.sessionAccessToken = accessToken;
    }
    if (accessToken && safeStorage.isEncryptionAvailable()) {
      try {
        payload.tokenEncryptedB64 = safeStorage.encryptString(accessToken).toString('base64');
      } catch {
        // store account metadata even if OS keyring is unavailable
      }
    } else if (!accessToken && this.cachedTokenEncryptedB64) {
      payload.tokenEncryptedB64 = this.cachedTokenEncryptedB64;
    }
    fs.mkdirSync(path.dirname(this.authPath), { recursive: true });
    fs.writeFileSync(this.authPath, JSON.stringify(payload, null, 2), { encoding: 'utf-8', mode: 0o600 });
    this.cachedAccount = account;
    this.cachedTokenEncryptedB64 = payload.tokenEncryptedB64;
  }

  getAccessToken(): string | null {
    if (this.cachedTokenEncryptedB64 && safeStorage.isEncryptionAvailable()) {
      try {
        return safeStorage.decryptString(Buffer.from(this.cachedTokenEncryptedB64, 'base64'));
      } catch {
        // fall through to in-memory session token
      }
    }
    return this.sessionAccessToken;
  }

  getAccount(): LccAccount | null {
    return this.cachedAccount;
  }

  /** The Outpost service URL, only when it may receive this account's token (official server or localhost). */
  getTrustedServiceUrl(): string | null {
    const serviceUrl = this.cachedAvatarSettings.serviceUrl || DEFAULT_AVATAR_SERVICE_URL;
    return isTrustedTokenAvatarHost(serviceUrl) ? serviceUrl : null;
  }

  getAvatarSettings(): AvatarSettings {
    return { ...this.cachedAvatarSettings };
  }

  setAvatarSettings(partial: Partial<AvatarSettings>): AvatarSettings {
    const next: AvatarSettings = {
      enabled: typeof partial.enabled === 'boolean' ? partial.enabled : this.cachedAvatarSettings.enabled,
      showBadges:
        typeof partial.showBadges === 'boolean'
          ? partial.showBadges
          : this.cachedAvatarSettings.showBadges !== false,
      serviceUrl:
        typeof partial.serviceUrl === 'string'
          ? partial.serviceUrl.trim() === ''
            ? ''
            : isSafeAvatarServiceUrl(partial.serviceUrl)
              ? partial.serviceUrl.trim().replace(/\/+$/, '')
              : this.cachedAvatarSettings.serviceUrl
          : this.cachedAvatarSettings.serviceUrl,
    };
    this.cachedAvatarSettings = next;
    try {
      fs.mkdirSync(path.dirname(this.avatarSettingsPath), { recursive: true });
      fs.writeFileSync(this.avatarSettingsPath, JSON.stringify(next, null, 2), 'utf-8');
    } catch {
      // ignore write error
    }
    return { ...next };
  }

  async setAvatar(dataUrl: string): Promise<{
    ok: boolean;
    account?: LccAccount;
    syncedToServer?: boolean;
    warning?: string;
    error?: string;
  }> {
    if (!this.cachedAccount) {
      return { ok: false, error: 'Sign in with your Lichess account first to set a profile picture.' };
    }
    const accountId = this.cachedAccount.lichessId;
    const decoded = decodeAvatarDataUrl(dataUrl);
    if (!decoded.ok) {
      return { ok: false, error: decoded.error };
    }

    const serviceUrl = this.cachedAvatarSettings.serviceUrl;
    const token = this.getAccessToken();
    const now = new Date().toISOString();

    if (serviceUrl && isTrustedTokenAvatarHost(serviceUrl) && token) {
      try {
        const resp = await fetch(`${serviceUrl}/v1/avatar`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': decoded.mime,
          },
          body: Buffer.from(decoded.bytes),
          redirect: 'error',
          signal: AbortSignal.timeout(12_000),
        });
        if (!this.cachedAccount || this.cachedAccount.lichessId !== accountId) {
          return { ok: false, error: 'Signed out before avatar upload finished.' };
        }
        if (resp.status === 401) {
          return {
            ok: false,
            error: 'Your Lichess OAuth session expired. Please sign out and sign in again.',
          };
        }
        if (resp.ok) {
          const json = (await resp.json()) as { url?: string; updatedAt?: string };
          if (!this.cachedAccount || this.cachedAccount.lichessId !== accountId) {
            return { ok: false, error: 'Signed out before avatar upload finished.' };
          }
          const safeReturnedUrl =
            typeof json.url === 'string' && isSafeAvatarServiceUrl(json.url)
              ? json.url
              : `${serviceUrl}/v1/avatars/${this.cachedAccount.lichessId}`;
          const updated: LccAccount = {
            ...this.cachedAccount,
            avatarUrl: safeReturnedUrl,
            avatarDataUrl: dataUrl,
            avatarUpdatedAt: json.updatedAt || now,
          };
          this.saveAccount(updated);
          return { ok: true, account: updated, syncedToServer: true };
        }
        const errBody = await resp.text().catch(() => '');
        if (!this.cachedAccount || this.cachedAccount.lichessId !== accountId) {
          return { ok: false, error: 'Signed out before avatar upload finished.' };
        }
        // Fall through to local save with warning if server rejected or isn't deployed
        const localOnly: LccAccount = {
          ...this.cachedAccount,
          avatarDataUrl: dataUrl,
          avatarUpdatedAt: now,
        };
        this.saveAccount(localOnly);
        return {
          ok: true,
          account: localOnly,
          syncedToServer: false,
          warning: `Saved locally, but avatar server returned HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}.`,
        };
      } catch (err) {
        if (!this.cachedAccount || this.cachedAccount.lichessId !== accountId) {
          return { ok: false, error: 'Signed out before avatar upload finished.' };
        }
        const localOnly: LccAccount = {
          ...this.cachedAccount,
          avatarDataUrl: dataUrl,
          avatarUpdatedAt: now,
        };
        this.saveAccount(localOnly);
        return {
          ok: true,
          account: localOnly,
          syncedToServer: false,
          warning: `Saved locally (could not reach avatar server: ${err instanceof Error ? err.message : 'network error'}). Deploy services/avatar-worker or update the Avatar Server URL in Settings so other Outpost users can see it.`,
        };
      }
    }

    if (!this.cachedAccount || this.cachedAccount.lichessId !== accountId) {
      return { ok: false, error: 'Signed out.' };
    }
    const localOnly: LccAccount = {
      ...this.cachedAccount,
      avatarDataUrl: dataUrl,
      avatarUpdatedAt: now,
    };
    this.saveAccount(localOnly);
    return {
      ok: true,
      account: localOnly,
      syncedToServer: false,
      warning: !token
        ? 'Saved locally. Sign out and sign in again so your Lichess token can upload it to the avatar server.'
        : serviceUrl && !isTrustedTokenAvatarHost(serviceUrl)
          ? 'Saved locally. For security, your Lichess OAuth token is only sent to the official Outpost avatar server or localhost.'
          : 'Saved locally. Configure an Avatar Server URL in Settings so other Outpost users can see it.',
    };
  }

  async removeAvatar(): Promise<{ ok: boolean; account?: LccAccount; error?: string }> {
    if (!this.cachedAccount) {
      return { ok: false, error: 'Not signed in.' };
    }
    const accountId = this.cachedAccount.lichessId;
    const serviceUrl = this.cachedAvatarSettings.serviceUrl;
    const token = this.getAccessToken();
    if (serviceUrl && isTrustedTokenAvatarHost(serviceUrl) && token) {
      try {
        await fetch(`${serviceUrl}/v1/avatar`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        // still clear locally even if offline
      }
    }
    if (!this.cachedAccount || this.cachedAccount.lichessId !== accountId) {
      return { ok: false, error: 'Signed out.' };
    }
    const { avatarUrl: _u, avatarDataUrl: _d, avatarUpdatedAt: _t, ...rest } = this.cachedAccount;
    const updated: LccAccount = { ...rest };
    this.saveAccount(updated);
    return { ok: true, account: updated };
  }

  signOut(): void {
    this.cachedAccount = null;
    this.cachedTokenEncryptedB64 = undefined;
    this.sessionAccessToken = null;
    try {
      fs.rmSync(this.authPath, { force: true });
    } catch {
      // ignore
    }
  }

  /**
   * Authenticates the user's LCC account directly against Lichess via OAuth2 PKCE
   * (no backend server required, cannot be spoofed or impersonated).
   */
  async signInWithLichess(parentWindow?: BrowserWindow | null): Promise<LccAccount> {
    if (this.signInPromise) {
      return this.signInPromise;
    }
    const verifier = base64UrlEncode(crypto.randomBytes(32));
    const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
    const state = crypto.randomBytes(16).toString('hex');

    const promise = new Promise<LccAccount>((resolve, reject) => {
      let settled = false;
      let authWin: BrowserWindow | null = null;

      const finish = (err: Error | null, account?: LccAccount) => {
        if (settled) return;
        settled = true;
        try {
          server.close();
          server.closeAllConnections?.();
        } catch {
          // ignore
        }
        if (authWin && !authWin.isDestroyed()) {
          authWin.close();
        }
        if (err) reject(err);
        else if (account) resolve(account);
      };

      let callbackHandled = false;
      const safeStateEqual = (a: string, b: string): boolean => {
        const ab = Buffer.from(a, 'utf8');
        const bb = Buffer.from(b, 'utf8');
        return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
      };

      const server = http.createServer(async (req, res) => {
        try {
          if (req.method !== 'GET') {
            res.writeHead(405, { Connection: 'close' });
            res.end('Method Not Allowed');
            return;
          }
          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : 0;
          const expectedHost = `127.0.0.1:${port}`;
          if (req.headers.host && req.headers.host.toLowerCase() !== expectedHost) {
            res.writeHead(403, { Connection: 'close' });
            res.end('Forbidden');
            return;
          }
          const reqUrl = new URL(req.url || '/', `http://${expectedHost}`);
          if (reqUrl.pathname !== '/oauth/callback') {
            res.writeHead(404, { Connection: 'close' });
            res.end('Not Found');
            return;
          }

          const returnedState = reqUrl.searchParams.get('state') || '';
          if (!safeStateEqual(returnedState, state)) {
            res.writeHead(400, { 'Content-Type': 'text/plain', Connection: 'close' });
            res.end('Invalid OAuth callback state.');
            return;
          }

          if (callbackHandled || settled) {
            res.writeHead(204, { Connection: 'close' });
            res.end();
            return;
          }
          callbackHandled = true;

          const errorParam = reqUrl.searchParams.get('error');
          if (errorParam) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
            res.end('<html><body style="background:#161512;color:#ececec;font-family:sans-serif;padding:24px;"><h3>Sign-in cancelled.</h3><p>You may close this window.</p></body></html>');
            finish(new Error(`Lichess sign-in cancelled (${errorParam}).`));
            return;
          }

          const code = reqUrl.searchParams.get('code');
          if (!code) {
            res.writeHead(400, { 'Content-Type': 'text/plain', Connection: 'close' });
            res.end('Missing OAuth authorization code.');
            finish(new Error('Missing OAuth authorization code from Lichess.'));
            return;
          }

          const redirectUri = `http://127.0.0.1:${port}/oauth/callback`;

          const tokenResp = await fetch(LICHESS_OAUTH_TOKEN, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'authorization_code',
              code,
              code_verifier: verifier,
              redirect_uri: redirectUri,
              client_id: OAUTH_CLIENT_ID,
            }),
            signal: AbortSignal.timeout(12_000),
          });
          if (settled) {
            if (!res.headersSent) res.writeHead(204, { Connection: 'close' });
            res.end();
            return;
          }

          if (!tokenResp.ok) {
            throw new Error(`Lichess token exchange failed (HTTP ${tokenResp.status}).`);
          }
          const tokenJson = (await tokenResp.json()) as { access_token?: string };
          const accessToken = tokenJson.access_token;
          if (!accessToken) {
            throw new Error('Lichess did not return an access token.');
          }

          const acctResp = await fetch(LICHESS_API_ACCOUNT, {
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: AbortSignal.timeout(12_000),
          });
          if (settled) {
            if (!res.headersSent) res.writeHead(204, { Connection: 'close' });
            res.end();
            return;
          }
          if (!acctResp.ok) {
            throw new Error(`Could not verify Lichess account (HTTP ${acctResp.status}).`);
          }
          const acctJson = (await acctResp.json()) as {
            id?: string;
            username?: string;
            title?: string;
            url?: string;
          };
          if (!acctJson.id || !acctJson.username) {
            throw new Error('Lichess returned an incomplete account profile.');
          }

          const verifiedAccount: LccAccount = {
            lichessId: acctJson.id,
            username: acctJson.username,
            ...(acctJson.title ? { title: acctJson.title } : {}),
            url: acctJson.url || `https://lichess.org/@/${acctJson.username}`,
            verifiedAt: new Date().toISOString(),
          };
          // Best-effort: restore existing avatar if already uploaded to the avatar service
          const svcUrl = this.cachedAvatarSettings.serviceUrl;
          if (svcUrl && isSafeAvatarServiceUrl(svcUrl)) {
            try {
              const avResp = await fetch(
                `${svcUrl}/v1/avatars/batch?users=${encodeURIComponent(acctJson.id.toLowerCase())}`,
                { signal: AbortSignal.timeout(4_000) }
              );
              if (avResp.ok) {
                const avJson = (await avResp.json()) as {
                  avatars?: Record<string, { url?: string; updatedAt?: string }>;
                  badges?: Record<string, string[]>;
                };
                const key = acctJson.id.toLowerCase();
                const existing = avJson?.avatars?.[key];
                if (existing?.url && isSafeAvatarServiceUrl(existing.url)) {
                  verifiedAccount.avatarUrl = existing.url;
                  if (existing.updatedAt) verifiedAccount.avatarUpdatedAt = existing.updatedAt;
                }
                const existingBadges = avJson?.badges?.[key];
                if (Array.isArray(existingBadges) && existingBadges.length > 0) {
                  verifiedAccount.badges = existingBadges;
                }
              }
            } catch {
              // ignore offline/undeployed avatar server during sign-in
            }
          }
          if (settled) {
            if (!res.headersSent) res.writeHead(204, { Connection: 'close' });
            res.end();
            return;
          }
          this.saveAccount(verifiedAccount, accessToken);

          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
          res.end(
            `<html><body style="background:#161512;color:#ececec;font-family:sans-serif;padding:24px;"><h3>Signed in as @${escapeHtml(verifiedAccount.username)}</h3><p>Closing window...</p></body></html>`
          );
          finish(null, verifiedAccount);
        } catch (err) {
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'text/plain', Connection: 'close' });
          }
          res.end('Authentication error.');
          finish(err instanceof Error ? err : new Error('Lichess sign-in failed.'));
        }
      });

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        const redirectUri = `http://127.0.0.1:${port}/oauth/callback`;
        const authUrl = new URL(LICHESS_OAUTH_AUTHORIZE);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('client_id', OAUTH_CLIENT_ID);
        authUrl.searchParams.set('redirect_uri', redirectUri);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('code_challenge', challenge);
        authUrl.searchParams.set('state', state);
        // Read-only scopes for the voice chat safety checks: kid mode (preference:read) and
        // "only people I follow" (follow:read). Nothing is changed on the Lichess account.
        authUrl.searchParams.set('scope', 'preference:read follow:read');

        authWin = new BrowserWindow({
          width: 520,
          height: 680,
          title: 'Sign in to LCC with Lichess',
          parent: parentWindow && !parentWindow.isDestroyed() ? parentWindow : undefined,
          modal: Boolean(parentWindow && !parentWindow.isDestroyed()),
          backgroundColor: '#161512',
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            partition: this.partition,
          },
        });
        authWin.setMenuBarVisibility(false);
        const allowAuthUrl = (targetUrl: string): boolean => {
          try {
            const parsed = new URL(targetUrl);
            if (parsed.origin === 'https://lichess.org') return true;
            if (parsed.origin === `http://127.0.0.1:${port}` && parsed.pathname === '/oauth/callback') return true;
          } catch {
            return false;
          }
          return false;
        };
        const guardAuthNav = (event: Electron.Event, targetUrl: string) => {
          if (!allowAuthUrl(targetUrl)) {
            event.preventDefault();
          }
        };
        authWin.webContents.on('will-navigate', guardAuthNav);
        authWin.webContents.on('will-redirect', guardAuthNav);
        authWin.webContents.setWindowOpenHandler(({ url }) => {
          if (url.startsWith('https://')) {
            void shell.openExternal(url);
          }
          return { action: 'deny' };
        });
        authWin.webContents.on('did-fail-load', (_ev, errorCode, errorDescription, _url, isMainFrame) => {
          if (!isMainFrame || errorCode === -3) return;
          finish(new Error(`Could not load Lichess sign-in page (${errorDescription || errorCode}).`));
        });
        authWin.on('closed', () => {
          finish(new Error('Sign-in window was closed before completing Lichess authorization.'));
        });
        authWin.loadURL(authUrl.toString()).catch((err) => {
          finish(err instanceof Error ? err : new Error('Could not open Lichess sign-in page.'));
        });
      });

      server.on('error', (err) => {
        finish(err);
      });
    });

    this.signInPromise = promise.finally(() => {
      this.signInPromise = null;
    });
    return this.signInPromise;
  }

  /**
   * Authenticated proxy for Staff Roles, Moderation, and In-App Reporting endpoints.
   * Only sends the Lichess OAuth Bearer token to the official Outpost worker or localhost.
   */
  async callStaffJson<T = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    apiPath: string,
    body?: unknown
  ): Promise<{ ok: boolean; status: number; data?: T; error?: string; code?: string }> {
    const serviceUrl = this.cachedAvatarSettings.serviceUrl || DEFAULT_AVATAR_SERVICE_URL;
    if (!isTrustedTokenAvatarHost(serviceUrl)) {
      return {
        ok: false,
        status: 403,
        error: 'Staff & Reporting API is only enabled on the official Outpost server or localhost.',
      };
    }
    const token = this.getAccessToken();
    if (!token) {
      return { ok: false, status: 401, error: 'Sign in with your Lichess account first.' };
    }
    try {
      const resp = await fetch(`${serviceUrl}${apiPath}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(12_000),
      });
      const json = (await resp.json().catch(() => ({}))) as T & { error?: string; code?: unknown };
      if (!resp.ok) {
        return {
          ok: false,
          status: resp.status,
          error: typeof json?.error === 'string' ? json.error : `HTTP ${resp.status}`,
          ...(typeof json?.code === 'string' ? { code: json.code } : {}),
        };
      }
      return { ok: true, status: resp.status, data: json };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: err instanceof Error ? err.message : 'Network error contacting moderation server.',
      };
    }
  }

  async staffSetUserAvatar(
    username: string,
    dataUrl: string
  ): Promise<{ ok: boolean; url?: string; error?: string }> {
    const serviceUrl = this.cachedAvatarSettings.serviceUrl || DEFAULT_AVATAR_SERVICE_URL;
    if (!isTrustedTokenAvatarHost(serviceUrl)) {
      return { ok: false, error: 'Staff API is only enabled on the official server or localhost.' };
    }
    const token = this.getAccessToken();
    if (!token) return { ok: false, error: 'Sign in with your Lichess account first.' };
    const decoded = decodeAvatarDataUrl(dataUrl);
    if (!decoded.ok) return { ok: false, error: decoded.error };
    try {
      const resp = await fetch(`${serviceUrl}/v1/staff/avatars/${encodeURIComponent(username)}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': decoded.mime,
        },
        body: Buffer.from(decoded.bytes),
        redirect: 'error',
        signal: AbortSignal.timeout(12_000),
      });
      const json = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!resp.ok) {
        return { ok: false, error: json.error || `HTTP ${resp.status}` };
      }
      return { ok: true, url: json.url };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to upload user avatar.' };
    }
  }
}
