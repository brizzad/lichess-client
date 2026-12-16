import { DEFAULT_AVATAR_SERVICE_URL, normalizeAvatarUsername } from './avatars.js';
import { sanitizeLccBadges, type LccBadgeId } from './badges.js';
import { PLUGIN_ID_REGEX, type PluginRegistryEntry } from './plugins.js';

/* ------------------------------------------------------------------ */
/* One-click install links (outpost://install/<plugin-id>)             */
/* ------------------------------------------------------------------ */

/** URL scheme the desktop and Android apps register for one-click installs from Pawnshop. */
export const OUTPOST_PROTOCOL = 'outpost';

/** The link Pawnshop puts on an Install button. */
export function buildInstallLink(pluginId: string): string {
  return `${OUTPOST_PROTOCOL}://install/${encodeURIComponent(pluginId)}`;
}

/**
 * Reads the plugin id from an install link. Accepts outpost://install/<id> and
 * outpost://install?id=<id>. Anything else, including ids that are not valid plugin ids, gives null.
 * The id only selects a directory entry: the user still confirms, and only reviewed directory
 * plugins can be installed this way.
 */
export function parseInstallLink(raw: string): string | null {
  // Matched on the raw text rather than through URL(): browsers and Electron parse custom schemes
  // differently and URL() would quietly resolve "../" segments.
  const m = /^outpost:\/\/install(?:\/([^/?#]+)\/?|\/?\?id=([^&#/]+))$/i.exec((raw ?? '').trim());
  if (!m) return null;
  let id: string;
  try {
    id = decodeURIComponent(m[1] ?? m[2] ?? '');
  } catch {
    return null;
  }
  id = id.trim().toLowerCase();
  return PLUGIN_ID_REGEX.test(id) ? id : null;
}

/* ------------------------------------------------------------------ */
/* Downloads and likes                                                 */
/* ------------------------------------------------------------------ */

export interface PluginStats {
  downloads: number;
  likes: number;
}

export type PluginStatsMap = Record<string, PluginStats>;

/** Where installs are counted and likes stored: the Outpost community service. */
export const COMMUNITY_SERVICE_URL = DEFAULT_AVATAR_SERVICE_URL;

const INSTALL_ID_KEY = 'outpost.installId.v1';
const COUNTED_INSTALLS_KEY = 'outpost.countedInstalls.v1';
const SHARE_INSTALL_COUNTS_KEY = 'outpost.shareInstallCounts.v1';

interface MinimalStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): MinimalStorage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Whether this device adds its installs to the public download counts (on unless turned off). */
export function isInstallCountingEnabled(storage: MinimalStorage | null = defaultStorage()): boolean {
  return storage?.getItem(SHARE_INSTALL_COUNTS_KEY) !== 'false';
}

export function setInstallCountingEnabled(enabled: boolean, storage: MinimalStorage | null = defaultStorage()): void {
  storage?.setItem(SHARE_INSTALL_COUNTS_KEY, String(enabled));
}

/**
 * A random id for this install, used only so one device counts once per plugin. It is not linked
 * to the Lichess account and the service stores only a hash of it.
 */
export function getAnonymousInstallId(storage: MinimalStorage | null = defaultStorage()): string {
  const existing = storage?.getItem(INSTALL_ID_KEY);
  if (existing && /^[a-f0-9]{32}$/.test(existing)) return existing;
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  storage?.setItem(INSTALL_ID_KEY, id);
  return id;
}

export function sanitizeStatsMap(raw: unknown): PluginStatsMap {
  const out: PluginStatsMap = {};
  if (!raw || typeof raw !== 'object') return out;
  const stats = (raw as { stats?: unknown }).stats ?? raw;
  if (!stats || typeof stats !== 'object') return out;
  for (const [id, value] of Object.entries(stats as Record<string, unknown>)) {
    if (!PLUGIN_ID_REGEX.test(id) || !value || typeof value !== 'object') continue;
    const v = value as { downloads?: unknown; likes?: unknown };
    const downloads = Number(v.downloads);
    const likes = Number(v.likes);
    out[id] = {
      downloads: Number.isFinite(downloads) && downloads > 0 ? Math.floor(downloads) : 0,
      likes: Number.isFinite(likes) && likes > 0 ? Math.floor(likes) : 0,
    };
  }
  return out;
}

export async function fetchPluginStats(
  serviceUrl = COMMUNITY_SERVICE_URL,
  fetchImpl: typeof fetch = fetch
): Promise<PluginStatsMap> {
  const resp = await fetchImpl(`${serviceUrl.replace(/\/+$/, '')}/v1/plugins/stats`, {
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return sanitizeStatsMap(await resp.json());
}

/**
 * Adds one to a plugin's download count, once per device per plugin. Never throws: counting must
 * never get in the way of installing.
 */
export async function recordPluginInstall(
  pluginId: string,
  options: { serviceUrl?: string; storage?: MinimalStorage | null; fetchImpl?: typeof fetch } = {}
): Promise<boolean> {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  if (!PLUGIN_ID_REGEX.test(pluginId) || !isInstallCountingEnabled(storage)) return false;
  let counted: string[] = [];
  try {
    counted = JSON.parse(storage?.getItem(COUNTED_INSTALLS_KEY) ?? '[]');
    if (!Array.isArray(counted)) counted = [];
  } catch {
    counted = [];
  }
  if (counted.includes(pluginId)) return false;
  try {
    const serviceUrl = (options.serviceUrl ?? COMMUNITY_SERVICE_URL).replace(/\/+$/, '');
    const resp = await (options.fetchImpl ?? fetch)(
      `${serviceUrl}/v1/plugins/${encodeURIComponent(pluginId)}/install`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ installId: getAnonymousInstallId(storage) }),
      }
    );
    if (!resp.ok) return false;
    storage?.setItem(COUNTED_INSTALLS_KEY, JSON.stringify([...counted, pluginId].slice(-500)));
    return true;
  } catch {
    return false;
  }
}

export type DirectorySort = 'featured' | 'popular' | 'liked' | 'name';

export function sortDirectoryEntries(
  entries: PluginRegistryEntry[],
  stats: PluginStatsMap,
  sort: DirectorySort
): PluginRegistryEntry[] {
  const s = (e: PluginRegistryEntry) => stats[e.manifest.id] ?? { downloads: 0, likes: 0 };
  const byName = (a: PluginRegistryEntry, b: PluginRegistryEntry) => a.manifest.name.localeCompare(b.manifest.name);
  const copy = [...entries];
  switch (sort) {
    case 'popular':
      return copy.sort((a, b) => s(b).downloads - s(a).downloads || byName(a, b));
    case 'liked':
      return copy.sort((a, b) => s(b).likes - s(a).likes || byName(a, b));
    case 'name':
      return copy.sort(byName);
    default:
      return copy.sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || byName(a, b));
  }
}

