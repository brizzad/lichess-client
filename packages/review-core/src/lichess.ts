import type { EngineLine, GameClockConfig, GameStatus, LichessGame, PositionEval } from './types.js';

const LICHESS_ORIGIN = 'https://lichess.org';

const NON_GAME_SEGMENTS = new Set([
  'game',
  'export',
  'analysis',
  'white',
  'black',
  'login',
  'signup',
  'inbox',
  'learn',
  'practice',
  'study',
  'training',
  'tv',
  'watch',
  'tournament',
  'swiss',
  'simul',
  'broadcast',
  'player',
  'team',
  'forum',
  'blog',
  'editor',
  'paste',
  'account',
  'preferences',
  'api',
]);

/**
 * Extracts the canonical 8-character Lichess game ID from any Lichess URL or raw ID:
 * - https://lichess.org/game/uCdR5fh53LK9 -> uCdR5fh5
 * - https://lichess.org/game/export/uCdR5fh5 -> uCdR5fh5
 * - https://lichess.org/uCdR5fh53LK9/black#42 -> uCdR5fh5
 * - uCdR5fh53LK9 -> uCdR5fh5
 */
export function extractLichessGameId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;

  // Direct raw 8-12 char ID
  if (/^[a-zA-Z0-9]{8,12}$/.test(trimmed) && !NON_GAME_SEGMENTS.has(trimmed.toLowerCase())) {
    return trimmed.slice(0, 8);
  }

  // Parse as URL (with or without protocol)
  let pathname = trimmed;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withProto);
    pathname = u.pathname;
  } catch {
    pathname = trimmed.replace(/^https?:\/\/[^/]+/i, '');
  }

  const segments = pathname
    .split(/[/?#]/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    if (seg.startsWith('@')) return null; // user profile page
    if (NON_GAME_SEGMENTS.has(seg.toLowerCase())) continue;
    if (/^[a-zA-Z0-9]{8,12}$/.test(seg)) {
      return seg.slice(0, 8);
    }
  }

  return null;
}

interface RawLichessPlayer {
  user?: { name?: string; title?: string };
  rating?: number;
  ratingDiff?: number;
  aiLevel?: number;
  berserk?: boolean;
}

interface RawLichessGame {
  id: string;
  status: GameStatus;
  createdAt: number;
  lastMoveAt?: number;
  speed?: string;
  perf?: string;
  rated?: boolean;
  variant?: string;
  source?: string;
  tournament?: string;
  swiss?: string;
  winner?: 'white' | 'black';
  players?: {
    white?: RawLichessPlayer;
    black?: RawLichessPlayer;
  };
  opening?: { eco?: string; name?: string; ply?: number };
  moves?: string;
  pgn?: string;
  initialFen?: string;
  clock?: GameClockConfig;
  clocks?: number[];
}

export function normalizeLichessGame(raw: RawLichessGame): LichessGame {
  const w = raw.players?.white;
  const b = raw.players?.black;
  return {
    id: raw.id,
    url: `${LICHESS_ORIGIN}/${raw.id}`,
    status: raw.status,
    createdAt: raw.createdAt,
    lastMoveAt: raw.lastMoveAt,
    speed: raw.speed,
    perf: raw.perf,
    rated: raw.rated,
    variant: raw.variant,
    source: raw.source,
    tournament: raw.tournament ?? raw.swiss,
    winner: raw.winner,
    white: {
      name: w?.user?.name ?? (w?.aiLevel ? `Stockfish Level ${w.aiLevel}` : 'Anonymous'),
      rating: w?.rating,
      ratingDiff: w?.ratingDiff,
      title: w?.user?.title,
      berserk: w?.berserk || undefined,
    },
    black: {
      name: b?.user?.name ?? (b?.aiLevel ? `Stockfish Level ${b.aiLevel}` : 'Anonymous'),
      rating: b?.rating,
      ratingDiff: b?.ratingDiff,
      title: b?.user?.title,
      berserk: b?.berserk || undefined,
    },
    opening: raw.opening,
    moves: raw.moves ?? '',
    pgn: raw.pgn,
    initialFen: raw.initialFen,
    clock: raw.clock,
    clocks: raw.clocks,
  };
}

function buildHeaders(token?: string, accept = 'application/json'): Record<string, string> {
  const h: Record<string, string> = { Accept: accept };
  if (token) {
    h.Authorization = `Bearer ${token}`;
  }
  return h;
}

/**
 * Fetches a single Lichess game by ID (with clock timestamps enabled).
 */
export async function fetchLichessGame(gameIdOrUrl: string, token?: string): Promise<LichessGame> {
  const cleanId = extractLichessGameId(gameIdOrUrl);
  if (!cleanId) {
    throw new Error(`Invalid Lichess game ID or URL: "${String(gameIdOrUrl).slice(0, 80)}"`);
  }
  const url = `${LICHESS_ORIGIN}/game/export/${encodeURIComponent(cleanId)}?moves=true&opening=true&pgnInJson=true&clocks=true`;
  const res = await fetch(url, { headers: buildHeaders(token, 'application/json') });
  if (!res.ok) {
    throw new Error(`Failed to fetch Lichess game ${cleanId}: HTTP ${res.status}`);
  }
  const data = (await res.json()) as RawLichessGame;
  return normalizeLichessGame(data);
}

