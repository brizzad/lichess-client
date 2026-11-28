import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import {
  COACH_BOT_PERSONALITIES,
  STRUCTURED_DRILLS,
  applySpacedRepetitionReview,
  buildPersonalTrainingPlan,
  extractMistakePuzzlesFromReports,
  isPuzzleDue,
  pickPersonalityBotMove,
  type MistakeProgressMap,
} from './trainingSuite.js';
import type { GameReviewReport } from './types.js';

describe('Training Suite (Bots, Drills, Mistakes Bank, Training Plan)', () => {
  it('has valid, legal FENs for every structured drill', () => {
    expect(STRUCTURED_DRILLS.length).toBeGreaterThanOrEqual(10);
    for (const drill of STRUCTURED_DRILLS) {
      const ch = new Chess(drill.fen);
      expect(ch.turn()).toBe(drill.userColor);
      expect(ch.moves().length).toBeGreaterThan(0);
    }
  });

  it('picks personality bot moves with style bias and Elo mistake calibration', () => {
    const startFen = new Chess().fen();
    const lines = [
      { multipv: 1, depth: 12, scoreCp: 35, pv: ['e2e4'] },
      { multipv: 2, depth: 12, scoreCp: 30, pv: ['d2d4'] },
      { multipv: 3, depth: 12, scoreCp: 10, pv: ['g1f3'] },
    ];
    const master = COACH_BOT_PERSONALITIES.find((b) => b.id === 'vera-2250')!;
    expect(pickPersonalityBotMove(startFen, lines, master, () => 0.1)).toBe('e2e4');

    const beginner = COACH_BOT_PERSONALITIES.find((b) => b.id === 'benny-700')!;
    // rng < mistakeChance (0.55) and second rng < 0.65 picks line index 1
    expect(pickPersonalityBotMove(startFen, lines, beginner, () => 0.2)).toBe('d2d4');
  });

  it('extracts user blunders into spaced-repetition puzzles and updates Leitner boxes', () => {
    const mockReport = {
      gameId: 'abc12345',
      reviewedAt: 1000,
      white: { name: 'Hero', rating: 1200 },
      black: { name: 'Villain', rating: 1200 },
      moves: [
        {
          ply: 11,
          moveNumber: 6,
          color: 'w',
          san: 'Ng5',
          uci: 'f3g5',
          fenBefore: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
          bestMoveUci: 'f1c4',
          bestMoveSan: 'Bc4',
          classificationEffective: 'blunder',
          epLoss: 0.28,
          coachExplanation: 'Missed Bc4.',
        },
        {
          ply: 12,
          moveNumber: 6,
          color: 'b',
          san: 'h6',
          uci: 'h7h6',
          fenBefore: 'rnbqkbnr/pppp1ppp/8/4p1N1/4P3/8/PPPP1PPP/RNBQKB1R b KQkq - 3 3',
          bestMoveUci: 'd7d5',
          bestMoveSan: 'd5',
          classificationEffective: 'blunder',
          epLoss: 0.3,
          coachExplanation: 'Opponent blunder.',
        },
      ],
    } as unknown as GameReviewReport;

    const puzzles = extractMistakePuzzlesFromReports([mockReport], 'hero');
    expect(puzzles).toHaveLength(1);
    expect(puzzles[0].id).toBe('abc12345:11');
    expect(puzzles[0].bestMoveUci).toBe('f1c4');

    const now = 1_700_000_000_000;
    let progress: MistakeProgressMap = {};
    expect(isPuzzleDue(progress['abc12345:11'], now)).toBe(true);

    progress = applySpacedRepetitionReview(progress, 'abc12345:11', true, now);
    expect(progress['abc12345:11'].box).toBe(1);
    expect(isPuzzleDue(progress['abc12345:11'], now + 1000)).toBe(false);
    expect(isPuzzleDue(progress['abc12345:11'], now + 2 * 86_400_000)).toBe(true);

    // Missing resets to box 0 (due immediately)
    progress = applySpacedRepetitionReview(progress, 'abc12345:11', false, now + 2 * 86_400_000);
    expect(progress['abc12345:11'].box).toBe(0);
    expect(isPuzzleDue(progress['abc12345:11'], now + 2 * 86_400_000)).toBe(true);
  });

  it('builds a personalized training plan with actionable items', () => {
    const plan = buildPersonalTrainingPlan({
      profile: null,
      modeFilter: 'overall_non_bullet',
      dueMistakesCount: 4,
      completedDrillIds: [],
    });
    expect(plan.focusHeadline).toBeTruthy();
    expect(plan.actions.some((a) => a.target.kind === 'mistakes')).toBe(true);
    expect(plan.actions.some((a) => a.target.kind === 'drill')).toBe(true);
    expect(plan.actions.some((a) => a.target.kind === 'vision')).toBe(true);
  });

  it('prefers mate-in-1 over slower mate-in-5 in pickPersonalityBotMove', () => {
    const solidBot = COACH_BOT_PERSONALITIES.find((b) => b.style === 'solid') ?? COACH_BOT_PERSONALITIES[0];
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const chosen = pickPersonalityBotMove(
      fen,
      [
        { multipv: 1, depth: 12, mate: 1, pv: ['d1d8'] },
        { multipv: 2, depth: 12, mate: 5, pv: ['d1d7'] },
      ],
      { ...solidBot, mistakeChance: 0 },
      () => 0.99
    );
    expect(chosen).toBe('d1d8');
  });
});
