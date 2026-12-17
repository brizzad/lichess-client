import { isImportedGameId, type GameReviewReport, type LichessGame } from '@lichessreview/review-core';
import type { PgnSide } from '../PgnImportDialog';
import { normalizeUsername } from './reviewFormat';

/** Games reviewed from pasted PGN, kept so they can be re-analyzed and shown from the right side. */
export const IMPORTED_GAMES_KEY = 'outpost.importedGames.v1';
export const MAX_IMPORTED_GAMES = 50;

export interface ImportedGameRecord {
  game: LichessGame;
  side: PgnSide;
}

export function loadImportedGames(): Record<string, ImportedGameRecord> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(IMPORTED_GAMES_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveImportedGame(record: ImportedGameRecord): void {
  const all = loadImportedGames();
  delete all[record.game.id];
  all[record.game.id] = record;
  const ids = Object.keys(all);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_IMPORTED_GAMES))) delete all[id];
  try {
    window.localStorage.setItem(IMPORTED_GAMES_KEY, JSON.stringify(all));
  } catch {
    // storage full: the review itself is still saved
  }
}

export function resolveUserOrientation(
  report: Pick<GameReviewReport, 'white' | 'black'> & { gameId?: string },
  username: string
): 'white' | 'black' {
  if (report.gameId && isImportedGameId(report.gameId)) {
    const side = loadImportedGames()[report.gameId]?.side;
    if (side === 'white' || side === 'black') return side;
  }
  const clean = normalizeUsername(username).toLowerCase();
  if (!clean) return 'white';
  if (report.black.name.trim().toLowerCase() === clean) return 'black';
  return 'white';
}
