import { describe, expect, it } from 'vitest';
import { detectMotifs } from './motifs.js';
import { generateCoachNote } from './coach.js';
import { describeMaterialGain, playOutLine, playOutReply } from './lineFacts.js';
import type { PositionEval } from './types.js';

/**
 * Regressions found by auditing real Lichess games (scripts/review-audit). Positions and
 * engine lines are taken from the actual games.
 */

// lichess.org/DQvqMJNE, 9...Qxd1+ : a queen trade that forces 10.Kxd1, costing White castling.
// The old review called it "Excellent move — you fork the king and the bishop".
const QXD1_BEFORE = 'rnbqk2r/ppp2ppp/1n6/4p1P1/2P1P3/P7/2P2P1P/R1BQKBNR b KQkq - 0 9';
const QXD1_AFTER = 'rnb1k2r/ppp2ppp/1n6/4p1P1/2P1P3/P7/2P2P1P/R1BqKBNR w KQkq - 0 10';
const afterEval: PositionEval = {
  fen: QXD1_AFTER,
  depth: 18,
  source: 'local-daemon',
  lines: [{ multipv: 1, scoreCp: -101, pv: ['e1d1', 'b8c6', 'c1e3', 'c8e6', 'c4c5', 'e8c8', 'd1c1', 'b6a4'], depth: 18 }],
};
// As the in-app engine saw it at lower depth: the queen trade is the top move.
const beforeEvalQueenTradeBest: PositionEval = {
  fen: QXD1_BEFORE,
  depth: 14,
  source: 'local-daemon',
  lines: [
    { multipv: 1, scoreCp: -115, pv: ['d8d1', 'e1d1', 'c8e6', 'c4c5', 'b6a4', 'c1e3', 'c7c6', 'h2h4'], depth: 14 },
    { multipv: 2, scoreCp: -110, pv: ['d8e7', 'd1d2', 'b8c6', 'a3a4', 'a7a5', 'h2h4', 'c8d7', 'c1a3'], depth: 14 },
  ],
};

describe('real-game regressions', () => {
  it('a queen trade with check is not a fork; it is credited with taking away castling', () => {
    const motifs = detectMotifs({
      fenBefore: QXD1_BEFORE,
      fenAfter: QXD1_AFTER,
      mover: 'b',
      playedUci: 'd8d1',
      bestUci: 'd8d1',
      evalBefore: beforeEvalQueenTradeBest,
      evalAfter: afterEval,
    });
    expect(motifs.some((m) => m.motif === 'fork')).toBe(false);
    expect(motifs.some((m) => m.motif === 'denies_castling')).toBe(true);

    const note = generateCoachNote({
      san: 'Qxd1+',
      bestMoveSan: 'Qxd1+',
      classificationClassic: 'best',
      classificationEffective: 'best',
      wasForgivenByElo: false,
      motifs,
      mode: 'elo-auto',
      effectiveElo: 736,
      isUserMove: true,
      moverName: 'brizzad',
      opponentName: 'Hops123',
      fenBefore: QXD1_BEFORE,
      fenAfter: QXD1_AFTER,
      uci: 'd8d1',
      bestMoveUci: 'd8d1',
      bestLineUci: beforeEvalQueenTradeBest.lines[0].pv,
      refutationLineUci: afterEval.lines[0].pv,
      winPctBefore: 40,
      winPctAfter: 41,
      moverEvalBefore: 1.15,
      moverEvalAfter: 1.01,
    });
    expect(note.explanation).not.toMatch(/fork/i);
    expect(note.explanation).toContain('trades queens');
    expect(note.explanation).toContain('can no longer castle');
  });

  it("the opponent's recapture after our capture is not 'winning' material", () => {
    // From before Qxd1+: White's Kxd1 only takes back the queen.
    const reply = playOutReply(QXD1_BEFORE, 'd8d1', afterEval.lines[0].pv, 'w', 6);
    expect(reply.net).toBeLessThan(1);
    expect(describeMaterialGain(reply)).toBeNull();
  });

  it('a promoted queen that is captured counts as a pawn, not a queen', () => {
    // lichess.org/L4FCRom1 after 33.a5: ...b3 b2 b1=Q, White's rook takes the new queen and is taken.
    const fen = '1r4k1/5ppp/8/P3P3/1p6/8/5PPP/3R2K1 b - - 0 33';
    const line = playOutLine(fen, ['b4b3', 'd1d6', 'b3b2', 'd6d1', 'b2b1q', 'd1b1', 'b8b1'], 'b', 7);
    expect(describeMaterialGain(line)).toBe('a rook for a pawn');
  });
});
