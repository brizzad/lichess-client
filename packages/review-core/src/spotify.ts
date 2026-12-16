/**
 * Spotify launch mod: shared, platform-free helpers (the desktop app does the network calls).
 * Outpost reads what is playing in the user's own Spotify app and offers play/pause/skip.
 * It never streams audio itself.
 */

export const SPOTIFY_SCOPES = ['user-read-playback-state', 'user-modify-playback-state'] as const;
/** Register this exact URI in the Spotify app. With PKCE, Spotify accepts any port on 127.0.0.1. */
export const SPOTIFY_REDIRECT_PATH = '/callback';
export const SPOTIFY_REGISTERED_REDIRECT_URI = 'http://127.0.0.1:43821/callback';
export const SPOTIFY_DASHBOARD_URL = 'https://developer.spotify.com/dashboard';

export interface SpotifyNowPlaying {
  /** False when nothing is playing or loaded on any device. */
  hasItem: boolean;
  isPlaying: boolean;
  kind: 'track' | 'episode' | 'ad' | 'unknown';
  title: string;
  /** Artists, or the show name for podcasts. */
  subtitle: string;
  url: string | null;
  artUrl: string | null;
  progressMs: number;
  durationMs: number;
  deviceName: string | null;
  /** Spotify refuses commands for this device (e.g. some speakers). */
  deviceRestricted: boolean;
  /** Spotify's "disallows" for the current context, e.g. skipping_prev. */
  disallows: string[];
}

export const EMPTY_NOW_PLAYING: SpotifyNowPlaying = {
  hasItem: false,
  isPlaying: false,
  kind: 'unknown',
  title: '',
  subtitle: '',
  url: null,
  artUrl: null,
  progressMs: 0,
  durationMs: 0,
  deviceName: null,
  deviceRestricted: false,
  disallows: [],
};

/** Album art is only ever loaded from Spotify's image CDN. */
export function isSafeSpotifyImageUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 500) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'i.scdn.co' || u.hostname.endsWith('.spotifycdn.com'));
  } catch {
    return false;
  }
}

function isSpotifyWebUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'open.spotify.com';
  } catch {
    return false;
  }
}

/** Smallest image at least `minPx` wide (Spotify lists images widest first). */
export function pickAlbumArt(images: unknown, minPx = 64): string | null {
  if (!Array.isArray(images)) return null;
  const valid = images
    .filter((i): i is { url: string; width?: number | null } => Boolean(i) && isSafeSpotifyImageUrl((i as { url?: unknown }).url))
    .map((i) => ({ url: i.url, width: typeof i.width === 'number' ? i.width : 0 }));
  if (!valid.length) return null;
  const bigEnough = valid.filter((i) => i.width >= minPx).sort((a, b) => a.width - b.width);
  return (bigEnough[0] ?? valid[0]).url;
}

const clip = (s: unknown, max = 200): string => (typeof s === 'string' ? s.slice(0, max) : '');
const num = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : 0);

/** Turns GET /v1/me/player into what the widget shows. Pass null for a 204 (nothing playing). */
export function normalizeSpotifyPlayback(raw: unknown): SpotifyNowPlaying {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_NOW_PLAYING };
  const r = raw as Record<string, unknown>;
  const item = (r.item && typeof r.item === 'object' ? r.item : null) as Record<string, unknown> | null;
  const device = (r.device && typeof r.device === 'object' ? r.device : null) as Record<string, unknown> | null;
  const kindRaw = r.currently_playing_type;
  const kind: SpotifyNowPlaying['kind'] =
    kindRaw === 'track' || kindRaw === 'episode' || kindRaw === 'ad' ? kindRaw : 'unknown';
  const actions = r.actions && typeof r.actions === 'object' ? (r.actions as { disallows?: unknown }).disallows : null;
  const disallows =
    actions && typeof actions === 'object'
      ? Object.entries(actions as Record<string, unknown>)
          .filter(([, v]) => v === true)
          .map(([k]) => k)
          .slice(0, 20)
      : [];

  let title = '';
  let subtitle = '';
  let artUrl: string | null = null;
  let url: string | null = null;
  if (item) {
    title = clip(item.name);
    const external = item.external_urls as { spotify?: unknown } | undefined;
    url = isSpotifyWebUrl(external?.spotify) ? external.spotify : null;
    if (Array.isArray(item.artists)) {
      subtitle = item.artists
        .map((a) => clip((a as { name?: unknown })?.name, 80))
        .filter(Boolean)
        .join(', ')
        .slice(0, 200);
      artUrl = pickAlbumArt((item.album as { images?: unknown } | undefined)?.images);
    } else if (item.show && typeof item.show === 'object') {
      const show = item.show as { name?: unknown; images?: unknown };
      subtitle = clip(show.name);
      artUrl = pickAlbumArt(item.images) ?? pickAlbumArt(show.images);
    }
  }
  if (kind === 'ad' && !title) title = 'Advertisement';

  return {
    hasItem: Boolean(item) || kind === 'ad',
    isPlaying: r.is_playing === true,
    kind,
    title,
    subtitle,
    url,
    artUrl,
    progressMs: num(r.progress_ms),
    durationMs: num(item?.duration_ms),
    deviceName: device ? clip(device.name, 80) || null : null,
    deviceRestricted: device?.is_restricted === true,
    disallows,
  };
}

/** A Spotify app Client ID is 32 hex characters. */
export function isValidSpotifyClientId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{32}$/i.test(id.trim());
}

export function formatTrackTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
