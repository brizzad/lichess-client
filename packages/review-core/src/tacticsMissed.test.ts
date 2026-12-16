import { describe, expect, it } from 'vitest';
import {
  ALL_CHESS_TACTICS,
  CHESS_TACTIC_META,
  buildMissedTacticsAnalysis,
  buildTacticsOverviewSentence,
  classifyCandidateMoveTactics,
  type GameReviewReport,
  type MoveReview,
} from './index.js';

function makeMove(overrides: Partial<MoveReview>): MoveReview {
  return {
    ply: 1,
    moveNumber: 1,
    color: 'w',
    san: 'e4',
    uci: 'e2e4',
    fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    evalBefore: { fen: '', depth: 14, lines: [{ multipv: 1, scoreCp: 30, pv: ['e2e4'], depth: 14 }], source: 'wasm' },
    evalAfter: { fen: '', depth: 14, lines: [{ multipv: 1, scoreCp: 30, pv: ['e7e5'], depth: 14 }], source: 'wasm' },
    bestMoveUci: 'e2e4',
    bestMoveSan: 'e4',
    bestLineUci: ['e2e4'],
    bestLineSan: ['e4'],
    refutationLineUci: [],
    refutationLineSan: [],
    winPctBefore: 52,
    winPctAfter: 52,
    epLoss: 0,
    moveAccuracy: 100,
    classificationClassic: 'best',
    classificationEffective: 'best',
    wasForgivenByElo: false,
    motifs: [],
    clockInfo: { pressure: 'none', isFastTimeControl: false },
    coachHeadline: '',
    coachExplanation: '',
    isKeyMoment: false,
    ...overrides,
  };
}

