import {
  buildGameStatsRecord,
  buildPlayedGameRecord,
  computeGameSkillSnapshot,
  PLAYER_STATS_SCHEMA_VERSION,
  updatePlayerProfile,
  type ActivityEvent,
  type ActivityEventType,
  type GameReviewReport,
  type GameStatsRecord,
  type PlayedGameRecord,
  type LichessGame,
  type PlayerProfile,
} from '@lichessreview/review-core';

const DB_NAME = 'lichessreview-db';
const DB_VERSION = 3;
const REVIEWS_STORE = 'reviews';
const USER_GAMES_STORE = 'user_games';
const PROFILES_STORE = 'player_profiles';
/** One GameStatsRecord per (player, reviewed game). See review-core playerStats.ts. */
const GAME_STATS_STORE = 'game_stats';
/** One PlayedGameRecord per (player, finished Lichess game), reviewed or not. */
const PLAYED_STORE = 'played_games';
/** Small timestamped events (puzzles, Play vs Coach games, exports). */
const ACTIVITY_STORE = 'activity_log';

export interface StoredUserGame {
  compositeKey: string; // `${username.toLowerCase()}:${game.id}`
  username: string; // lowercase Lichess username
  gameId: string;
  createdAt: number;
  game: LichessGame;
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

const statsListeners = new Set<() => void>();

/** Calls `listener` after games are added to or deleted from the stats log. Returns an unsubscribe. */
export function onStatsLogChanged(listener: () => void): () => void {
  statsListeners.add(listener);
  return () => void statsListeners.delete(listener);
}

function notifyStatsLogChanged(): void {
  for (const listener of [...statsListeners]) listener();
}

function openDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(REVIEWS_STORE)) {
        const store = db.createObjectStore(REVIEWS_STORE, { keyPath: 'gameId' });
        store.createIndex('reviewedAt', 'reviewedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(USER_GAMES_STORE)) {
        const gStore = db.createObjectStore(USER_GAMES_STORE, { keyPath: 'compositeKey' });
        gStore.createIndex('username', 'username', { unique: false });
        gStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(PROFILES_STORE)) {
        db.createObjectStore(PROFILES_STORE, { keyPath: 'username' });
      }
      if (!db.objectStoreNames.contains(GAME_STATS_STORE)) {
        const sStore = db.createObjectStore(GAME_STATS_STORE, { keyPath: 'key' });
        sStore.createIndex('username', 'username', { unique: false });
        sStore.createIndex('playedAt', 'playedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(PLAYED_STORE)) {
        const pStore = db.createObjectStore(PLAYED_STORE, { keyPath: 'key' });
        pStore.createIndex('username', 'username', { unique: false });
        pStore.createIndex('playedAt', 'playedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(ACTIVITY_STORE)) {
        const aStore = db.createObjectStore(ACTIVITY_STORE, { keyPath: 'id', autoIncrement: true });
        aStore.createIndex('at', 'at', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      db.onclose = () => {
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error);
    };
  });
  cachedDbPromise = p;
  return p;
}

export async function saveReviewReport(report: GameReviewReport): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REVIEWS_STORE, 'readwrite');
    tx.objectStore(REVIEWS_STORE).put(report);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function getReviewReport(gameId: string): Promise<GameReviewReport | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REVIEWS_STORE, 'readonly');
    const req = tx.objectStore(REVIEWS_STORE).get(gameId);
    req.onsuccess = () => resolve((req.result as GameReviewReport | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function listRecentReports(limit = 20): Promise<GameReviewReport[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REVIEWS_STORE, 'readonly');
    const idx = tx.objectStore(REVIEWS_STORE).index('reviewedAt');
    const items: GameReviewReport[] = [];
    const req = idx.openCursor(null, 'prev');
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor && items.length < limit) {
        items.push(cursor.value as GameReviewReport);
        cursor.continue();
      } else {
        resolve(items);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

export async function listReviewedGameIds(): Promise<Set<string>> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REVIEWS_STORE, 'readonly');
    const req = tx.objectStore(REVIEWS_STORE).getAllKeys();
    req.onsuccess = () => resolve(new Set((req.result as string[]) ?? []));
    req.onerror = () => reject(req.error);
  });
}

