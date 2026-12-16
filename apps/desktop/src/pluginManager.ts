import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_GAME_REVIEW_MANIFEST,
  BUILTIN_SPOTIFY_MANIFEST,
  PLUGIN_FILE_LIMITS,
  isReservedPluginId,
  SPOTIFY_PLUGIN_ID,
  DEFAULT_AVATAR_SERVICE_URL,
  GAME_REVIEW_PLUGIN_ID,
  PLUGIN_REGISTRY_URL,
  PLUGIN_REVOCATIONS_URL,
  computeDefaultPluginEntry,
  createLccPackage,
  escapeHtml,
  findRevocation,
  inferPermissionsFromScript,
  isLiveGameAllowed,
  parseRevocationList,
  isSafeRelativePluginPath,
  isTrustedRegistryRawUrl,
  isValidPluginId,
  validateLccPackage,
  validatePluginManifest,
  type InstalledPlugin,
  type LccAccount,
  type PluginManifest,
  type PluginPermission,
  type PluginRegistry,
  type PluginRevocation,
  type PluginRegistryEntry,
  type PluginSubmissionInput,
} from '@lichessreview/review-core';

interface PersistedPluginRecord {
  id: string;
  installedAt: string;
  source: 'local' | 'registry';
  /** SHA-256 of each file as reviewed by moderation (registry installs only). */
  reviewedHashes?: Record<string, string>;
  /** True when the registry entry carried a moderation record (or is a bundled first-party plugin). */
  moderated?: boolean;
  /** True when a maintainer (not only the AI) approved this version; required for live-game use. */
  maintainerApproved?: boolean;
}

/** Registry entries approved by a person carry `moderation.by` = "maintainer" or "maintainer:<login>". */
function isMaintainerApproved(entry: PluginRegistryEntry): boolean {
  const by = entry.moderation?.by;
  return typeof by === 'string' && (by === 'maintainer' || by.startsWith('maintainer:'));
}

interface PersistedPluginsState {
  schemaVersion: 1;
  enabledMap: Record<string, boolean>;
  installed: PersistedPluginRecord[];
  /** Plugins taken down by moderation: they stay disabled. */
  revokedMap?: Record<string, { caseId: string; reason: string }>;
}

export interface ActiveLichessInjection {
  id: string;
  name: string;
  css?: string;
  script?: string;
  permissions: PluginPermission[];
  allowDuringLiveGames: boolean;
}

const REVOCATIONS_CACHE_FILE = 'plugin-revocations.json';
const MAX_PLUGIN_FILE_BYTES = PLUGIN_FILE_LIMITS.maxFileBytes;
const MAX_PLUGIN_FILES = PLUGIN_FILE_LIMITS.maxFiles;

export class PluginManager {
  private readonly statePath: string;
  private readonly pluginsRootDir: string;
  private readonly bundledCatalogDir: string;
  private state: PersistedPluginsState;

  constructor(bundledCatalogDir: string, userDataDir?: string) {
    const userData = userDataDir ?? app.getPath('userData');
    this.statePath = path.join(userData, 'plugins-state.json');
    this.pluginsRootDir = path.join(userData, 'plugins');
    this.bundledCatalogDir = bundledCatalogDir;
    fs.mkdirSync(this.pluginsRootDir, { recursive: true });
    this.state = this.loadState();
    this.revocations = this.loadLocalRevocations();
  }

  private loadState(): PersistedPluginsState {
    const fallback: PersistedPluginsState = {
      schemaVersion: 1,
      enabledMap: {
        [GAME_REVIEW_PLUGIN_ID]: true,
      },
      installed: [],
    };
    try {
      if (!fs.existsSync(this.statePath)) {
        return fallback;
      }
      const raw = JSON.parse(fs.readFileSync(this.statePath, 'utf-8')) as Partial<PersistedPluginsState>;
      const enabledMap: Record<string, boolean> = {
        [GAME_REVIEW_PLUGIN_ID]: true,
        ...(raw.enabledMap && typeof raw.enabledMap === 'object' ? raw.enabledMap : {}),
      };
      const installed = Array.isArray(raw.installed)
        ? raw.installed.filter(
            (r): r is PersistedPluginRecord =>
              Boolean(r) &&
              typeof r.id === 'string' &&
              isValidPluginId(r.id) &&
              !isReservedPluginId(r.id)
          )
        : [];
      const revokedMap =
        raw.revokedMap && typeof raw.revokedMap === 'object' ? (raw.revokedMap as PersistedPluginsState['revokedMap']) : {};
      return {
        schemaVersion: 1,
        enabledMap,
        installed,
        revokedMap,
      };
    } catch {
      return fallback;
    }
  }

  private saveState(): void {
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    fs.writeFileSync(this.statePath, JSON.stringify(this.state, null, 2), 'utf-8');
  }

