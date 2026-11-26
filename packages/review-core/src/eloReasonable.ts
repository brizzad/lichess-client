import type {
  Color,
  MotifDetails,
  MoveClassification,
  MoveClockInfo,
  PositionEval,
  ReviewSettings,
} from './types.js';
import { materialBalance } from './motifs.js';
import { playOutLine, playOutReply } from './lineFacts.js';

export interface EloTierConfig {
  label: string;
  maxExpectedMateDepth: number; // e.g., 1 at 100-500, 2 at 500-900, 3 at 900-1400, Infinity at 1800+
  maxExpectedTacticPlies: number; // how deep a hidden combo we expect the player to see
  positionalToleranceEp: number; // extra EP loss tolerance for safe positional moves
  convergeToClassic: boolean;
}

/**
 * Elo Tier Thresholds for Tactical Depth:
 * - 100-500 Elo: basic piece safety, free captures, Mate-in-1, simple 1-move forks/pins.
 * - 500-900 Elo: adds Mate-in-2 and 2-move tactical shots; forgives Mate-in-4+ and quiet positional refinements.
 * - 900-1400 Elo: adds Mate-in-3 and standard 2-3 move combinations; forgives obscure 4+ move sacrifices.
 * - 1400+ Elo: gradually converges toward full engine-strict Classic mode.
 */
export function getEloTierConfig(elo: number): EloTierConfig {
  if (elo < 500) {
    return {
      label: 'Beginner (100–500)',
      maxExpectedMateDepth: 1,
      maxExpectedTacticPlies: 2,
      positionalToleranceEp: 0.16,
      convergeToClassic: false,
    };
  }
  if (elo < 900) {
    return {
      label: 'Novice (500–900)',
      maxExpectedMateDepth: 2,
      maxExpectedTacticPlies: 4,
      positionalToleranceEp: 0.12,
      convergeToClassic: false,
    };
  }
  if (elo < 1400) {
    return {
      label: 'Intermediate (900–1400)',
      maxExpectedMateDepth: 3,
      maxExpectedTacticPlies: 6,
      positionalToleranceEp: 0.08,
      convergeToClassic: false,
    };
  }
  if (elo < 1800) {
    return {
      label: 'Club (1400–1800)',
      maxExpectedMateDepth: 4,
      maxExpectedTacticPlies: 8,
      positionalToleranceEp: 0.04,
      convergeToClassic: false,
    };
  }
  return {
    label: 'Advanced (1800+)',
    maxExpectedMateDepth: 99,
    maxExpectedTacticPlies: 99,
    positionalToleranceEp: 0,
    convergeToClassic: true,
  };
}

export interface EloAdjustmentResult {
  classification: MoveClassification;
  wasForgiven: boolean;
  reason?: string;
}

/**
 * The Anti-Frustration Engine ("Reasonable for Elo"):
 *
 * 1. Fundamental mistakes (hanging a piece, missing a free piece, Mate-in-1,
 *    simple forks/pins/skewers) are ALWAYS taught and NEVER forgiven, even at 100 Elo.
 * 2. If the played move is SAFE (doesn't hang material, doesn't walk into immediate mate,
 *    keeps a playable position) and the engine only punished it because of a missed deep
 *    tactical line or quiet positional refinement beyond the player's Elo tier, we soften
 *    the grade to `solid_missed_line` (or `good`) while still showing the bonus tip!
 */
