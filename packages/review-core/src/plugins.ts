import { MAX_PLUGIN_HOSTS, isValidPluginHostPattern } from './pluginHost.js';

export type PluginCategory = 'analysis' | 'theme' | 'utility' | 'training' | 'sound' | 'other';

export type PluginPermission =
  | 'lichess-dom'
  | 'live-game-qol'
  | 'game-finished-hook'
  | 'review-hook'
  | 'custom-page'
  | 'storage'
  | 'menu'
  | 'network'
  | 'background'
  | 'notifications';

export interface LccAccount {
  lichessId: string;
  username: string;
  title?: string;
  url: string;
  verifiedAt: string;
  /** Public avatar URL hosted on the Outpost avatar service (visible to other LCC users) */
  avatarUrl?: string;
  /** Local preview/fallback data URL (resized PNG/WebP) */
  avatarDataUrl?: string;
  avatarUpdatedAt?: string;
  /** Custom Outpost community titles (e.g. ["DEV", "YT", "TW"]) */
  badges?: string[];
}

export interface LccPluginPackage {
  format: 'lcc-plugin';
  schemaVersion: 1;
  manifest: PluginManifest;
  /** Map of safe relative file paths (e.g. "content.js", "style.css") to UTF-8 file contents */
  files: Record<string, string>;
  /** Optional SHA-256 content digest map for tamper/corruption detection */
  integrity?: {
    algorithm: 'sha256';
    files: Record<string, string>;
  };
  /**
   * Who exported the file, as claimed by the exporting client. NOT cryptographically signed:
   * anyone can edit it, so never present it as verified. Only directory plugins are vetted.
   */
  publisher?: {
    lichessId: string;
    username: string;
    verifiedAt: string;
  };
  exportedAt: string;
}

export interface LccValidationResult {
  valid: boolean;
  errors: string[];
  pkg?: LccPluginPackage;
}

export interface PluginEntryPoints {
  /** Relative path to a CSS file injected on lichess.org */
  css?: string;
  /** Relative path to a JS file injected on lichess.org (never for live engine assistance) */
  script?: string;
  /** Relative path to an HTML page opened inside Outpost */
  page?: string;
  /** Desktop: a script that runs all the time in a hidden page while Outpost is open (needs "background") */
  background?: string;
  /** Files run before `script` (and before `background`), in order: bundle a library next to your code */
  libraries?: string[];
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  category: PluginCategory;
  permissions: PluginPermission[];
  entry?: PluginEntryPoints;
  /** Servers Outpost.net may reach ("api.example.com", "*.example.com", "localhost:4455"); needs "network" */
  hosts?: string[];
  homepage?: string;
  repository?: string;
  fairPlaySafe: boolean;
  builtin?: boolean;
  defaultEnabled?: boolean;
}

export interface InstalledPlugin {
  manifest: PluginManifest;
  enabled: boolean;
  builtin: boolean;
  installedAt: string;
  source: 'builtin' | 'local' | 'registry';
  installPath?: string;
  /** Set when moderation took this plugin down; it stays disabled and cannot be re-enabled. */
  revoked?: { caseId: string; reason: string };
  /** True when the plugin may run during live games (reviewed directory plugin with intact files). */
  liveGameAllowed?: boolean;
}

export interface PluginModerationInfo {
  caseId: string;
  reviewedAt?: string;
  rulesVersion?: number;
  models?: string[];
  /** "ai" or "maintainer:<login>" */
  by?: string;
}

export interface PluginRegistryEntry {
  manifest: PluginManifest;
  /** Relative path inside bundled examples or HTTPS URL to a JSON bundle / raw base URL */
  bundlePath?: string;
  rawBaseUrl?: string;
  files?: string[];
  /** Per-file SHA-256 hex hashes. Required for remote installs; every file must match. */
  fileHashes?: Record<string, string>;
  featured?: boolean;
  /** Present for community plugins that passed moderation. */
  moderation?: PluginModerationInfo;
  source?: { repository: string; commit: string; path?: string };
  submittedBy?: string;
  issueNumber?: number;
}