function makeReport(gameId: string, moves: MoveReview[]): GameReviewReport {
  const emptyCounts = {
    book: 0,
    forced: 0,
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    solid_missed_line: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
  return {
    gameId,
    url: `https://lichess.org/${gameId}`,
    createdAt: 1700000000000,
    reviewedAt: 1700000001000,
    status: 'mate',
    white: { name: 'Hero', rating: 1500 },
    black: { name: 'Opponent', rating: 1500 },
    winner: 'white',
    speed: 'rapid',
    settingsUsed: { mode: 'classic', manualElo: 1500 },
    effectiveEloWhite: 1500,
    effectiveEloBlack: 1500,
    moves,
    summaryWhite: { accuracy: 85, estimatedRating: 1500, counts: { ...emptyCounts }, phases: [], overthoughtMoves: 0, rushedErrors: 0 },
    summaryBlack: { accuracy: 80, estimatedRating: 1450, counts: { ...emptyCounts }, phases: [], overthoughtMoves: 0, rushedErrors: 0 },
    keyMoments: [],
  };
}

describe('Tactics I Missed & Spot-Rate Overview', () => {
  it('registers all 29 comprehensive chess tactic categories with metadata', () => {
    expect(ALL_CHESS_TACTICS.length).toBeGreaterThanOrEqual(29);
    for (const key of ALL_CHESS_TACTICS) {
      expect(CHESS_TACTIC_META[key]).toBeDefined();
      expect(CHESS_TACTIC_META[key].label.length).toBeGreaterThan(1);
    }
    expect(ALL_CHESS_TACTICS).toContain('fork');
    expect(ALL_CHESS_TACTICS).toContain('pin');
    expect(ALL_CHESS_TACTICS).toContain('skewer');
    expect(ALL_CHESS_TACTICS).toContain('mate_in_x');
    expect(ALL_CHESS_TACTICS).toContain('sacrifice');
    expect(ALL_CHESS_TACTICS).toContain('deflection');
    expect(ALL_CHESS_TACTICS).toContain('decoy');
    expect(ALL_CHESS_TACTICS).toContain('removing_defender');
    expect(ALL_CHESS_TACTICS).toContain('overloading');
    expect(ALL_CHESS_TACTICS).toContain('zwischenzug');
    expect(ALL_CHESS_TACTICS).toContain('smothered_mate');
    expect(ALL_CHESS_TACTICS).toContain('zugzwang');
  });

  it('detects a missed knight fork and a missed back-rank mate in 1', () => {
    // Knight on c7 forks Black King on e8 and Rook on a8 (from b5 -> c7)
    const forkFen = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1';
    const forkRes = classifyCandidateMoveTactics({
      fenBefore: forkFen,
      candidateUci: 'b5c7',
      pv: ['b5c7', 'e8d7', 'c7a8'],
      mover: 'w',
      evalBefore: { fen: forkFen, depth: 14, lines: [{ multipv: 1, scoreCp: 500, pv: ['b5c7'], depth: 14 }], source: 'wasm' },
      isMissedContext: true,
      epLoss: 0.25,
      classification: 'miss',
    });
    expect(forkRes.tactics).toContain('fork');

    // Back-rank mate in 1: Rd8#
    const mateFen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const mateRes = classifyCandidateMoveTactics({
      fenBefore: mateFen,
      candidateUci: 'd1d8',
      pv: ['d1d8'],
      mover: 'w',
      evalBefore: { fen: mateFen, depth: 14, lines: [{ multipv: 1, mate: 1, pv: ['d1d8'], depth: 14 }], source: 'wasm' },
      isMissedContext: true,
      epLoss: 0.45,
      classification: 'blunder',
    });
    expect(mateRes.tactics).toContain('mate_in_1');
    expect(mateRes.tactics).toContain('back_rank_mate');
    expect(mateRes.mateIn).toBe(1);
  });

  it('computes spotted vs missed percentages and generates natural overview sentence with percent indicators', () => {
    const forkFen = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1';
    const pinFen = '4k3/4r3/8/8/8/8/4R3/4K3 w - - 0 1';

    const report = makeReport('game0001', [
      // 3 spotted pins
      makeMove({
        ply: 1,
        moveNumber: 10,
        fenBefore: pinFen,
        uci: 'e2e7',
        bestMoveUci: 'e2e7',
        motifs: [{ motif: 'pin', isFundamental: true }],
        classificationEffective: 'best',
        epLoss: 0,
      }),
      makeMove({
        ply: 3,
        moveNumber: 11,
        fenBefore: pinFen,
        uci: 'e2e7',
        bestMoveUci: 'e2e7',
        motifs: [{ motif: 'pin', isFundamental: true }],
        classificationEffective: 'best',
        epLoss: 0,
      }),
      makeMove({
        ply: 5,
        moveNumber: 12,
        fenBefore: pinFen,
        uci: 'e2e7',
        bestMoveUci: 'e2e7',
        motifs: [{ motif: 'pin', isFundamental: true }],
        classificationEffective: 'best',
        epLoss: 0,
      }),
      // 1 missed pin (75% spotted)
      makeMove({
        ply: 7,
        moveNumber: 13,
        fenBefore: pinFen,
        san: 'Kf1',
        uci: 'e1f1',
        bestMoveUci: 'e2e7',
        bestMoveSan: 'Rxe7+',
        motifs: [{ motif: 'missed_pin', isFundamental: true }],
        classificationEffective: 'miss',
        epLoss: 0.2,
      }),
      // 2 missed forks (0% spotted)
      makeMove({
        ply: 9,
        moveNumber: 14,
        fenBefore: forkFen,
        san: 'Kd2',
        uci: 'e1d2',
        bestMoveUci: 'b5c7',
        bestMoveSan: 'Nc7+',
        bestLineUci: ['b5c7', 'e8d7', 'c7a8'],
        classificationEffective: 'miss',
        epLoss: 0.28,
      }),
      makeMove({
        ply: 11,
        moveNumber: 15,
        fenBefore: forkFen,
        san: 'Ke2',
        uci: 'e1e2',
        bestMoveUci: 'b5c7',
        bestMoveSan: 'Nc7+',
        bestLineUci: ['b5c7', 'e8d7', 'c7a8'],
        classificationEffective: 'blunder',
        epLoss: 0.3,
      }),
    ]);

    const analysis = buildMissedTacticsAnalysis([report], 'Hero');
    expect(analysis.gamesScanned).toBe(1);
    expect(analysis.statsByTactic.pin.spotted).toBe(3);
    expect(analysis.statsByTactic.pin.missed).toBe(1);
    expect(analysis.statsByTactic.pin.spotRatePct).toBe(75);
    expect(analysis.statsByTactic.fork.missed).toBe(2);
    expect(analysis.statsByTactic.fork.spotRatePct).toBe(0);
    expect(analysis.bestAt?.tactic).toBe('pin');
    expect(analysis.worstAt?.tactic).toBe('fork');
    expect(analysis.overviewSentence).toContain('(75%)');
    expect(analysis.overviewSentence).toContain('(0%)');
    expect(analysis.items.length).toBe(3);
  });

  it('detects forced stalemate saves in losing positions (desperado queen sacrifice)', () => {
    const fen = '5r1k/7p/6p1/8/2Q5/7p/3q1p1P/7K w - - 0 1';
    const res = classifyCandidateMoveTactics({
      fenBefore: fen,
      candidateUci: 'c4g8',
      pv: ['c4g8', 'h8g8'],
      mover: 'w',
      evalBefore: {
        fen,
        depth: 14,
        lines: [{ multipv: 1, scoreCp: 0, pv: ['c4g8', 'h8g8'], depth: 14 }],
        source: 'wasm',
      },
      isMissedContext: true,
      epLoss: 0.45,
      classification: 'blunder',
    });
    expect(res.tactics).toContain('stalemate_save');
    expect(res.tactics).toContain('sacrifice');
  });

  it('formats overview sentence cleanly with best and worst percent indicators', () => {
    const sentence = buildTacticsOverviewSentence(
      { tactic: 'pin', spotted: 7, missed: 2, total: 9, spotRatePct: 78 },
      { tactic: 'fork', spotted: 3, missed: 6, total: 9, spotRatePct: 33 },
      12
    );
    expect(sentence).toBe(
      'You seem to spot pins most of the time (78%), but you may need to work on spotting forks (33%).'
    );
  });
});
