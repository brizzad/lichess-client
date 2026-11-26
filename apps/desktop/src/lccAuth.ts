import { app, BrowserWindow, safeStorage } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { LccAccount } from '@lichessreview/review-core';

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

export class LccAuthManager {
  private readonly authPath: string;
  private readonly partition: string;
  private cachedAccount: LccAccount | null = null;

  constructor(partition: string) {
    this.partition = partition;
    this.authPath = path.join(app.getPath('userData'), 'lcc-account.json');
    this.cachedAccount = this.loadAccount();
  }

  private loadAccount(): LccAccount | null {
    try {
      if (!fs.existsSync(this.authPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(this.authPath, 'utf-8')) as PersistedLccAuth;
      if (parsed?.account?.lichessId && parsed?.account?.username) {
        return parsed.account;
      }
      return null;
    } catch {
      return null;
    }
  }

  private saveAccount(account: LccAccount, accessToken?: string): void {
    const payload: PersistedLccAuth = { account };
    if (accessToken && safeStorage.isEncryptionAvailable()) {
      try {
        payload.tokenEncryptedB64 = safeStorage.encryptString(accessToken).toString('base64');
      } catch {
        // store account metadata even if OS keyring is unavailable
      }
    }
    fs.mkdirSync(path.dirname(this.authPath), { recursive: true });
    fs.writeFileSync(this.authPath, JSON.stringify(payload, null, 2), 'utf-8');
    this.cachedAccount = account;
  }

  getAccount(): LccAccount | null {
    return this.cachedAccount;
  }

  signOut(): void {
    this.cachedAccount = null;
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
    const verifier = base64UrlEncode(crypto.randomBytes(32));
    const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
    const state = crypto.randomBytes(16).toString('hex');

    return new Promise<LccAccount>((resolve, reject) => {
      let settled = false;
      let authWin: BrowserWindow | null = null;

      const finish = (err: Error | null, account?: LccAccount) => {
        if (settled) return;
        settled = true;
        try {
          server.close();
        } catch {
          // ignore
        }
        if (authWin && !authWin.isDestroyed()) {
          authWin.close();
        }
        if (err) reject(err);
        else if (account) resolve(account);
      };

      const server = http.createServer(async (req, res) => {
        try {
          const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
          if (reqUrl.pathname !== '/oauth/callback') {
            res.writeHead(404);
            res.end('Not Found');
            return;
          }

          const errorParam = reqUrl.searchParams.get('error');
          if (errorParam) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<html><body style="background:#161512;color:#ececec;font-family:sans-serif;padding:24px;"><h3>Sign-in cancelled.</h3><p>You may close this window.</p></body></html>');
            finish(new Error(`Lichess sign-in cancelled (${errorParam}).`));
            return;
          }

          const code = reqUrl.searchParams.get('code');
          const returnedState = reqUrl.searchParams.get('state');
          if (!code || returnedState !== state) {
            res.writeHead(400, { 'Content-Type': 'text/plain' });
            res.end('Invalid OAuth callback state.');
            finish(new Error('Invalid OAuth state returned from Lichess.'));
            return;
          }

          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : 0;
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
          this.saveAccount(verifiedAccount, accessToken);

          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            `<html><body style="background:#161512;color:#ececec;font-family:sans-serif;padding:24px;"><h3>Signed in as @${verifiedAccount.username}</h3><p>Closing window...</p></body></html>`
          );
          finish(null, verifiedAccount);
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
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
        authWin.on('closed', () => {
          finish(new Error('Sign-in window was closed before completing Lichess authorization.'));
        });
        void authWin.loadURL(authUrl.toString());
      });

      server.on('error', (err) => {
        finish(err);
      });
    });
  }
}
