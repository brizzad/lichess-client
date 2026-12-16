import { Chess } from 'chess.js';
import { extractLichessGameId } from './lichess.js';
import type { GameClockConfig, GameStatus, LichessGame } from './types.js';

/** Prefix of game ids created from pasted PGN, so they never clash with Lichess ids. */
export const PGN_GAME_ID_PREFIX = 'pgn-';

export type PgnImportResult =
  | { ok: true; game: LichessGame }
  /** The PGN is a Lichess game: review it through Lichess so its finished status is checked. */
  | { ok: true; lichessGameId: string }
  | { ok: false; error: string };

export function isImportedGameId(gameId: string): boolean {
  return gameId.startsWith(PGN_GAME_ID_PREFIX);
}

/** True when the text looks like PGN rather than a link or a game id. */
export function looksLikePgn(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/^\[\s*[A-Za-z]+\s+"/m.test(t)) return true;
  // Bare movetext such as "1. e4 e5 2. Nf3"
  return /(^|\s)1\.\s*[a-hNBRQKO]/.test(t);
}

function fnv1aHex(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function parseHeaders(pgn: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const re = /^\s*\[\s*([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(pgn))) {
    headers[m[1]] = m[2].replace(/\\(.)/g, '$1');
  }
  return headers;
}

function stripHeaders(pgn: string): string {
  return pgn.replace(/^\s*\[[^\]\n]*\]\s*$/gm, '').trim();
}

/** The first game of a file that may hold several. */
function firstGame(pgn: string): string {
  const text = pgn.replace(/\r\n?/g, '\n').trim();
  const lines = text.split('\n');
  let seenMoves = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('[') && seenMoves) {
      return lines.slice(0, i).join('\n');
    }
    if (line && !line.startsWith('[')) seenMoves = true;
  }
  return text;
}

