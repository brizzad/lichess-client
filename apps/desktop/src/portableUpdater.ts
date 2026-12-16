import { app, BrowserWindow, dialog, net, shell } from 'electron';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Self-update for the Windows portable .exe (electron-updater can't update the "portable" target).
 *
 * Designed so a user can never get stuck on an old version:
 *  - Finding updates: GitHub's release list (newest release that HAS a portable .exe, so an
 *    Android-only release can't hide it) → if the API fails or is rate-limited, the
 *    github.com/…/releases/latest redirect → plus an optional maintainer feed file
 *    (update-feed.json on the main branch) as an escape hatch. The highest version wins.
 *  - Downloading: timeouts, size/disk-space checks, SHA-256 check when a checksum is published,
 *    "is this a Windows program" check, and a fallback to the Downloads folder when the .exe's
 *    own folder is read-only.
 *  - Installing: rename-swap while running when Windows allows it, otherwise a helper waits for
 *    Outpost to exit and retries. The helper starts the new version and watches it; if it
 *    doesn't start, the previous version is restored and that version is skipped from then on.
 *  - Leftovers, interrupted downloads, repeated failures (→ manual fallback) and a stuck check
 *    (watchdog) are all recovered from on the next run.
 * Nothing in here may throw into the app: every entry point catches its own errors.
 */

const REPO = 'brizzad/lichess-client';
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
const LATEST_PAGE = `https://github.com/${REPO}/releases/latest`;
/** Optional escape hatch: {"windowsPortable":{"version","url","sha256","size"?}} on the main branch. */
const FEED_URL = `https://raw.githubusercontent.com/${REPO}/main/update-feed.json`;

const ASSET_RE = /^Outpost-(\d+\.\d+\.\d+)-windows-portable\.exe$/i;
const MIN_ASSET_BYTES = 20 * 1024 * 1024;
const MAX_ASSET_BYTES = 600 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;
const RETRY_AFTER_ERROR_MS = 30 * 60 * 1000;
const STUCK_CHECK_MS = 20 * 60 * 1000;
const HEALTH_WAIT_SECONDS = 90;
const MAX_APPLY_ATTEMPTS = 3;
const STATE_FILE = 'portable-update.json';
const MARKER_DIR = 'update-markers';

// ---------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------------------------

export interface Candidate {
  version: string;
  url: string;
  /** Lower-case hex SHA-256, when the source published one. */
  sha256?: string;
  /** Exact byte size, when the source published one. */
  size?: number;
  source: 'releases-api' | 'latest-page' | 'feed';
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}

function isHttps(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

/** A GitHub release-asset download URL (any owner/repo, so a renamed/moved repo keeps working). */
export function isGithubReleaseDownloadUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      u.protocol === 'https:' &&
      u.hostname === 'github.com' &&
      /^\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+$/.test(u.pathname)
    );
  } catch {
    return false;
  }
}

function cleanSha(raw: unknown): string | undefined {
  const s = String(raw ?? '').trim().toLowerCase().replace(/^sha256:/, '');
  return /^[0-9a-f]{64}$/.test(s) ? s : undefined;
}

function cleanSize(raw: unknown): number | undefined {
  const n = Number(raw);
  return Number.isFinite(n) && n >= MIN_ASSET_BYTES && n <= MAX_ASSET_BYTES ? n : undefined;
}

function best(cands: Candidate[], current: string, skip: ReadonlySet<string>): Candidate | null {
  let top: Candidate | null = null;
  for (const c of cands) {
    if (skip.has(c.version) || !isNewerVersion(c.version, current)) continue;
    if (!top || compareVersions(c.version, top.version) > 0) top = c;
    // Same version from several sources: prefer one we can verify.
    else if (compareVersions(c.version, top.version) === 0 && !top.sha256 && c.sha256) top = c;
  }
  return top;
}

