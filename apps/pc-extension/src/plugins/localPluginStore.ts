import {
  PLUGIN_REVOCATIONS_URL,
  findRevocation,
  isLiveGameAllowed,
  isReservedPluginId,
  isSafeRelativePluginPath,
  isTrustedRegistryRawUrl,
  parseRevocationList,
  validateLccPackage,
  validatePluginManifest,
  type InstalledPlugin,
  type PluginRegistryEntry,
} from '@lichessreview/review-core';

export const FALLBACK_STORAGE_KEY = 'lichessclient.gameReviewEnabled';
const LOCAL_IMPORTED_PLUGINS_KEY = 'lichessclient.importedPlugins.v1';

export interface LocalStoredPlugin {
  plugin: InstalledPlugin;
  files: Record<string, string>;
  /** Hashes moderation reviewed (directory installs only). */
  reviewedHashes?: Record<string, string>;
  moderated?: boolean;
}


export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashFiles(files: Record<string, string>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [p, content] of Object.entries(files)) out[p] = await sha256Hex(content);
  return out;
}

export function loadLocalStoredPlugins(): LocalStoredPlugin[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_IMPORTED_PLUGINS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is LocalStoredPlugin =>
        Boolean(item) &&
        Boolean(item.plugin?.manifest?.id) &&
        typeof item.files === 'object' &&
        item.files !== null
    );
  } catch {
    return [];
  }
}

