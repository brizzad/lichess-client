export type PluginCategory = 'analysis' | 'theme' | 'utility' | 'training' | 'sound' | 'other';

export type PluginPermission =
  | 'lichess-dom'
  | 'live-game-qol'
  | 'game-finished-hook'
  | 'review-hook'
  | 'custom-page'
  | 'storage'
  | 'menu';

export interface LccAccount {
  lichessId: string;
  username: string;
  title?: string;
  url: string;
  verifiedAt: string;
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
  /** Relative path to an HTML page opened inside Lichess Client */
  page?: string;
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
}

export interface PluginRegistryEntry {
  manifest: PluginManifest;
  /** Relative path inside bundled examples or HTTPS URL to a JSON bundle / raw base URL */
  bundlePath?: string;
  rawBaseUrl?: string;
  files?: string[];
  /** Optional per-file SHA-256 hex hashes verified during remote registry install */
  fileHashes?: Record<string, string>;
  featured?: boolean;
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
    label: 'Live Game QoL Hooks',
    description: 'Enhance live games with custom timers, board styling, move sounds, or focus overlays.',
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
    description: 'Provide a dedicated UI tab/page inside Lichess Client.',
  },
  storage: {
    label: 'Local Storage',
    description: 'Save plugin settings and notes locally on your device.',
  },
  menu: {
    label: 'App Menu Entry',
    description: 'Add a shortcut under the Plugins menu.',
  },
};

export const BUILTIN_GAME_REVIEW_MANIFEST: PluginManifest = {
  id: GAME_REVIEW_PLUGIN_ID,
  name: 'Game Review',
  version: '0.1.0',
  author: 'Lichess Client',
  description:
    'Chess.com-style post-game analysis with local Stockfish 19, accuracy scoring, Elo-Reasonable Coach, key moments, and Lichess classic sounds.',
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
  if (!trimmed || trimmed.startsWith('/') || trimmed.startsWith('\\')) return false;
  if (/^[a-zA-Z]:/.test(trimmed)) return false;
  const segments = trimmed.split(/[\\/]+/);
  if (segments.some((s) => s === '..' || s === '.' || s.length === 0)) return false;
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
      for (const key of ['css', 'script', 'page'] as const) {
        if (e[key] !== undefined && e[key] !== '') {
          if (typeof e[key] === 'string' && isSafeRelativePluginPath(e[key])) {
            entry[key] = e[key].trim();
          } else {
            errors.push(`entry.${key} must be a safe relative path without ".." segments.`);
          }
        }
      }
    }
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

export function buildPluginSubmissionIssueUrl(
  input: PluginSubmissionInput,
  repoSlug = 'brizzad/lichess-client'
): string {
  const manifestObj: PluginManifest = {
    id: input.id.trim(),
    name: input.name.trim(),
    version: input.version.trim(),
    author: input.author.trim(),
    description: input.description.trim(),
    category: input.category,
    permissions: input.permissions,
    ...(input.entry && Object.keys(input.entry).length > 0 ? { entry: input.entry } : {}),
    ...(input.homepage?.trim() ? { homepage: input.homepage.trim() } : {}),
    repository: input.repository.trim(),
    fairPlaySafe: input.fairPlaySafe,
  };

  const title = `[Plugin Submission] ${manifestObj.name} (${manifestObj.id})`;
  const bodyLines = [
    '### Plugin Submission',
    '',
    `- **Name:** ${manifestObj.name}`,
    `- **ID:** \`${manifestObj.id}\``,
    `- **Version:** ${manifestObj.version}`,
    `- **Author:** ${manifestObj.author}`,
    `- **Category:** ${manifestObj.category}`,
    `- **Repository:** ${manifestObj.repository}`,
    ...(manifestObj.homepage ? [`- **Homepage:** ${manifestObj.homepage}`] : []),
    `- **Fair Play Safe:** ${manifestObj.fairPlaySafe ? 'Yes (no live-game engine assistance)' : 'No'}`,
    '',
    '### Description',
    manifestObj.description,
    '',
    '### Manifest (`manifest.json`)',
    '```json',
    JSON.stringify(manifestObj, null, 2),
    '```',
  ];

  const params = new URLSearchParams({
    template: 'plugin-submission.yml',
    labels: 'plugin-submission',
    title,
    body: bodyLines.join('\n'),
  });

  return `https://github.com/${repoSlug}/issues/new?${params.toString()}`;
}

const MAX_LCC_FILES = 24;
const MAX_LCC_FILE_CHARS = 512 * 1024;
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