export interface PluginRevocation {
  id: string;
  /** Revoked versions ("*" = all versions). */
  versions?: string[];
  /** Reviewed file hashes of the revoked version; also matches copies shared as files. */
  fileHashes?: Record<string, string>;
  caseId: string;
  reason: string;
  revokedAt: string;
  by?: string;
}

export interface PluginRevocationList {
  schemaVersion: 1;
  updatedAt: string;
  revoked: PluginRevocation[];
}

export const PLUGIN_REGISTRY_URL =
  'https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/registry.json';
export const PLUGIN_REVOCATIONS_URL =
  'https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/revoked.json';
export const PLUGIN_RULES_URL = 'https://github.com/brizzad/lichess-client/blob/main/plugins/RULES.md';
export const PLUGIN_DOCS_URL = 'https://github.com/brizzad/lichess-client/blob/main/plugins/README.md';
export const EASY_SCRIPTING_DOCS_URL =
  'https://github.com/brizzad/lichess-client/blob/main/plugins/EASY_SCRIPTING_API.md';
export const PLUGIN_SDK_DOCS_URL = 'https://github.com/brizzad/lichess-client/blob/main/plugins/PLUGIN_SDK.md';
export const THEME_DOCS_URL = 'https://github.com/brizzad/lichess-client/blob/main/plugins/THEMES.md';
export const PLUGIN_REPORT_URL =
  'https://github.com/brizzad/lichess-client/issues/new?template=plugin-report.yml';

/** Parses revoked.json defensively (it comes from the network). */
export function parseRevocationList(raw: unknown): PluginRevocation[] {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { revoked?: unknown }).revoked)) return [];
  const out: PluginRevocation[] = [];
  for (const r of (raw as { revoked: unknown[] }).revoked) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (typeof o.id !== 'string' || !isValidPluginId(o.id)) continue;
    const fileHashes: Record<string, string> = {};
    if (o.fileHashes && typeof o.fileHashes === 'object') {
      for (const [k, v] of Object.entries(o.fileHashes as Record<string, unknown>)) {
        if (typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v)) fileHashes[k] = v.toLowerCase();
      }
    }
    out.push({
      id: o.id,
      versions: Array.isArray(o.versions) ? o.versions.filter((v): v is string => typeof v === 'string') : undefined,
      fileHashes,
      caseId: typeof o.caseId === 'string' ? o.caseId.slice(0, 40) : 'unknown',
      reason: typeof o.reason === 'string' ? o.reason.slice(0, 280) : 'Removed by moderation.',
      revokedAt: typeof o.revokedAt === 'string' ? o.revokedAt : '',
      by: typeof o.by === 'string' ? o.by : undefined,
    });
  }
  return out;
}

/**
 * Finds the revocation that applies to an installed plugin: same id and a revoked version, or
 * any file whose content hash matches a revoked file (catches copies shared as .lcc / folders).
 */
export function findRevocation(
  manifest: Pick<PluginManifest, 'id' | 'version'>,
  installedHashes: Record<string, string>,
  revocations: PluginRevocation[]
): PluginRevocation | null {
  const hashes = new Set(Object.values(installedHashes).map((h) => h.toLowerCase()));
  for (const r of revocations) {
    if (r.id === manifest.id && (!r.versions || r.versions.includes('*') || r.versions.includes(manifest.version))) {
      return r;
    }
    const revokedHashes = Object.entries(r.fileHashes || {})
      .filter(([p]) => p !== 'manifest.json')
      .map(([, h]) => h.toLowerCase());
    if (revokedHashes.length > 0 && revokedHashes.some((h) => hashes.has(h))) return r;
  }
  return null;
}

/**
 * Plugins may only run scripts during live games when they come from the moderated directory,
 * declared "live-game-qol", and every installed file still matches the reviewed hash.
 */
