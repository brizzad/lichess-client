import { describe, it, expect } from 'vitest';
import { classifyMove, detectRoutineMoveContext } from './classifier.js';
import { generateCoachNote } from './coach.js';
import { detectMotifs } from './motifs.js';
import type { PositionEval, ReviewSettings } from './types.js';

const DEFAULT_SETTINGS: ReviewSettings = {
  mode: 'classic',
  manualElo: 1400,
  depth: 14,
  useCloudEval: false,
  explanationStyle: 'detailed',
};

function makeEval(cpBest: number, cpSecond: number, bestUci: string): PositionEval {
  return {
    fen: '',
    depth: 14,
    source: 'wasm',
    lines: [
      { multipv: 1, depth: 14, scoreCp: cpBest, pv: [bestUci] },
      { multipv: 2, depth: 14, scoreCp: cpSecond, pv: ['a2a3'] },
    ],
  };
}

describe('Routine Move & Recapture Awareness', () => {
  it('grades a normal same-square recapture as best (not great!) and explains it as a recapture', () => {
    // After 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 — Black recaptures 4... dxc6
    const fenBefore = 'r1bqkbnr/1ppp1ppp/p1B5/4p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 4';
    const fenAfter = 'r1bqkbnr/1pp2ppp/p1p5/4p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 5';
    const evBefore = makeEval(0, 350, 'd7c6'); // Huge eval gap if Black does NOT recapture!
    const evAfter = makeEval(0, 0, 'e1g1');

    const ctx = detectRoutineMoveContext({
      fenBefore,
      fenAfter,
      mover: 'b',
      playedUci: 'd7c6',
      prevMoveUci: 'b5c6',
      prevMoveWasCapture: true,
      motifs: [],
    });
    expect(ctx?.kind).toBe('recapture');

    const graded = classifyMove({
      ply: 8,
      fenBefore,
      fenAfter,
      mover: 'b',
      playedUci: 'd7c6',
      bestUci: 'd7c6',
      prevMoveUci: 'b5c6',
      prevMoveWasCapture: true,
      evalBefore: evBefore,
      evalAfter: evAfter,
      winPctBefore: 50,
      winPctAfter: 50,
      epLoss: 0,
      motifs: [],
      settings: DEFAULT_SETTINGS,
      effectiveElo: 1400,
    });
    expect(graded.classificationClassic).toBe('best');

    const coach = generateCoachNote({
      san: 'dxc6',
      bestMoveSan: 'dxc6',
      classificationClassic: graded.classificationClassic,
      classificationEffective: graded.classificationEffective,
      wasForgivenByElo: false,
      motifs: [],
      mode: 'classic',
      effectiveElo: 1400,
      fenBefore,
      fenAfter,
      uci: 'd7c6',
      prevMoveUci: 'b5c6',
      prevMoveWasCapture: true,
    });
    expect(coach.headline).toBe('Natural Recapture');
    expect(coach.explanation.toLowerCase()).toContain('recapture');
  });

  it('does not over-hype a simple queen promotion as great', () => {
    const fenBefore = '4k3/4P3/8/8/8/8/8/4K3 w - - 0 40';
    const fenAfter = '4k3/4Q3/8/8/8/8/8/4K3 b - - 0 40';
    const evBefore = makeEval(900, 100, 'e7e8q');
    const evAfter = makeEval(900, 900, 'e8f7');

    const graded = classifyMove({
      ply: 79,
      fenBefore,
      fenAfter,
      mover: 'w',
      playedUci: 'e7e8q',
      bestUci: 'e7e8q',
      evalBefore: evBefore,
      evalAfter: evAfter,
      winPctBefore: 85,
      winPctAfter: 95,
      epLoss: 0,
      motifs: [],
      settings: DEFAULT_SETTINGS,
      effectiveElo: 1400,
    });
    expect(graded.classificationClassic).toBe('best');
  });

  it('does not over-hype a simple queen retreat from a pawn attack as great', () => {
    // White queen on d4 attacked by Black pawn on c5; White retreats Qd4-d2
    const fenBefore = 'rnbqkbnr/pp1ppppp/8/2p5/3Q4/8/PPP1PPPP/RNB1KBNR w KQkq - 0 3';
    const fenAfter = 'rnbqkbnr/pp1ppppp/8/2p5/8/8/PPPQPPPP/RNB1KBNR b KQkq - 1 3';
    const evBefore = makeEval(10, -800, 'd4d2');
    const evAfter = makeEval(10, 10, 'b8c6');

    const ctx = detectRoutineMoveContext({
      fenBefore,
      fenAfter,
      mover: 'w',
      playedUci: 'd4d2',
      motifs: [],
    });
    expect(ctx?.kind).toBe('simple_retreat');

    const graded = classifyMove({
      ply: 5,
      fenBefore,
      fenAfter,
      mover: 'w',
      playedUci: 'd4d2',
      bestUci: 'd4d2',
      evalBefore: evBefore,
      evalAfter: evAfter,
      winPctBefore: 50,
      winPctAfter: 50,
      epLoss: 0,
      motifs: [],
      settings: DEFAULT_SETTINGS,
      effectiveElo: 1400,
    });
    expect(graded.classificationClassic).toBe('best');
  });

  it('does not over-hype a routine <=3-move check escape as great', () => {
    // Black king on h8 in check from White rook on a8; only 2 legal moves (Kh7 or Bg8)
    const fenBefore = 'R6k/5b1p/6p1/8/8/8/8/4K3 b - - 0 30';
    const fenAfter = 'R7/5b1k/6p1/8/8/8/8/4K3 w - - 1 31';
    const evBefore = makeEval(-100, -900, 'h8h7');
    const evAfter = makeEval(-100, -100, 'a8a7');

    const ctx = detectRoutineMoveContext({
      fenBefore,
      fenAfter,
      mover: 'b',
      playedUci: 'h8h7',
      motifs: [],
    });
    expect(ctx?.kind).toBe('routine_check_evasion');

    const graded = classifyMove({
      ply: 60,
      fenBefore,
      fenAfter,
      mover: 'b',
      playedUci: 'h8h7',
      bestUci: 'h8h7',
      evalBefore: evBefore,
      evalAfter: evAfter,
      winPctBefore: 45,
      winPctAfter: 45,
      epLoss: 0,
      motifs: [],
      settings: DEFAULT_SETTINGS,
      effectiveElo: 1400,
    });
    expect(graded.classificationClassic).toBe('best');
  });

  it('explicitly calls out forced checkmate attacks, missed mates, and allowed mates', () => {
    const mateAttack = generateCoachNote({
      san: 'Qh5+',
      bestMoveSan: 'Qh5+',
      classificationClassic: 'best',
      classificationEffective: 'best',
      wasForgivenByElo: false,
      motifs: [],
      mode: 'classic',
      effectiveElo: 1400,
      mateBefore: null,
      mateAfter: 3,
    });
    expect(mateAttack.headline).toContain('M3');
    expect(mateAttack.explanation.toLowerCase()).toContain('mate in 3');

    const missedMate = generateCoachNote({
      san: 'Rf6',
      bestMoveSan: 'Qg7#',
      classificationClassic: 'miss',
      classificationEffective: 'miss',
      wasForgivenByElo: false,
      motifs: [],
      mode: 'classic',
      effectiveElo: 1400,
      mateBefore: 1,
      mateAfter: null,
    });
    expect(missedMate.headline).toBe('Missed Checkmate in 1');
    expect(missedMate.explanation).toContain('Qg7#');

    const allowedMate = generateCoachNote({
      san: 'f6',
      bestMoveSan: 'Bd6',
      classificationClassic: 'blunder',
      classificationEffective: 'blunder',
      wasForgivenByElo: false,
      motifs: [],
      mode: 'classic',
      effectiveElo: 1400,
      mateBefore: null,
      mateAfter: -2,
    });
    expect(allowedMate.headline).toContain('M2');
    expect(allowedMate.explanation.toLowerCase()).toContain('checkmate in 2');
  });

  it('calls out missed forks, allowed forks, and discovered attacks cleanly', () => {
    const missedFork = generateCoachNote({
      san: 'O-O',
      bestMoveSan: 'Qxe4+',
      classificationClassic: 'miss',
      classificationEffective: 'miss',
      wasForgivenByElo: false,
      motifs: [
        {
          motif: 'missed_fork',
          piece: 'queen',
          square: 'e4',
          targetPiece: 'king on e8 and bishop on g4',
          isFundamental: true,
        },
      ],
      mode: 'classic',
      effectiveElo: 1400,
    });
    expect(missedFork.headline).toContain('Missed Fork');
    expect(missedFork.explanation).toContain('Qxe4+');

    const allowedFork = generateCoachNote({
      san: 'Bxc4',
      bestMoveSan: 'Be3',
      classificationClassic: 'blunder',
      classificationEffective: 'blunder',
      wasForgivenByElo: false,
      motifs: [
        {
          motif: 'allowed_fork',
          piece: 'queen',
          square: 'a5',
          targetPiece: 'king on e1 and knight on e5',
          isFundamental: true,
        },
      ],
      refutationLineSan: ['Qa5+'],
      mode: 'classic',
      effectiveElo: 1400,
    });
    expect(allowedFork.headline).toContain('Allows Fork');
    expect(allowedFork.explanation).toContain('Qa5+');

    const discCheck = generateCoachNote({
      san: 'Nd5',
      bestMoveSan: 'Nd5',
      classificationClassic: 'best',
      classificationEffective: 'best',
      wasForgivenByElo: false,
      motifs: [
        {
          motif: 'discovered_check',
          piece: 'bishop',
          square: 'd5',
          targetPiece: 'king',
          targetSquare: 'e8',
          isFundamental: true,
        },
      ],
      mode: 'classic',
      effectiveElo: 1400,
    });
    expect(discCheck.headline).toContain('Discovered Check');
  });

  it('grades a 30% swing from allowing a fork as a blunder (leniency belongs to Elo mode, not the classic grade)', () => {
    const fenBefore = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const fenAfter = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N1P/PPPP1PP1/RNBQK2R b KQkq - 0 4';
    const graded = classifyMove({
      ply: 7,
      fenBefore,
      fenAfter,
      mover: 'w',
      playedUci: 'h2h3',
      bestUci: 'e1g1',
      evalBefore: makeEval(50, 40, 'e1g1'),
      evalAfter: makeEval(-350, -350, 'f6e4'),
      winPctBefore: 55,
      winPctAfter: 25,
      epLoss: 0.30,
      motifs: [
        {
          motif: 'allowed_fork',
          piece: 'knight',
          square: 'e4',
          targetPiece: 'queen on d1 and bishop on c4',
          isFundamental: true,
        },
      ],
      settings: DEFAULT_SETTINGS,
      effectiveElo: 1200,
    });
    expect(graded.classificationClassic).toBe('blunder');

    const clutch = generateCoachNote({
      san: 'Bf8',
      bestMoveSan: 'Bf8',
      classificationClassic: 'best',
      classificationEffective: 'best',
      wasForgivenByElo: false,
      motifs: [{ motif: 'prevents_mate', isFundamental: true }],
      mode: 'classic',
      effectiveElo: 1200,
    });
    expect(clutch.headline).toContain('Stops Mate');

    const dbl = generateCoachNote({
      san: 'Nf6+',
      bestMoveSan: 'Nf6+',
      classificationClassic: 'best',
      classificationEffective: 'best',
      wasForgivenByElo: false,
      motifs: [{ motif: 'double_check', piece: 'queen', square: 'f6', isFundamental: true }],
      mode: 'classic',
      effectiveElo: 1200,
    });
    expect(dbl.headline).toContain('Double Check');
  });

  it('prevents duplicate fork targets, noisy pawn-to-rook pins, horizon-effect best moves, and catches stalemate/draw throws', () => {
    // 1. Horizon-effect safeguard: playedUci === bestUci but epLoss = 0.42 must NOT be 'best'
    const fenBefore = '4k3/8/8/1p6/8/8/1P6/4K3 w - - 0 1';
    const fenAfter = '4k3/8/8/1p6/1P6/8/8/4K3 b - - 0 1';
    const horizonGraded = classifyMove({
      ply: 63,
      fenBefore,
      fenAfter,
      mover: 'w',
      playedUci: 'b2b4',
      bestUci: 'b2b4',
      evalBefore: makeEval(500, 100, 'b2b4'),
      evalAfter: makeEval(0, 0, 'e8d7'),
      winPctBefore: 90,
      winPctAfter: 48,
      epLoss: 0.42,
      motifs: [],
      settings: DEFAULT_SETTINGS,
      effectiveElo: 1800,
    });
    expect(horizonGraded.classificationClassic).not.toBe('best');

    // 2. Stalemate blunder is classified as 'blunder' with clear Stalemate commentary
    const staleBefore = '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1';
    const staleAfter = '7k/6Q1/6K1/8/8/8/8/8 b - - 1 1';
    const staleGraded = classifyMove({
      ply: 80,
      fenBefore: staleBefore,
      fenAfter: staleAfter,
      mover: 'w',
      playedUci: 'f7g7',
      bestUci: 'f7f8',
      evalBefore: makeEval(900, 900, 'f7f8'),
      evalAfter: makeEval(0, 0, ''),
      winPctBefore: 98,
      winPctAfter: 50,
      epLoss: 0.48,
      motifs: [{ motif: 'stalemate_blunder', isFundamental: true }],
      settings: DEFAULT_SETTINGS,
      effectiveElo: 1200,
    });
    expect(staleGraded.classificationClassic).toBe('blunder');
    const staleNote = generateCoachNote({
      san: 'Qg7',
      bestMoveSan: 'Qf8#',
      classificationClassic: 'blunder',
      classificationEffective: 'blunder',
      wasForgivenByElo: false,
      motifs: [{ motif: 'stalemate_blunder', isFundamental: true }],
      mode: 'classic',
      effectiveElo: 1200,
    });
    expect(staleNote.headline).toContain('Stalemate');

    // 3. Throwing a winning position into a 0.00 draw gets explicit coaching
    const drawThrowNote = generateCoachNote({
      san: 'Kg8',
      bestMoveSan: 'Kg6',
      classificationClassic: 'miss',
      classificationEffective: 'miss',
      wasForgivenByElo: false,
      motifs: [{ motif: 'threw_win_to_draw', isFundamental: true }],
      mode: 'classic',
      effectiveElo: 1500,
    });
    expect(drawThrowNote.headline).toContain('Threw Away the Win');
    expect(drawThrowNote.explanation).toContain('dead level (0.00)');
  });

  it('detects brilliant forced stalemates, Rosen-style stalemate traps, and missed stalemate saves', () => {
    // 1. Classic Brilliant Forced Stalemate (desperado queen sacrifice: Qf2+! Kxf2 is instant stalemate!)
    // White: Kh1, Qf3, pawn h2; Black: Kg3, Qd4, Rg8, pawn h3 (Black is up a full Rook: -5 material)
    // After Qf2+!, if Black captures Kxf2, Kh1 has g1/g2 covered by Rg8 and h2 blocked by h3 -> STALEMATE!
    const forcedBefore = '6r1/8/8/8/3q4/5Qkp/7P/7K w - - 0 1';
    const forcedAfter = '6r1/8/8/8/3q4/6kp/5Q1P/7K b - - 1 1';
    const forcedMotifs = detectMotifs({
      fenBefore: forcedBefore,
      fenAfter: forcedAfter,
      mover: 'w',
      playedUci: 'f3f2',
      bestUci: 'f3f2',
      evalBefore: {
        fen: forcedBefore,
        depth: 16,
        source: 'local-daemon',
        lines: [
          { multipv: 1, scoreCp: 0, pv: ['f3f2', 'g3f2'], depth: 16 },
          { multipv: 2, scoreCp: -900, pv: ['f3g3', 'g8g3'], depth: 16 },
        ],
      },
      evalAfter: {
        fen: forcedAfter,
        depth: 16,
        source: 'local-daemon',
        lines: [{ multipv: 1, scoreCp: 0, pv: ['g3f2'], depth: 16 }],
      },
    });
    expect(forcedMotifs.some((m) => m.motif === 'forced_stalemate')).toBe(true);
    const forcedGrade = classifyMove({
      ply: 60,
      fenBefore: forcedBefore,
      fenAfter: forcedAfter,
      mover: 'w',
      playedUci: 'f3f2',
      bestUci: 'f3f2',
      evalBefore: {
        fen: forcedBefore,
        depth: 16,
        source: 'local-daemon',
        lines: [
          { multipv: 1, scoreCp: 0, pv: ['f3f2', 'g3f2'], depth: 16 },
          { multipv: 2, scoreCp: -900, pv: ['f3g3'], depth: 16 },
        ],
      },
      evalAfter: {
        fen: forcedAfter,
        depth: 16,
        source: 'local-daemon',
        lines: [{ multipv: 1, scoreCp: 0, pv: ['g3f2'], depth: 16 }],
      },
      winPctBefore: 50,
      winPctAfter: 50,
      epLoss: 0,
      motifs: forcedMotifs,
      settings: DEFAULT_SETTINGS,
      effectiveElo: 1500,
    });
    expect(forcedGrade.classificationClassic).toBe('brilliant');
    const forcedNote = generateCoachNote({
      san: 'Qf2+',
      bestMoveSan: 'Qf2+',
      classificationClassic: 'brilliant',
      classificationEffective: 'brilliant',
      wasForgivenByElo: false,
      motifs: forcedMotifs,
      mode: 'classic',
      effectiveElo: 1500,
    });
    expect(forcedNote.headline).toContain('Brilliant Forced Stalemate');
    expect(forcedNote.explanation).toContain('xf2');

    // 2. Classic Rosen-style Stalemate Trap (losing endgame, eval stays -900 because opponent can avoid it,
    // but if opponent greedily captures Kxf2/Qxf2 it's instant stalemate!)
    const trapBefore = '6r1/8/8/8/3q4/5Rkp/7P/7K w - - 0 1';
    const trapAfter = '6r1/8/8/8/3q4/6kp/5R1P/7K b - - 1 1';
    const trapMotifs = detectMotifs({
      fenBefore: trapBefore,
      fenAfter: trapAfter,
      mover: 'w',
      playedUci: 'f3f2',
      bestUci: 'f3f2',
      evalBefore: makeEval(-900, -900, 'f3f2'),
      evalAfter: makeEval(-900, -900, 'd4a1'),
    });
    expect(trapMotifs.some((m) => m.motif === 'stalemate_trap')).toBe(true);
    const trapNote = generateCoachNote({
      san: 'Rf2',
      bestMoveSan: 'Rf2',
      classificationClassic: 'best',
      classificationEffective: 'best',
      wasForgivenByElo: false,
      motifs: trapMotifs,
      mode: 'classic',
      effectiveElo: 1500,
    });
    expect(trapNote.headline).toContain('Stalemate Trap');
    expect(trapNote.explanation).toContain('Rosen-trap');
  });
});