/** 1234 -> "1.2k" */
export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

/* ------------------------------------------------------------------ */
/* Creators                                                            */
/* ------------------------------------------------------------------ */

/** Total downloads across a creator's plugins that earns the Popular Creator badge. */
export const POPULAR_CREATOR_DOWNLOADS = 1000;

export interface CreatorProfile {
  /** Stable key: "lichess:<id>", "github:<login>" or "name:<author>" */
  key: string;
  displayName: string;
  /** Lichess username, when the creator signed their submission with Lichess or named one. */
  lichessUsername?: string;
  githubLogin?: string;
  /** Profile link: Lichess profile, else GitHub profile. */
  url?: string;
  pluginIds: string[];
  totalDownloads: number;
  totalLikes: number;
  popular: boolean;
  official: boolean;
}

const GITHUB_LOGIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const LICHESS_NAME_REGEX = /^[a-z0-9][a-z0-9_-]{1,29}$/i;

function githubLoginFromRepository(repository: string | undefined): string | undefined {
  const m = /^https:\/\/github\.com\/([^/]+)/i.exec(repository ?? '');
  return m && GITHUB_LOGIN_REGEX.test(m[1]) ? m[1] : undefined;
}

/** Who made a directory entry, worked out from the fields the registry already has. */
export function creatorOf(entry: PluginRegistryEntry): Omit<CreatorProfile, 'pluginIds' | 'totalDownloads' | 'totalLikes' | 'popular'> {
  const m = entry.manifest;
  const official = !entry.moderation || entry.moderation.caseId === 'first-party' || Boolean(entry.bundlePath && !entry.submittedBy);
  const authorHandle = m.author.trim().replace(/^@/, '');
  const authorIsHandle = m.author.trim().startsWith('@') && LICHESS_NAME_REGEX.test(authorHandle);
  const submitted = (entry.submittedBy ?? '').trim().replace(/^@/, '');
  const githubLogin =
    (submitted && GITHUB_LOGIN_REGEX.test(submitted) ? submitted : undefined) ??
    githubLoginFromRepository(entry.source?.repository ?? m.repository);
  if (authorIsHandle) {
    return {
      key: `lichess:${authorHandle.toLowerCase()}`,
      displayName: authorHandle,
      lichessUsername: authorHandle,
      githubLogin,
      url: `https://lichess.org/@/${authorHandle}`,
      official,
    };
  }
  if (official) {
    return { key: 'official', displayName: 'Outpost', official };
  }
  if (githubLogin) {
    return {
      key: `github:${githubLogin.toLowerCase()}`,
      displayName: m.author.trim() || githubLogin,
      githubLogin,
      url: `https://github.com/${githubLogin}`,
      official,
    };
  }
  return { key: `name:${m.author.trim().toLowerCase()}`, displayName: m.author.trim() || 'Unknown', official };
}