/**
 * Saves an array of Lichess games into the per-username database.
 */
export async function saveUserGames(username: string, games: LichessGame[]): Promise<void> {
  const userKey = username.trim().toLowerCase();
  if (!userKey || games.length === 0) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([USER_GAMES_STORE, PLAYED_STORE], 'readwrite');
    const store = tx.objectStore(USER_GAMES_STORE);
    const playedStore = tx.objectStore(PLAYED_STORE);
    const cutoff = statsCutoff(userKey);
    for (const game of games) {
      const played = buildPlayedGameRecord(game, userKey);
      if (played && isAfterCutoff(played, cutoff)) playedStore.put(played);
      const record: StoredUserGame = {
        compositeKey: `${userKey}:${game.id}`,
        username: userKey,
        gameId: game.id,
        createdAt: game.createdAt ?? 0,
        game,
      };
      store.put(record);
    }
    tx.oncomplete = () => {
      notifyStatsLogChanged();
      resolve();
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Lists all saved Lichess games for a specific username, newest first.
 */
export async function listUserGames(username: string): Promise<LichessGame[]> {
  const userKey = username.trim().toLowerCase();
  if (!userKey) return [];
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(USER_GAMES_STORE, 'readonly');
    const idx = tx.objectStore(USER_GAMES_STORE).index('username');
    const req = idx.getAll(userKey);
    req.onsuccess = () => {
      const rows = (req.result as StoredUserGame[]) ?? [];
      rows.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
      resolve(rows.map((r) => r.game));
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getPlayerProfile(username: string): Promise<PlayerProfile | null> {
  const userKey = username.trim().toLowerCase();
  if (!userKey) return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROFILES_STORE, 'readonly');
    const req = tx.objectStore(PROFILES_STORE).get(userKey);
    req.onsuccess = () => resolve((req.result as PlayerProfile | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function savePlayerProfile(profile: PlayerProfile): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROFILES_STORE, 'readwrite');
    tx.objectStore(PROFILES_STORE).put(profile);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Automatically updates a user's persistent PlayerProfile when a game is reviewed.
 */
export async function recordReviewedGameInProfile(
  report: GameReviewReport,
  username: string
): Promise<PlayerProfile | null> {
  const cleanUser = username.trim();
  if (!cleanUser) return null;
  const userKey = cleanUser.toLowerCase();
  // Every path that adds a game to the profile also logs it for long-term stats.
  recordGameStats(report, cleanUser).catch(() => {});
  const snap = computeGameSkillSnapshot(report, cleanUser);
  if (!snap) return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROFILES_STORE, 'readwrite');
    const store = tx.objectStore(PROFILES_STORE);
    let updated: PlayerProfile | null = null;
    const getReq = store.get(userKey);
    getReq.onsuccess = () => {
      const existing = (getReq.result as PlayerProfile | undefined) ?? null;
      updated = updatePlayerProfile(existing, cleanUser, snap);
      store.put(updated);
    };
    getReq.onerror = () => reject(getReq.error);
    tx.oncomplete = () => resolve(updated);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

// ---------------------------------------------------------------------------------------------
// Player stats log (local only). Feeds future features such as a yearly "Wrapped".
// ---------------------------------------------------------------------------------------------

const STATS_DELETED_KEY = 'outpost.statsDeletedAt.v1';
const statsRestoredKey = (userKey: string) => `outpost.statsRestoredAt.v1:${userKey}`;

function readTimestamp(key: string): number {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

/**
 * After "Delete log", games that ended before the deletion stay out of the log, so a sync or a
 * reopened review can't bring them back. 0 = no limit. Read it in the same tick as opening the
 * transaction that writes: clearPlayerStats sets it right before the transaction that deletes.
 */
function statsCutoff(userKey: string): number {
  const deletedAt = readTimestamp(STATS_DELETED_KEY);
  return deletedAt > readTimestamp(statsRestoredKey(userKey)) ? deletedAt : 0;
}

function isAfterCutoff(row: { playedAt: number; endedAt?: number }, cutoff: number): boolean {
  return (row.endedAt ?? row.playedAt) >= cutoff;
}

/** Lets a player's older games back into the log. Only for when they ask for their full history. */
export function allowStatsHistory(username: string): void {
  try {
    localStorage.setItem(statsRestoredKey(username.trim().toLowerCase()), String(Date.now()));
  } catch {
    // storage unavailable: then no deletion was remembered either
  }
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** Adds a games-played row built from a review, unless Lichess data for that game is already stored. */
function putPlayedFromReviewIfMissing(
  store: IDBObjectStore,
  report: GameReviewReport,
  username: string,
  cutoff: number
): void {
  const played = buildPlayedGameRecord(report, username);
  if (!played || !isAfterCutoff(played, cutoff)) return;
  const req = store.get(played.key);
  req.onsuccess = () => {
    if (!req.result) store.put(played);
  };
}

/** Saves (or replaces) the stats record for `username`'s side of a reviewed game. */
export async function recordGameStats(
  report: GameReviewReport,
  username: string
): Promise<GameStatsRecord | null> {
  const record = buildGameStatsRecord(report, username);
  if (!record) return null;
  const db = await openDb();
  const cutoff = statsCutoff(record.username);
  if (!isAfterCutoff(record, cutoff)) return null;
  const tx = db.transaction([GAME_STATS_STORE, PLAYED_STORE], 'readwrite');
  tx.objectStore(GAME_STATS_STORE).put(record);
  putPlayedFromReviewIfMissing(tx.objectStore(PLAYED_STORE), report, username, cutoff);
  await txDone(tx);
  notifyStatsLogChanged();
  return record;
}

/** All stats records, optionally for one player, oldest game first. */
export async function listGameStats(username?: string): Promise<GameStatsRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(GAME_STATS_STORE, 'readonly');
    const store = tx.objectStore(GAME_STATS_STORE);
    const userKey = username?.trim().toLowerCase();
    const req = userKey ? store.index('username').getAll(userKey) : store.getAll();
    req.onsuccess = () => {
      const rows = (req.result as GameStatsRecord[]) ?? [];
      rows.sort((a, b) => a.playedAt - b.playedAt);
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Builds stats records for saved reviews that don't have one yet (reviews made before the stats
 * log existed). Returns how many records were added. Safe to run repeatedly.
 */
export async function backfillGameStats(username: string): Promise<number> {
  const userKey = username.trim().toLowerCase();
  if (!userKey) return 0;
  const db = await openDb();
  const cutoff = statsCutoff(userKey);
  const tx = db.transaction([REVIEWS_STORE, GAME_STATS_STORE, USER_GAMES_STORE, PLAYED_STORE], 'readwrite');
  const statsStore = tx.objectStore(GAME_STATS_STORE);
  const playedStore = tx.objectStore(PLAYED_STORE);
  let added = 0;
  // Games played: every synced Lichess game for this player.
  const gamesReq = tx.objectStore(USER_GAMES_STORE).index('username').getAll(userKey);
  gamesReq.onsuccess = () => {
    for (const row of (gamesReq.result as StoredUserGame[]) ?? []) {
      try {
        const played = buildPlayedGameRecord(row.game, userKey);
        if (played && isAfterCutoff(played, cutoff)) playedStore.put(played);
      } catch {
        // skip malformed rows
      }
    }
  };
  const keysReq = statsStore.index('username').getAllKeys(userKey);
  keysReq.onsuccess = () => {
    const existing = new Set((keysReq.result as string[]) ?? []);
    const cursorReq = tx.objectStore(REVIEWS_STORE).openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return;
      const report = cursor.value as GameReviewReport;
      if (!existing.has(`${userKey}:${report.gameId}`)) {
        try {
          const record = buildGameStatsRecord(report, userKey);
          if (record && isAfterCutoff(record, cutoff)) {
            statsStore.put(record);
            putPlayedFromReviewIfMissing(playedStore, report, userKey, cutoff);
            added++;
          }
        } catch {
          // An old or malformed report: skip it.
        }
      }
      cursor.continue();
    };
  };
  await txDone(tx);
  notifyStatsLogChanged();
  return added;
}

/** Every games-played row, optionally for one player, oldest first. */
export async function listPlayedGames(username?: string): Promise<PlayedGameRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PLAYED_STORE, 'readonly');
    const store = tx.objectStore(PLAYED_STORE);
    const userKey = username?.trim().toLowerCase();
    const req = userKey ? store.index('username').getAll(userKey) : store.getAll();
    req.onsuccess = () => {
      const rows = (req.result as PlayedGameRecord[]) ?? [];
      rows.sort((a, b) => a.playedAt - b.playedAt);
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

/** Start time of the newest game fetched from Lichess for this player, for incremental syncs. */
export async function latestSyncedGameAt(username: string): Promise<number | undefined> {
  const rows = await listPlayedGames(username);
  let latest: number | undefined;
  for (const r of rows) if (r.origin === 'api' && (latest === undefined || r.playedAt > latest)) latest = r.playedAt;
  return latest;
}

/** Logs a small activity event. Never throws; stats must not break the feature that logs them. */
export function recordActivity(
  type: ActivityEventType,
  data: ActivityEvent['data'] = {},
  username?: string
): void {
  const event: ActivityEvent = { at: Date.now(), type, data };
  const userKey = username?.trim().toLowerCase();
  if (userKey) event.username = userKey;
  openDb()
    .then((db) => {
      const tx = db.transaction(ACTIVITY_STORE, 'readwrite');
      tx.objectStore(ACTIVITY_STORE).add(event);
      return txDone(tx);
    })
    .catch(() => {});
}

/** Activity events between `from` and `to` (inclusive, ms), oldest first. */
export async function listActivity(from?: number, to?: number): Promise<ActivityEvent[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ACTIVITY_STORE, 'readonly');
    const range =
      from !== undefined && to !== undefined
        ? IDBKeyRange.bound(from, to)
        : from !== undefined
        ? IDBKeyRange.lowerBound(from)
        : to !== undefined
        ? IDBKeyRange.upperBound(to)
        : undefined;
    const req = tx.objectStore(ACTIVITY_STORE).index('at').getAll(range);
    req.onsuccess = () => resolve((req.result as ActivityEvent[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

export interface PlayerStatsExport {
  format: 'outpost-player-stats';
  schemaVersion: number;
  exportedAt: number;
  /** Every finished game (reviewed or not): games played, won and lost. */
  played: PlayedGameRecord[];
  /** Reviewed games, with the review's analysis. */
  records: GameStatsRecord[];
  activity: ActivityEvent[];
}

/** Everything in the stats log as one JSON-ready object. */
export async function exportPlayerStats(username?: string): Promise<PlayerStatsExport> {
  const [played, records, activity] = await Promise.all([
    listPlayedGames(username),
    listGameStats(username),
    listActivity(),
  ]);
  const userKey = username?.trim().toLowerCase();
  return {
    format: 'outpost-player-stats',
    schemaVersion: PLAYER_STATS_SCHEMA_VERSION,
    exportedAt: Date.now(),
    played,
    records,
    activity: userKey ? activity.filter((e) => !e.username || e.username === userKey) : activity,
  };
}

/**
 * Deletes the stats log (games played, reviewed-game records and activity). Saved reviews and
 * profiles are kept. Older games stay out of the log until allowStatsHistory is called.
 */
export async function clearPlayerStats(): Promise<void> {
  const db = await openDb();
  localStorage.setItem(STATS_DELETED_KEY, String(Date.now()));
  const tx = db.transaction([GAME_STATS_STORE, PLAYED_STORE, ACTIVITY_STORE], 'readwrite');
  tx.objectStore(GAME_STATS_STORE).clear();
  tx.objectStore(PLAYED_STORE).clear();
  tx.objectStore(ACTIVITY_STORE).clear();
  await txDone(tx);
  notifyStatsLogChanged();
}
