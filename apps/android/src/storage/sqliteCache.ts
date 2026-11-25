import * as SQLite from 'expo-sqlite';
import type { GameReviewReport } from '@lichessreview/review-core';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('lichessreview.db');
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS reviews (
          game_id TEXT PRIMARY KEY NOT NULL,
          reviewed_at INTEGER NOT NULL,
          report_json TEXT NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

export async function saveAndroidReport(report: GameReviewReport): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO reviews (game_id, reviewed_at, report_json) VALUES (?, ?, ?)`,
    [report.gameId, report.reviewedAt, JSON.stringify(report)]
  );
}

export async function getAndroidReport(gameId: string): Promise<GameReviewReport | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ report_json: string }>(
    `SELECT report_json FROM reviews WHERE game_id = ?`,
    [gameId]
  );
  return row ? (JSON.parse(row.report_json) as GameReviewReport) : null;
}

export async function listAndroidReports(limit = 20): Promise<GameReviewReport[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ report_json: string }>(
    `SELECT report_json FROM reviews ORDER BY reviewed_at DESC LIMIT ?`,
    [limit]
  );
  return rows.map((r) => JSON.parse(r.report_json) as GameReviewReport);
}