/** Newest portable .exe across a GitHub "list releases" response (also accepts a single release). */
export function pickFromReleases(json: unknown, current: string, skip: ReadonlySet<string> = new Set()): Candidate | null {
  const releases = Array.isArray(json) ? json : json && typeof json === 'object' ? [json] : [];
  const cands: Candidate[] = [];
  for (const rel of releases as Array<Record<string, unknown>>) {
    if (!rel || rel.draft || rel.prerelease || !Array.isArray(rel.assets)) continue;
    for (const a of rel.assets as Array<Record<string, unknown>>) {
      const m = ASSET_RE.exec(String(a?.name ?? ''));
      if (!m) continue;
      const url = String(a.browser_download_url ?? '');
      if (!isGithubReleaseDownloadUrl(url)) continue;
      const size = Number(a.size);
      if (Number.isFinite(size) && size > 0 && (size < MIN_ASSET_BYTES || size > MAX_ASSET_BYTES)) continue;
      // The version comes from the file name: it's what the .exe actually is, even if the tag differs.
      cands.push({ version: m[1], url, sha256: cleanSha(a.digest), size: cleanSize(a.size), source: 'releases-api' });
    }
  }
  return best(cands, current, skip);
}

/** Candidate from the maintainer feed. A feed entry must carry a checksum. */
export function pickFromFeed(json: unknown, current: string, skip: ReadonlySet<string> = new Set()): Candidate | null {
  const entry = (json as { windowsPortable?: Record<string, unknown> } | null)?.windowsPortable;
  if (!entry) return null;
  const version = String(entry.version ?? '').trim().replace(/^v/i, '');
  const url = String(entry.url ?? '');
  const sha256 = cleanSha(entry.sha256);
  if (!/^\d+\.\d+\.\d+$/.test(version) || !isHttps(url) || !sha256) return null;
  return best([{ version, url, sha256, size: cleanSize(entry.size), source: 'feed' }], current, skip);
}

/** From the URL github.com/…/releases/latest redirects to (…/releases/tag/v1.2.3). */
export function candidateFromLatestTagUrl(finalUrl: string, current: string, skip: ReadonlySet<string> = new Set()): Candidate | null {
  try {
    const u = new URL(finalUrl);
    const m = /^\/([^/]+\/[^/]+)\/releases\/tag\/([^/]+)$/.exec(u.pathname);
    if (u.hostname !== 'github.com' || !m) return null;
    const tag = decodeURIComponent(m[2]);
    const vm = /(\d+\.\d+\.\d+)/.exec(tag);
    if (!vm) return null;
    const url = `https://github.com/${m[1]}/releases/download/${encodeURIComponent(tag)}/Outpost-${vm[1]}-windows-portable.exe`;
    return best([{ version: vm[1], url, source: 'latest-page' }], current, skip);
  } catch {
    return null;
  }
}

export interface UpdateState {
  /** A downloaded, verified update waiting to be installed. */
  staged?: { version: string; file: string; sha256: string; size: number };
  /** An install that was started; checked on the next launch. */
  applying?: { version: string; at: number; attempts: number };
  /** Versions that failed to start and were rolled back: never offered again automatically. */
  badVersions: string[];
  /** Version we already handed to the user manually (so background checks don't nag). */
  manualOffered?: string;
}

export type StartupAction =
  | { kind: 'none' }
  | { kind: 'updated'; version: string }
  | { kind: 'apply-staged' }
  | { kind: 'manual-fallback'; version: string };

/** Decides what to do at launch, given the saved state, this version and any rollback markers. */
export function reconcileOnStartup(
  input: UpdateState,
  currentVersion: string,
  rolledBack: string[],
  stagedFileOk: boolean
): { state: UpdateState; action: StartupAction } {
  const state: UpdateState = {
    ...input,
    badVersions: Array.from(new Set([...(input.badVersions ?? []), ...rolledBack])).slice(-20),
  };

  if (state.applying && compareVersions(currentVersion, state.applying.version) >= 0) {
    const version = state.applying.version;
    delete state.applying;
    delete state.staged;
    return { state, action: { kind: 'updated', version } };
  }

  if (state.applying && state.badVersions.includes(state.applying.version)) {
    // The helper restored this (older) version because the update didn't start.
    delete state.applying;
    delete state.staged;
    return { state, action: { kind: 'none' } };
  }

  if (state.staged) {
    const s = state.staged;
    if (!stagedFileOk || !isNewerVersion(s.version, currentVersion) || state.badVersions.includes(s.version)) {
      delete state.staged;
      delete state.applying;
      return { state, action: { kind: 'none' } };
    }
    if ((state.applying?.attempts ?? 0) >= MAX_APPLY_ATTEMPTS) {
      delete state.applying;
      return { state, action: { kind: 'manual-fallback', version: s.version } };
    }
    return { state, action: { kind: 'apply-staged' } };
  }

  // An install was started but its files are gone: start over with a fresh download.
  delete state.applying;
  return { state, action: { kind: 'none' } };
}

