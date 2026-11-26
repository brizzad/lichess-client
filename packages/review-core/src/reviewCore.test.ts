import { describe, it, expect } from 'vitest';
import {
  assertGameFinished,
  FairPlayViolationError,
  isGameFinished,
  lineToWhiteWinPct,
  computeMoveAccuracy,
  estimateGameRating,
  applyEloReasonableAdjustment,
  classifyMove,
  computeMoveClockBase,
  tagMoveTimeUsage,
  generateCoachNote,
  detectMotifs,
  extractLichessGameId,
  explainMoveSequence,
  computeGameSkillSnapshot,
  updatePlayerProfile,
  generatePersonalizedWrapUp,
  analyzeGame,
  analyzeGameStory,
  computeOpeningWinRates,
  computeSquareControlHeatmap,
  decodePosition360,
  exportAnnotatedPgn,
  fetchLichessGame,
  generateCoachGameReviewSummary,
  getCapturedPieces,
  parseUciInfoLine,
  regradeReport,
  sanitizeFenForUci,
  type LichessGame,
  type PositionEval,
  type PositionEvaluator,
} from './index.js';

describe('Fair Play Guardrail', () => {
  it('rejects started and created games', () => {
    expect(() => assertGameFinished({ status: 'started' })).toThrow(FairPlayViolationError);
    expect(() => assertGameFinished({ status: 'created' })).toThrow(FairPlayViolationError);
    expect(isGameFinished({ status: 'started' })).toBe(false);
  });

  it('allows finished games', () => {
    expect(() => assertGameFinished({ status: 'mate' })).not.toThrow();
    expect(() => assertGameFinished({ status: 'resign' })).not.toThrow();
    expect(() => assertGameFinished({ status: 'draw' })).not.toThrow();
    expect(isGameFinished({ status: 'timeout' })).toBe(true);
  });
});

describe('Eval Math & Accuracy', () => {
  it('converts centipawns and mate to win probability', () => {
    expect(lineToWhiteWinPct({ multipv: 1, scoreCp: 0, pv: [], depth: 18 })).toBeCloseTo(50, 1);
    expect(lineToWhiteWinPct({ multipv: 1, scoreCp: 300, pv: [], depth: 18 })).toBeGreaterThan(74);
    expect(lineToWhiteWinPct({ multipv: 1, mate: 2, pv: [], depth: 18 })).toBe(100);
    expect(lineToWhiteWinPct({ multipv: 1, mate: -1, pv: [], depth: 18 })).toBe(0);
  });

  it('computes single move accuracy cleanly', () => {
    expect(computeMoveAccuracy(55, 55)).toBe(100);
    expect(computeMoveAccuracy(60, 20)).toBeLessThan(20);
  });

  it('estimates game rating anchored to player/opponent rating', () => {
    const highAcc = estimateGameRating(92, 1200, 1200);
    const lowAcc = estimateGameRating(50, 1200, 1200);
    expect(highAcc).toBeGreaterThan(1500);
    expect(lowAcc).toBeLessThan(1000);
  });
});

describe('Elo-Reasonable Anti-Frustration Engine', () => {
  const safeFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  const dummyEval: PositionEval = {
    fen: safeFen,
    depth: 18,
    source: 'local-daemon',
    lines: [{ multipv: 1, scoreCp: 20, pv: ['f1b5'], depth: 18 }],
  };

  it('NEVER forgives hanging a piece or missing Mate in 1 even at 100 Elo', () => {
    const resHanging = applyEloReasonableAdjustment({
      classic: 'blunder',
      settings: { mode: 'elo-manual', manualElo: 100 },
      effectiveElo: 100,
      mover: 'w',
      fenBefore: safeFen,
      fenAfter: safeFen,
      evalBefore: dummyEval,
      evalAfter: dummyEval,
      epLoss: 0.35,
      winPctAfter: 20,
      motifs: [{ motif: 'hanging_piece', piece: 'knight', square: 'f3', isFundamental: true }],
    });
    expect(resHanging.wasForgiven).toBe(false);
    expect(resHanging.classification).toBe('blunder');

    const resM1 = applyEloReasonableAdjustment({
      classic: 'miss',
      settings: { mode: 'elo-manual', manualElo: 100 },
      effectiveElo: 100,
      mover: 'w',
      fenBefore: safeFen,
      fenAfter: safeFen,
      evalBefore: dummyEval,
      evalAfter: dummyEval,
      epLoss: 0.4,
      winPctAfter: 55,
      motifs: [{ motif: 'missed_mate_in_1', mateIn: 1, isFundamental: true }],
    });
    expect(resM1.wasForgiven).toBe(false);
    expect(resM1.classification).toBe('miss');
  });

  it('forgives missing a hidden Mate in 5 at 400 Elo when the played move is safe', () => {
    const resM5 = applyEloReasonableAdjustment({
      classic: 'miss',
      settings: { mode: 'elo-manual', manualElo: 400 },
      effectiveElo: 400,
      mover: 'w',
      fenBefore: safeFen,
      fenAfter: safeFen,
      evalBefore: dummyEval,
      evalAfter: dummyEval,
      epLoss: 0.45,
      winPctAfter: 55,
      motifs: [{ motif: 'missed_mate_in_n', mateIn: 5, isFundamental: false }],
    });
    expect(resM5.wasForgiven).toBe(true);
    expect(resM5.classification).toBe('solid_missed_line');
  });

  it('converges to Classic strict mode at 1800+ Elo', () => {
    const res1900 = applyEloReasonableAdjustment({
      classic: 'miss',
      settings: { mode: 'elo-manual', manualElo: 1900 },
      effectiveElo: 1900,
      mover: 'w',
      fenBefore: safeFen,
      fenAfter: safeFen,
      evalBefore: dummyEval,
      evalAfter: dummyEval,
      epLoss: 0.45,
      winPctAfter: 55,
      motifs: [{ motif: 'missed_mate_in_n', mateIn: 5, isFundamental: false }],
    });
    expect(res1900.wasForgiven).toBe(false);
    expect(res1900.classification).toBe('miss');
  });
});