  private readInstalledManifest(id: string): PluginManifest | null {
    if (!isValidPluginId(id)) return null;
    const manifestPath = path.join(this.pluginsRootDir, id, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      const validated = validatePluginManifest(parsed);
      if (!validated.valid || !validated.manifest || validated.manifest.id !== id) {
        return null;
      }
      return validated.manifest;
    } catch {
      return null;
    }
  }

  /** Folder holding every installed plugin, one sub-folder per plugin id. */
  getPluginsRootDir(): string {
    return this.pluginsRootDir;
  }

  listPlugins(): InstalledPlugin[] {
    const plugins: InstalledPlugin[] = [
      {
        manifest: BUILTIN_GAME_REVIEW_MANIFEST,
        enabled: this.state.enabledMap[GAME_REVIEW_PLUGIN_ID] !== false,
        builtin: true,
        installedAt: 'builtin',
        source: 'builtin',
      },
      {
        manifest: BUILTIN_SPOTIFY_MANIFEST,
        // Off until switched on: it needs the player's own Spotify setup.
        enabled: this.state.enabledMap[SPOTIFY_PLUGIN_ID] === true,
        builtin: true,
        installedAt: 'builtin',
        source: 'builtin',
      },
    ];

    for (const rec of this.state.installed) {
      const manifest = this.readInstalledManifest(rec.id);
      if (!manifest) continue;
      const revoked = this.state.revokedMap?.[rec.id];
      plugins.push({
        manifest,
        enabled: !revoked && this.state.enabledMap[rec.id] !== false,
        builtin: false,
        installedAt: rec.installedAt,
        source: rec.source,
        installPath: path.join(this.pluginsRootDir, rec.id),
        ...(revoked ? { revoked } : {}),
        liveGameAllowed: this.isLiveGameAllowedFor(rec, manifest),
      });
    }

    return plugins;
  }

  isPluginEnabled(id: string): boolean {
    if (id === GAME_REVIEW_PLUGIN_ID) {
      return this.state.enabledMap[GAME_REVIEW_PLUGIN_ID] !== false;
    }
    if (id === SPOTIFY_PLUGIN_ID) return this.state.enabledMap[SPOTIFY_PLUGIN_ID] === true;
    if (this.state.revokedMap?.[id]) return false;
    if (!this.state.installed.some((r) => r.id === id)) return false;
    return this.state.enabledMap[id] !== false;
  }

  togglePlugin(id: string, enabled: boolean): InstalledPlugin {
    const all = this.listPlugins();
    const target = all.find((p) => p.manifest.id === id);
    if (!target) {
      throw new Error(`Plugin "${id}" is not installed.`);
    }
    if (enabled && target.revoked) {
      throw new Error(
        `"${target.manifest.name}" was removed by Outpost moderation (case ${target.revoked.caseId}) and can't be turned back on.`
      );
    }
    this.state.enabledMap[id] = Boolean(enabled);
    this.saveState();
    return {
      ...target,
      enabled: Boolean(enabled),
    };
  }

  getPluginDir(id: string): string | null {
    if (!isValidPluginId(id) || isReservedPluginId(id)) return null;
    const dir = path.join(this.pluginsRootDir, id);
    if (!fs.existsSync(dir)) return null;
    return dir;
  }

