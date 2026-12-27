import { describe, expect, it } from 'vitest';
import {
  analyzeGame,
  buildGameStatsRecord,
  buildPlayedGameRecord,
  detectStatsSource,
  openingFamilyOf,
  summarizePlayedGames,
  summarizePlayerStats,
  yearRange,
  type GameStatsRecord,
  type PlayedGameRecord,
  type LichessGame,
  type PositionEvaluator,
} from './index.js';

const flatEvaluator: PositionEvaluator = {
  async evaluatePositions(fens) {
    return fens.map((fen) => ({
      fen,
      depth: 18,
      source: 'local-daemon' as const,
      lines: [{ multipv: 1, scoreCp: 20, pv: ['e2e4'], depth: 18 }],
    }));
  },
};

const PLAYED_AT = new Date(2026, 4, 9, 21, 15).getTime(); // Saturday 9 May 2026, 21:15 local

const scholarsMate: LichessGame = {
  id: 'abcd1234',
  url: 'https://lichess.org/abcd1234',
  status: 'mate',
  createdAt: PLAYED_AT,
  speed: 'blitz',
  winner: 'white',
  white: { name: 'Learner', rating: 1500, ratingDiff: 6 },
  black: { name: 'Opponent', rating: 1620, ratingDiff: -6, title: 'CM' },
  moves: 'e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#',
  opening: { eco: 'C23', name: "Bishop's Opening: Berlin Defense", ply: 3 },
  clock: { initial: 180, increment: 2 },
};

describe('buildGameStatsRecord', () => {
  it('records the player side of a reviewed game', async () => {
    const report = await analyzeGame(scholarsMate, flatEvaluator, { useCloudEval: false });
    const rec = buildGameStatsRecord(report, ' learner ', { now: 42 });
    expect(rec).not.toBeNull();
    const r = rec as GameStatsRecord;
    expect(r.key).toBe('learner:abcd1234');
    expect(r.displayName).toBe('Learner');
    expect(r.source).toBe('lichess');
    expect(r.color).toBe('white');
    expect(r.result).toBe('win');
    expect(r.deliveredMate).toBe(true);
    expect(r.flagged).toBe(false);
    expect(r.rating).toBe(1500);
    expect(r.opponentRating).toBe(1620);
    expect(r.opponentTitle).toBe('CM');
    expect(r.ratingGap).toBe(120);
    expect(r.openingFamily).toBe("Bishop's Opening");
    expect(r.plyCount).toBe(7);
    expect(r.moveCount).toBe(4);
    expect(r.winPctSeries).toHaveLength(8);
    expect(r.checks).toBe(1);
    expect(r.captures).toBe(1);
    expect(r.localHour).toBe(21);
    expect(r.weekday).toBe(6);
    expect(r.recordedAt).toBe(42);
    expect(r.estimateVsRating).toBe(r.estimatedRating - 1500);
    expect(r.accuracyBySegment).toEqual([expect.objectContaining({ fromMove: 1, toMove: 10, moves: 4 })]);
    expect(r.clockInitialSec).toBe(180);
  });

  it('records the loser side and returns null for a non-player', async () => {
    const report = await analyzeGame(scholarsMate, flatEvaluator, { useCloudEval: false });
    const black = buildGameStatsRecord(report, 'Opponent') as GameStatsRecord;
    expect(black.color).toBe('black');
    expect(black.result).toBe('loss');
    expect(black.deliveredMate).toBe(false);
    expect(black.ratingGap).toBe(-120);
    expect(black.moveCount).toBe(3);
    expect(buildGameStatsRecord(report, 'someone-else')).toBeNull();
    expect(buildGameStatsRecord(report, '')).toBeNull();
  });
});

describe('helpers', () => {
  it('detects the game source from its id', () => {
    expect(detectStatsSource('pgn-1a2b')).toBe('pgn');
    expect(detectStatsSource('coach_123')).toBe('coach');
    expect(detectStatsSource('abcd1234')).toBe('lichess');
  });

  it('reduces an opening name to its family', () => {
    expect(openingFamilyOf('Sicilian Defense: Najdorf Variation')).toBe('Sicilian Defense');
    expect(openingFamilyOf('Queen\'s Gambit Declined, Exchange')).toBe("Queen's Gambit Declined");
    expect(openingFamilyOf(undefined)).toBeUndefined();
  });
});