export function isLiveGameAllowed(params: {
  manifest: PluginManifest;
  source: InstalledPlugin['source'];
  reviewedHashes?: Record<string, string>;
  installedHashes: Record<string, string>;
  moderated: boolean;
}): boolean {
  const { manifest, source, reviewedHashes, installedHashes, moderated } = params;
  if (source !== 'registry' || !moderated) return false;
  if (!manifest.permissions.includes('live-game-qol')) return false;
  if (!reviewedHashes) return false;
  const reviewedPaths = Object.keys(reviewedHashes);
  const installedPaths = Object.keys(installedHashes);
  if (reviewedPaths.length === 0 || installedPaths.length !== reviewedPaths.length) return false;
  return installedPaths.every(
    (p) =>
      Object.prototype.hasOwnProperty.call(reviewedHashes, p) &&
      typeof reviewedHashes[p] === 'string' &&
      reviewedHashes[p].toLowerCase() === installedHashes[p].toLowerCase()
  );
}

export interface PluginRegistry {
  schemaVersion: 1;
  updatedAt: string;
  plugins: PluginRegistryEntry[];
}

export interface PluginValidationResult {
  valid: boolean;
  errors: string[];
  manifest?: PluginManifest;
}

export interface PluginSubmissionInput {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  category: PluginCategory;
  permissions: PluginPermission[];
  repository: string;
  homepage?: string;
  fairPlaySafe: boolean;
  entry?: PluginEntryPoints;
  /** Servers the plugin talks to (with the "network" permission) */
  hosts?: string[];
  /** Optional custom starter script (e.g. from the Easy Scripting API builder) */
  easyScriptCode?: string;
}

export const GAME_REVIEW_PLUGIN_ID = 'game-review';

export const ALLOWED_PLUGIN_CATEGORIES: readonly PluginCategory[] = [
  'analysis',
  'theme',
  'utility',
  'training',
  'sound',
  'other',
] as const;

export const ALLOWED_PLUGIN_PERMISSIONS: readonly PluginPermission[] = [
  'lichess-dom',
  'live-game-qol',
  'game-finished-hook',
  'review-hook',
  'custom-page',
  'storage',
  'menu',
  'network',
  'background',
  'notifications',
] as const;

export const PLUGIN_PERMISSION_META: Record<
  PluginPermission,
  { label: string; description: string; elevated?: boolean }
> = {
  'lichess-dom': {
    label: 'Lichess Page Styling & Scripts',
    description: 'Inject custom CSS or scripts into lichess.org pages.',
    elevated: true,
  },
  'live-game-qol': {
    label: 'Live Game Hooks',
    description:
      'Run during live games (clock alerts, focus overlays, sounds). Only works for directory plugins that passed moderation and a maintainer check; other plugins wait until the game ends.',
    elevated: true,
  },
  'game-finished-hook': {
    label: 'Finished Game Hook',
    description: 'React when a Lichess game ends or a past game is opened.',
  },
  'review-hook': {
    label: 'Modify Built-in Game Review',
    description: 'Customize Coach commentary, add custom board arrows, panel widgets, or theme tweaks inside Game Review.',
  },
  'custom-page': {
    label: 'In-App Page',
    description: 'Provide a dedicated UI tab/page inside Outpost.',
  },
  storage: {
    label: 'Local Storage',
    description: 'Save plugin settings and notes locally on your device.',
  },
  menu: {
    label: 'App Menu Entry',
    description: 'Add a shortcut under the Plugins menu.',
  },
  network: {
    label: 'Internet Access',
    description: 'Send and receive data from the servers listed under "hosts" (and nowhere else).',
    elevated: true,
  },
  background: {
    label: 'Runs in the Background',
    description: 'Keep a script running while Outpost is open, even when you are not on Lichess (desktop app).',
    elevated: true,
  },
  notifications: {
    label: 'Notifications',
    description: 'Show system notifications.',
  },
};

/** Size limits for a plugin you install yourself (folder, .lcc). Directory submissions have their own, stricter limits. */
export const PLUGIN_FILE_LIMITS = {
  maxFiles: 64,
  maxFileBytes: 2 * 1024 * 1024,
} as const;

