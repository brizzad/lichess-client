import { Chess } from 'chess.js';
import type {
  Color,
  EngineLine,
  GamePhase,
  MoveClassification,
  MoveReview,
  PhaseGrade,
  SideSummary,
} from './types.js';

/**
 * Converts a White-perspective engine line (cp or mate) into White's win probability (0..100).
 * Uses Lichess's logistic curve: 50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1).
 */
export function lineToWhiteWinPct(line: EngineLine | undefined): number {
  if (!line) return 50;
  if (typeof line.mate === 'number') {
    if (line.mate > 0) return 100;
    if (line.mate < 0) return 0;
    return 50;
  }
  const rawCp = typeof line.scoreCp === 'number' && Number.isFinite(line.scoreCp) ? line.scoreCp : 0;
  const cp = Math.max(-1000, Math.min(1000, rawCp));
  const raw = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
  return Math.max(0, Math.min(100, raw));
}

/**
 * Returns win probability (0..100) from the given player's perspective.
 */
export function lineToMoverWinPct(line: EngineLine | undefined, mover: Color): number {
  const whitePct = lineToWhiteWinPct(line);
  return mover === 'w' ? whitePct : 100 - whitePct;
}

/**
 * Expected points loss in [0, 1].
 */
export function computeEpLoss(winPctBefore: number, winPctAfter: number): number {
  return Math.max(0, (winPctBefore - winPctAfter) / 100);
}

/**
 * Single-move accuracy (0..100), calibrated directly to Lichess's official AccuracyPercent formula.
 */
export function computeMoveAccuracy(winPctBefore: number, winPctAfter: number): number {
  const delta = Math.max(0, winPctBefore - winPctAfter);
  if (delta <= 0.1) return 100;
  const acc = 103.1668 * Math.exp(-0.04354 * delta) - 3.1669 + 1;
  return Math.max(0, Math.min(100, acc));
}

