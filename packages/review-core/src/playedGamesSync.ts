import type { LichessGame } from './types.js';

export const PLAYED_SYNC_PAGE_SIZE = 500;
/** With no history yet, only the newest games are fetched; "Grab All Games" gets the rest. */
export const PLAYED_SYNC_FIRST_MAX = 200;

const DAY_MS = 24 * 3600 * 1000;
/** Lichess filters by start time, so look back far enough for games that were still running. */
const OVERLAP_MS = DAY_MS;
/** Correspondence games can run for months, so they get their own, much longer window. */
const CORRESPONDENCE_WINDOW_MS = 365 * DAY_MS;

export interface PlayedGamesQuery {
  since?: number;
  until?: number;
  max: number;
  perfType?: string;
}

export interface PlayedGamesSyncOptions {
  /** Returns finished games, newest first. */
  fetchGames: (query: PlayedGamesQuery) => Promise<LichessGame[]>;
  /** Must tolerate being given the same game twice. */
  saveGames: (games: LichessGame[]) => Promise<void>;
  /** Every game started up to this time has been fetched, except ones that were still running. */
  checkpoint?: number;
  saveCheckpoint: (checkpoint: number) => void;
  /** Newest game already stored, used when there is no checkpoint yet. */
  latestStoredAt?: number;
  /** Also look for correspondence games that finished recently but started long ago. */
  includeCorrespondence: boolean;
  now: number;
}

/**
 * Fetches the finished games missing from the stats log. The checkpoint only moves forward once
 * every page has been saved, so an interrupted sync is repeated instead of leaving a gap.
 */
export async function syncPlayedGames(o: PlayedGamesSyncOptions): Promise<void> {
  let checkpoint = o.checkpoint;
  if (checkpoint === undefined) {
    const first = await o.fetchGames({ max: PLAYED_SYNC_FIRST_MAX });
    checkpoint = o.latestStoredAt ?? newestStart(first);
    // Saved before the games: they would otherwise change what "newest stored" means on a retry.
    if (checkpoint !== undefined) o.saveCheckpoint(checkpoint);
    await o.saveGames(first);
  }

  if (checkpoint !== undefined) {
    const newest = await fetchAllPages(o, { since: Math.max(1, checkpoint - OVERLAP_MS) });
    if (newest !== undefined && newest > checkpoint) o.saveCheckpoint(newest);
  }

  if (o.includeCorrespondence) {
    await fetchAllPages(o, { since: Math.max(1, o.now - CORRESPONDENCE_WINDOW_MS), perfType: 'correspondence' });
  }
}

function newestStart(games: LichessGame[]): number | undefined {
  return games.length ? games.reduce((a, g) => Math.max(a, g.createdAt), 0) : undefined;
}

/** Pages back from the newest game to `since`. Returns the newest start time seen. */
async function fetchAllPages(
  o: PlayedGamesSyncOptions,
  query: { since: number; perfType?: string }
): Promise<number | undefined> {
  let newest: number | undefined;
  let until: number | undefined;
  for (;;) {
    const page = await o.fetchGames({ ...query, until, max: PLAYED_SYNC_PAGE_SIZE });
    if (!page.length) return newest;
    await o.saveGames(page);
    newest = Math.max(newest ?? 0, newestStart(page) ?? 0);
    if (page.length < PLAYED_SYNC_PAGE_SIZE) return newest;
    // +1 so games started in the same millisecond can't fall between two pages.
    const next = page.reduce((a, g) => Math.min(a, g.createdAt), Infinity) + 1;
    if (until !== undefined && next >= until) return newest;
    until = next;
  }
}