/** PowerShell helper: wait for Outpost to exit, swap if needed, start the new version, verify, roll back. */
export const POWERSHELL_HELPER = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$exe = $env:OUTPOST_EXE; $old = $env:OUTPOST_OLD; $new = $env:OUTPOST_NEW
$ok = $env:OUTPOST_OK_MARKER; $rb = $env:OUTPOST_ROLLBACK_MARKER
$secs = [int]$env:OUTPOST_HEALTH_SECONDS
foreach ($id in ($env:OUTPOST_WAIT_PIDS -split ',')) {
  if ($id -match '^\d+$') { Wait-Process -Id ([int]$id) -Timeout 120 }
}
Start-Sleep -Milliseconds 700
if ($new) {
  $done = $false
  for ($i = 0; $i -lt 90 -and -not $done; $i++) {
    try {
      if (Test-Path -LiteralPath $exe) { Move-Item -LiteralPath $exe -Destination $old -Force -ErrorAction Stop }
      Move-Item -LiteralPath $new -Destination $exe -Force -ErrorAction Stop
      $done = $true
    } catch {
      if (-not (Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath $old)) {
        Move-Item -LiteralPath $old -Destination $exe -Force
      }
      Start-Sleep -Seconds 1
    }
  }
  if (-not $done) {
    if ($env:OUTPOST_RELAUNCH -eq '1') { Start-Process -FilePath $exe }
    exit
  }
}
if ($env:OUTPOST_RELAUNCH -ne '1') { exit }
Remove-Item -LiteralPath $ok -Force
$p = $null
try { $p = Start-Process -FilePath $exe -PassThru -ErrorAction Stop } catch { $p = $null }
$healthy = $false
for ($i = 0; $i -lt $secs; $i++) {
  Start-Sleep -Seconds 1
  if (Test-Path -LiteralPath $ok) { $healthy = $true; break }
  if ($p -and $p.HasExited) {
    Start-Sleep -Seconds 2
    if (Test-Path -LiteralPath $ok) { $healthy = $true }
    break
  }
}
if (-not $healthy -and $p -and -not $p.HasExited) { $healthy = $true }
if ($healthy) { exit }
if (-not (Test-Path -LiteralPath $old)) { exit }
for ($i = 0; $i -lt 30; $i++) {
  try {
    if (Test-Path -LiteralPath $exe) { Move-Item -LiteralPath $exe -Destination ($exe + '.bad') -Force -ErrorAction Stop }
    Move-Item -LiteralPath $old -Destination $exe -Force -ErrorAction Stop
    break
  } catch { Start-Sleep -Seconds 1 }
}
New-Item -ItemType File -Path $rb -Force | Out-Null
Start-Process -FilePath $exe
`;

/** Fallback when PowerShell isn't available: swap + restart only. Paths come in via env vars. */
export const CMD_HELPER = [
  '@echo off',
  'setlocal',
  'set /a TRIES=0',
  ':wait',
  'ping -n 2 127.0.0.1 >nul',
  'if "%OUTPOST_NEW%"=="" goto start',
  'if exist "%OUTPOST_EXE%" move /y "%OUTPOST_EXE%" "%OUTPOST_OLD%" >nul 2>&1',
  'move /y "%OUTPOST_NEW%" "%OUTPOST_EXE%" >nul 2>&1',
  'if not errorlevel 1 goto start',
  'if not exist "%OUTPOST_EXE%" if exist "%OUTPOST_OLD%" move /y "%OUTPOST_OLD%" "%OUTPOST_EXE%" >nul 2>&1',
  'set /a TRIES+=1',
  'if %TRIES% lss 120 goto wait',
  ':start',
  'if "%OUTPOST_RELAUNCH%"=="1" start "" "%OUTPOST_EXE%"',
  '(goto) 2>nul & del "%~f0"',
].join('\r\n');

// ---------------------------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------------------------

/** The running portable .exe (set by electron-builder's portable launcher), or null. */
export function portableExecutablePath(): string | null {
  if (process.platform !== 'win32') return null;
  const p = process.env.PORTABLE_EXECUTABLE_FILE?.trim();
  return p ? p : null;
}

type Notify = {
  upToDate?: () => void;
  found?: (version: string) => void;
  error?: (message: string) => void;
};

let getWindow: () => BrowserWindow | null = () => null;
let busySince = 0;
let retryTimer: NodeJS.Timeout | null = null;
let state: UpdateState = { badVersions: [] };

const log = (...args: unknown[]) => console.log('[portable-update]', ...args);

function userDataFile(name: string): string {
  return path.join(app.getPath('userData'), name);
}

function markerPath(kind: 'ok' | 'rollback', version: string): string {
  return path.join(app.getPath('userData'), MARKER_DIR, `${kind}-${version}`);
}

function loadState(): UpdateState {
  try {
    const raw = JSON.parse(fs.readFileSync(userDataFile(STATE_FILE), 'utf-8')) as Partial<UpdateState>;
    return {
      staged: raw.staged && typeof raw.staged.file === 'string' ? raw.staged : undefined,
      applying: raw.applying && typeof raw.applying.version === 'string' ? raw.applying : undefined,
      badVersions: Array.isArray(raw.badVersions) ? raw.badVersions.filter((v) => typeof v === 'string') : [],
      manualOffered: typeof raw.manualOffered === 'string' ? raw.manualOffered : undefined,
    };
  } catch {
    return { badVersions: [] };
  }
}

function saveState(): void {
  try {
    const file = userDataFile(STATE_FILE);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  } catch (err) {
    log('could not save state', err);
  }
}

function tryRm(p: string): void {
  try {
    fs.rmSync(p, { force: true });
  } catch {
    /* locked or gone */
  }
}

function showBox(opts: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> {
  const win = getWindow();
  return win && !win.isDestroyed() ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);
}

function stagedPathFor(exe: string): string {
  return path.join(path.dirname(exe), `.${path.basename(exe, '.exe')}.update.exe`);
}

function oldPathFor(exe: string): string {
  return `${exe}.old`;
}

function isWritableDir(dir: string): boolean {
  const probe = path.join(dir, `.outpost-write-test-${process.pid}`);
  try {
    fs.writeFileSync(probe, '');
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

function hasFreeSpace(dir: string, bytes: number): boolean {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize > bytes * 1.5;
  } catch {
    return true; // can't tell: try anyway
  }
}

function sha256OfFile(file: string): string | null {
  try {
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.allocUnsafe(1024 * 1024);
      let n: number;
      while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
    } finally {
      fs.closeSync(fd);
    }
    return hash.digest('hex');
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  return net.fetch(url, {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { 'User-Agent': `Outpost-Updater/${app.getVersion()}`, ...(init.headers ?? {}) },
  } as RequestInit);
}

/** Looks everywhere for the newest usable portable build. Throws only if every source failed. */
export async function findUpdate(current: string, skip: ReadonlySet<string>): Promise<Candidate | null> {
  const found: Candidate[] = [];
  const errors: string[] = [];

  let apiOk = false;
  try {
    const res = await fetchWithTimeout(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
    const c = pickFromReleases(await res.json(), current, skip);
    if (c) found.push(c);
    apiOk = true;
  } catch (err) {
    errors.push(String(err instanceof Error ? err.message : err));
  }

  if (!apiOk) {
    // Rate-limited / API down: follow the public "latest release" redirect instead.
    try {
      const res = await fetchWithTimeout(LATEST_PAGE, { method: 'HEAD' });
      const location = res.headers.get('location');
      const finalUrl = location ? new URL(location, LATEST_PAGE).toString() : res.url;
      if (!res.ok && !location) throw new Error(`GitHub HTTP ${res.status}`);
      const c = candidateFromLatestTagUrl(finalUrl, current, skip);
      if (c) found.push(c);
    } catch (err) {
      errors.push(String(err instanceof Error ? err.message : err));
    }
  }

  try {
    const res = await fetchWithTimeout(FEED_URL);
    if (res.ok) {
      const c = pickFromFeed(await res.json(), current, skip);
      if (c) found.push(c);
    }
  } catch {
    /* the feed is optional */
  }

  const top = best(found, current, skip);
  if (!top && !apiOk && errors.length >= 2) throw new Error(`Could not reach GitHub (${errors.join('; ')}).`);
  return top;
}

/** Downloads to `dest`, verifying size / checksum / Windows-program header. Never leaves partial files. */
export async function downloadVerified(c: Candidate, dest: string): Promise<{ sha256: string; size: number }> {
  const part = `${dest}.part`;
  tryRm(part);
  const ctrl = new AbortController();
  let idle: NodeJS.Timeout | null = null;
  const bump = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => ctrl.abort(new Error('The download stalled.')), DOWNLOAD_IDLE_TIMEOUT_MS);
  };
  bump();
  const out = fs.createWriteStream(part);
  const hash = crypto.createHash('sha256');
  let received = 0;
  let head: Buffer | null = null;
  try {
    const res = await net.fetch(c.url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': `Outpost-Updater/${app.getVersion()}` },
    } as RequestInit);
    if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status}).`);
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_ASSET_BYTES) throw new Error('The download is larger than expected.');
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bump();
      received += value.byteLength;
      if (received > MAX_ASSET_BYTES) throw new Error('The download is larger than expected.');
      if (!head) head = Buffer.from(value.subarray(0, 2));
      hash.update(value);
      if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
    const sha256 = hash.digest('hex');
    if (c.size !== undefined && received !== c.size) throw new Error('The download was incomplete.');
    if (c.sha256 && sha256 !== c.sha256) throw new Error('The download did not match its published checksum.');
    if (received < MIN_ASSET_BYTES || !head || head.toString('latin1') !== 'MZ') {
      throw new Error('The download is not a valid Outpost program.');
    }
    tryRm(dest);
    fs.renameSync(part, dest);
    return { sha256, size: received };
  } catch (err) {
    out.destroy();
    tryRm(part);
    throw err;
  } finally {
    if (idle) clearTimeout(idle);
  }
}

function helperEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(ELECTRON_|PORTABLE_EXECUTABLE_|NODE_OPTIONS$)/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

/**
 * Installs the staged update and (when `relaunch`) restarts into it.
 * Returns false if it couldn't even start; the app keeps running in that case.
 */
function applyStaged(relaunch: boolean): boolean {
  const exe = portableExecutablePath();
  const s = state.staged;
  if (!exe || !s || !fs.existsSync(s.file)) return false;

  const old = oldPathFor(exe);
  tryRm(old);
  tryRm(`${exe}.bad`);

  // Windows usually lets a running .exe be renamed (not deleted): swap right now if we can.
  let swapped = false;
  try {
    fs.renameSync(exe, old);
    try {
      fs.renameSync(s.file, exe);
      swapped = true;
    } catch (err) {
      fs.renameSync(old, exe); // put it back
      throw err;
    }
  } catch (err) {
    log('in-place swap not possible, the helper will do it after exit:', err instanceof Error ? err.message : err);
  }

  const env = helperEnv({
    OUTPOST_EXE: exe,
    OUTPOST_OLD: old,
    OUTPOST_NEW: swapped ? '' : s.file,
    OUTPOST_OK_MARKER: markerPath('ok', s.version),
    OUTPOST_ROLLBACK_MARKER: markerPath('rollback', s.version),
    OUTPOST_HEALTH_SECONDS: String(HEALTH_WAIT_SECONDS),
    OUTPOST_WAIT_PIDS: [process.pid, process.ppid].filter((n) => Number.isInteger(n) && n > 4).join(','),
    OUTPOST_RELAUNCH: relaunch ? '1' : '0',
  });

  try {
    fs.mkdirSync(path.dirname(markerPath('ok', s.version)), { recursive: true });
    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    const ps = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    let child;
    if (fs.existsSync(ps)) {
      const encoded = Buffer.from(POWERSHELL_HELPER, 'utf16le').toString('base64');
      child = spawn(
        ps,
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
        { detached: true, stdio: 'ignore', windowsHide: true, env }
      );
    } else {
      const script = path.join(app.getPath('temp'), `outpost-update-${process.pid}.cmd`);
      fs.writeFileSync(script, CMD_HELPER + '\r\n');
      child = spawn(process.env.ComSpec || path.join(sysRoot, 'System32', 'cmd.exe'), ['/d', '/c', script], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env,
      });
    }
    child.on('error', (err) => log('helper failed to start', err));
    child.unref();
  } catch (err) {
    log('could not start the update helper', err);
    if (swapped) {
      // Without a helper nobody can restart us; undo so the user isn't left without a working copy.
      try {
        fs.renameSync(exe, s.file);
        fs.renameSync(old, exe);
      } catch {
        /* the new .exe is in place; it will simply run next time */
      }
    }
    return false;
  }

  state.applying = { version: s.version, at: Date.now(), attempts: (state.applying?.attempts ?? 0) + 1 };
  if (swapped) state.staged = { ...s, file: exe };
  saveState();
  return true;
}