export function saveLocalStoredPlugins(items: LocalStoredPlugin[]): void {
  try {
    window.localStorage.setItem(LOCAL_IMPORTED_PLUGINS_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
  // Sync active plugins to the Android app if running inside the APK. Only RAW plugin files go
  // to the app: Kotlin wraps each script in the fair-play gate itself and decides, from its own
  // copy of the plugin directory, whether a plugin may run during live games. Nothing this page
  // sends can switch the gate off.
  try {
    const active: Array<{ id: string; version: string; css?: string; script?: string; permissions: string[]; hosts: string[] }> = items
      .filter((item) => item.plugin.enabled && !item.plugin.revoked)
      .map((item) => {
        const { manifest } = item.plugin;
        const entry = manifest.entry;
        const main = entry?.script ? item.files[entry.script] : undefined;
        // Libraries run first, in the same scope (as on desktop).
        const libs = (entry?.libraries ?? []).map((lib) => item.files[lib]).filter((t): t is string => typeof t === 'string');
        return {
          id: manifest.id,
          version: manifest.version,
          css: entry?.css ? item.files[entry.css] : undefined,
          script: main === undefined ? undefined : [...libs, main].join('\n;\n'),
          permissions: Array.from(manifest.permissions),
          hosts: Array.from(manifest.hosts ?? []),
        };
      })
      .filter((x) => Boolean(x.css || x.script));
    window.LichessClientPluginsAndroid?.syncActiveInjections?.(JSON.stringify(active));
  } catch {
    // ignore bridge errors
  }
}

/**
 * Checks locally stored plugins against the moderation takedown list. Returns null when there is
 * nothing to apply; otherwise the (mutated, not yet saved) items and the names that were disabled.
 * Throws on network / parse errors.
 */
export async function findRevokedLocalPlugins(): Promise<{ items: LocalStoredPlugin[]; disabled: string[] } | null> {
  const resp = await fetch(PLUGIN_REVOCATIONS_URL, { cache: 'no-store' });
  if (!resp.ok) return null;
  const revocations = parseRevocationList(await resp.json());
  if (revocations.length === 0) return null;
  const items = loadLocalStoredPlugins();
  const disabled: string[] = [];
  for (const item of items) {
    if (item.plugin.revoked) continue;
    const hit = findRevocation(item.plugin.manifest, await hashFiles(item.files), revocations);
    if (hit) {
      item.plugin = { ...item.plugin, enabled: false, revoked: { caseId: hit.caseId, reason: hit.reason } };
      disabled.push(item.plugin.manifest.name);
    }
  }
  return { items, disabled };
}

/**
 * Parses a user-picked .lcc package or manifest.json (browser extension / Android import).
 * Returns the plugin to install, or an error message for the banner. Throws if the text is not JSON.
 */
export async function readImportedPluginFile(
  text: string,
  fileName: string
): Promise<{ plugin: InstalledPlugin; files: Record<string, string> } | { error: string }> {
  const parsed = JSON.parse(text) as Record<string, unknown>;
  let installedPlugin: InstalledPlugin;
  let files: Record<string, string> = {};

  if (parsed.format === 'lcc-plugin') {
    const check = validateLccPackage(parsed);
    if (!check.valid || !check.pkg) {
      return { error: `Invalid .lcc plugin file: ${check.errors[0] || 'validation failed.'}` };
    }
    if (isReservedPluginId(check.pkg.manifest.id)) {
      return { error: "That plugin ID is reserved for a built-in plugin." };
    }
    if (check.pkg.integrity?.files) {
      const actualHashes = await hashFiles(check.pkg.files);
      for (const [rel, expectedHash] of Object.entries(check.pkg.integrity.files)) {
        if (!actualHashes[rel] || actualHashes[rel].toLowerCase() !== expectedHash.toLowerCase()) {
          return {
            error: `Integrity verification failed for "${rel}" in .lcc package (file was modified or corrupted).`,
          };
        }
      }
    }
    files = check.pkg.files;
    installedPlugin = {
      manifest: check.pkg.manifest,
      enabled: true,
      builtin: false,
      installedAt: new Date().toISOString(),
      source: 'local',
    };
  } else {
    const check = validatePluginManifest(parsed);
    if (!check.valid || !check.manifest) {
      return {
        error: `Could not import "${fileName}": ${check.errors[0] || 'expected a .lcc plugin file or manifest.json.'}`,
      };
    }
    if (isReservedPluginId(check.manifest.id)) {
      return { error: "That plugin ID is reserved for a built-in plugin." };
    }
    installedPlugin = {
      manifest: check.manifest,
      enabled: true,
      builtin: false,
      installedAt: new Date().toISOString(),
      source: 'local',
    };
  }

  return { plugin: installedPlugin, files };
}

/**
 * Browser extension / Android install: download, verify every file against its moderation hash, store.
 * Returns the updated local plugin list (already saved).
 */
export async function installRegistryEntryLocally(entry: PluginRegistryEntry): Promise<LocalStoredPlugin[]> {
  const check = validatePluginManifest(entry.manifest);
  if (!check.valid || !check.manifest) throw new Error('This directory entry has an invalid manifest.');
  const pinned = entry.fileHashes ?? {};
  const files = entry.files ?? [];
  if (!entry.rawBaseUrl || files.length === 0 || files.some((f) => !pinned[f])) {
    throw new Error('This plugin is not pinned to reviewed file hashes, so it cannot be installed.');
  }
  if (!entry.moderation?.caseId) throw new Error('This plugin has no moderation record, so it cannot be installed.');
  const base = entry.rawBaseUrl.endsWith('/') ? entry.rawBaseUrl : `${entry.rawBaseUrl}/`;
  if (!isTrustedRegistryRawUrl(base)) throw new Error('Untrusted download location.');
  const textFile = /\.(json|js|mjs|css|html|htm|md|txt|svg)$/i;
  const downloaded: Record<string, string> = {};
  for (const rel of files) {
    if (!isSafeRelativePluginPath(rel)) {
      throw new Error(`Unsafe plugin file path: "${rel}".`);
    }
    if (!textFile.test(rel)) {
      throw new Error(`"${rel}" is a binary asset; this plugin can only be installed in the desktop app.`);
    }
    const resolvedUrl = new URL(rel, base).toString();
    if (!resolvedUrl.startsWith(base) || !isTrustedRegistryRawUrl(resolvedUrl)) {
      throw new Error(`Untrusted download URL for "${rel}".`);
    }
    const resp = await fetch(resolvedUrl, { cache: 'no-store' });
    if (!resp.ok) throw new Error(`Could not download ${rel} (HTTP ${resp.status}).`);
    const text = await resp.text();
    if ((await sha256Hex(text)) !== pinned[rel].toLowerCase()) {
      throw new Error(`"${rel}" differs from the reviewed version; installation stopped.`);
    }
    downloaded[rel] = text;
  }
  const reviewedHashes = Object.fromEntries(files.map((f) => [f, pinned[f].toLowerCase()]));
  const installedHashes = await hashFiles(downloaded);
  const plugin: InstalledPlugin = {
    manifest: check.manifest,
    enabled: true,
    builtin: false,
    installedAt: new Date().toISOString(),
    source: 'registry',
    liveGameAllowed: isLiveGameAllowed({
      manifest: check.manifest,
      source: 'registry',
      reviewedHashes,
      installedHashes,
      moderated: true,
    }),
  };
  const nextLocal = [
    ...loadLocalStoredPlugins().filter((item) => item.plugin.manifest.id !== plugin.manifest.id),
    { plugin, files: downloaded, reviewedHashes, moderated: true },
  ];
  saveLocalStoredPlugins(nextLocal);
  return nextLocal;
}
