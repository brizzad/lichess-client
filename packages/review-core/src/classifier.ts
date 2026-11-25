import { Chess } from 'chess.js';
import type {
  Color,
  MotifDetails,
  MoveClassification,
  MoveClockInfo,
  PositionEval,
  ReviewSettings,
} from './types.js';
import { lineToMoverWinPct } from './evalMath.js';
import { applyEloReasonableAdjustment } from './eloReasonable.js';

export interface ClassifyMoveInput {
  ply: number;
  openingPly?: number;
  fenBefore: string;
  fenAfter: string;
  mover: Color;
  playedUci: string;
  bestUci: string;
  evalBefore: PositionEval;
  evalAfter: PositionEval;
  winPctBefore: number;
  winPctAfter: number;
  epLoss: number;
  motifs: MotifDetails[];
  clockInfo?: MoveClockInfo;
  settings: ReviewSettings;
  effectiveElo: number;
}

export interface ClassificationOutput {
  classificationClassic: MoveClassification;
  classificationEffective: MoveClassification;
  wasForgivenByElo: boolean;
  forgivenReason?: string;
}

export function classifyMove(input: ClassifyMoveInput): ClassificationOutput {
  const {
    ply,
    openingPly,
    fenBefore,
    fenAfter,
    mover,
    playedUci,
    bestUci,
    evalBefore,
    evalAfter,
    winPctBefore,
    winPctAfter,
    epLoss,
    motifs,
    clockInfo,
    settings,
    effectiveElo,
  } = input;

  let classic: MoveClassification;

  const chessBefore = new Chess(fenBefore);
  const legalMoves = chessBefore.moves();
  if (legalMoves.length === 1) {
    classic = 'forced';
  } else if (openingPly && ply <= openingPly && epLoss <= 0.06 && winPctAfter >= 35) {
    classic = 'book';
  } else {
    const isBestMove = playedUci === bestUci || epLoss <= 0.005;
    const hasSacrifice = motifs.some((m) => m.motif === 'sacrifice');
    const hasOnlyMove = motifs.some((m) => m.motif === 'only_move');
    const missedM1 = motifs.some((m) => m.motif === 'missed_mate_in_1');

    const secondLine = evalBefore.lines[1];
    const secondWinPct = secondLine ? lineToMoverWinPct(secondLine, mover) : winPctBefore - 5;
    const gapToSecond = winPctBefore - secondWinPct;

    if (isBestMove && hasSacrifice && ply > 8 && winPctAfter >= 45 && winPctBefore <= 85) {
      classic = 'brilliant';
    } else if (isBestMove && (hasOnlyMove || gapToSecond >= 18) && winPctBefore <= 90) {
      classic = 'great';
    } else if (isBestMove) {
      classic = 'best';
    } else if (epLoss <= 0.02) {
      classic = 'excellent';
    } else if (epLoss <= 0.05) {
      classic = 'good';
    } else if (winPctAfter >= 92 && !missedM1) {
      // Anti-false-negative safeguard (Chess.com parity): a clean move that keeps you
      // completely winning (>= 92% win prob, ~+6.5 or better) is never a mistake or blunder.
      classic = epLoss <= 0.08 ? 'good' : 'inaccuracy';
    } else if (epLoss <= 0.10) {
      classic = 'inaccuracy';
    } else if (epLoss <= 0.20) {
      const hadBigAdvantage = winPctBefore >= 68 && winPctAfter >= 45;
      const missedTactic = motifs.some(
        (m) =>
          m.motif === 'missed_free_piece' ||
          m.motif === 'missed_mate_in_1' ||
          m.motif === 'missed_mate_in_n'
      );
      classic = hadBigAdvantage && missedTactic ? 'miss' : 'mistake';
    } else {
      const missedWinStillWinningOrEqual = winPctBefore >= 78 && winPctAfter >= 48;
      classic = missedWinStillWinningOrEqual ? 'miss' : 'blunder';
    }
  }

  const adjusted = applyEloReasonableAdjustment({
    classic,
    settings,
    effectiveElo,
    mover,
    fenBefore,
    fenAfter,
    evalBefore,
    evalAfter,
    epLoss,
    winPctAfter,
    motifs,
    clockInfo,
  });

  return {
    classificationClassic: classic,
    classificationEffective: adjusted.classification,
    wasForgivenByElo: adjusted.wasForgiven,
    forgivenReason: adjusted.reason,
  };
}
