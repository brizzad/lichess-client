import { fetchAllUserGames, syncPlayedGames } from '@lichessreview/review-core';
import { backfillGameStats, latestSyncedGameAt, saveUserGames } from '../../storage/reviewDb';

/** How often the stats log asks Lichess for new games. */
const SYNC_INTERVAL_MS = 15 * 60 * 1000;
/** How often to look for long correspondence games that have finished. */
const CORRESPONDENCE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const inFlight = new Set<string>();

function readMarker(key: string): number {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

function writeMarker(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // storage unavailable: the next sync just runs again
  }
}

/**
 * Keeps the local stats log current for the player using Outpost:
 * 1. once, builds records for reviews and synced games saved before the log existed;
 * 2. at most every 15 minutes, fetches finished games since the last complete sync, so games
 *    played, won and lost are counted even for games that are never reviewed.
 * Never throws.
 */
export async function syncStatsForUser(
  username: string,
  getToken: () => Promise<string | undefined>
): Promise<void> {
  const user = username.trim().toLowerCase();
  if (!user || inFlight.has(user)) return;
  inFlight.add(user);
  try {
    const backfillKey = `outpost.statsBackfilled.v2:${user}`;
    if (!readMarker(backfillKey)) {
      await backfillGameStats(user);
      writeMarker(backfillKey, Date.now());
    }

    const syncKey = `outpost.statsSyncedAt.v1:${user}`;
    if (Date.now() - readMarker(syncKey) < SYNC_INTERVAL_MS) return;
    const checkpointKey = `outpost.statsCheckpoint.v1:${user}`;
    const correspondenceKey = `outpost.statsCorrespondenceAt.v1:${user}`;
    const includeCorrespondence = Date.now() - readMarker(correspondenceKey) >= CORRESPONDENCE_INTERVAL_MS;
    const token = await getToken();
    await syncPlayedGames({
      now: Date.now(),
      includeCorrespondence,
      checkpoint: readMarker(checkpointKey) || undefined,
      saveCheckpoint: (at) => writeMarker(checkpointKey, at),
      latestStoredAt: await latestSyncedGameAt(user),
      fetchGames: (query) => fetchAllUserGames(user, { ...query, token }),
      saveGames: (games) => saveUserGames(user, games),
    });
    if (includeCorrespondence) writeMarker(correspondenceKey, Date.now());
    writeMarker(syncKey, Date.now());
  } catch {
    // Offline, rate-limited or an invalid username: try again next time.
  } finally {
    inFlight.delete(user);
  }
}