export const BUILTIN_GAME_REVIEW_MANIFEST: PluginManifest = {
  id: GAME_REVIEW_PLUGIN_ID,
  name: 'Game Review',
  version: '0.1.0',
  author: 'Outpost',
  description:
    'Post-game analysis with local Stockfish 19: move grading, accuracy, an Elo-aware coach, key moments, and Lichess sounds. Only works on finished games.',
  category: 'analysis',
  permissions: ['game-finished-hook', 'custom-page', 'storage', 'menu'],
  entry: {
    page: 'review.html',
  },
  homepage: 'https://github.com/brizzad/lichess-client',
  repository: 'https://github.com/brizzad/lichess-client',
  fairPlaySafe: true,
  builtin: true,
  defaultEnabled: true,
};

export const SPOTIFY_PLUGIN_ID = 'spotify';

/** Built-in launch mod (desktop app). Off until the player links Spotify. */
export const BUILTIN_SPOTIFY_MANIFEST: PluginManifest = {
  id: SPOTIFY_PLUGIN_ID,
  name: 'Spotify',
  version: '1.0.0',
  author: 'Outpost',
  description:
    'A mini player on Lichess for the music in your Spotify app: see what is playing, play/pause and skip. Set it up in Client Settings → Spotify.',
  category: 'other',
  permissions: ['lichess-dom', 'storage'],
  homepage: 'https://github.com/brizzad/lichess-client',
  repository: 'https://github.com/brizzad/lichess-client',
  fairPlaySafe: true,
  builtin: true,
  defaultEnabled: false,
};

/** Ids that belong to built-in plugins and can never be installed or submitted. */
export const RESERVED_PLUGIN_IDS: ReadonlySet<string> = new Set([GAME_REVIEW_PLUGIN_ID, SPOTIFY_PLUGIN_ID]);

export function isReservedPluginId(id: string): boolean {
  return RESERVED_PLUGIN_IDS.has(id);
}

export const PLUGIN_ID_REGEX = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function isValidPluginId(id: string): boolean {
  return PLUGIN_ID_REGEX.test(id);
}

export function slugifyPluginId(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
  if (cleaned.length < 3) {
    return cleaned.padEnd(3, '0');
  }
  return cleaned;
}

export function isSafeRelativePluginPath(filePath: string): boolean {
  if (!filePath || typeof filePath !== 'string') return false;
  const trimmed = filePath.trim();
  if (trimmed !== filePath) return false;
  if (!trimmed || trimmed.startsWith('/') || trimmed.startsWith('\\')) return false;
  if (/^[a-zA-Z]:/.test(trimmed)) return false;
  const segments = trimmed.split(/[\\/]+/);
  if (
    segments.some(
      (s) =>
        s === '..' ||
        s === '.' ||
        s === '__proto__' ||
        s === 'constructor' ||
        s === 'prototype' ||
        s.length === 0
    )
  ) {
    return false;
  }
  return /^[a-zA-Z0-9._/-]+$/.test(trimmed);
}

export function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const TRUSTED_REGISTRY_RAW_HOSTS = new Set(['raw.githubusercontent.com']);

/**
 * Restricts remote plugin registry downloads to trusted GitHub raw content URLs
 * without embedded credentials or unexpected protocols.
 */
export function isTrustedRegistryRawUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!TRUSTED_REGISTRY_RAW_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    const segments = parsed.pathname.split('/').filter(Boolean);
    return segments.length >= 3; // /<owner>/<repo>/<ref>/...
  } catch {
    return false;
  }
}