function rec(over: Partial<GameStatsRecord>): GameStatsRecord {
  return {
    key: `me:${over.gameId ?? 'g'}`,
    schemaVersion: 1,
    username: 'me',
    displayName: 'Me',
    gameId: 'g',
    url: 'https://lichess.org/g',
    source: 'lichess',
    playedAt: PLAYED_AT,
    reviewedAt: PLAYED_AT,
    recordedAt: PLAYED_AT,
    localHour: 21,
    weekday: 6,
    speed: 'blitz',
    color: 'white',
    result: 'win',
    status: 'resign',
    deliveredMate: false,
    flagged: false,
    rating: 1500,
    ratingDiff: 5,
    opponentName: 'Opp',
    opponentRating: 1500,
    ratingGap: 0,
    openingFamily: 'Italian Game',
    plyCount: 60,
    moveCount: 30,
    accuracy: 80,
    opponentAccuracy: 70,
    estimatedRating: 1600,
    opponentEstimatedRating: 1400,
    estimateVsRating: 100,
    avgEpLoss: 0.02,
    counts: { best: 10, blunder: 1 },
    opponentCounts: {},
    phaseAccuracy: {},
    phaseMoves: {},
    accuracyBySegment: [{ fromMove: 1, toMove: 10, moves: 10, accuracy: 90 }],
    bestMoveStreak: 4,
    keyMomentCount: 1,
    winPctSeries: [50, 60],
    maxWinPct: 90,
    minWinPct: 40,
    biggestDrop: 10,
    comeback: false,
    blewWin: false,
    totalThinkSec: 360,
    timeTroubleMoves: 0,
    premoves: 0,
    premoveErrors: 0,
    overthoughtMoves: 0,
    rushedErrors: 0,
    motifCounts: { fork: 1 },
    checks: 3,
    captures: 5,
    promotions: 0,
    reviewMode: 'classic',
    gradedAtElo: 1500,
    ...over,
  };
}