  resolvePluginAssetFile(pluginId: string, reqPath: string): string | null {
    if (!this.isPluginEnabled(pluginId)) return null;
    const pluginDir = this.getPluginDir(pluginId);
    if (!pluginDir) return null;

    const cleanReq = reqPath.replace(/^\/+/, '');
    if (!cleanReq) return null;
    const normalized = path.normalize(cleanReq).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(pluginDir, normalized);
    if (!fullPath.startsWith(pluginDir + path.sep) && fullPath !== pluginDir) {
      return null;
    }
    if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      return null;
    }
    try {
      const realPluginDir = fs.realpathSync(pluginDir);
      const realFullPath = fs.realpathSync(fullPath);
      if (!realFullPath.startsWith(realPluginDir + path.sep)) {
        return null;
      }
      return realFullPath;
    } catch {
      return null;
    }
  }

  /** SHA-256 of every file currently in an installed plugin's folder. */
  computeInstalledHashes(id: string): Record<string, string> {
    const dir = this.getPluginDir(id);
    const out: Record<string, string> = {};
    if (!dir) return out;
    const walk = (abs: string, rel: string) => {
      for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const childAbs = path.join(abs, entry.name);
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(childAbs, childRel);
        else if (entry.isFile()) out[childRel] = crypto.createHash('sha256').update(fs.readFileSync(childAbs)).digest('hex');
      }
    };
    walk(dir, '');
    return out;
  }

  private isLiveGameAllowedFor(rec: PersistedPluginRecord, manifest: PluginManifest): boolean {
    if (rec.source !== 'registry' || !manifest.permissions.includes('live-game-qol')) return false;
    if (!rec.maintainerApproved) return false;
    return isLiveGameAllowed({
      manifest,
      source: rec.source,
      reviewedHashes: rec.reviewedHashes,
      installedHashes: this.computeInstalledHashes(rec.id),
      moderated: Boolean(rec.moderated),
    });
  }

  private revocations: PluginRevocation[] = [];

  private get revocationsCachePath(): string {
    return path.join(path.dirname(this.statePath), REVOCATIONS_CACHE_FILE);
  }

  /**
   * Downloads the moderation takedown list (falling back to the last cached copy and the bundled
   * one), then disables every installed plugin it matches. Returns the plugins newly disabled.
   */
  private loadLocalRevocations(): PluginRevocation[] {
    const lists: PluginRevocation[][] = [];
    const bundled = path.join(this.bundledCatalogDir, 'revoked.json');
    for (const file of [bundled, this.revocationsCachePath]) {
      try {
        if (fs.existsSync(file)) lists.push(parseRevocationList(JSON.parse(fs.readFileSync(file, 'utf-8'))));
      } catch {
        // ignore corrupt cache
      }
    }
    return lists.flat();
  }

  async refreshRevocations(): Promise<Array<{ name: string; caseId: string; reason: string }>> {
    const lists: PluginRevocation[][] = [this.loadLocalRevocations()];
    try {
      const resp = await fetch(PLUGIN_REVOCATIONS_URL, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
      if (resp.ok) {
        const raw = await resp.json();
        lists.push(parseRevocationList(raw));
        fs.writeFileSync(this.revocationsCachePath, JSON.stringify(raw), 'utf-8');
      }
    } catch {
      // offline: cached/bundled lists still apply
    }
    // Also merge live staff takedowns from the Outpost moderation worker
    try {
      const liveResp = await fetch(`${DEFAULT_AVATAR_SERVICE_URL}/v1/plugins/revoked`, {
        signal: AbortSignal.timeout(6000),
        cache: 'no-store',
      });
      if (liveResp.ok) {
        const liveRaw = await liveResp.json();
        lists.push(parseRevocationList(liveRaw));
      }
    } catch {
      // offline: ignore live worker error
    }
    this.revocations = lists.flat();
    return this.applyRevocations();
  }

  applyRevocations(): Array<{ name: string; caseId: string; reason: string }> {
    const newlyRevoked: Array<{ name: string; caseId: string; reason: string }> = [];
    this.state.revokedMap = this.state.revokedMap ?? {};
    for (const rec of this.state.installed) {
      const manifest = this.readInstalledManifest(rec.id);
      if (!manifest) continue;
      const hit = findRevocation(manifest, this.computeInstalledHashes(rec.id), this.revocations);
      if (hit && !this.state.revokedMap[rec.id]) {
        this.state.revokedMap[rec.id] = { caseId: hit.caseId, reason: hit.reason };
        this.state.enabledMap[rec.id] = false;
        newlyRevoked.push({ name: manifest.name, caseId: hit.caseId, reason: hit.reason });
      }
    }
    if (newlyRevoked.length > 0) this.saveState();
    return newlyRevoked;
  }

  private copyDirSafely(
    srcDir: string,
    destDir: string,
    countRef = { count: 0, dirs: 0 },
    depth = 0
  ): void {
    if (depth > 16) {
      throw new Error('Plugin directory nesting exceeds maximum allowed depth.');
    }
    countRef.dirs += 1;
    if (countRef.dirs > MAX_PLUGIN_FILES) {
      throw new Error(`Plugin exceeds maximum allowed directory count (${MAX_PLUGIN_FILES}).`);
    }
    fs.mkdirSync(destDir, { recursive: true });
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules' || entry.name.startsWith('.')) {
        continue;
      }
      if (entry.isSymbolicLink()) continue;

      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);

      if (entry.isDirectory()) {
        this.copyDirSafely(srcPath, destPath, countRef, depth + 1);
      } else if (entry.isFile()) {
        countRef.count += 1;
        if (countRef.count > MAX_PLUGIN_FILES) {
          throw new Error(`Plugin exceeds maximum allowed file count (${MAX_PLUGIN_FILES}).`);
        }
        const stat = fs.statSync(srcPath);
        if (stat.size > MAX_PLUGIN_FILE_BYTES) {
          throw new Error(`File "${entry.name}" is larger than the ${MAX_PLUGIN_FILE_BYTES / (1024 * 1024)} MB plugin file limit.`);
        }
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }

  installFromFolder(
    folderPath: string,
    source: 'local' | 'registry' = 'local',
    review?: { reviewedHashes?: Record<string, string>; moderated?: boolean; maintainerApproved?: boolean }
  ): InstalledPlugin {
    const manifestPath = path.join(folderPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error('Selected folder does not contain a manifest.json file.');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    } catch {
      throw new Error('manifest.json is not valid JSON.');
    }

    const validation = validatePluginManifest(parsed);
    if (!validation.valid || !validation.manifest) {
      throw new Error(`Invalid manifest.json:\n- ${validation.errors.join('\n- ')}`);
    }

    const manifest = validation.manifest;
    if (isReservedPluginId(manifest.id)) {
      throw new Error(`Plugin ID "${manifest.id}" is reserved for a built-in plugin.`);
    }

    const destDir = path.join(this.pluginsRootDir, manifest.id);
    const resolvedSrc = path.resolve(folderPath);
    const resolvedDest = path.resolve(destDir);
    if (resolvedSrc === resolvedDest || resolvedDest.startsWith(resolvedSrc + path.sep)) {
      throw new Error('Cannot install a plugin from its own active installation folder.');
    }

    const stagingDir = path.join(this.pluginsRootDir, `.staging-${manifest.id}-${Date.now()}`);
    try {
      this.copyDirSafely(folderPath, stagingDir);

      // Hash staged files before touching any existing installation.
      const stagedHashes: Record<string, string> = {};
      const walkStaged = (abs: string, rel: string) => {
        for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
          if (entry.isSymbolicLink()) continue;
          const childAbs = path.join(abs, entry.name);
          const childRel = rel ? `${rel}/${entry.name}` : entry.name;
          if (entry.isDirectory()) walkStaged(childAbs, childRel);
          else if (entry.isFile()) {
            stagedHashes[childRel] = crypto.createHash('sha256').update(fs.readFileSync(childAbs)).digest('hex');
          }
        }
      };
      walkStaged(stagingDir, '');

      // Never install something moderation has taken down (also catches renamed copies by hash).
      const takedown = findRevocation(manifest, stagedHashes, this.revocations);
      if (takedown) {
        throw new Error(
          `This plugin was removed by Outpost moderation (case ${takedown.caseId}): ${takedown.reason}`
        );
      }

      fs.rmSync(destDir, { recursive: true, force: true });
      fs.renameSync(stagingDir, destDir);
    } catch (err) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      throw err;
    }
    if (this.state.revokedMap?.[manifest.id]) delete this.state.revokedMap[manifest.id];

    const now = new Date().toISOString();
    const existingIdx = this.state.installed.findIndex((r) => r.id === manifest.id);
    const rec: PersistedPluginRecord = {
      id: manifest.id,
      installedAt: now,
      source,
      ...(source === 'registry' && review?.reviewedHashes ? { reviewedHashes: review.reviewedHashes } : {}),
      ...(source === 'registry' && review?.moderated ? { moderated: true } : {}),
      ...(source === 'registry' && review?.moderated && review.maintainerApproved ? { maintainerApproved: true } : {}),
    };
    if (existingIdx >= 0) {
      this.state.installed[existingIdx] = rec;
    } else {
      this.state.installed.push(rec);
    }
    this.state.enabledMap[manifest.id] = manifest.defaultEnabled !== false;
    this.saveState();

    return {
      manifest,
      enabled: this.state.enabledMap[manifest.id],
      builtin: false,
      installedAt: now,
      source,
      installPath: destDir,
      liveGameAllowed: this.isLiveGameAllowedFor(rec, manifest),
    };
  }

  /**
   * Installs a directory plugin by ID. The entry (download URL, pinned hashes, moderation record)
   * is always taken from the registry this process loads itself, never from the renderer: plugin
   * scripts run on the review page, so anything the page sends could be forged.
   */
  async installFromRegistry(pluginId: string): Promise<InstalledPlugin> {
    const registry = await this.loadCatalogRegistry(true);
    const entry = registry.plugins.find((p) => p?.manifest?.id === pluginId);
    if (!entry) {
      throw new Error(`"${pluginId}" is not in the plugin directory.`);
    }
    const maintainerApproved = isMaintainerApproved(entry);
    const validation = validatePluginManifest(entry.manifest);
    if (!validation.valid || !validation.manifest) {
      throw new Error(`Invalid registry plugin manifest: ${validation.errors.join('; ')}`);
    }
    const manifest = validation.manifest;
    if (isReservedPluginId(manifest.id)) {
      throw new Error(`"${manifest.id}" is already installed as a built-in plugin.`);
    }

    // 1. Prefer bundled local catalog example when available
    if (entry.bundlePath && isSafeRelativePluginPath(entry.bundlePath)) {
      const localExampleDir = path.resolve(this.bundledCatalogDir, entry.bundlePath);
      if (
        localExampleDir.startsWith(this.bundledCatalogDir + path.sep) &&
        fs.existsSync(path.join(localExampleDir, 'manifest.json'))
      ) {
        const bundledHashes: Record<string, string> = {};
        const walk = (abs: string, rel: string) => {
          for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
            if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
            const childAbs = path.join(abs, e.name);
            const childRel = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) walk(childAbs, childRel);
            else if (e.isFile()) bundledHashes[childRel] = crypto.createHash('sha256').update(fs.readFileSync(childAbs)).digest('hex');
          }
        };
        walk(localExampleDir, '');
        return this.installFromFolder(localExampleDir, 'registry', { reviewedHashes: bundledHashes, moderated: true, maintainerApproved });
      }
    }

    // 2. Otherwise download declared files from a trusted GitHub raw HTTPS URL
    if (!entry.rawBaseUrl || !isTrustedRegistryRawUrl(entry.rawBaseUrl)) {
      throw new Error(
        'Registry entry has no local bundle or trusted GitHub raw HTTPS download URL (raw.githubusercontent.com).'
      );
    }
    const files = Array.isArray(entry.files) && entry.files.length > 0 ? entry.files : ['manifest.json'];
    if (files.length > MAX_PLUGIN_FILES) {
      throw new Error(`Registry plugin lists too many files (max ${MAX_PLUGIN_FILES}).`);
    }
    // Every downloaded file must be pinned to the hash moderation reviewed.
    const pinned = entry.fileHashes ?? {};
    const unpinned = files.filter((f) => !/^[a-f0-9]{64}$/i.test(pinned[f] ?? ''));
    if (unpinned.length > 0) {
      throw new Error(
        `Refusing to install "${manifest.name}": ${unpinned.join(', ')} ${unpinned.length === 1 ? 'is' : 'are'} not pinned by a moderation hash.`
      );
    }
    if (!entry.moderation?.caseId) {
      throw new Error(`Refusing to install "${manifest.name}": it has no moderation record.`);
    }

    const base = entry.rawBaseUrl.endsWith('/') ? entry.rawBaseUrl : `${entry.rawBaseUrl}/`;
    const tmpDir = fs.mkdtempSync(path.join(this.pluginsRootDir, `.tmp-${manifest.id}-`));

    try {
      for (const rel of files) {
        if (!isSafeRelativePluginPath(rel)) {
          throw new Error(`Unsafe plugin file path: ${rel}`);
        }
        const fileUrl = new URL(rel, base).toString();
        if (!isTrustedRegistryRawUrl(fileUrl)) {
          throw new Error(`Unsafe plugin download URL: ${fileUrl}`);
        }
        const resp = await fetch(fileUrl, { redirect: 'error', signal: AbortSignal.timeout(12_000) });
        if (!resp.ok) {
          throw new Error(`Failed to download ${rel} (HTTP ${resp.status}).`);
        }
        const contentLen = Number(resp.headers.get('content-length') || 0);
        if (Number.isFinite(contentLen) && contentLen > MAX_PLUGIN_FILE_BYTES) {
          throw new Error(`File "${rel}" exceeds 512 KB plugin asset limit.`);
        }
        let buf: Buffer;
        if (resp.body) {
          const reader = resp.body.getReader();
          const chunks: Uint8Array[] = [];
          let total = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              total += value.byteLength;
              if (total > MAX_PLUGIN_FILE_BYTES) {
                try { await reader.cancel(); } catch { /* ignore */ }
                throw new Error(`File "${rel}" exceeds 512 KB plugin asset limit.`);
              }
              chunks.push(value);
            }
          }
          buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
        } else {
          buf = Buffer.from(await resp.arrayBuffer());
          if (buf.byteLength > MAX_PLUGIN_FILE_BYTES) {
            throw new Error(`File "${rel}" exceeds 512 KB plugin asset limit.`);
          }
        }
        const actualHash = crypto.createHash('sha256').update(buf).digest('hex');
        if (actualHash !== pinned[rel].toLowerCase()) {
          throw new Error(`Integrity check failed for "${rel}" (it differs from the reviewed version).`);
        }
        const target = path.join(tmpDir, rel);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, buf);
      }

      const downloadedManifestPath = path.join(tmpDir, 'manifest.json');
      if (fs.existsSync(downloadedManifestPath)) {
        const downloaded = validatePluginManifest(JSON.parse(fs.readFileSync(downloadedManifestPath, 'utf-8')));
        if (!downloaded.valid || !downloaded.manifest || downloaded.manifest.id !== manifest.id) {
          throw new Error('Downloaded manifest.json does not match registry plugin ID.');
        }
      } else {
        throw new Error('Registry plugin is missing manifest.json.');
      }

      const reviewedHashes: Record<string, string> = {};
      for (const rel of files) reviewedHashes[rel] = pinned[rel].toLowerCase();
      return this.installFromFolder(tmpDir, 'registry', { reviewedHashes, moderated: true, maintainerApproved });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  scaffoldPlugin(input: PluginSubmissionInput): InstalledPlugin {
    const hasEasyScript = Boolean(input.easyScriptCode?.trim());
    const inferred = hasEasyScript ? (inferPermissionsFromScript(input.easyScriptCode!) as PluginPermission[]) : [];
    const permissions = Array.from(
      new Set<PluginPermission>([...input.permissions, ...(hasEasyScript ? (['lichess-dom'] as const) : []), ...inferred])
    );

    const defaultEntry = computeDefaultPluginEntry(permissions, hasEasyScript);
    const entry = {
      ...(defaultEntry ?? {}),
      ...(input.entry ?? {}),
    };
    if (hasEasyScript && !input.entry?.css) {
      delete entry.css;
    }

    const validation = validatePluginManifest({
      ...input,
      permissions,
      entry: Object.keys(entry).length > 0 ? entry : undefined,
    });
    if (!validation.valid || !validation.manifest) {
      throw new Error(`Invalid plugin metadata:\n- ${validation.errors.join('\n- ')}`);
    }
    const manifest = validation.manifest;
    if (isReservedPluginId(manifest.id)) {
      throw new Error(`Plugin ID "${manifest.id}" is reserved.`);
    }

    const tmpDir = path.join(this.pluginsRootDir, `.scaffold-${manifest.id}-${Date.now()}`);
    fs.mkdirSync(tmpDir, { recursive: true });

    try {
      fs.writeFileSync(path.join(tmpDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');

      const safeCommentName = manifest.name.replace(/[\r\n*]+/g, ' ').trim();
      const safeHtmlName = escapeHtml(manifest.name);
      const safeHtmlDesc = escapeHtml(manifest.description);

      if (manifest.entry?.css) {
        const cssTarget = path.join(tmpDir, manifest.entry.css);
        fs.mkdirSync(path.dirname(cssTarget), { recursive: true });
        fs.writeFileSync(
          cssTarget,
          `/* ${safeCommentName} (${manifest.id}) — custom CSS injected on lichess.org */\n/* Add your custom Lichess styles below. */\n`,
          'utf-8'
        );
      }

      if (manifest.entry?.script) {
        const jsTarget = path.join(tmpDir, manifest.entry.script);
        fs.mkdirSync(path.dirname(jsTarget), { recursive: true });
        let scriptContent: string;
        if (hasEasyScript) {
          scriptContent = input.easyScriptCode!.trim() + '\n';
        } else if (manifest.permissions.includes('review-hook')) {
          scriptContent = `// ${safeCommentName} (${manifest.id})
// Runs inside Outpost's built-in Game Review (requires "review-hook" permission).
// Docs: https://github.com/brizzad/lichess-client/blob/main/plugins/PLUGIN_SDK.md
window.OutpostSDK?.definePlugin(
  { id: ${JSON.stringify(manifest.id)}, name: ${JSON.stringify(manifest.name)}, version: ${JSON.stringify(manifest.version)} },
  (ctx) => {
    ctx.review.modify({
      addPanelSection(move) {
        return {
          title: ${JSON.stringify(manifest.name)},
          lines: [\`Move \${move.moveNumber}: \${move.san} (Best: \${move.bestMoveSan})\`],
        };
      },
    });
  }
);
`;
        } else if (manifest.permissions.includes('game-finished-hook')) {
          scriptContent = `// ${safeCommentName} (${manifest.id})
// Runs on finished Lichess games (Fair-Play safe).
// Docs: https://github.com/brizzad/lichess-client/blob/main/plugins/EASY_SCRIPTING_API.md
LC.onGameFinished((game) => {
  LC.toast('Finished game ' + game.id + ' — time to review!');
});
`;
        } else {
          scriptContent = `// ${safeCommentName} (${manifest.id})
// Standard plugin script (Easy Scripting API is available via LC.*, and SDK via window.OutpostSDK).
// Fair Play Reminder: Scripts pause during live games unless reviewed with "live-game-qol".
// Docs: https://github.com/brizzad/lichess-client/blob/main/plugins/README.md
console.log('[Outpost Plugin] Loaded ${manifest.id}');
`;
        }
        fs.writeFileSync(jsTarget, scriptContent, 'utf-8');
      }

      if (manifest.entry?.background) {
        const bgTarget = path.join(tmpDir, manifest.entry.background);
        fs.mkdirSync(path.dirname(bgTarget), { recursive: true });
        fs.writeFileSync(
          bgTarget,
          `// ${safeCommentName} (${manifest.id}): background script.
// Runs in a hidden page for as long as Outpost is open (desktop app), even when you are not on Lichess.
// Plugins page -> Inspect background opens its developer tools. console.log also prints in the terminal.
// Docs: https://github.com/brizzad/lichess-client/blob/main/plugins/PLUGIN_SDK.md#full-plugins

// Messages from this plugin's Lichess script or its page:
Outpost.messages.on((message, from) => {
  console.log('message from', from, message);
});

// Data shared by every part of the plugin:
Outpost.data.onChange((key, value) => {
  console.log('data changed', key, value);
});
`,
          'utf-8'
        );
      }

      if (manifest.entry?.page) {
        const htmlTarget = path.join(tmpDir, manifest.entry.page);
        fs.mkdirSync(path.dirname(htmlTarget), { recursive: true });
        fs.writeFileSync(
          htmlTarget,
          `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeHtmlName} — Outpost Plugin</title>
    <style>
      body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #161512; color: #ececec; padding: 24px; }
      .card { max-width: 720px; margin: 0 auto; background: #262421; border: 1px solid #3a3733; border-radius: 10px; padding: 20px; }
      h1 { margin-top: 0; color: #a4d96c; font-size: 22px; }
      p { color: #c7c3bc; line-height: 1.5; }
      button { padding: 8px 14px; border-radius: 6px; border: 1px solid #3a3733; background: #302e2b; color: #ececec; cursor: pointer; font-weight: 600; }
      button:hover { background: #3d3a36; }
    </style>
  </head>
  <body>
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px;">
        <h1>${safeHtmlName}</h1>
        <button onclick="window.lichessReviewDesktop?.backToLichess?.()">← Back to Lichess</button>
      </div>
      <p>${safeHtmlDesc}</p>
      <p style="font-size:13px;color:#999;">Edit this plugin's files via <strong>Plugins → Open Folder</strong> to build your custom UI.</p>
    </div>
  </body>
</html>
`,
          'utf-8'
        );
      }

      return this.installFromFolder(tmpDir, 'local');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  uninstallPlugin(id: string): void {
    if (isReservedPluginId(id)) {
      throw new Error('Built-in plugins can be turned off, not uninstalled.');
    }
    if (!isValidPluginId(id)) {
      throw new Error('Invalid plugin ID.');
    }
    const dir = path.join(this.pluginsRootDir, id);
    fs.rmSync(dir, { recursive: true, force: true });
    this.state.installed = this.state.installed.filter((r) => r.id !== id);
    delete this.state.enabledMap[id];
    if (this.state.revokedMap) delete this.state.revokedMap[id];
    this.saveState();
  }

  importFromLccFile(lccFilePath: string): InstalledPlugin {
    if (!fs.existsSync(lccFilePath)) {
      throw new Error('Selected .lcc file does not exist.');
    }
    const stat = fs.statSync(lccFilePath);
    if (stat.size > 15 * 1024 * 1024) {
      throw new Error('Selected .lcc file exceeds the 15 MB size limit.');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(lccFilePath, 'utf-8'));
    } catch {
      throw new Error('Selected .lcc file is not valid JSON.');
    }

    const validation = validateLccPackage(parsed);
    if (!validation.valid || !validation.pkg) {
      throw new Error(`Invalid .lcc plugin file:\n- ${validation.errors.join('\n- ')}`);
    }

    const { manifest, files, integrity } = validation.pkg;
    const totalFileCount = Object.keys(files).length + (Object.prototype.hasOwnProperty.call(files, 'manifest.json') ? 0 : 1);
    if (totalFileCount > MAX_PLUGIN_FILES) {
      throw new Error(`Plugin archive contains too many files (max ${MAX_PLUGIN_FILES} including manifest.json).`);
    }
    if (isReservedPluginId(manifest.id)) {
      throw new Error(`Plugin ID "${manifest.id}" is reserved for a built-in plugin.`);
    }

    if (integrity) {
      for (const [relPath, content] of Object.entries(files)) {
        const expected = integrity.files[relPath];
        if (!expected) {
          throw new Error(`Integrity check failed: missing SHA-256 digest for "${relPath}".`);
        }
        const actual = crypto.createHash('sha256').update(content, 'utf-8').digest('hex');
        if (actual !== expected.toLowerCase()) {
          throw new Error(`Integrity check failed: "${relPath}" has been modified or corrupted.`);
        }
      }
    }

    const tmpDir = path.join(this.pluginsRootDir, `.lcc-import-${manifest.id}-${Date.now()}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      for (const [relPath, content] of Object.entries(files)) {
        const target = path.join(tmpDir, relPath);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, 'utf-8');
      }
      fs.writeFileSync(path.join(tmpDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');
      return this.installFromFolder(tmpDir, 'local');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  exportToLccFile(pluginId: string, destPath: string, publisher?: LccAccount | null): string {
    const pluginDir = this.getPluginDir(pluginId);
    const manifest = this.readInstalledManifest(pluginId);
    if (!pluginDir || !manifest) {
      throw new Error(`Plugin "${pluginId}" is not installed as an exportable user plugin.`);
    }

    const files: Record<string, string> = {};
    const integrityFiles: Record<string, string> = {};
    const collect = (dir: string, prefix = '') => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          collect(full, rel);
        } else if (entry.isFile()) {
          const content = fs.readFileSync(full, 'utf-8');
          files[rel] = content;
          integrityFiles[rel] = crypto.createHash('sha256').update(content, 'utf-8').digest('hex');
        }
      }
    };
    collect(pluginDir);

    const pkg = createLccPackage(manifest, files, publisher, integrityFiles);
    fs.writeFileSync(destPath, JSON.stringify(pkg, null, 2), 'utf-8');
    return destPath;
  }

  getActiveLichessInjections(): ActiveLichessInjection[] {
    return this.getActiveInjectionsForPermission('lichess-dom');
  }

  getActiveReviewInjections(): ActiveLichessInjection[] {
    return this.getActiveInjectionsForPermission('review-hook');
  }

  private getActiveInjectionsForPermission(
    permission: 'lichess-dom' | 'review-hook'
  ): ActiveLichessInjection[] {
    const result: ActiveLichessInjection[] = [];
    for (const plugin of this.listPlugins()) {
      if (plugin.builtin || !plugin.enabled || plugin.revoked) continue;
      if (!plugin.manifest.permissions.includes(permission)) continue;
      const entry = plugin.manifest.entry;
      if (!entry) continue;

      let css: string | undefined;
      let script: string | undefined;

      if (entry.css) {
        const cssFile = this.resolvePluginAssetFile(plugin.manifest.id, entry.css);
        if (cssFile) {
          css = fs.readFileSync(cssFile, 'utf-8');
        }
      }
      if (entry.script) {
        const jsFile = this.resolvePluginAssetFile(plugin.manifest.id, entry.script);
        if (jsFile) {
          // Libraries run first, in the same scope, so the script can use what they define.
          const parts: string[] = [];
          for (const lib of entry.libraries ?? []) {
            const libFile = this.resolvePluginAssetFile(plugin.manifest.id, lib);
            if (libFile) parts.push(`// ${lib}\n${fs.readFileSync(libFile, 'utf-8')}`);
          }
          parts.push(fs.readFileSync(jsFile, 'utf-8'));
          script = parts.join('\n;\n');
        }
      }
      if (css || script) {
        result.push({
          id: plugin.manifest.id,
          name: plugin.manifest.name,
          css,
          script,
          permissions: plugin.manifest.permissions,
          allowDuringLiveGames: Boolean(plugin.liveGameAllowed),
        });
      }
    }
    return result;
  }

  async loadCatalogRegistry(includeRemote = true): Promise<PluginRegistry> {
    let localRegistry: PluginRegistry = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      plugins: [],
    };

    const localRegPath = path.join(this.bundledCatalogDir, 'registry.json');
    if (fs.existsSync(localRegPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(localRegPath, 'utf-8')) as PluginRegistry;
        if (parsed && Array.isArray(parsed.plugins)) {
          localRegistry = parsed;
        }
      } catch {
        // ignore corrupt local catalog
      }
    }

    if (!includeRemote) {
      return localRegistry;
    }

    try {
      const resp = await fetch(PLUGIN_REGISTRY_URL, { signal: AbortSignal.timeout(4500) });
      if (!resp.ok) return localRegistry;
      const remote = (await resp.json()) as PluginRegistry;
      if (!remote || !Array.isArray(remote.plugins)) return localRegistry;

      const byId = new Map<string, PluginRegistryEntry>();
      for (const item of localRegistry.plugins) {
        if (item?.manifest?.id) byId.set(item.manifest.id, item);
      }
      for (const item of remote.plugins) {
        if (item?.manifest?.id) {
          const existing = byId.get(item.manifest.id);
          const merged: PluginRegistryEntry = {
            ...existing,
            ...item,
          };
          if (
            item.rawBaseUrl &&
            !item.bundlePath &&
            existing?.bundlePath &&
            existing.manifest?.version !== item.manifest.version
          ) {
            delete merged.bundlePath;
          }
          byId.set(item.manifest.id, merged);
        }
      }

      return {
        schemaVersion: 1,
        updatedAt: remote.updatedAt || localRegistry.updatedAt,
        plugins: Array.from(byId.values()),
      };
    } catch {
      return localRegistry;
    }
  }
}