export function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function validatePluginManifest(raw: unknown): PluginValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Manifest must be a JSON object.'] };
  }

  const obj = raw as Record<string, unknown>;

  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  if (!isValidPluginId(id)) {
    errors.push('id must be 3-50 lowercase letters, numbers, or hyphens (e.g. "zen-focus-theme").');
  }

  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (name.length < 2 || name.length > 60) {
    errors.push('name must be between 2 and 60 characters.');
  }

  const version = typeof obj.version === 'string' ? obj.version.trim() : '';
  if (!SEMVER_REGEX.test(version)) {
    errors.push('version must follow semver (e.g. "1.0.0").');
  }

  const author = typeof obj.author === 'string' ? obj.author.trim() : '';
  if (author.length < 1 || author.length > 60) {
    errors.push('author is required (max 60 characters).');
  }

  const description = typeof obj.description === 'string' ? obj.description.trim() : '';
  if (description.length < 10 || description.length > 280) {
    errors.push('description must be between 10 and 280 characters.');
  }

  const category = typeof obj.category === 'string' ? (obj.category as PluginCategory) : 'other';
  if (!ALLOWED_PLUGIN_CATEGORIES.includes(category)) {
    errors.push(`category must be one of: ${ALLOWED_PLUGIN_CATEGORIES.join(', ')}.`);
  }

  const permissionsRaw = Array.isArray(obj.permissions) ? obj.permissions : [];
  const permissions: PluginPermission[] = [];
  for (const perm of permissionsRaw) {
    if (typeof perm === 'string' && ALLOWED_PLUGIN_PERMISSIONS.includes(perm as PluginPermission)) {
      if (!permissions.includes(perm as PluginPermission)) {
        permissions.push(perm as PluginPermission);
      }
    } else {
      errors.push(`Unknown permission: ${String(perm)}`);
    }
  }

  const fairPlaySafe = obj.fairPlaySafe !== false;

  let homepage: string | undefined;
  if (obj.homepage !== undefined && obj.homepage !== '') {
    if (typeof obj.homepage === 'string' && isSafeHttpsUrl(obj.homepage.trim())) {
      homepage = obj.homepage.trim();
    } else {
      errors.push('homepage must be a valid https:// URL.');
    }
  }

  let repository: string | undefined;
  if (obj.repository !== undefined && obj.repository !== '') {
    if (typeof obj.repository === 'string' && isSafeHttpsUrl(obj.repository.trim())) {
      repository = obj.repository.trim();
    } else {
      errors.push('repository must be a valid https:// URL.');
    }
  }

  let entry: PluginEntryPoints | undefined;
  if (obj.entry !== undefined) {
    if (!obj.entry || typeof obj.entry !== 'object' || Array.isArray(obj.entry)) {
      errors.push('entry must be an object with optional css, script, or page paths.');
    } else {
      const e = obj.entry as Record<string, unknown>;
      entry = {};
      for (const key of ['css', 'script', 'page', 'background'] as const) {
        if (e[key] !== undefined && e[key] !== '') {
          if (typeof e[key] === 'string' && isSafeRelativePluginPath(e[key])) {
            entry[key] = e[key].trim();
          } else {
            errors.push(`entry.${key} must be a safe relative path without ".." segments.`);
          }
        }
      }
      if (e.libraries !== undefined) {
        const libs = Array.isArray(e.libraries) ? e.libraries : null;
        if (!libs || libs.length > 16 || !libs.every((l) => typeof l === 'string' && isSafeRelativePluginPath(l))) {
          errors.push('entry.libraries must be a list of up to 16 safe relative paths.');
        } else if (libs.length > 0) {
          entry.libraries = libs.map((l) => (l as string).trim());
        }
      }
      if (entry.background && !permissions.includes('background')) {
        errors.push('entry.background needs the "background" permission.');
      }
    }
  }

  let hosts: string[] | undefined;
  if (obj.hosts !== undefined) {
    const raw = Array.isArray(obj.hosts) ? obj.hosts : null;
    if (!raw || raw.length > MAX_PLUGIN_HOSTS) {
      errors.push(`hosts must be a list of at most ${MAX_PLUGIN_HOSTS} host names.`);
    } else {
      hosts = [];
      for (const h of raw) {
        if (typeof h === 'string' && isValidPluginHostPattern(h)) {
          const clean = h.trim().toLowerCase();
          if (!hosts.includes(clean)) hosts.push(clean);
        } else {
          errors.push(`Invalid host "${String(h)}": use a host name like "api.example.com", "*.example.com" or "localhost:4455" (no https://, no paths).`);
        }
      }
    }
  }
  if (permissions.includes('network') && (!hosts || hosts.length === 0)) {
    errors.push('The "network" permission needs a "hosts" list naming the servers the plugin talks to.');
  }
  if (hosts && hosts.length > 0 && !permissions.includes('network')) {
    errors.push('"hosts" needs the "network" permission.');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    manifest: {
      id,
      name,
      version,
      author,
      description,
      category,
      permissions,
      ...(entry && Object.keys(entry).length > 0 ? { entry } : {}),
      ...(hosts && hosts.length > 0 ? { hosts } : {}),
      ...(homepage ? { homepage } : {}),
      ...(repository ? { repository } : {}),
      fairPlaySafe,
      ...(obj.builtin === true ? { builtin: true } : {}),
      ...(typeof obj.defaultEnabled === 'boolean' ? { defaultEnabled: obj.defaultEnabled } : {}),
    },
  };
}