describe('summarizePlayerStats', () => {
  const day = 24 * 3600 * 1000;
  const records = [
    rec({ gameId: 'a', playedAt: PLAYED_AT, result: 'win', ratingGap: 200, accuracy: 92, rating: 1500, ratingDiff: 8 }),
    rec({ gameId: 'b', playedAt: PLAYED_AT + day, result: 'win', accuracy: 70, rating: 1508, ratingDiff: 6, counts: { brilliant: 2 } }),
    rec({ gameId: 'c', playedAt: PLAYED_AT + 2 * day, result: 'loss', accuracy: 60, rating: 1514, ratingDiff: -7, flagged: true }),
    rec({ gameId: 'd', playedAt: PLAYED_AT + 3 * day, result: 'draw', speed: 'rapid', color: 'black', openingFamily: 'French Defense' }),
    rec({ gameId: 'e', playedAt: PLAYED_AT + 4 * day, result: 'win', comeback: true, minWinPct: 8, plyCount: 140 }),
  ];

  it('builds totals, streaks and highlights', () => {
    const s = summarizePlayerStats(records);
    expect(s.games).toBe(5);
    expect([s.wins, s.draws, s.losses]).toEqual([3, 1, 1]);
    expect(s.winRate).toBe(60);
    expect(s.favoriteSpeed).toBe('blitz');
    expect(s.bySpeed.blitz.games).toBe(4);
    expect(s.bySpeed.blitz.firstRating).toBe(1500);
    expect(s.bySpeed.blitz.peakRating).toBe(1514);
    expect(s.bySpeed.blitz.ratingChange).toBe(12);
    expect(s.byColor.black.games).toBe(1);
    expect(s.longestWinStreak).toBe(2);
    expect(s.longestUnbeatenStreak).toBe(2);
    expect(s.totals.brilliant).toBe(2);
    expect(s.totals.flaggedGames).toBe(1);
    expect(s.totals.comebacks).toBe(1);
    expect(s.totals.thinkHours).toBe(0.5);
    expect(s.avgEstimateVsRating).toBe(100);
    expect(s.topOpenings[0]).toMatchObject({ name: 'Italian Game', games: 4 });
    expect(s.topOpponents[0]).toMatchObject({ name: 'Opp', games: 5 });
    expect(s.highlights.bestGame?.gameId).toBe('a');
    expect(s.highlights.biggestUpset?.gameId).toBe('a');
    expect(s.highlights.mostBrilliants?.gameId).toBe('b');
    expect(s.highlights.longestGame?.gameId).toBe('e');
    expect(s.highlights.biggestComeback?.gameId).toBe('e');
    expect(s.byHour[21]).toBe(5);
    expect(s.busiestHour).toBe(21);
    expect(s.byMonth['2026-05']).toBe(5);
    expect(s.accuracyBySegment).toEqual([{ fromMove: 1, toMove: 10, moves: 50, accuracy: 90 }]);
  });

  it('filters by date range and counts activity events', () => {
    const s = summarizePlayerStats(records, {
      from: PLAYED_AT + day,
      to: PLAYED_AT + 2 * day,
      events: [
        { at: PLAYED_AT + day, type: 'puzzle', data: { solved: true } },
        { at: PLAYED_AT + day, type: 'puzzle', data: { solved: false } },
        { at: PLAYED_AT + day, type: 'coach-game', data: { result: 'win' } },
        { at: PLAYED_AT - day, type: 'gif-export', data: {} },
      ],
    });
    expect(s.games).toBe(2);
    expect(s.activity).toMatchObject({ puzzlesSolved: 1, puzzlesFailed: 1, coachGames: 1, coachWins: 1, gifExports: 0 });
  });

  it('counts a puzzle once per day, however many tries it took', () => {
    const at = PLAYED_AT;
    const tryAt = (offset: number, puzzleId: string, solved: boolean, type = 'puzzle', username = 'me') => ({
      at: at + offset, type, username, data: { puzzleId, solved },
    });
    const s = summarizePlayerStats([], {
      events: [
        tryAt(0, 'a', false),
        tryAt(1, 'a', false),
        tryAt(2, 'a', true),
        tryAt(3, 'b', false),
        tryAt(4, 'b', false),
        tryAt(day, 'a', false),
        tryAt(5, 'a', false, 'puzzle', 'other'),
        tryAt(6, 'a', false, 'tactic'),
        tryAt(7, 'a', true, 'tactic'),
      ],
    });
    expect(s.activity).toMatchObject({ puzzlesSolved: 1, puzzlesFailed: 3, tacticsSolved: 1, tacticsFailed: 0 });
  });

  it('handles an empty log', () => {
    const s = summarizePlayerStats([]);
    expect(s.games).toBe(0);
    expect(s.winRate).toBe(0);
    expect(s.highlights.bestGame).toBeUndefined();
    expect(s.busiestHour).toBeUndefined();
  });

  it('yearRange covers the whole year', () => {
    const { from, to } = yearRange(2026);
    expect(new Date(from).getMonth()).toBe(0);
    expect(new Date(to).getFullYear()).toBe(2026);
    expect(new Date(to + 1).getFullYear()).toBe(2027);
  });
});