describe('Full Review Pipeline + Instant Re-grading', () => {
  const sampleGame: LichessGame = {
    id: 'testgame',
    url: 'https://lichess.org/testgame',
    status: 'mate',
    createdAt: Date.now(),
    winner: 'white',
    white: { name: 'Learner', rating: 550 },
    black: { name: 'Opponent', rating: 580 },
    moves: 'e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#',
    opening: { eco: 'C23', name: "Bishop's Opening", ply: 3 },
  };

  const mockEvaluator: PositionEvaluator = {
    async evaluatePositions(fens) {
      return fens.map((fen, idx) => {
        // Simulate a missed mate-in-5 on ply 3 (Bc4) vs normal evals
        if (idx === 2) {
          return {
            fen,
            depth: 18,
            source: 'local-daemon',
            lines: [
              { multipv: 1, mate: 5, pv: ['d1h5'], depth: 18 },
              { multipv: 2, scoreCp: 40, pv: ['f1c4'], depth: 18 },
            ],
          };
        }
        return {
          fen,
          depth: 18,
          source: 'local-daemon',
          lines: [{ multipv: 1, scoreCp: 35, pv: ['e2e4'], depth: 18 }],
        };
      });
    },
  };

  it('analyzes a finished game and re-grades instantly between Classic and Reasonable-for-Elo', async () => {
    const classicReport = await analyzeGame(sampleGame, mockEvaluator, {
      mode: 'classic',
      useCloudEval: false,
    });
    expect(classicReport.moves).toHaveLength(7);
    expect(classicReport.moves[6].coachHeadline).toContain('Checkmate');

    // Toggle to Reasonable for Elo (Auto-Adapt = 550 Elo) without re-running engine
    const eloReport = regradeReport(classicReport, { mode: 'elo-auto' });
    expect(eloReport.effectiveEloWhite).toBe(550);
    expect(eloReport.settingsUsed.mode).toBe('elo-auto');
  });
});

describe('Clock-Aware Coach & Bullet/Time-Management Analysis', () => {
  it('gives situational time advice: silent on normal 5s moves, advises on 45s routine excellent, never condemns best/brilliant/mate thinks', () => {
    const clockConfig = { initial: 300, increment: 0 };
    // Ply 1: White starts at 300s, ends at 295s (5s spent) on a routine excellent move -> NO time spam!
    const fastBase = computeMoveClockBase({
      ply: 1,
      speed: 'blitz',
      clockConfig,
      clocksCentis: [29500],
    });
    const fastTagged = tagMoveTimeUsage(fastBase, 'excellent', 'blitz', { initialClockSec: 300 });
    expect(fastTagged.usageTag).toBeUndefined();

    // Standout Brilliant find played fast -> DOES get fast_precision praise
    const fastBrilliant = tagMoveTimeUsage(fastBase, 'brilliant', 'blitz', { initialClockSec: 300 });
    expect(fastBrilliant.usageTag).toBe('fast_precision');

    // Ply 3: White had 295s, spends 45s -> 250s left on a routine excellent move -> situational overthought tip
    const slowBase = computeMoveClockBase({
      ply: 3,
      speed: 'blitz',
      clockConfig,
      clocksCentis: [29500, 29400, 25000],
    });
    const slowTagged = tagMoveTimeUsage(slowBase, 'excellent', 'blitz', { initialClockSec: 300 });
    expect(slowTagged.usageTag).toBe('overthought');

    // Same 45s think for a BEST move, BRILLIANT move, or FORCED MATE -> NEVER condemned!
    expect(tagMoveTimeUsage(slowBase, 'best', 'blitz', { initialClockSec: 300 }).usageTag).toBeUndefined();
    expect(tagMoveTimeUsage(slowBase, 'brilliant', 'blitz', { initialClockSec: 300 }).usageTag).toBeUndefined();
    expect(
      tagMoveTimeUsage(slowBase, 'excellent', 'blitz', { initialClockSec: 300, isMateOrForcedMate: true }).usageTag
    ).toBeUndefined();

    const slowCoach = generateCoachNote({
      san: 'Nf3',
      bestMoveSan: 'd4',
      classificationClassic: 'excellent',
      classificationEffective: 'excellent',
      wasForgivenByElo: false,
      motifs: [],
      clockInfo: slowTagged,
      speed: 'blitz',
      mode: 'classic',
      effectiveElo: 1200,
    });
    expect(slowCoach.headline).toContain('Slow');
    expect(slowCoach.explanation).toContain('45s');
    expect(slowCoach.explanation).toContain('~5 seconds');
  });

  it('flags rushed blunders when plenty of time remains and adapts to bullet scramble', () => {
    const clockConfig = { initial: 600, increment: 0 };
    const rushedBase = computeMoveClockBase({
      ply: 3,
      speed: 'rapid',
      clockConfig,
      clocksCentis: [59500, 59000, 59300], // 2s spent with 9m53s left
    });
    const rushedTagged = tagMoveTimeUsage(rushedBase, 'blunder', 'rapid');
    expect(rushedTagged.usageTag).toBe('rushed_error');

    const bulletBase = computeMoveClockBase({
      ply: 3,
      speed: 'bullet',
      clockConfig: { initial: 60, increment: 0 },
      clocksCentis: [1200, 1100, 600], // 6s left -> scramble
    });
    expect(bulletBase.pressure).toBe('scramble');
    expect(bulletBase.isFastTimeControl).toBe(true);
  });
});

describe('Lichess URL & Game ID Parser', () => {
  it('extracts 8-char game IDs from all Lichess URL formats', () => {
    expect(extractLichessGameId('https://lichess.org/game/uCdR5fh53LK9')).toBe('uCdR5fh5');
    expect(extractLichessGameId('https://lichess.org/uCdR5fh53LK9/black#42')).toBe('uCdR5fh5');
    expect(extractLichessGameId('https://lichess.org/game/export/uCdR5fh5')).toBe('uCdR5fh5');
    expect(extractLichessGameId('uCdR5fh53LK9')).toBe('uCdR5fh5');
    expect(extractLichessGameId('https://lichess.org/@/brizzad/all')).toBeNull();
  });
});

