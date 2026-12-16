import type { EngineLine } from './types.js';

const FEN_SAFE_REGEX = /^[1-8pnbrqkPNBRQK/]+ [wb] (-|[KQkq]{1,4}) (-|[a-h][36])( \d+ \d+)?$/;

/**
 * Validates and sanitizes a FEN string before passing it to a UCI engine (`position fen ...`).
 * Rejects newlines, control characters, or malformed strings to prevent UCI command injection.
 */
export function sanitizeFenForUci(fen: string): string {
  if (typeof fen !== 'string') {
    throw new Error('Invalid FEN: expected a string.');
  }
  const trimmed = fen.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed) || !FEN_SAFE_REGEX.test(trimmed)) {
    throw new Error(`Invalid or unsafe FEN string: "${trimmed.slice(0, 80)}"`);
  }
  return trimmed;
}

/**
 * Parses a Stockfish UCI `info` line and normalizes cp/mate to WHITE's perspective.
 */
export function parseUciInfoLine(line: string, fen: string): EngineLine | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('info ') || trimmed.startsWith('info string')) return null;
  const tokens = trimmed.split(/\s+/);
  let depth = 0;
  let multipv = 1;
  let scoreCp: number | undefined;
  let mate: number | undefined;
  let pv: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'depth' && tokens[i + 1]) {
      const parsed = parseInt(tokens[i + 1], 10);
      if (!Number.isNaN(parsed)) depth = parsed;
    } else if (t === 'multipv' && tokens[i + 1]) {
      const parsed = parseInt(tokens[i + 1], 10);
      if (!Number.isNaN(parsed)) multipv = parsed;
    } else if (t === 'score' && tokens[i + 1] && tokens[i + 2]) {
      const kind = tokens[i + 1];
      const val = parseInt(tokens[i + 2], 10);
      if (kind === 'cp' && !Number.isNaN(val)) scoreCp = val;
      if (kind === 'mate' && !Number.isNaN(val)) mate = val;
    } else if (t === 'pv') {
      pv = tokens.slice(i + 1);
      break;
    }
  }

  if (scoreCp === undefined && mate === undefined) return null;

  // UCI reports scores from side-to-move perspective; normalize to WHITE perspective.
  const turn = fen.split(' ')[1];
  const sign = turn === 'b' ? -1 : 1;

  return {
    multipv,
    depth,
    scoreCp: scoreCp !== undefined ? scoreCp * sign : undefined,
    mate: mate !== undefined ? mate * sign : undefined,
    pv,
  };
}
