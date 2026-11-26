import { describe, expect, it } from 'vitest';
import {
  analyzePlayerHabits,
  generateProfileScoutingReport,
  updatePlayerProfile,
  type GameSkillSnapshot,
  type PlayerProfile,
} from './playerProfile.js';

function makeSnap(overrides: Partial<GameSkillSnapshot> = {}): GameSkillSnapshot {
  return {
    gameId: `g-${Math.random().toString(36).slice(2, 8)}`,
    playedAt: Date.now(),
    color: 'w',
    speed: 'blitz',
    modeBucket: 'blitz',
    accuracy: 78,
    result: 'loss',
    scores: {
      opening_development: 75,
      piece_safety: 70,
      tactical_vision: 74,
      middlegame_play: 76,
      endgame_technique: 72,
      time_management: 68,
    },
    ...overrides,
  };
}

function buildProfile(snaps: GameSkillSnapshot[]): PlayerProfile {
  let profile: PlayerProfile | null = null;
  for (const s of snaps) {
    profile = updatePlayerProfile(profile, 'TestPlayer', s);
  }
  return profile!;
}

describe('Coach Behavioral Habits & Patterns (analyzePlayerHabits)', () => {
  it('detects premoving too much leading to blunders and surfaces it in the scouting report', () => {
    const profile = buildProfile([
      makeSnap({ gameId: 'g1', premoveCount: 6, premoveErrors: 2, premoveBlunders: 1 }),
      makeSnap({ gameId: 'g2', premoveCount: 5, premoveErrors: 1, premoveBlunders: 1 }),
      makeSnap({ gameId: 'g3', premoveCount: 4, premoveErrors: 0, premoveBlunders: 0 }),
    ]);

    const habits = analyzePlayerHabits(profile, 'blitz');
    const premoveHabit = habits.find((h) => h.id === 'premove_blunders');
    expect(premoveHabit).toBeDefined();
    expect(premoveHabit?.kind).toBe('leak');
    expect(premoveHabit?.severity).toBe('high');
    expect(premoveHabit?.statLine).toContain('3 premove errors');
    expect(premoveHabit?.statLine).toContain('2 blunders');

    const scouting = generateProfileScoutingReport(profile, 'blitz');
    expect(scouting).toContain('Premoving Too Much Leading to Blunders');
  });

  it('recognizes clean, disciplined premoving as a positive strength', () => {
    const profile = buildProfile([
      makeSnap({ gameId: 'b1', speed: 'bullet', modeBucket: 'bullet', premoveCount: 4, premoveErrors: 0, smartPremoveCount: 2 }),
      makeSnap({ gameId: 'b2', speed: 'bullet', modeBucket: 'bullet', premoveCount: 5, premoveErrors: 0, smartPremoveCount: 2 }),
    ]);

    const habits = analyzePlayerHabits(profile, 'bullet');
    expect(habits.some((h) => h.id === 'smart_premover' && h.kind === 'strength')).toBe(true);
    expect(habits.some((h) => h.id === 'premove_blunders')).toBe(false);
  });

  it('detects rushing with plenty of clock, dropping winning positions, delayed castling, and comeback strength', () => {
    const profile = buildProfile([
      makeSnap({
        gameId: 'r1',
        speed: 'rapid',
        modeBucket: 'rapid',
        rushedErrors: 2,
        blewWinningPosition: true,
        lateCastleOrUncastled: true,
      }),
      makeSnap({
        gameId: 'r2',
        speed: 'rapid',
        modeBucket: 'rapid',
        rushedErrors: 1,
        blewWinningPosition: true,
        lateCastleOrUncastled: true,
      }),
      makeSnap({
        gameId: 'r3',
        speed: 'rapid',
        modeBucket: 'rapid',
        result: 'win',
        comebackWin: true,
      }),
      makeSnap({
        gameId: 'r4',
        speed: 'rapid',
        modeBucket: 'rapid',
        result: 'win',
        comebackWin: true,
      }),
    ]);

    const habits = analyzePlayerHabits(profile, 'rapid');
    const ids = habits.map((h) => h.id);
    expect(ids).toContain('rushed_errors');
    expect(ids).toContain('converting_wins');
    expect(ids).toContain('delayed_castling');
    expect(ids).toContain('comeback_fighter');
    // Leaks are prioritized ahead of strengths
    expect(habits[0].kind).toBe('leak');
    expect(habits[habits.length - 1].kind).toBe('strength');
  });

  it('keeps Bullet habits strictly isolated from Overall (Non-Bullet) habits', () => {
    const profile = buildProfile([
      makeSnap({
        gameId: 'bul1',
        speed: 'bullet',
        modeBucket: 'bullet',
        premoveCount: 10,
        premoveErrors: 4,
        premoveBlunders: 3,
      }),
      makeSnap({
        gameId: 'rap1',
        speed: 'rapid',
        modeBucket: 'rapid',
        premoveCount: 0,
        premoveErrors: 0,
        premoveBlunders: 0,
      }),
    ]);

    const bulletHabits = analyzePlayerHabits(profile, 'bullet');
    const nonBulletHabits = analyzePlayerHabits(profile, 'overall_non_bullet');
    expect(bulletHabits.some((h) => h.id === 'premove_blunders')).toBe(true);
    expect(nonBulletHabits.some((h) => h.id === 'premove_blunders')).toBe(false);
  });
});