export function applyEloReasonableAdjustment(params: {
  classic: MoveClassification;
  settings: ReviewSettings;
  effectiveElo: number;
  mover: Color;
  fenBefore: string;
  fenAfter: string;
  playedUci?: string;
  evalBefore: PositionEval;
  evalAfter: PositionEval;
  epLoss: number;
  winPctAfter: number;
  motifs: MotifDetails[];
  clockInfo?: MoveClockInfo;
}): EloAdjustmentResult {
  const {
    classic,
    settings,
    effectiveElo,
    mover,
    fenBefore,
    fenAfter,
    playedUci = '',
    evalBefore,
    evalAfter,
    epLoss,
    winPctAfter,
    motifs,
    clockInfo,
  } = params;

  if (settings.mode === 'classic') {
    return { classification: classic, wasForgiven: false };
  }

  // Only soften negative grades (inaccuracy, mistake, miss, blunder)
  const isNegative =
    classic === 'inaccuracy' ||
    classic === 'mistake' ||
    classic === 'miss' ||
    classic === 'blunder';
  if (!isNegative) {
    return { classification: classic, wasForgiven: false };
  }

  const tier = getEloTierConfig(effectiveElo);
  if (tier.convergeToClassic) {
    return { classification: classic, wasForgiven: false };
  }

  // Rule 1: Fundamental chess errors are NEVER forgiven, even at 100 Elo.
  const hasFundamentalMistake = motifs.some(
    (m) =>
      m.isFundamental &&
      (m.motif === 'hanging_piece' ||
        m.motif === 'missed_free_piece' ||
        // Forks, pins and skewers are only reported once the engine line proves they win
        // material, so a verified one is a basic tactic worth teaching at any rating.
        m.motif === 'allowed_fork' ||
        m.motif === 'missed_fork' ||
        m.motif === 'allowed_pin' ||
        m.motif === 'allowed_skewer' ||
        m.motif === 'missed_skewer' ||
        m.motif === 'missed_mate_in_1' ||
        (m.motif === 'mate_in_1' && (m.mateIn ?? 0) < 0))
  );
  if (hasFundamentalMistake) {
    return { classification: classic, wasForgiven: false };
  }

  // Check if player walked into an immediate mate within their tier
  const bestAfter = evalAfter.lines[0];
  const moverMateAfter =
    typeof bestAfter?.mate === 'number'
      ? mover === 'w'
        ? bestAfter.mate
        : -bestAfter.mate
      : undefined;

  if (moverMateAfter && moverMateAfter < 0 && Math.abs(moverMateAfter) <= tier.maxExpectedMateDepth) {
    return { classification: classic, wasForgiven: false };
  }

  // Check if player immediately dropped >= 2 points of material without compensation
  const matBefore = materialBalance(fenBefore, mover);
  const matAfter = materialBalance(fenAfter, mover);
  const droppedMaterialImmediately = matBefore - matAfter >= 2;
  if (droppedMaterialImmediately) {
    return { classification: classic, wasForgiven: false };
  }

  // Rule 1b: Only forgive what is genuinely beyond the player's horizon. If the opponent's
  // best reply wins material within the number of moves this tier is expected to see, the
  // move did NOT keep the pieces safe; if the engine's move wins material that quickly, it
  // was a tactic the player should learn from, not a "deeper engine line".
  const tierPlies = Math.max(2, Math.min(tier.maxExpectedTacticPlies, 8));
  const opp: Color = mover === 'w' ? 'b' : 'w';
  const refutation = playOutReply(fenBefore, playedUci, evalAfter.lines[0]?.pv, opp, tierPlies);
  if (refutation.net >= 2 || refutation.matesOpponent) {
    return { classification: classic, wasForgiven: false };
  }
  const bestLine = playOutLine(fenBefore, evalBefore.lines[0]?.pv, mover, tierPlies);
  // Material the played move itself nets, so "the best move wins a pawn" is judged relative to it.
  const playedNet = -refutation.net;
  // A capture that immediately nets material (e.g. taking a pawn the opponent just hung) is
  // always visible, whatever the rating.
  const bestFirst = bestLine.plies[0];
  const immediateFreeCapture = Boolean(bestFirst?.captured) && bestLine.net - playedNet >= 1 && bestLine.firstGainIndex === 0;
  if (bestLine.net - playedNet >= 2 || bestLine.matesOpponent || immediateFreeCapture) {
    return { classification: classic, wasForgiven: false };
  }

  // Rule 2a: Missed deep mate beyond Elo tier (e.g., missed Mate in 5 at 400 Elo) while played move stays safe/playable
  const missedDeepMate = motifs.find(
    (m) => m.motif === 'missed_mate_in_n' && (m.mateIn ?? 99) > tier.maxExpectedMateDepth
  );
  if (missedDeepMate && winPctAfter >= 42) {
    return {
      classification: 'solid_missed_line',
      wasForgiven: true,
      reason: `Missed a hidden Mate in ${missedDeepMate.mateIn} (above ${effectiveElo} Elo expectation), while your played move kept your pieces safe.`,
    };
  }

  // (Deep missed mates above are the exception.) A blunder-sized swing (>20% win chance) is never "only a deeper line".
  if (epLoss > 0.2) {
    return { classification: classic, wasForgiven: false };
  }

  // Rule 2b: Safe move in Bullet or Time Scramble (e.g., <10s left) or missed deep engine line
  const inClockCrunch =
    clockInfo &&
    (clockInfo.isFastTimeControl ||
      clockInfo.pressure === 'scramble' ||
      clockInfo.pressure === 'flagging');
  const extraClockTolerance = inClockCrunch ? 0.08 : 0;

  const isPositionStillPlayable = winPctAfter >= (inClockCrunch ? 30 : 35);
  if (isPositionStillPlayable && epLoss <= tier.positionalToleranceEp + 0.14 + extraClockTolerance) {
    if (classic === 'inaccuracy' && epLoss <= tier.positionalToleranceEp + extraClockTolerance) {
      return {
        classification: 'good',
        wasForgiven: true,
        reason: inClockCrunch
          ? `Practical move under clock pressure — keeping it safe and fast is smart here.`
          : `A perfectly reasonable move at ${effectiveElo} Elo — only a subtle engine preference.`,
      };
    }
    // Blunders (a >20% swing in win chances) are always shown as blunders: that much is never
    // "only a deeper engine line", whatever the rating.
    if (classic === 'miss' || classic === 'mistake') {
      return {
        classification: 'solid_missed_line',
        wasForgiven: true,
        reason: inClockCrunch
          ? `Practical safe move under clock pressure — don't worry about missing a complex engine line.`
          : `Your move kept your pieces safe and maintained a playable position; the engine only preferred a deeper tactical line.`,
      };
    }
  }

  return { classification: classic, wasForgiven: false };
}
