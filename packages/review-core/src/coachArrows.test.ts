import { describe, it, expect } from 'vitest';
import { buildVisualCoachArrows } from './coachArrows.js';
import type { MoveReview } from './types.js';

function makeMove(overrides: Partial<MoveReview>): MoveReview {
  return {
    ply: 7,
    moveNumber: 4,
    color: 'w',
    san: 'd3',
    uci: 'd2d3',
    fenBefore: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
    fenAfter: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R b KQkq - 0 4',
    bestMoveUci: 'f3g5',
    bestMoveSan: 'Ng5',
    bestLineUci: ['f3g5', 'd7d5', 'e4d5'],
    bestLineSan: ['Ng5', 'd5', 'exd5'],
    refutationLineUci: ['d7d5'],
    refutationLineSan: ['d5'],
    evalBefore: { fen: '', depth: 14, source: 'wasm', lines: [{ multipv: 1, depth: 14, scoreCp: 60, pv: ['f3g5'] }] },
    evalAfter: { fen: '', depth: 14, source: 'wasm', lines: [{ multipv: 1, depth: 14, scoreCp: 20, pv: ['d7d5'] }] },
    winPctBefore: 54,
    winPctAfter: 51,
    epLoss: 0.03,
    moveAccuracy: 85,
    classificationClassic: 'good',
    classificationEffective: 'good',
    wasForgivenByElo: false,
    motifs: [],
    clockInfo: { pressure: 'none', isFastTimeControl: false },
    isKeyMoment: false,
    coachHeadline: 'Good move',
    coachExplanation: 'd3 is a good move, though Ng5 was more precise.',
    ...overrides,
  };
}

describe('Visual Coach Arrows', () => {
  it('draws a green better-move arrow and blue why arrow when a more precise move exists', () => {
    const move = makeMove({});
    const arrows = buildVisualCoachArrows(move);

    const green = arrows.find((a) => a.brush === 'green');
    const blue = arrows.find((a) => a.brush === 'blue');
    expect(green).toMatchObject({ orig: 'f3', dest: 'g5', brush: 'green' });
    expect(blue).toBeDefined();
    expect(blue?.orig).toBe('e4');
    expect(blue?.dest).toBe('d5');
  });

  it('draws red refutation and hanging-piece circle on blunders', () => {
    const move = makeMove({
      classificationEffective: 'blunder',
      motifs: [{ motif: 'hanging_piece', piece: 'knight', square: 'f3', isFundamental: true }],
    });
    const arrows = buildVisualCoachArrows(move);

    expect(arrows.some((a) => a.brush === 'red' && a.orig === 'd7' && a.dest === 'd5')).toBe(true);
    expect(arrows.some((a) => a.brush === 'red' && a.orig === 'f3' && !a.dest)).toBe(true);
  });
});