export function createDefaultBuiltinPlugins(installedAt = new Date().toISOString()): InstalledPlugin[] {
  return [
    {
      manifest: BUILTIN_GAME_REVIEW_MANIFEST,
      enabled: true,
      builtin: true,
      installedAt,
      source: 'builtin',
    },
  ];
}

const SCRIPT_PERMISSIONS: readonly PluginPermission[] = [
  'lichess-dom',
  'live-game-qol',
  'game-finished-hook',
  'review-hook',
];

/**
 * Computes default manifest `entry` points for a plugin based on its declared permissions
 * and whether it uses the Easy Scripting API (which only needs `content.js`).
 */
export function computeDefaultPluginEntry(
  permissions: readonly PluginPermission[],
  useEasyScript = false
): PluginEntryPoints | undefined {
  const entry: PluginEntryPoints = {};
  const needsScript = permissions.some((p) => SCRIPT_PERMISSIONS.includes(p));
  if (permissions.includes('lichess-dom') && !useEasyScript) {
    entry.css = 'style.css';
  }
  if (needsScript || useEasyScript) {
    entry.script = 'content.js';
  }
  if (permissions.includes('custom-page')) {
    entry.page = 'index.html';
  }
  if (permissions.includes('background')) {
    entry.background = 'background.js';
  }
  return Object.keys(entry).length > 0 ? entry : undefined;
}

export function buildPluginSubmissionIssueUrl(
  input: Pick<PluginSubmissionInput, 'id' | 'name' | 'repository'> & { pluginPath?: string; gitRef?: string },
  repoSlug = 'brizzad/lichess-client'
): string {
  // GitHub issue forms pre-fill fields from query parameters named after each field's id.
  const params = new URLSearchParams({
    template: 'plugin-submission.yml',
    title: `[Plugin Submission] ${input.name.trim()} (${input.id.trim()})`,
    'plugin-id': input.id.trim(),
    repository: input.repository.trim(),
  });
  if (input.pluginPath?.trim()) params.set('plugin-path', input.pluginPath.trim());
  if (input.gitRef?.trim()) params.set('git-ref', input.gitRef.trim());
  return `https://github.com/${repoSlug}/issues/new?${params.toString()}`;
}

const MAX_LCC_FILES = PLUGIN_FILE_LIMITS.maxFiles;
const MAX_LCC_FILE_CHARS = PLUGIN_FILE_LIMITS.maxFileBytes;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

export function createLccPackage(
  manifest: PluginManifest,
  files: Record<string, string>,
  publisher?: LccAccount | null,
  integrityFiles?: Record<string, string>
): LccPluginPackage {
  return {
    format: 'lcc-plugin',
    schemaVersion: 1,
    manifest,
    files,
    ...(integrityFiles && Object.keys(integrityFiles).length > 0
      ? {
          integrity: {
            algorithm: 'sha256',
            files: integrityFiles,
          },
        }
      : {}),
    ...(publisher
      ? {
          publisher: {
            lichessId: publisher.lichessId,
            username: publisher.username,
            verifiedAt: publisher.verifiedAt,
          },
        }
      : {}),
    exportedAt: new Date().toISOString(),
  };
}