function stdDev(values: number[]): number {
  if (values.length <= 1) return 0.5;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Lichess-calibrated sliding-window volatility-weighted + harmonic mean blend.
 * Uses sliding-window standard deviation (window = clamp(round(N/10), 2, 8))
 * so a handful of blunders doesn't collapse an otherwise solid game to 33%.
 */
export function computeSideAccuracy(moves: MoveReview[]): number {
  const graded = moves.filter((m) => m.classificationEffective !== 'book');
  if (graded.length === 0) return 100;

  const winSeries = graded.map((m) => m.winPctBefore);
  const windowSize = Math.max(2, Math.min(8, Math.round(graded.length / 5)));

  let weightedSum = 0;
  let weightTotal = 0;
  let harmonicDenom = 0;

  for (let i = 0; i < graded.length; i++) {
    const m = graded[i];
    const effAcc = m.wasForgivenByElo ? Math.max(m.moveAccuracy, 86) : m.moveAccuracy;

    const start = Math.max(0, i - Math.floor(windowSize / 2));
    const end = Math.min(winSeries.length, start + windowSize);
    const vol = stdDev(winSeries.slice(start, end));
    const weight = Math.max(0.5, Math.min(12, vol));

    weightedSum += effAcc * weight;
    weightTotal += weight;
    harmonicDenom += 1 / Math.max(15, effAcc);
  }

  const weightedMean = weightedSum / weightTotal;
  const harmonicMean = graded.length / harmonicDenom;
  return Math.round(((weightedMean * 0.55 + harmonicMean * 0.45) + Number.EPSILON) * 10) / 10;
}

/**
 * Anchored Estimated Game Rating (Chess.com-style).
 * Anchors around the game's average rating and adjusts based on accuracy.
 */
export function estimateGameRating(
  accuracy: number,
  playerRating?: number,
  opponentRating?: number
): number {
  const anchor =
    playerRating && opponentRating
      ? (playerRating + opponentRating) / 2
      : playerRating ?? opponentRating ?? 1200;

  // Baseline expected accuracy for a given rating (~60% at 600, ~78% at 1500, ~90% at 2400)
  const expectedAcc = Math.max(45, Math.min(94, 48 + (anchor / 2500) * 44));
  const diff = accuracy - expectedAcc;
  const raw = anchor + diff * 18;
  const clamped = Math.max(100, Math.min(3200, raw));
  return Math.round(clamped / 50) * 50;
}

export function accuracyToLetterGrade(accuracy: number): string {
  if (accuracy >= 96) return 'A+';
  if (accuracy >= 92) return 'A';
  if (accuracy >= 88) return 'A-';
  if (accuracy >= 83) return 'B+';
  if (accuracy >= 78) return 'B';
  if (accuracy >= 73) return 'B-';
  if (accuracy >= 67) return 'C+';
  if (accuracy >= 60) return 'C';
  if (accuracy >= 52) return 'D';
  return 'F';
}

const PIECE_VALUES: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export function nonPawnMaterial(fen: string): number {
  const boardPart = fen.split(' ')[0] ?? '';
  let total = 0;
  for (let i = 0; i < boardPart.length; i++) {
    const ch = boardPart[i].toLowerCase();
    if (ch === 'n' || ch === 'b' || ch === 'r' || ch === 'q') {
      total += PIECE_VALUES[ch] ?? 0;
    }
  }
  return total;
}

export function detectMovePhase(move: MoveReview): GamePhase {
  if (move.ply <= 20) return 'opening';
  const npm = nonPawnMaterial(move.fenBefore);
  if (npm <= 24) return 'endgame';
  return 'middlegame';
}

export function computePhaseGrades(moves: MoveReview[]): PhaseGrade[] {
  const buckets: Record<GamePhase, MoveReview[]> = {
    opening: [],
    middlegame: [],
    endgame: [],
  };

  for (const m of moves) {
    buckets[detectMovePhase(m)].push(m);
  }

  const phases: GamePhase[] = ['opening', 'middlegame', 'endgame'];
  return phases
    .filter((p) => buckets[p].length > 0)
    .map((phase) => {
      const acc = computeSideAccuracy(buckets[phase]);
      return {
        phase,
        accuracy: acc,
        grade: accuracyToLetterGrade(acc),
        moveCount: buckets[phase].length,
      };
    });
}

export function emptyClassificationCounts(): Record<MoveClassification, number> {
  return {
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
}

export function buildSideSummary(
  sideMoves: MoveReview[],
  playerRating?: number,
  opponentRating?: number
): SideSummary {
  const counts = emptyClassificationCounts();
  let spentTotal = 0;
  let spentCount = 0;
  let overthoughtMoves = 0;
  let rushedErrors = 0;
  let premoveCount = 0;
  let premoveErrors = 0;

  for (const m of sideMoves) {
    counts[m.classificationEffective] = (counts[m.classificationEffective] ?? 0) + 1;
    if (m.clockInfo?.timeSpentSec !== undefined) {
      spentTotal += m.clockInfo.timeSpentSec;
      spentCount++;
    }
    if (m.clockInfo?.usageTag === 'overthought') overthoughtMoves++;
    if (m.clockInfo?.usageTag === 'rushed_error') rushedErrors++;
    if (m.clockInfo?.isPremove) premoveCount++;
    if (m.clockInfo?.usageTag === 'premove_error') premoveErrors++;
  }
  const accuracy = computeSideAccuracy(sideMoves);
  const estimatedRating = estimateGameRating(accuracy, playerRating, opponentRating);
  const phases = computePhaseGrades(sideMoves);
  const avgTimePerMoveSec =
    spentCount > 0 ? Math.round((spentTotal / spentCount) * 10) / 10 : undefined;

  return {
    accuracy,
    estimatedRating,
    counts,
    phases,
    avgTimePerMoveSec,
    overthoughtMoves,
    rushedErrors,
    premoveCount,
    premoveErrors,
  };
}
