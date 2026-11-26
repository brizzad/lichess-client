import { describe, it, expect } from 'vitest';
import { computeAdvancedInsights } from './advancedInsights.js';
import type { GameSkillSnapshot } from './playerProfile.js';
import type { LichessGame } from './types.js';

function makeGame(overrides: Partial<LichessGame> & { id: string }): LichessGame {
  return {
    url: `https://lichess.org/${overrides.id}`,
    status: 'resign',
    createdAt: new Date(2026, 4, 10, 9, 30).getTime(), // 9:30 AM (morning)
    speed: 'rapid',
    winner: 'white',
    white: { name: 'Hero', rating: 1450 },
    black: { name: 'Villain', rating: 1440 },
    opening: { eco: 'C50', name: 'Italian Game: Giuoco Piano' },
    moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5',
    ...overrides,
  };
}

function makeSnap(overrides: Partial<GameSkillSnapshot> & { gameId: string }): GameSkillSnapshot {
  return {
    playedAt: new Date(2026, 4, 10, 9, 30).getTime(),
    color: 'w',
    speed: 'rapid',
    modeBucket: 'rapid',
    openingName: 'Italian Game: Giuoco Piano',
    accuracy: 84.5,
    result: 'win',
    status: 'resign',
    openingAcc: 88,
    middlegameAcc: 82,
    endgameAcc: 79,
    counts: { best: 10, good: 5, inaccuracy: 2, blunder: 0 },
    rushedErrors: 0,
    overthoughtMoves: 1,
    playerRating: 1450,
    scores: {
      opening_development: 85,
      piece_safety: 88,
      tactical_vision: 82,
      middlegame_play: 80,
      endgame_technique: 78,
      time_management: 86,
    },
    ...overrides,
  };
}

describe('Advanced Diamond+ Insights Engine', () => {
  it('computes time-of-day peaks, color splits, terminations, phase accuracy, and openings', () => {
    const morning = new Date(2026, 4, 10, 9, 0).getTime();
    const night = new Date(2026, 4, 10, 1, 30).getTime();

    const games: LichessGame[] = [
      makeGame({ id: 'g1', createdAt: morning, winner: 'white', status: 'mate' }),
      makeGame({ id: 'g2', createdAt: morning + 1000, winner: 'white', status: 'resign' }),
      makeGame({ id: 'g3', createdAt: morning + 2000, winner: 'white', status: 'resign' }),
      makeGame({
        id: 'g4',
        createdAt: night,
        winner: 'white',
        status: 'outoftime',
        white: { name: 'Villain', rating: 1450 },
        black: { name: 'Hero', rating: 1440 },
        opening: { eco: 'B20', name: 'Sicilian Defense: Open' },
      }),
      makeGame({
        id: 'g5',
        createdAt: night + 1000,
        winner: 'white',
        status: 'outoftime',
        white: { name: 'Villain', rating: 1450 },
        black: { name: 'Hero', rating: 1440 },
        opening: { eco: 'B20', name: 'Sicilian Defense: Open' },
      }),
      makeGame({
        id: 'g6',
        createdAt: night + 2000,
        winner: 'white',
        status: 'outoftime',
        white: { name: 'Villain', rating: 1450 },
        black: { name: 'Hero', rating: 1440 },
        opening: { eco: 'B20', name: 'Sicilian Defense: Open' },
      }),
    ];

    const snaps: GameSkillSnapshot[] = [
      makeSnap({ gameId: 'g1', playedAt: morning, accuracy: 91, openingAcc: 95, middlegameAcc: 90, endgameAcc: 88 }),
      makeSnap({
        gameId: 'g4',
        playedAt: night,
        color: 'b',
        result: 'loss',
        status: 'outoftime',
        accuracy: 68,
        openingAcc: 75,
        middlegameAcc: 65,
        endgameAcc: 60,
        rushedErrors: 3,
      }),
    ];

    const report = computeAdvancedInsights('Hero', snaps, games, 'overall_non_bullet');

    expect(report.totalGames).toBe(6);
    expect(report.reviewedGames).toBe(2);
    expect(report.overallWinPct).toBe(50);
    expect(report.asWhite.winPct).toBe(100);
    expect(report.asBlack.winPct).toBe(0);
    expect(report.peakTimeOfDay?.key).toBe('morning');
    expect(report.worstTimeOfDay?.key).toBe('night');
    expect(report.winTerminations.mate).toBe(1);
    expect(report.winTerminations.resign).toBe(2);
    expect(report.lossTerminations.timeout).toBe(3);
    expect(report.clockHabits.timeoutLossPct).toBe(100);
    expect(report.clockHabits.rushedErrorsTotal).toBe(3);
    expect(report.phaseAccuracy.opening).toBe(85);
    expect(report.openingsAsWhite[0].name).toBe('Italian Game');
    expect(report.openingsAsBlack[0].name).toBe('Sicilian Defense');
    expect(report.headlineTakeaways.length).toBeGreaterThanOrEqual(2);
  });
});