function parseClockToCentis(clk: string): number | null {
  const m = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(clk.trim()) ?? /^(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(clk.trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  const seconds = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
  return Number.isFinite(seconds) ? Math.round(seconds * 100) : null;
}

/**
 * Reads the [%clk] after each main-line move. Returns null unless every move has one, because a
 * partial clock list would put the times on the wrong moves.
 */
function extractMainLineClocks(movetext: string, moveCount: number): number[] | null {
  const clocks: Array<number | null> = [];
  let depth = 0;
  let i = 0;
  let lastWasMove = false;
  while (i < movetext.length) {
    const ch = movetext[i];
    if (ch === '{') {
      const end = movetext.indexOf('}', i + 1);
      const comment = movetext.slice(i + 1, end === -1 ? movetext.length : end);
      if (depth === 0 && lastWasMove) {
        const clk = /\[%clk\s+([0-9:.]+)\s*\]/.exec(comment);
        if (clk) clocks[clocks.length - 1] = parseClockToCentis(clk[1]);
      }
      i = end === -1 ? movetext.length : end + 1;
      continue;
    }
    if (ch === ';') {
      const end = movetext.indexOf('\n', i);
      i = end === -1 ? movetext.length : end + 1;
      continue;
    }
    if (ch === '(') {
      depth++;
      i++;
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    let j = i;
    while (j < movetext.length && !/[\s{}();]/.test(movetext[j])) j++;
    const token = movetext.slice(i, j);
    i = j;
    if (depth > 0) continue;
    if (/^\d+\.+$/.test(token) || /^\$\d+$/.test(token) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) continue;
    const san = token.replace(/^\d+\.+/, '');
    if (!san) continue;
    clocks.push(null);
    lastWasMove = true;
  }
  if (clocks.length !== moveCount || clocks.some((c) => c === null)) return null;
  return clocks as number[];
}

function parseTimeControl(tc: string | undefined): GameClockConfig | undefined {
  const m = /^(\d+)\+(\d+)$/.exec((tc ?? '').trim());
  if (!m) return undefined;
  const initial = Number(m[1]);
  const increment = Number(m[2]);
  return { initial, increment, totalTime: initial + 40 * increment };
}

function speedFromClock(clock: GameClockConfig | undefined): string | undefined {
  if (!clock) return undefined;
  const total = clock.initial + 40 * clock.increment;
  if (total < 30) return 'ultraBullet';
  if (total < 180) return 'bullet';
  if (total < 480) return 'blitz';
  if (total < 1500) return 'rapid';
  return 'classical';
}

function parseDate(headers: Record<string, string>): number | null {
  const date = (headers.UTCDate || headers.Date || '').replace(/\?/g, '');
  const m = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(date);
  if (!m) return null;
  const time = /^(\d{2}):(\d{2}):(\d{2})$/.exec(headers.UTCTime || '');
  const ts = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    time ? Number(time[1]) : 12,
    time ? Number(time[2]) : 0,
    time ? Number(time[3]) : 0
  );
  return Number.isFinite(ts) ? ts : null;
}

function parseRating(raw: string | undefined): number | undefined {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n < 4000 ? Math.round(n) : undefined;
}

/**
 * Turns pasted PGN text into a game the review engine can analyze. Only finished games are
 * accepted (a result of 1-0, 0-1 or 1/2-1/2), matching the rule that Lichess games are reviewed
 * only after they end. A PGN whose Site is a Lichess game is sent back as a Lichess id instead.
 */
export function parsePgnGame(rawText: string, now = Date.now()): PgnImportResult {
  const text = firstGame(rawText ?? '');
  if (!text.trim()) return { ok: false, error: 'Paste a PGN first.' };
  if (text.length > 500_000) return { ok: false, error: 'That PGN is too long.' };

  const headers = parseHeaders(text);
  const variant = (headers.Variant ?? 'Standard').toLowerCase();
  if (variant !== 'standard' && variant !== 'from position') {
    return { ok: false, error: `Only standard chess can be reviewed (this game is ${headers.Variant}).` };
  }

  const site = headers.Site ?? '';
  if (/lichess\.org\//i.test(site)) {
    const id = extractLichessGameId(site);
    if (id) return { ok: true, lichessGameId: id };
  }

  const result = (headers.Result ?? '').trim() || (/(1-0|0-1|1\/2-1\/2|\*)\s*$/.exec(stripHeaders(text))?.[1] ?? '');
  if (result !== '1-0' && result !== '0-1' && result !== '1/2-1/2') {
    return {
      ok: false,
      error: 'This game has no final result, so it may still be in progress. Only finished games can be reviewed.',
    };
  }

  const chess = new Chess();
  try {
    chess.loadPgn(text, { strict: false });
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    return { ok: false, error: `Could not read that PGN${detail ? `: ${detail}` : '.'}` };
  }
  const sans = chess.history();
  if (sans.length < 2) return { ok: false, error: 'That PGN has no moves to review.' };

  const initialFen = headers.FEN && headers.SetUp !== '0' ? headers.FEN : undefined;
  const clock = parseTimeControl(headers.TimeControl);
  const clocks = extractMainLineClocks(stripHeaders(text), sans.length) ?? undefined;

  let status: GameStatus;
  const termination = (headers.Termination ?? '').toLowerCase();
  if (chess.isCheckmate()) status = 'mate';
  else if (chess.isStalemate()) status = 'stalemate';
  else if (result === '1/2-1/2') status = 'draw';
  else if (termination.includes('time')) status = 'outoftime';
  else status = 'resign';

  const movetext = sans.join(' ');
  const id = `${PGN_GAME_ID_PREFIX}${fnv1aHex(`${initialFen ?? ''}|${headers.White ?? ''}|${headers.Black ?? ''}|${headers.Date ?? ''}|${movetext}`)}`;
  const createdAt = parseDate(headers) ?? now;
  const clean = (name: string | undefined, fallback: string) => {
    const n = (name ?? '').trim();
    return n && n !== '?' ? n.slice(0, 60) : fallback;
  };

  const game: LichessGame = {
    id,
    url: /^https:\/\//i.test(site) ? site : '',
    status,
    createdAt,
    lastMoveAt: createdAt,
    speed: speedFromClock(clock),
    winner: result === '1-0' ? 'white' : result === '0-1' ? 'black' : undefined,
    white: { name: clean(headers.White, 'White'), rating: parseRating(headers.WhiteElo) },
    black: { name: clean(headers.Black, 'Black'), rating: parseRating(headers.BlackElo) },
    opening: headers.Opening || headers.ECO ? { eco: headers.ECO, name: headers.Opening } : undefined,
    moves: movetext,
    pgn: text,
    initialFen,
    clock,
    clocks,
  };
  return { ok: true, game };
}