describe('games played', () => {
  const base: LichessGame = {
    id: 'g1',
    url: 'https://lichess.org/g1',
    status: 'resign',
    createdAt: PLAYED_AT,
    lastMoveAt: PLAYED_AT + 300_000,
    speed: 'blitz',
    rated: true,
    variant: 'standard',
    source: 'pool',
    winner: 'black',
    white: { name: 'Opp', rating: 1700, ratingDiff: -6, title: 'FM' },
    black: { name: 'Me', rating: 1500, ratingDiff: 6, berserk: true },
    moves: 'e4 e5 Nf3 Nc6',
    clocks: [18000, 18000, 17500, 17000],
    opening: { name: 'Italian Game: Two Knights' },
  };

  it('builds a record from Lichess game data', () => {
    const r = buildPlayedGameRecord(base, 'me') as PlayedGameRecord;
    expect(r).toMatchObject({
      key: 'me:g1',
      origin: 'api',
      color: 'black',
      result: 'win',
      rated: true,
      berserk: true,
      ratingGap: 200,
      opponentTitle: 'FM',
      opponentIsBot: false,
      openingFamily: 'Italian Game',
      plyCount: 4,
      moveCount: 2,
      timeLeftAtEndSec: 170,
      durationSec: 300,
      lichessSource: 'pool',
    });
  });

  it('builds a record from a review and skips aborted games and non-players', async () => {
    const report = await analyzeGame(scholarsMate, flatEvaluator, { useCloudEval: false });
    const r = buildPlayedGameRecord(report, 'Learner') as PlayedGameRecord;
    expect(r).toMatchObject({ origin: 'review', result: 'win', deliveredMate: true, plyCount: 7, moveCount: 4 });
    expect(buildPlayedGameRecord({ ...base, status: 'aborted' }, 'me')).toBeNull();
    expect(buildPlayedGameRecord(base, 'stranger')).toBeNull();
    expect(buildPlayedGameRecord({ ...base, id: 'pgn-1a2b' }, 'me')).toBeNull();
    expect(buildPlayedGameRecord({ ...report, gameId: 'pgn-1a2b' }, 'Learner')).toBeNull();
    expect(buildPlayedGameRecord({ ...base, id: 'coach_1' }, 'me')).toBeNull();
    expect(
      buildPlayedGameRecord({ ...base, white: { name: 'Stockfish Level 3' } }, 'me')?.opponentIsBot
    ).toBe(true);
  });

  it('leaves correspondence out of hours played', () => {
    const month = 30 * 24 * 3600 * 1000;
    const corr = buildPlayedGameRecord(
      { ...base, id: 'c1', speed: 'correspondence', lastMoveAt: PLAYED_AT + month },
      'me'
    ) as PlayedGameRecord;
    const blitz = buildPlayedGameRecord({ ...base, lastMoveAt: PLAYED_AT + 1_800_000 }, 'me') as PlayedGameRecord;
    const s = summarizePlayedGames([corr, blitz]);
    expect(s.games).toBe(2);
    expect(s.playHours).toBe(0.5);
  });

  it('summarises games played, won and lost', () => {
    const day = 24 * 3600 * 1000;
    const mk = (id: string, i: number, over: Partial<LichessGame>) =>
      buildPlayedGameRecord({ ...base, id, url: `https://lichess.org/${id}`, createdAt: PLAYED_AT + i * day, lastMoveAt: PLAYED_AT + i * day + 600_000, ...over }, 'me') as PlayedGameRecord;
    const played = [
      mk('a', 0, {}),
      mk('b', 1, { black: { name: 'Me', rating: 1506, ratingDiff: 7 } }),
      mk('c', 2, { winner: 'white', status: 'mate', black: { name: 'Me', rating: 1513, ratingDiff: -8 }, white: { name: 'Weak', rating: 1300 } }),
      mk('d', 4, { winner: undefined, status: 'draw', rated: false }),
      mk('e', 5, { status: 'aborted' }),
    ].filter(Boolean);
    const s = summarizePlayedGames(played, { reviewedKeys: ['me:a'] });
    expect([s.games, s.wins, s.draws, s.losses]).toEqual([4, 2, 1, 1]);
    expect(s.winRate).toBe(50);
    expect(s.rated.games).toBe(3);
    expect(s.casual.games).toBe(1);
    expect(s.bySpeed.blitz).toMatchObject({ firstRating: 1500, lastRating: 1505, peakRating: 1513, ratingChange: 5 });
    expect(s.winsBy).toEqual({ resign: 2 });
    expect(s.lossesBy).toEqual({ mate: 1 });
    expect(s.longestWinStreak).toBe(2);
    expect(s.longestDailyStreak).toBe(3);
    expect(s.daysPlayed).toBe(4);
    expect(s.bestWin?.opponentRating).toBe(1700);
    expect(s.worstLoss?.opponentName).toBe('Weak');
    expect(s.vsTitled).toMatchObject({ games: 3, wins: 2 });
    expect(s.berserks).toBe(2);
    expect(s.playHours).toBe(0.67);
    expect(s.reviewedGames).toBe(1);
    expect(s.topOpponents[0]).toMatchObject({ name: 'Opp', games: 3 });

    const combined = summarizePlayerStats([], { played });
    expect(combined.played?.games).toBe(4);
  });
});