describe('Interactive Multi-Move Line Explainer', () => {
  it('explains a multi-move tactical sequence step-by-step with material tracking', () => {
    const startFen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const explained = explainMoveSequence(startFen, ['h5f7'], 'w', 'best');
    expect(explained.steps).toHaveLength(1);
    expect(explained.steps[0].san).toBe('Qxf7#');
    expect(explained.steps[0].explanation).toContain('checkmate');
    expect(explained.summary).toContain('checkmate');
  });

  it('tracks multi-move replies and arrows cleanly', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const explained = explainMoveSequence(startFen, ['e2e4', 'e7e5', 'g1f3'], 'w', 'best');
    expect(explained.steps).toHaveLength(3);
    expect(explained.steps[0].san).toBe('e4');
    expect(explained.steps[1].san).toBe('e5');
    expect(explained.steps[2].san).toBe('Nf3');
    expect(explained.steps[0].arrows.length).toBeGreaterThan(0);
  });
});

describe('Personalized Player Skill Profiler & Improvement Coach', () => {
  it('detects improvement on a historical weakness and praises it in the wrap-up', async () => {
    const baseGame: LichessGame = {
      id: 'g_good01',
      url: 'https://lichess.org/g_good01',
      status: 'mate',
      createdAt: Date.now(),
      winner: 'white',
      white: { name: 'brizzad', rating: 1030 },
      black: { name: 'cashmob', rating: 1040 },
      moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d4 exd4 Nc3 O-O',
    };
    const mockEval: PositionEvaluator = {
      async evaluatePositions(fens) {
        return fens.map((fen) => ({
          fen,
          depth: 14,
          source: 'wasm',
          lines: [{ multipv: 1, scoreCp: 30, pv: ['e2e4'], depth: 14 }],
        }));
      },
    };
    const report = await analyzeGame(baseGame, mockEval, { useCloudEval: false });
    const snap = computeGameSkillSnapshot(report, 'brizzad')!;
    expect(snap).not.toBeNull();
    expect(snap.scores.opening_development).toBeGreaterThanOrEqual(80);

    // Seed historical profile where opening_development was a weakness (avg ~45)
    let profile = updatePlayerProfile(null, 'brizzad', {
      ...snap,
      gameId: 'old_1',
      playedAt: Date.now() - 200000,
      scores: { ...snap.scores, opening_development: 45 },
    });
    profile = updatePlayerProfile(profile, 'brizzad', {
      ...snap,
      gameId: 'old_2',
      playedAt: Date.now() - 100000,
      scores: { ...snap.scores, opening_development: 50 },
    });
    profile = updatePlayerProfile(profile, 'brizzad', snap);

    const wrapUp = generatePersonalizedWrapUp(report, profile, 'brizzad');
    expect(wrapUp.improvedSkill).toBe('opening_development');
    expect(wrapUp.message).toContain('developed your pieces early');
    expect(wrapUp.message).toContain('weakness of yours');
  });

  it('keeps Bullet completely isolated so bullet blunders do not skew Rapid/Overall strengths', () => {
    let profile = updatePlayerProfile(null, 'brizzad', {
      gameId: 'rapid_1',
      playedAt: 1000,
      color: 'w',
      speed: 'rapid',
      modeBucket: 'rapid',
      accuracy: 88,
      result: 'win',
      scores: {
        opening_development: 85,
        piece_safety: 92,
        tactical_vision: 84,
        middlegame_play: 86,
        endgame_technique: 82,
        time_management: 88,
      },
    });
    // Add 3 chaotic Bullet games with terrible piece_safety (20/100)
    for (let i = 1; i <= 3; i++) {
      profile = updatePlayerProfile(profile, 'brizzad', {
        gameId: `bullet_${i}`,
        playedAt: 1000 + i * 100,
        color: 'w',
        speed: 'bullet',
        modeBucket: 'bullet',
        accuracy: 45,
        result: 'loss',
        scores: {
          opening_development: 50,
          piece_safety: 20,
          tactical_vision: 40,
          middlegame_play: 45,
          endgame_technique: 40,
          time_management: 60,
        },
      });
    }
    // Overall (Non-Bullet) & Rapid piece_safety MUST remain 92 — unaffected by Bullet!
    expect(profile.byMode.overall_non_bullet.skills.piece_safety.recentAvg).toBe(92);
    expect(profile.byMode.rapid.skills.piece_safety.recentAvg).toBe(92);
    expect(profile.byMode.bullet.skills.piece_safety.recentAvg).toBe(20);
  });

  it('refers to opponent moves by opponent name and never calls the enemy "you"', () => {
    const oppNote = generateCoachNote({
      san: 'Qf3',
      bestMoveSan: 'Nf3',
      classificationClassic: 'blunder',
      classificationEffective: 'blunder',
      wasForgivenByElo: false,
      motifs: [{ motif: 'hanging_piece', piece: 'queen', square: 'f3', isFundamental: true }],
      mode: 'classic',
      effectiveElo: 1200,
      isUserMove: false,
      moverName: 'cashmob',
      opponentName: 'brizzad',
    });
    expect(oppNote.explanation).not.toMatch(/\byour\b/i);
    expect(oppNote.explanation).toContain('their queen on f3');
  });

  it('detects clock as a weapon and credits forcing isolated/doubled pawns', () => {
    // Clock as weapon: White has 75s left vs Black 12s left in blitz, White plays a solid move in 1.8s
    const weaponBase = computeMoveClockBase({
      ply: 3,
      speed: 'blitz',
      clockConfig: { initial: 180, increment: 0 },
      clocksCentis: [7680, 1200, 7500],
    });
    const weaponTagged = tagMoveTimeUsage(weaponBase, 'good', 'blitz');
    expect(weaponTagged.usageTag).toBe('clock_as_weapon');

    const weaponCoach = generateCoachNote({
      san: 'Rad1',
      bestMoveSan: 'Rfe1',
      classificationClassic: 'good',
      classificationEffective: 'good',
      wasForgivenByElo: false,
      motifs: [],
      clockInfo: weaponTagged,
      speed: 'blitz',
      mode: 'classic',
      effectiveElo: 1300,
      isUserMove: true,
      moverName: 'brizzad',
      opponentName: 'cashmob',
    });
    expect(weaponCoach.explanation).toContain('uses the clock as a weapon');

    // Forcing isolated pawn (White captures Black's b-pawn, leaving Black's a-pawn isolated)
    const fenBefore = '4k3/p4ppp/1p6/2P5/8/8/PP3PPP/4K3 w - - 0 1';
    const fenAfter = '4k3/p4ppp/1P6/8/8/8/PP3PPP/4K3 b - - 0 1';
    const dummyEval: PositionEval = {
      fen: fenBefore,
      depth: 14,
      source: 'wasm',
      lines: [{ multipv: 1, scoreCp: 100, pv: ['c5b6'], depth: 14 }],
    };
    const motifs = detectMotifs({
      fenBefore,
      fenAfter,
      mover: 'w',
      playedUci: 'c5b6',
      bestUci: 'c5b6',
      evalBefore: dummyEval,
      evalAfter: { ...dummyEval, fen: fenAfter },
    });
    expect(motifs.some((m) => m.motif === 'isolated_pawn_forced')).toBe(true);
  });

  it('detects classic positional motifs: fianchetto, doubled rooks, blockade, luft, and opposition', () => {
    const mkEval = (fen: string): PositionEval => ({
      fen,
      depth: 14,
      source: 'wasm',
      lines: [{ multipv: 1, scoreCp: 40, pv: ['f1g2'], depth: 14 }],
    });

    // Fianchetto Bg2
    const fBefore = 'rnbqkbnr/pppppppp/8/8/8/6P1/PPPPPP1P/RNBQKBNR w KQkq - 0 1';
    const fAfter = 'rnbqkbnr/pppppppp/8/8/8/6P1/PPPPPPBP/RNBQK1NR b KQkq - 1 1';
    const fMotifs = detectMotifs({
      fenBefore: fBefore,
      fenAfter: fAfter,
      mover: 'w',
      playedUci: 'f1g2',
      bestUci: 'f1g2',
      evalBefore: mkEval(fBefore),
      evalAfter: mkEval(fAfter),
    });
    expect(fMotifs.some((m) => m.motif === 'fianchetto')).toBe(true);

    // Blockade an isolated/passed enemy pawn on d5 by playing Nd4
    const bBefore = '4k3/8/8/3p4/8/5N2/8/4K3 w - - 0 1';
    const bAfter = '4k3/8/8/3p4/3N4/8/8/4K3 b - - 1 1';
    const bMotifs = detectMotifs({
      fenBefore: bBefore,
      fenAfter: bAfter,
      mover: 'w',
      playedUci: 'f3d4',
      bestUci: 'f3d4',
      evalBefore: mkEval(bBefore),
      evalAfter: mkEval(bAfter),
    });
    expect(bMotifs.some((m) => m.motif === 'blockade_passed_pawn')).toBe(true);

    // King opposition in endgame (Ke4 facing Ke6)
    const oBefore = '8/8/4k3/8/8/4K3/8/8 w - - 0 1';
    const oAfter = '8/8/4k3/8/4K3/8/8/8 b - - 1 1';
    const oMotifs = detectMotifs({
      fenBefore: oBefore,
      fenAfter: oAfter,
      mover: 'w',
      playedUci: 'e3e4',
      bestUci: 'e3e4',
      evalBefore: mkEval(oBefore),
      evalAfter: mkEval(oAfter),
    });
    expect(oMotifs.some((m) => m.motif === 'king_opposition')).toBe(true);
  });

  it('never condemns beneficial doubled/isolated pawns (king pawn wall, passed pawn, or favorable eval)', () => {
    // 1. Endgame: White captures on f6 leaving Black with an isolated g-pawn right in front of Black's king on g7,
    //    AND Black is actually winning (-200 cp from White's perspective). Must NOT tag isolated_pawn_forced!
    const wallBefore = '8/5pk1/5pP1/8/8/8/6K1/8 w - - 0 1';
    const wallAfter = '8/5pk1/5P2/8/8/8/6K1/8 b - - 0 1';
    const blackBetterEval: PositionEval = {
      fen: wallBefore,
      depth: 14,
      source: 'wasm',
      lines: [{ multipv: 1, scoreCp: -200, pv: ['g6f7'], depth: 14 }],
    };
    const wallMotifs = detectMotifs({
      fenBefore: wallBefore,
      fenAfter: wallAfter,
      mover: 'w',
      playedUci: 'g6f6',
      bestUci: 'g6f6',
      evalBefore: blackBetterEval,
      evalAfter: { ...blackBetterEval, fen: wallAfter },
    });
    expect(wallMotifs.some((m) => m.motif === 'isolated_pawn_forced')).toBe(false);
    expect(wallMotifs.some((m) => m.motif === 'doubled_pawns_forced')).toBe(false);

    // 2. Player recaptures to create doubled pawns that form a protective pawn wall around their castled king
    //    in a middlegame (a bare pawn ending has no attack to shield against, so it never gets this label).
    //    Black's bishop just took on f3; White recaptures gxf3, doubling the f-pawns next to Kg1.
    const selfBefore = 'r2qk2r/8/8/8/8/5b2/5PPP/R2Q1RK1 w kq - 0 1';
    const selfAfter = 'r2qk2r/8/8/8/8/5P2/5P1P/R2Q1RK1 b kq - 0 1';
    const equalEval: PositionEval = {
      fen: selfBefore,
      depth: 14,
      source: 'wasm',
      lines: [{ multipv: 1, scoreCp: 30, pv: ['g2f3'], depth: 14 }],
    };
    const selfMotifs = detectMotifs({
      fenBefore: selfBefore,
      fenAfter: selfAfter,
      mover: 'w',
      playedUci: 'g2f3',
      bestUci: 'g2f3',
      evalBefore: equalEval,
      evalAfter: { ...equalEval, fen: selfAfter },
    });
    expect(selfMotifs.some((m) => m.motif === 'defensive_pawn_wall')).toBe(true);

    const coachNote = generateCoachNote({
      san: 'gxf3',
      bestMoveSan: 'gxf3',
      classificationClassic: 'best',
      classificationEffective: 'best',
      wasForgivenByElo: false,
      motifs: selfMotifs,
      mode: 'classic',
      effectiveElo: 1400,
      isUserMove: true,
      moverName: 'brizzad',
      opponentName: 'cashmob',
    });
    expect(coachNote.headline).toContain('Protective Pawn Wall');
    expect(coachNote.explanation).toContain('defensive strength, not a weakness');

    // 3. Multi-move line explainer also notes the protective pawn wall when explaining gxf3
    const explained = explainMoveSequence(selfBefore, ['g2f3'], 'w', 'best', 2);
    expect(explained.steps[0].explanation).toContain('pawn wall shielding the king');
  });

  it('prevents false negatives on winning moves, brilliant thinks, equal trades, and losing-side positional praise', () => {
    // 1. Clean winning conversion (+10 -> +7, winPctAfter >= 92%) is never called a mistake or blunder
    const convFen = '4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1';
    const convEvalBefore: PositionEval = {
      fen: convFen,
      depth: 14,
      source: 'wasm',
      lines: [{ multipv: 1, scoreCp: 1000, pv: ['e2e6'], depth: 14 }],
    };
    const convEvalAfter: PositionEval = {
      fen: '4k3/8/8/8/8/4Q3/8/4K3 b - - 1 1',
      depth: 14,
      source: 'wasm',
      lines: [{ multipv: 1, scoreCp: 680, pv: ['e8d8'], depth: 14 }],
    };
    const conv = classifyMove({
      ply: 30,
      fenBefore: convFen,
      fenAfter: convEvalAfter.fen,
      mover: 'w',
      playedUci: 'e2e3',
      bestUci: 'e2e6',
      evalBefore: convEvalBefore,
      evalAfter: convEvalAfter,
      winPctBefore: 98.5,
      winPctAfter: 92.5,
      epLoss: 0.06,
      motifs: [],
      settings: { mode: 'classic', manualElo: 1200, depth: 14, useCloudEval: false },
      effectiveElo: 1200,
    });
    expect(conv.classificationClassic).toBe('good');

    // 2. Brilliant / Great moves are NEVER criticized as "overthought" even after a deep think
    const deepThink = computeMoveClockBase({
      ply: 30,
      speed: 'blitz',
      clockConfig: { initial: 300, increment: 3 },
      clocksCentis: Array.from({ length: 30 }, (_, i) => (i === 29 ? 17400 : 23400)),
    });
    expect(tagMoveTimeUsage(deepThink, 'brilliant', 'blitz', 300).usageTag).not.toBe('overthought');
    expect(tagMoveTimeUsage(deepThink, 'great', 'blitz', 300).usageTag).not.toBe('overthought');

    // 3. Routine equal piece trade (Bxd5 capturing Black's bishop on a defended square) is NOT a sacrifice
    const tradeBefore = '4k3/8/4p3/3b4/8/1B6/8/4K3 w - - 0 1';
    const tradeAfter = '4k3/8/4p3/3B4/8/8/8/4K3 b - - 0 1';
    const tradeEval: PositionEval = {
      fen: tradeBefore,
      depth: 14,
      source: 'wasm',
      lines: [{ multipv: 1, scoreCp: 0, pv: ['b3d5'], depth: 14 }],
    };
    const tradeMotifs = detectMotifs({
      fenBefore: tradeBefore,
      fenAfter: tradeAfter,
      mover: 'w',
      playedUci: 'b3d5',
      bestUci: 'b3d5',
      evalBefore: tradeEval,
      evalAfter: { ...tradeEval, fen: tradeAfter },
    });
    expect(tradeMotifs.some((m) => m.motif === 'sacrifice')).toBe(false);

    // 4. Offensive positional praise (e.g. Fianchetto) is suppressed when clearly losing (<30% win chance)
    const losingEval: PositionEval = {
      fen: 'rnbqkbnr/pppppppp/8/8/8/6P1/PPPPPP1P/RNBQKBNR w KQkq - 0 1',
      depth: 14,
      source: 'wasm',
      lines: [{ multipv: 1, scoreCp: -500, pv: ['f1g2'], depth: 14 }],
    };
    const losingMotifs = detectMotifs({
      fenBefore: losingEval.fen,
      fenAfter: 'rnbqkbnr/pppppppp/8/8/8/6P1/PPPPPPBP/RNBQK1NR b KQkq - 1 1',
      mover: 'w',
      playedUci: 'f1g2',
      bestUci: 'f1g2',
      evalBefore: losingEval,
      evalAfter: { ...losingEval, fen: 'rnbqkbnr/pppppppp/8/8/8/6P1/PPPPPPBP/RNBQK1NR b KQkq - 1 1' },
    });
    expect(losingMotifs.some((m) => m.motif === 'fianchetto')).toBe(false);

    // 5. Defended piece attacked by an equal/higher enemy piece (e.g. 1.e4 d5 2.exd5 Qxd5 3.Nf3)
    //    is NOT hanging and NOT a sacrifice!
    const nf3Before = 'rnb1kbnr/ppp1pppp/8/3q4/8/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3';
    const nf3After = 'rnb1kbnr/ppp1pppp/8/3q4/8/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 3';
    const nf3Eval: PositionEval = {
      fen: nf3Before,
      depth: 14,
      source: 'wasm',
      lines: [{ multipv: 1, scoreCp: 20, pv: ['g1f3'], depth: 14 }],
    };
    const nf3Motifs = detectMotifs({
      fenBefore: nf3Before,
      fenAfter: nf3After,
      mover: 'w',
      playedUci: 'g1f3',
      bestUci: 'g1f3',
      evalBefore: nf3Eval,
      evalAfter: { ...nf3Eval, fen: nf3After },
    });
    expect(nf3Motifs.some((m) => m.motif === 'sacrifice')).toBe(false);
    expect(nf3Motifs.some((m) => m.motif === 'hanging_piece')).toBe(false);
  });

  it('detects Lichess 0.00s premoves, praises safe premoves with tons of time, and only warns on premove errors', () => {
    // Ply 1 (move 1) is never treated as a premove even at 0s spent
    const ply1 = computeMoveClockBase({
      ply: 1,
      speed: 'rapid',
      clockConfig: { initial: 600, increment: 0 },
      clocksCentis: [60000],
    });
    expect(ply1.isPremove).toBe(false);

    // Ply 3 with exact 0 centiseconds spent (600.00s -> 600.00s) is detected as a premove!
    const safePremoveBase = computeMoveClockBase({
      ply: 3,
      speed: 'rapid',
      clockConfig: { initial: 600, increment: 0 },
      clocksCentis: [60000, 59800, 60000],
    });
    expect(safePremoveBase.isPremove).toBe(true);
    expect(safePremoveBase.timeSpentSec).toBe(0);

    // Safe opening/endgame premove with 10:00 left -> NEVER punished and doesn't spam text
    const safeGood = tagMoveTimeUsage(safePremoveBase, 'good', 'rapid', 600);
    expect(safeGood.usageTag).toBeUndefined();
    const safeBook = tagMoveTimeUsage(safePremoveBase, 'book', 'rapid', 600);
    expect(safeBook.usageTag).toBeUndefined();
    // Minor inaccuracy premove -> NOT punished as premove_error
    const minorInacc = tagMoveTimeUsage(safePremoveBase, 'inaccuracy', 'rapid', 600);
    expect(minorInacc.usageTag).not.toBe('premove_error');

    // Safe premove under low time -> praised as smart_premove!
    const lowTimePremoveBase = computeMoveClockBase({
      ply: 3,
      speed: 'bullet',
      clockConfig: { initial: 60, increment: 0 },
      clocksCentis: [1200, 1100, 1200],
    });
    const lowTimePremove = tagMoveTimeUsage(lowTimePremoveBase, 'best', 'bullet', 60);
    expect(lowTimePremove.usageTag).toBe('smart_premove');

    const safeNote = generateCoachNote({
      san: 'Bg2',
      bestMoveSan: 'Bg2',
      classificationClassic: 'best',
      classificationEffective: 'best',
      wasForgivenByElo: false,
      motifs: [],
      clockInfo: lowTimePremove,
      speed: 'bullet',
      mode: 'classic',
      effectiveElo: 1400,
      isUserMove: true,
      moverName: 'brizzad',
      opponentName: 'cashmob',
    });
    expect(safeNote.explanation).toContain('Clean premove');

    // Costly premove blunder with plenty of clock left -> premove_error with constructive advice
    const blunderPremove = tagMoveTimeUsage(safePremoveBase, 'blunder', 'rapid', 600);
    expect(blunderPremove.usageTag).toBe('premove_error');
    const blunderNote = generateCoachNote({
      san: 'Nxe5',
      bestMoveSan: 'd3',
      classificationClassic: 'blunder',
      classificationEffective: 'blunder',
      wasForgivenByElo: false,
      motifs: [],
      clockInfo: blunderPremove,
      speed: 'rapid',
      mode: 'classic',
      effectiveElo: 1400,
      isUserMove: true,
      moverName: 'brizzad',
      opponentName: 'cashmob',
    });
    expect(blunderNote.explanation).toContain('Premove warning');
    expect(blunderNote.explanation).toContain('safe opening setups');

    // Premove blunder while flagging (<3s left in bullet) -> practical flagging advice, not scolding
    const flaggingBase = computeMoveClockBase({
      ply: 3,
      speed: 'bullet',
      clockConfig: { initial: 60, increment: 0 },
      clocksCentis: [200, 150, 200],
    });
    const flaggingErr = tagMoveTimeUsage(flaggingBase, 'blunder', 'bullet', 60);
    expect(flaggingErr.usageTag).toBe('premove_error');
    const flaggingNote = generateCoachNote({
      san: 'Kf6',
      bestMoveSan: 'Ke7',
      classificationClassic: 'blunder',
      classificationEffective: 'blunder',
      wasForgivenByElo: false,
      motifs: [],
      clockInfo: flaggingErr,
      speed: 'bullet',
      mode: 'classic',
      effectiveElo: 1100,
      isUserMove: true,
      moverName: 'brizzad',
      opponentName: 'cashmob',
    });
    expect(flaggingNote.explanation).toContain('when flagging');
  });

  it('computes captured piece icons, game storyline, opening deviation, turning point, and annotated PGN export', async () => {
    // Captured pieces: White is up a queen and pawn (Black missing Q and 1 P)
    const cap = getCapturedPieces('rnb1kbnr/ppp1pppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(cap.byWhite).toEqual(['♛', '♟']);
    expect(cap.byBlack).toEqual([]);

    // Full game story + opening deviation + PGN export
    const game: LichessGame = {
      id: 'story123',
      url: 'https://lichess.org/story123',
      status: 'resign',
      createdAt: Date.now(),
      speed: 'blitz',
      winner: 'white',
      white: { name: 'brizzad', rating: 1400 },
      black: { name: 'cashmob', rating: 1400 },
      opening: { eco: 'C20', name: "King's Pawn Game", ply: 2 },
      moves: 'e4 e5 Qh5 Nc6 Bc4 Nf6 Qxf7#',
    };
    const mockEval: PositionEvaluator = {
      async evaluatePositions(fens) {
        return fens.map((fen, idx) => ({
          fen,
          depth: 14,
          source: 'wasm',
          lines: [
            {
              multipv: 1,
              // Simulate Black getting a big edge then White swinging back to win
              scoreCp: idx === 2 ? -400 : idx >= 5 ? 900 : 20,
              pv: [],
              depth: 14,
            },
          ],
        }));
      },
    };
    const report = await analyzeGame(game, mockEval, {
      mode: 'classic',
      useCloudEval: false,
      username: 'brizzad',
    });

    const story = analyzeGameStory(report);
    expect(story.openingDeviation).not.toBeNull();
    expect(story.openingDeviation?.san).toBe('Qh5');
    expect(story.openingDeviation?.moverName).toBe('brizzad');
    expect(story.arc).toBe('epic_comeback');
    expect(story.turningPoint).not.toBeNull();

    const pgn = exportAnnotatedPgn(report);
    expect(pgn).toContain('[White "brizzad"]');
    expect(pgn).toContain('[Opening "King\'s Pawn Game"]');
    expect(pgn).toContain('Qxf7#');
    expect(pgn).toContain('1-0');

    // Square control heatmap (En Croissant-style)
    const heat = computeSquareControlHeatmap('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    const d5Cell = heat.find((c) => c.square === 'd5');
    expect(d5Cell).toBeDefined();
    expect(d5Cell!.whiteAttacks).toBeGreaterThanOrEqual(1);

    // 360° Decode (DecodeChess-style)
    const dec = decodePosition360(report.moves[0]);
    expect(dec.turnLabel).toBe('Black to move');
    expect(dec.pieceActivity).toContain('Legal moves available');

    // Whole-history Opening Win-Rate Breakdown (Audit Chess / Chess X-Ray-style)
    const openingStats = computeOpeningWinRates(
      [
        game,
        { ...game, id: 'story124', winner: 'black' },
        { ...game, id: 'story125', winner: 'white' },
      ],
      'brizzad'
    );
    expect(openingStats.length).toBe(1);
    expect(openingStats[0].openingName).toBe("King's Pawn Game");
    expect(openingStats[0].wins).toBe(2);
    expect(openingStats[0].losses).toBe(1);
    expect(openingStats[0].winPct).toBe(67);

    // Chess.com-style concrete board action descriptions on routine moves
    const devNote = generateCoachNote({
      san: 'Nf3',
      bestMoveSan: 'Nf3',
      classificationClassic: 'best',
      classificationEffective: 'best',
      wasForgivenByElo: false,
      motifs: [],
      mode: 'classic',
      effectiveElo: 1400,
      isUserMove: true,
      moverName: 'brizzad',
      opponentName: 'cashmob',
      fenBefore: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
      fenAfter: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
      uci: 'g1f3',
    });
    expect(devNote.explanation).toContain('Nf3 is the best move.');
    expect(devNote.explanation).toContain('develops the knight to f3');

    const blunderThreatNote = generateCoachNote({
      san: 'Ke2',
      bestMoveSan: 'Nc3',
      classificationClassic: 'blunder',
      classificationEffective: 'blunder',
      wasForgivenByElo: false,
      motifs: [],
      mode: 'classic',
      effectiveElo: 1400,
      isUserMove: true,
      moverName: 'brizzad',
      opponentName: 'cashmob',
      refutationLineSan: ['Qxe4+'],
    });
    expect(blunderThreatNote.explanation).toContain('Ke2 is a blunder.');
    expect(blunderThreatNote.explanation).toContain('Qxe4+');

    // Simple explanation style: short beginner-friendly lines for routine moves, full explanations for Brilliant
    const simpleExc = generateCoachNote({
      san: 'Bc4',
      bestMoveSan: 'd4',
      classificationClassic: 'excellent',
      classificationEffective: 'excellent',
      wasForgivenByElo: false,
      motifs: [{ motif: 'centralized_piece', square: 'c4', isFundamental: false }],
      mode: 'classic',
      effectiveElo: 900,
      isUserMove: true,
      explanationStyle: 'simple',
    });
    expect(simpleExc.explanation).toBe('Well done! Bc4 is an excellent move.');

    const simpleBrill = generateCoachNote({
      san: 'Bxh7+',
      bestMoveSan: 'Bxh7+',
      classificationClassic: 'brilliant',
      classificationEffective: 'brilliant',
      wasForgivenByElo: false,
      motifs: [{ motif: 'sacrifice', piece: 'bishop', square: 'h7', isFundamental: false }],
      mode: 'classic',
      effectiveElo: 900,
      isUserMove: true,
      explanationStyle: 'simple',
    });
    expect(simpleBrill.explanation).toContain('brilliant move!!');
    expect(simpleBrill.explanation).toContain('give up the bishop');
  });
});

describe('Security, UCI Parsing & Input Sanitization', () => {
  it('validates safe FENs and rejects UCI command injection payloads', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(sanitizeFenForUci(`  ${startFen}  `)).toBe(startFen);

    expect(() => sanitizeFenForUci(`${startFen}\nquit`)).toThrow(/Invalid or unsafe FEN/);
    expect(() => sanitizeFenForUci(`${startFen}\rsetoption name Threads value 99`)).toThrow(
      /Invalid or unsafe FEN/
    );
    expect(() => sanitizeFenForUci('not-a-fen')).toThrow(/Invalid or unsafe FEN/);
  });

  it('normalizes UCI info scores to White perspective for both White and Black turns', () => {
    const whiteTurnFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1';
    const blackTurnFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

    const wLine = parseUciInfoLine('info depth 16 multipv 1 score cp 125 pv e2e4 e7e5', whiteTurnFen);
    expect(wLine).toEqual({ multipv: 1, depth: 16, scoreCp: 125, mate: undefined, pv: ['e2e4', 'e7e5'] });

    const bLine = parseUciInfoLine('info depth 16 multipv 2 score cp 80 pv e7e5 g1f3', blackTurnFen);
    expect(bLine).toEqual({ multipv: 2, depth: 16, scoreCp: -80, mate: undefined, pv: ['e7e5', 'g1f3'] });

    const bMate = parseUciInfoLine('info depth 18 multipv 1 score mate 2 pv d8h4 g2g3', blackTurnFen);
    expect(bMate).toEqual({ multipv: 1, depth: 18, scoreCp: undefined, mate: -2, pv: ['d8h4', 'g2g3'] });
  });

  it('rejects invalid Lichess game IDs before making network requests', async () => {
    await expect(fetchLichessGame('../../admin')).rejects.toThrow(/Invalid Lichess game ID/);
    await expect(fetchLichessGame('https://lichess.org/@/magnus')).rejects.toThrow(/Invalid Lichess game ID/);
  });

  it('escapes quotes and newlines in exported PGN headers', async () => {
    const game: LichessGame = {
      id: 'pgntest1',
      url: 'https://lichess.org/pgntest1',
      status: 'resign',
      createdAt: Date.now(),
      speed: 'blitz',
      winner: 'white',
      white: { name: 'Player "One"\n[Injected "1"]' },
      black: { name: 'PlayerTwo' },
      opening: { eco: 'C20', name: 'King\'s "Pawn"\r\nGame', ply: 2 },
      moves: 'e4 e5',
    };
    const mockEval: PositionEvaluator = {
      async evaluatePositions(fens) {
        return fens.map((fen) => ({
          fen,
          depth: 10,
          source: 'wasm',
          lines: [{ multipv: 1, scoreCp: 20, pv: [], depth: 10 }],
        }));
      },
    };
    const report = await analyzeGame(game, mockEval, { useCloudEval: false });
    const pgn = exportAnnotatedPgn(report);
    expect(pgn).toContain('[White "Player \\"One\\" [Injected \\"1\\"]"]');
    expect(pgn).toContain('[Opening "King\'s \\"Pawn\\" Game"]');
    expect(pgn).not.toContain('\n[Injected');
  });

  it('explains opponent threats from the defender perspective referencing the played mistake', () => {
    // After 1. e4 e5 2. Ke2?, Black punishes with 2... Qh4 / Qxe4+ style check or capture
    const fenAfterMistake = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPPKPPP/RNBQ1BNR b kq - 1 2';
    const threat = explainMoveSequence(
      fenAfterMistake,
      ['d8h4', 'e2e3', 'h4e4'],
      'w',
      'threat',
      6,
      { playedSan: 'Ke2', opponentName: 'cashmob' }
    );

    expect(threat.kind).toBe('threat');
    expect(threat.summary).toContain('After Ke2');
    expect(threat.summary).toContain('cashmob');
    expect(threat.summary).not.toContain('keeps your pieces active');
    expect(threat.steps[0].title).toBe('Opponent Threat: Qh4');
    expect(threat.steps[0].explanation).toContain('After Ke2');
    expect(threat.steps[0].explanation).toContain('cashmob');
  });

  it('generates Chess.com-style coach game summary explaining the win/loss, strengths, and what to work on', async () => {
    const game: LichessGame = {
      id: 'coachsum1',
      url: 'https://lichess.org/coachsum1',
      status: 'mate',
      createdAt: Date.now(),
      speed: 'rapid',
      winner: 'white',
      white: { name: 'brizzad', rating: 1400 },
      black: { name: 'cashmob', rating: 1400 },
      opening: { eco: 'C20', name: "King's Pawn Game", ply: 2 },
      moves: 'e4 e5 Qh5 Nc6 Bc4 Nf6 Qxf7#',
    };
    const mockEval: PositionEvaluator = {
      async evaluatePositions(fens) {
        return fens.map((fen) => ({
          fen,
          depth: 14,
          source: 'wasm',
          lines: [{ multipv: 1, scoreCp: 120, pv: [], depth: 14 }],
        }));
      },
    };
    const report = await analyzeGame(game, mockEval, {
      mode: 'classic',
      useCloudEval: false,
      username: 'brizzad',
    });

    const summary = generateCoachGameReviewSummary(report, null, 'brizzad');
    expect(summary.resultLine).toContain('You wrapped up the game');
    expect(summary.resultLine).toContain('checkmate');
    expect(summary.didWell.length).toBeGreaterThanOrEqual(1);
    expect(summary.workOn.length).toBeGreaterThan(10);
    expect(summary.fullText).toContain(summary.resultLine);
    expect(summary.fullText).toContain(summary.workOn);

    // With a populated PlayerProfile, Coach Summary personalizes using prior games (excluding current game)
    let profile = updatePlayerProfile(null, 'brizzad', {
      gameId: 'hist1',
      playedAt: Date.now() - 20000,
      color: 'w',
      speed: 'rapid',
      modeBucket: 'rapid',
      accuracy: 85,
      result: 'win',
      scores: {
        opening_development: 86,
        piece_safety: 88,
        tactical_vision: 82,
        middlegame_play: 86,
        endgame_technique: 84,
        time_management: 80,
      },
    });
    profile = updatePlayerProfile(profile, 'brizzad', {
      gameId: 'hist2',
      playedAt: Date.now() - 10000,
      color: 'w',
      speed: 'rapid',
      modeBucket: 'rapid',
      accuracy: 88,
      result: 'win',
      scores: {
        opening_development: 84,
        piece_safety: 90,
        tactical_vision: 85,
        middlegame_play: 88,
        endgame_technique: 82,
        time_management: 85,
      },
    });
    const personalized = generateCoachGameReviewSummary(report, profile, 'brizzad');
    expect(personalized.baselineGamesCount).toBe(2);
    expect(personalized.baselineModeLabel).toBe('Rapid');
    expect(personalized.didWell.some((line) => line.includes('real strength'))).toBe(true);
  });
});