function quitForUpdate(): void {
  app.quit();
  // If something blocks a normal quit, don't leave the helper waiting forever.
  setTimeout(() => app.exit(0), 8000).unref();
}

async function promptRestart(version: string): Promise<void> {
  const { response } = await showBox({
    type: 'info',
    title: 'Update Ready to Install',
    message: `Outpost v${version} has been downloaded.`,
    detail:
      'Restart now to update (takes a few seconds). If you choose Later, the update is installed the next time you start Outpost.',
    buttons: ['Restart & Update', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return;
  if (applyStaged(true)) quitForUpdate();
  else void offerManual(version, 'Outpost could not restart itself to install the update.');
}

/** Last resort: put the new version somewhere the user can find it and tell them. */
async function offerManual(version: string, reason: string, existingFile?: string): Promise<void> {
  try {
    const target = path.join(app.getPath('downloads'), `Outpost-${version}-windows-portable.exe`);
    const src = existingFile ?? state.staged?.file;
    if (src && fs.existsSync(src) && path.resolve(src) !== path.resolve(target)) {
      fs.copyFileSync(src, target);
    }
    state.manualOffered = version;
    delete state.staged;
    delete state.applying;
    saveState();
    const ok = fs.existsSync(target);
    const { response } = await showBox({
      type: 'info',
      title: 'Outpost Update',
      message: `Outpost v${version} is ready, but needs one manual step.`,
      detail: ok
        ? `${reason}\n\nThe new version was saved as:\n${target}\n\nClose Outpost and use that file instead (you can delete the old one).`
        : `${reason}\n\nDownload the latest version from GitHub and use it instead of this copy.`,
      buttons: ok ? ['Show File', 'OK'] : ['Open Download Page', 'OK'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      if (ok) shell.showItemInFolder(target);
      else void shell.openExternal(LATEST_PAGE);
    }
  } catch (err) {
    log('manual fallback failed', err);
  }
}

function scheduleRetry(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void checkPortableUpdate(), RETRY_AFTER_ERROR_MS);
  retryTimer.unref();
}

export async function checkPortableUpdate(notify: Notify = {}, manual = false): Promise<void> {
  const exe = portableExecutablePath();
  if (!exe) return;
  if (busySince && Date.now() - busySince < STUCK_CHECK_MS) return;
  if (state.staged && fs.existsSync(state.staged.file) && isNewerVersion(state.staged.version, app.getVersion())) {
    void promptRestart(state.staged.version);
    return;
  }
  busySince = Date.now();
  try {
    const current = app.getVersion();
    const c = await findUpdate(current, new Set(state.badVersions));
    if (!c) {
      notify.upToDate?.();
      return;
    }
    if (!manual && state.manualOffered === c.version) return; // already told them
    notify.found?.(c.version);

    const dir = path.dirname(exe);
    const selfUpdate = isWritableDir(dir);
    const dest = selfUpdate ? stagedPathFor(exe) : path.join(app.getPath('downloads'), `Outpost-${c.version}-windows-portable.exe`);
    if (!hasFreeSpace(path.dirname(dest), c.size ?? 150 * 1024 * 1024)) {
      throw new Error(`There isn't enough free disk space in ${path.dirname(dest)} to download the update.`);
    }
    const { sha256, size } = await downloadVerified(c, dest);
    if (!selfUpdate) {
      await offerManual(c.version, `Outpost can't update itself inside ${dir} (that folder is read-only). Keep Outpost in a folder you own, such as Desktop or Downloads, so future updates install automatically.`, dest);
      return;
    }
    state.staged = { version: c.version, file: dest, sha256, size };
    delete state.applying;
    saveState();
    void promptRestart(c.version);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log('check failed:', msg);
    notify.error?.(msg);
    scheduleRetry();
  } finally {
    busySince = 0;
  }
}

/** Starts the portable updater. Returns false when not running as a portable .exe. */
export function initPortableUpdater(windowGetter: () => BrowserWindow | null, intervalMs: number): boolean {
  const exe = portableExecutablePath();
  if (!exe) return false;
  getWindow = windowGetter;
  const current = app.getVersion();

  try {
    // 1. Tell an update helper that's watching us that this version started fine.
    const markerDir = path.join(app.getPath('userData'), MARKER_DIR);
    fs.mkdirSync(markerDir, { recursive: true });
    fs.writeFileSync(markerPath('ok', current), String(Date.now()));

    // 2. Collect rollback reports, drop stale markers.
    const rolledBack: string[] = [];
    for (const name of fs.readdirSync(markerDir)) {
      const m = /^(ok|rollback)-(\d+\.\d+\.\d+)$/.exec(name);
      if (m?.[1] === 'rollback') rolledBack.push(m[2]);
      if (!m || m[1] === 'rollback' || m[2] !== current) tryRm(path.join(markerDir, name));
    }

    // 3. Decide what to do about any update in progress.
    state = loadState();
    const s = state.staged;
    const stagedOk = Boolean(s && fs.existsSync(s.file) && path.resolve(s.file) !== path.resolve(exe) && sha256OfFile(s.file) === s.sha256);
    const { state: next, action } = reconcileOnStartup(state, current, rolledBack, stagedOk);
    if (s && !next.staged && path.resolve(s.file) !== path.resolve(exe)) tryRm(s.file);
    state = next;
    saveState();
    log('startup', current, action.kind, rolledBack.length ? `rolled back: ${rolledBack.join(',')}` : '');

    // 4. Leftovers.
    tryRm(`${stagedPathFor(exe)}.part`);
    tryRm(`${exe}.bad`);
    if (!state.staged) tryRm(stagedPathFor(exe));
    if (action.kind === 'updated') {
      // The helper may still be watching us for a moment; remove the backup after that.
      setTimeout(() => tryRm(oldPathFor(exe)), (HEALTH_WAIT_SECONDS + 60) * 1000).unref();
    } else if (!state.applying) {
      tryRm(oldPathFor(exe));
    }

    if (action.kind === 'apply-staged' && state.staged) {
      // "Later" was chosen last time: install now (quick restart into the new version).
      const version = state.staged.version;
      if (applyStaged(true)) {
        quitForUpdate();
        return true;
      }
      void offerManual(version, 'Outpost could not restart itself to install the update.');
    } else if (action.kind === 'manual-fallback') {
      void offerManual(action.version, 'Outpost tried several times but could not replace its own file (it may be in use or blocked by antivirus).');
    }
  } catch (err) {
    log('startup reconcile failed', err);
  }

  const startup = setTimeout(() => void checkPortableUpdate(), 5000);
  startup.unref();
  const every = setInterval(() => void checkPortableUpdate(), intervalMs);
  every.unref();
  return true;
}
