import type { MoveReview } from '@lichessreview/review-core';

export function formatEvalBarText(move?: MoveReview): string {
  const line = move?.evalAfter.lines[0];
  if (!line) return '0.0';
  if (typeof line.mate === 'number') {
    return `${line.mate > 0 ? '+' : '-'}M${Math.abs(line.mate)}`;
  }
  const pawns = (line.scoreCp ?? 0) / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function squareToPercent(sq: string, orientation: 'white' | 'black'): { left: number; top: number } | null {
  if (!sq || sq.length < 2) return null;
  const file = sq.charCodeAt(0) - 97; // 0..7
  const rank = parseInt(sq[1], 10) - 1; // 0..7
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return { left: col * 12.5 + 6.25, top: row * 12.5 };
}

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '');
}
