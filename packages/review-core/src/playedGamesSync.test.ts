import { describe, expect, it } from 'vitest';
import { syncPlayedGames, type LichessGame, type PlayedGamesQuery } from './index.js';

const DAY = 24 * 3600 * 1000;
const NOW = 1000 * DAY;

interface FakeGame { id: string; start: number; end: number; speed?: string }

/** Behaves like the Lichess export: finished games only, filtered by start time, newest first. */
function setup(all: FakeGame[]) {
  const saved = new Set<string>();
  const queries: PlayedGamesQuery[] = [];
  const state: { checkpoint?: number; failOnQuery?: number } = {};
  const run = (now: number, extra: { latestStoredAt?: number; includeCorrespondence?: boolean } = {}) =>
    syncPlayedGames({
      now,
      includeCorrespondence: false,
      ...extra,
      checkpoint: state.checkpoint,
      saveCheckpoint: (c) => { state.checkpoint = c; },
      saveGames: async (games) => { for (const g of games) saved.add(g.id); },
      fetchGames: async (q) => {
        queries.push(q);
        if (queries.length === state.failOnQuery) throw new Error('offline');
        return all
          .filter((g) => g.end <= now && g.start >= (q.since ?? 0) && g.start <= (q.until ?? Infinity))
          .filter((g) => !q.perfType || g.speed === q.perfType)
          .sort((a, b) => b.start - a.start)
          .slice(0, q.max)
          .map((g) => ({ id: g.id, createdAt: g.start }) as LichessGame);
      },
    });
  return { saved, queries, state, run };
}

const many = (n: number, from: number, prefix = 'g'): FakeGame[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, start: from + i * 60_000, end: from + i * 60_000 + 30_000 }));

describe('syncPlayedGames', () => {
  it('fetches only recent games the first time', async () => {
    const s = setup(many(900, NOW - 300 * DAY).map((g, i) => ({ ...g, start: g.start + i * DAY / 4, end: g.end + i * DAY / 4 })));
    await s.run(NOW);
    expect(s.saved.size).toBe(200);
  });

  it('pages through more than 500 new games', async () => {
    const s = setup(many(1300, NOW - 5 * DAY));
    s.state.checkpoint = NOW - 5 * DAY;
    await s.run(NOW);
    expect(s.saved.size).toBe(1300);
    expect(s.state.checkpoint).toBe(NOW - 5 * DAY + 1299 * 60_000);
  });

  it('keeps the checkpoint when interrupted, so the retry leaves no gap', async () => {
    const s = setup(many(1300, NOW - 5 * DAY));
    s.state.checkpoint = NOW - 5 * DAY;
    s.state.failOnQuery = 2;
    await expect(s.run(NOW)).rejects.toThrow('offline');
    expect(s.state.checkpoint).toBe(NOW - 5 * DAY);
    await s.run(NOW);
    expect(s.saved.size).toBe(1300);
  });

  it('fills the gap back to stored games, even after an interrupted first sync', async () => {
    const s = setup(many(900, NOW - 5 * DAY));
    s.state.failOnQuery = 2;
    await expect(s.run(NOW, { latestStoredAt: NOW - 5 * DAY })).rejects.toThrow();
    await s.run(NOW, { latestStoredAt: NOW });
    expect(s.saved.size).toBe(900);
  });

  it('catches a game that outlasts a newer one', async () => {
    const s = setup([
      { id: 'long', start: NOW - 10_000_000, end: NOW + 1000 },
      { id: 'short', start: NOW - 5_000_000, end: NOW - 1000 },
    ]);
    await s.run(NOW);
    expect([...s.saved]).toEqual(['short']);
    await s.run(NOW + 2000);
    expect(s.saved.has('long')).toBe(true);
  });

  it('catches correspondence games that ran for months', async () => {
    const s = setup([
      { id: 'corr', start: NOW - 90 * DAY, end: NOW + 1000, speed: 'correspondence' },
      { id: 'blitz', start: NOW - DAY, end: NOW - DAY + 1000, speed: 'blitz' },
    ]);
    await s.run(NOW, { includeCorrespondence: true });
    expect(s.saved.has('corr')).toBe(false);
    await s.run(NOW + 2000, { includeCorrespondence: true });
    expect(s.saved.has('corr')).toBe(true);
  });

  it('handles a player with no games', async () => {
    const s = setup([]);
    await s.run(NOW, { includeCorrespondence: true });
    expect(s.saved.size).toBe(0);
    expect(s.state.checkpoint).toBeUndefined();
  });
});
