import {
  computeGameSkillSnapshot,
  updatePlayerProfile,
  type GameReviewReport,
  type LichessGame,
  type PlayerProfile,
} from '@lichessreview/review-core';

const DB_NAME = 'lichessreview-db';
const DB_VERSION = 2;
const REVIEWS_STORE = 'reviews';
const USER_GAMES_STORE = 'user_games';
const PROFILES_STORE = 'player_profiles';

export interface StoredUserGame {
  compositeKey: string; // `${username.toLowerCase()}:${game.id}`
  username: string; // lowercase Lichess username
  gameId: string;
  createdAt: number;
  game: LichessGame;
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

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
    const tx = db.transaction(USER_GAMES_STORE, 'readwrite');
    const store = tx.objectStore(USER_GAMES_STORE);
    for (const game of games) {
      const record: StoredUserGame = {
        compositeKey: `${userKey}:${game.id}`,
        username: userKey,
        gameId: game.id,
        createdAt: game.createdAt ?? 0,
        game,
      };
      store.put(record);
    }
    tx.oncomplete = () => resolve();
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