const LICHESS_USERNAME_RE = /^[a-zA-Z0-9_-]{2,30}$/;

function assertValidLichessUsername(username: string): string {
  const clean = (username || '').trim();
  if (!LICHESS_USERNAME_RE.test(clean)) {
    throw new Error('Invalid Lichess username.');
  }
  return clean;
}

/**
 * Fetches a user's past finished games (with clock timestamps).
 */
export async function fetchRecentUserGames(
  username: string,
  options: { max?: number; since?: number; until?: number; token?: string } = {}
): Promise<LichessGame[]> {
  const safeUser = assertValidLichessUsername(username);
  const params = new URLSearchParams({
    max: String(options.max ?? 10),
    opening: 'true',
    moves: 'true',
    pgnInJson: 'true',
    clocks: 'true',
    ongoing: 'false',
    finished: 'true',
  });
  if (options.since) params.set('since', String(options.since));
  if (options.until) params.set('until', String(options.until));

  const url = `${LICHESS_ORIGIN}/api/games/user/${encodeURIComponent(safeUser)}?${params.toString()}`;
  const res = await fetch(url, {
    headers: buildHeaders(options.token, 'application/x-ndjson'),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch recent games for ${username}: HTTP ${res.status}`);
  }

  const text = await res.text();
  const games: LichessGame[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      games.push(normalizeLichessGame(JSON.parse(trimmed) as RawLichessGame));
    } catch {
      // skip malformed line
    }
  }
  return games;
}

/**
 * Streams ALL (or up to `max`) finished Lichess games for a username in batches,
 * ideal for populating the local per-username games database.
 */
export async function fetchAllUserGames(
  username: string,
  options: {
    max?: number;
    since?: number;
    until?: number;
    perfType?: string;
    token?: string;
    onProgress?: (loaded: number) => void;
    signal?: AbortSignal;
  } = {}
): Promise<LichessGame[]> {
  const safeUser = assertValidLichessUsername(username);
  const params = new URLSearchParams({
    opening: 'true',
    moves: 'true',
    clocks: 'true',
    ongoing: 'false',
    finished: 'true',
  });
  if (options.max) params.set('max', String(options.max));
  if (options.since) params.set('since', String(options.since));
  if (options.until) params.set('until', String(options.until));
  if (options.perfType) params.set('perfType', options.perfType);

  const url = `${LICHESS_ORIGIN}/api/games/user/${encodeURIComponent(safeUser)}?${params.toString()}`;
  const res = await fetch(url, {
    headers: buildHeaders(options.token, 'application/x-ndjson'),
    signal: options.signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to fetch games for ${username}: HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const games: LichessGame[] = [];

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nlIdx = buffer.indexOf('\n');
      while (nlIdx !== -1) {
        const line = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (line) {
          try {
            games.push(normalizeLichessGame(JSON.parse(line) as RawLichessGame));
            options.onProgress?.(games.length);
          } catch {
            // ignore malformed line
          }
        }
        nlIdx = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors
    }
    reader.releaseLock();
  }

  if (buffer.trim()) {
    try {
      games.push(normalizeLichessGame(JSON.parse(buffer.trim()) as RawLichessGame));
      options.onProgress?.(games.length);
    } catch {
      // ignore
    }
  }

  return games;
}

export async function fetchCloudEval(fen: string, multiPv = 2): Promise<PositionEval | null> {
  const params = new URLSearchParams({ fen, multiPv: String(multiPv) });
  const url = `${LICHESS_ORIGIN}/api/cloud-eval?${params.toString()}`;
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      fen: string;
      depth: number;
      pvs: Array<{ moves: string; cp?: number; mate?: number }>;
    };
    if (!data.pvs || data.pvs.length === 0) return null;

    const lines: EngineLine[] = data.pvs.map((pv, idx) => ({
      multipv: idx + 1,
      scoreCp: pv.cp,
      mate: pv.mate,
      pv: pv.moves.split(' ').filter(Boolean),
      depth: data.depth,
    }));

    return {
      fen,
      depth: data.depth,
      lines,
      source: 'cloud',
    };
  } catch {
    return null;
  }
}

export interface LichessStreamEvent {
  type: 'gameStart' | 'gameFinish' | 'challenge' | string;
  game?: { id: string; fullId?: string; status?: { name?: GameStatus } };
}

export async function streamLichessEvents(
  token: string,
  onEvent: (event: LichessStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${LICHESS_ORIGIN}/api/stream/event`, {
    headers: buildHeaders(token, 'application/x-ndjson'),
    signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(`Lichess event stream failed: HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nlIdx = buffer.indexOf('\n');
      while (nlIdx !== -1) {
        const line = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (line) {
          try {
            onEvent(JSON.parse(line) as LichessStreamEvent);
          } catch {
            // ignore
          }
        }
        nlIdx = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      try {
        onEvent(JSON.parse(buffer.trim()) as LichessStreamEvent);
      } catch {
        // ignore
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors
    }
    reader.releaseLock();
  }
}