export function validateLccPackage(raw: unknown): LccValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['.lcc file must contain a valid JSON object.'] };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== 'lcc-plugin') {
    errors.push('Invalid .lcc package format (expected format: "lcc-plugin").');
  }
  if (obj.schemaVersion !== 1) {
    errors.push('Unsupported .lcc schemaVersion (expected 1).');
  }

  const mVal = validatePluginManifest(obj.manifest);
  if (!mVal.valid || !mVal.manifest) {
    errors.push(...mVal.errors.map((e) => `manifest: ${e}`));
  }

  const filesObj = obj.files;
  const cleanFiles: Record<string, string> = {};
  if (!filesObj || typeof filesObj !== 'object' || Array.isArray(filesObj)) {
    errors.push('.lcc package must include a "files" object.');
  } else {
    const entries = Object.entries(filesObj as Record<string, unknown>);
    if (entries.length > MAX_LCC_FILES) {
      errors.push(`.lcc package exceeds max file count (${MAX_LCC_FILES}).`);
    }
    for (const [relPath, content] of entries) {
      if (!isSafeRelativePluginPath(relPath)) {
        errors.push(`Unsafe file path in .lcc package: "${relPath}".`);
        continue;
      }
      if (typeof content !== 'string') {
        errors.push(`File "${relPath}" content must be a UTF-8 string.`);
        continue;
      }
      if (content.includes('\0')) {
        errors.push(`File "${relPath}" contains disallowed null bytes.`);
        continue;
      }
      if (content.length > MAX_LCC_FILE_CHARS) {
        errors.push(`File "${relPath}" exceeds 512 KB size limit.`);
        continue;
      }
      cleanFiles[relPath] = content;
    }
  }

  let integrity: LccPluginPackage['integrity'];
  if (obj.integrity !== undefined) {
    if (!obj.integrity || typeof obj.integrity !== 'object' || Array.isArray(obj.integrity)) {
      errors.push('.lcc integrity field must be an object.');
    } else {
      const integ = obj.integrity as Record<string, unknown>;
      if (integ.algorithm !== 'sha256') {
        errors.push('Unsupported .lcc integrity algorithm (expected "sha256").');
      } else if (!integ.files || typeof integ.files !== 'object' || Array.isArray(integ.files)) {
        errors.push('.lcc integrity.files must be an object.');
      } else {
        const cleanHashes: Record<string, string> = {};
        for (const [relPath, hash] of Object.entries(integ.files as Record<string, unknown>)) {
          if (!isSafeRelativePluginPath(relPath)) {
            errors.push(`Unsafe integrity file path: "${relPath}".`);
            continue;
          }
          if (typeof hash !== 'string' || !SHA256_HEX_REGEX.test(hash)) {
            errors.push(`Invalid SHA-256 hash for "${relPath}".`);
            continue;
          }
          cleanHashes[relPath] = hash.toLowerCase();
        }
        integrity = { algorithm: 'sha256', files: cleanHashes };
      }
    }
  }

  if (errors.length > 0 || !mVal.manifest) {
    return { valid: false, errors };
  }

  let publisher: LccPluginPackage['publisher'];
  if (obj.publisher && typeof obj.publisher === 'object' && !Array.isArray(obj.publisher)) {
    const p = obj.publisher as Record<string, unknown>;
    if (typeof p.lichessId === 'string' && typeof p.username === 'string') {
      publisher = {
        lichessId: p.lichessId.trim(),
        username: p.username.trim(),
        verifiedAt: typeof p.verifiedAt === 'string' ? p.verifiedAt : new Date().toISOString(),
      };
    }
  }

  return {
    valid: true,
    errors: [],
    pkg: {
      format: 'lcc-plugin',
      schemaVersion: 1,
      manifest: mVal.manifest,
      files: cleanFiles,
      ...(integrity ? { integrity } : {}),
      ...(publisher ? { publisher } : {}),
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    },
  };
}

