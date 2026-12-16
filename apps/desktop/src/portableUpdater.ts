import { app, BrowserWindow, dialog, net } from 'electron';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Self-update for the Windows portable .exe.
 *
 * electron-updater can't update electron-builder's "portable" target, so this does it directly:
 *  1. Ask GitHub for the latest release of brizzad/lichess-client.
 *  2. If it's newer and has an `Outpost-<version>-windows-portable.exe` asset, download it next to
 *     the running .exe and check it against the SHA-256 digest GitHub publishes for the asset.
 *  3. When the app closes (or the user picks "Restart & Update"), a small script waits for the
 *     portable launcher to exit, swaps the new .exe in under the SAME file name (so shortcuts keep
 *     working) and, for a restart, launches it again.
 */

const REPO = 'brizzad/lichess-client';
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const ASSET_RE = /^Outpost-(\d+\.\d+\.\d+)-windows-portable\.exe$/;
const MAX_ASSET_BYTES = 400 * 1024 * 1024;

export interface PortableReleaseInfo {
  version: string;
  url: string;
  sha256: string;
  size: number;
}

/** The running portable .exe (set by electron-builder's portable launcher), or null. */
export function portableExecutablePath(): string | null {
  if (process.platform !== 'win32') return null;
  const p = process.env.PORTABLE_EXECUTABLE_FILE?.trim();
  return p ? p : null;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const a = candidate.split('.').map((n) => parseInt(n, 10));
  const b = current.split('-')[0].split('.').map((n) => parseInt(n, 10));
  for (let i = 0; i < 3; i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

function isTrustedDownloadUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname === 'github.com' && u.pathname.startsWith(`/${REPO}/releases/download/`);
  } catch {
    return false;
  }
}

/** Picks the portable asset out of a GitHub "latest release" response. Exported for tests. */
export function pickPortableRelease(json: unknown): PortableReleaseInfo | null {
  if (!json || typeof json !== 'object') return null;
  const rel = json as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown };
  if (rel.draft || rel.prerelease) return null;
  const version = String(rel.tag_name ?? '').trim().replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version) || !Array.isArray(rel.assets)) return null;
  for (const a of rel.assets as Array<Record<string, unknown>>) {
    const name = String(a?.name ?? '');
    const m = ASSET_RE.exec(name);
    if (!m || m[1] !== version) continue;
    const url = String(a.browser_download_url ?? '');
    const digest = String(a.digest ?? '');
    const size = Number(a.size ?? 0);
    if (!isTrustedDownloadUrl(url)) continue;
    if (!/^sha256:[0-9a-f]{64}$/i.test(digest)) continue; // never install something we can't verify
    if (!(size > 0 && size <= MAX_ASSET_BYTES)) continue;
    return { version, url, sha256: digest.slice(7).toLowerCase(), size };
  }
  return null;
}

type Notify = {
  /** Called when a check finds nothing new (only shown for manual checks). */
  upToDate?: () => void;
  /** Called when a manual check finds an update (download starts right away). */
  found?: (version: string) => void;
  error?: (message: string) => void;
};

let getWindow: () => BrowserWindow | null = () => null;
let busy = false;
let staged: { version: string; file: string } | null = null;
let installScheduled = false;

function showBox(opts: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> {
  const win = getWindow();
  return win && !win.isDestroyed() ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);
}

function stagedPathFor(exe: string): string {
  return path.join(path.dirname(exe), `.${path.basename(exe, '.exe')}.update.exe`);
}