export function buildCreatorProfiles(entries: PluginRegistryEntry[], stats: PluginStatsMap): CreatorProfile[] {
  const byKey = new Map<string, CreatorProfile>();
  for (const entry of entries) {
    const base = creatorOf(entry);
    const existing = byKey.get(base.key);
    const s = stats[entry.manifest.id] ?? { downloads: 0, likes: 0 };
    if (existing) {
      existing.pluginIds.push(entry.manifest.id);
      existing.totalDownloads += s.downloads;
      existing.totalLikes += s.likes;
    } else {
      byKey.set(base.key, {
        ...base,
        pluginIds: [entry.manifest.id],
        totalDownloads: s.downloads,
        totalLikes: s.likes,
        popular: false,
      });
    }
  }
  const out = [...byKey.values()];
  for (const c of out) c.popular = !c.official && c.totalDownloads >= POPULAR_CREATOR_DOWNLOADS;
  return out.sort((a, b) => b.totalDownloads - a.totalDownloads || a.displayName.localeCompare(b.displayName));
}

export interface CreatorIdentity {
  avatarUrl?: string;
  badges: LccBadgeId[];
}

/** Outpost profile pictures and badges for creators who have a Lichess username. */
export async function fetchCreatorIdentities(
  usernames: string[],
  serviceUrl = COMMUNITY_SERVICE_URL,
  fetchImpl: typeof fetch = fetch
): Promise<Record<string, CreatorIdentity>> {
  const names = [...new Set(usernames.map((u) => normalizeAvatarUsername(u)).filter((u): u is string => Boolean(u)))].slice(0, 40);
  if (names.length === 0) return {};
  const base = serviceUrl.replace(/\/+$/, '');
  const resp = await fetchImpl(`${base}/v1/avatars/batch?users=${names.map(encodeURIComponent).join(',')}`, {
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = (await resp.json()) as { avatars?: Record<string, { url?: unknown }>; badges?: Record<string, unknown> };
  const out: Record<string, CreatorIdentity> = {};
  for (const name of names) {
    const url = data.avatars?.[name]?.url;
    const avatarUrl = typeof url === 'string' && url.startsWith(`${base}/`) ? url : undefined;
    const badges = sanitizeLccBadges(data.badges?.[name]);
    if (avatarUrl || badges.length > 0) out[name] = { avatarUrl, badges };
  }
  return out;
}