export async function downloadVerified(info: PortableReleaseInfo, dest: string): Promise<void> {
  const part = `${dest}.part`;
  const res = await net.fetch(info.url, { headers: { 'User-Agent': `Outpost-Updater/${app.getVersion()}` } });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status}).`);
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(part);
  let received = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_ASSET_BYTES) throw new Error('Download is larger than expected.');
      hash.update(value);
      if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    fs.rmSync(part, { force: true });
    throw err;
  }
  const actual = hash.digest('hex');
  if (received !== info.size || actual !== info.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error('The downloaded update did not match the published checksum, so it was discarded.');
  }
  fs.renameSync(part, dest);
}

/** Writes and starts the script that swaps the new .exe in once this app has exited. */
function launchSwap(relaunch: boolean): boolean {
  const exe = portableExecutablePath();
  if (!exe || !staged || !fs.existsSync(staged.file)) return false;
  // cmd.exe can't safely quote these characters.
  if (/[%"!^&|<>]/.test(exe + staged.file)) return false;
  const script = path.join(app.getPath('temp'), `outpost-update-${process.pid}.cmd`);
  const lines = [
    '@echo off',
    'setlocal',
    `set "SRC=${staged.file}"`,
    `set "DST=${exe}"`,
    'set /a TRIES=0',
    ':wait',
    'timeout /t 1 /nobreak >nul',
    'move /y "%SRC%" "%DST%" >nul 2>&1',
    'if not errorlevel 1 goto done',
    'set /a TRIES+=1',
    'if %TRIES% lss 120 goto wait',
    'goto end',
    ':done',
    relaunch ? 'start "" "%DST%"' : 'rem no relaunch',
    ':end',
    '(goto) 2>nul & del "%~f0"',
  ];
  fs.writeFileSync(script, lines.join('\r\n') + '\r\n');
  const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', script], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  installScheduled = true;
  return true;
}

async function promptRestart(version: string): Promise<void> {
  const { response } = await showBox({
    type: 'info',
    title: 'Update Ready to Install',
    message: `Outpost v${version} has been downloaded.`,
    detail:
      'Restart now to apply the update, or choose Later to install it automatically the next time you close the app.',
    buttons: ['Restart & Update', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0 && launchSwap(true)) app.quit();
}

export async function checkPortableUpdate(notify: Notify = {}): Promise<void> {
  const exe = portableExecutablePath();
  if (!exe || busy) return;
  if (staged) {
    void promptRestart(staged.version);
    return;
  }
  busy = true;
  try {
    const res = await net.fetch(LATEST_RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `Outpost-Updater/${app.getVersion()}` },
    });
    if (!res.ok) throw new Error(`GitHub returned HTTP ${res.status}.`);
    const info = pickPortableRelease(await res.json());
    if (!info || !isNewerVersion(info.version, app.getVersion())) {
      notify.upToDate?.();
      return;
    }
    notify.found?.(info.version);
    const dest = stagedPathFor(exe);
    try {
      fs.accessSync(path.dirname(exe), fs.constants.W_OK);
    } catch {
      throw new Error(
        `Outpost can't write to the folder it's in (${path.dirname(exe)}). Move Outpost to a folder you own, such as Desktop or Downloads, so it can update itself.`
      );
    }
    await downloadVerified(info, dest);
    staged = { version: info.version, file: dest };
    void promptRestart(info.version);
  } catch (err) {
    notify.error?.(err instanceof Error ? err.message : String(err));
  } finally {
    busy = false;
  }
}

/** Starts background checks for the portable build. Returns false when not running as a portable .exe. */
export function initPortableUpdater(windowGetter: () => BrowserWindow | null, intervalMs: number): boolean {
  const exe = portableExecutablePath();
  if (!exe) return false;
  getWindow = windowGetter;

  // Leftovers from an interrupted update.
  for (const leftover of [stagedPathFor(exe), `${stagedPathFor(exe)}.part`]) {
    try {
      fs.rmSync(leftover, { force: true });
    } catch {
      /* in use or not ours */
    }
  }

  // "Later": install when the app closes.
  app.on('will-quit', () => {
    if (staged && !installScheduled) launchSwap(false);
  });

  const startup = setTimeout(() => void checkPortableUpdate(), 5000);
  startup.unref();
  const every = setInterval(() => void checkPortableUpdate(), intervalMs);
  every.unref();
  return true;
}
