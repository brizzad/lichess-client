import { Chess, type PieceSymbol, type Square } from 'chess.js';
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

export type RoutineMoveContextKind =
  | 'recapture'
  | 'routine_check_evasion'
  | 'simple_promotion'
  | 'obvious_free_capture'
  | 'simple_retreat';

export interface RoutineMoveContext {
  kind: RoutineMoveContextKind;
  pieceName?: string;
  capturedPieceName?: string;
  targetSquare?: string;
}

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

const PIECE_NAMES: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

function getAttackerSquares(fen: string, targetSq: Square, attackerColor: Color): Square[] {
  try {
    const parts = fen.split(' ');
    parts[1] = attackerColor;
    parts[3] = '-';
    const probe = new Chess(parts.join(' '));
    return probe
      .moves({ verbose: true })
      .filter((m) => m.to === targetSq)
      .map((m) => m.from as Square);
  } catch {
    return [];
  }
}

/**
 * Detects routine / obvious tactical situations that should NOT be over-hyped as "Great Move!"
 * just because the engine eval gap to the 2nd-best move is large:
 * - Same-square recaptures in a normal trade
 * - Routine check evasions with <= 3 legal moves
 * - Straightforward queen promotions
 * - Capturing a piece the opponent just blundered onto an undefended square on the previous ply
 * - Simply retreating a piece directly attacked by a lower-value piece
 */
export function detectRoutineMoveContext(params: {
  fenBefore: string;
  fenAfter: string;
  mover: Color;
  playedUci: string;
  prevMoveUci?: string;
  prevMoveWasCapture?: boolean;
  motifs: MotifDetails[];
}): RoutineMoveContext | null {
  const { fenBefore, fenAfter, mover, playedUci, prevMoveUci, prevMoveWasCapture, motifs } = params;
  if (!playedUci || playedUci.length < 4) return null;

  try {
    const before = new Chess(fenBefore);
    const after = new Chess(fenAfter);
    const fromSq = playedUci.slice(0, 2) as Square;
    const toSq = playedUci.slice(2, 4) as Square;
    const movedPiece = before.get(fromSq);
    const capturedPiece = before.get(toSq);
    const opp: Color = mover === 'w' ? 'b' : 'w';

    const hasFancyTactic = motifs.some(
      (m) =>
        m.motif === 'sacrifice' ||
        m.motif === 'fork' ||
        m.motif === 'skewer' ||
        m.motif === 'back_rank_mate' ||
        m.motif === 'mate_in_1'
    );

    // 1. Same-square recapture completing a trade
    if (
      prevMoveWasCapture &&
      prevMoveUci &&
      prevMoveUci.length >= 4 &&
      prevMoveUci.slice(2, 4) === toSq &&
      capturedPiece
    ) {
      return {
        kind: 'recapture',
        pieceName: movedPiece ? PIECE_NAMES[movedPiece.type] : undefined,
        capturedPieceName: PIECE_NAMES[capturedPiece.type],
        targetSquare: toSq,
      };
    }

    // 2. Routine check response (in check with <= 3 legal options and no fancy counter-tactic)
    const legalCount = before.moves().length;
    if (before.inCheck() && legalCount <= 3 && !hasFancyTactic) {
      return {
        kind: 'routine_check_evasion',
        pieceName: movedPiece ? PIECE_NAMES[movedPiece.type] : undefined,
        capturedPieceName: capturedPiece ? PIECE_NAMES[capturedPiece.type] : undefined,
        targetSquare: toSq,
      };
    }

    // 3. Simple queen promotion (without a sacrifice)
    if (playedUci.length === 5 && playedUci[4] === 'q' && !motifs.some((m) => m.motif === 'sacrifice')) {
      return {
        kind: 'simple_promotion',
        pieceName: 'queen',
        targetSquare: toSq,
      };
    }

    // 4. Obvious capture of a non-pawn piece the opponent literally just moved onto an undefended square
    if (
      capturedPiece &&
      capturedPiece.type !== 'p' &&
      prevMoveUci &&
      prevMoveUci.length >= 4 &&
      prevMoveUci.slice(2, 4) === toSq &&
      !hasFancyTactic
    ) {
      const oppDefenders = getAttackerSquares(fenBefore, toSq, opp);
      const movedVal = movedPiece ? PIECE_VALUES[movedPiece.type] : 1;
      const capVal = PIECE_VALUES[capturedPiece.type];
      if (oppDefenders.length === 0 || capVal > movedVal + 1) {
        return {
          kind: 'obvious_free_capture',
          pieceName: movedPiece ? PIECE_NAMES[movedPiece.type] : undefined,
          capturedPieceName: PIECE_NAMES[capturedPiece.type],
          targetSquare: toSq,
        };
      }
    }

    // 5. Simple retreat of a piece directly attacked by a strictly lower-value enemy piece
    if (
      movedPiece &&
      movedPiece.type !== 'p' &&
      movedPiece.type !== 'k' &&
      !capturedPiece &&
      !after.inCheck() &&
      !hasFancyTactic
    ) {
      const attackersBefore = getAttackerSquares(fenBefore, fromSq, opp);
      const movedVal = PIECE_VALUES[movedPiece.type];
      const attackedByLower = attackersBefore.some((sq) => {
        const atk = before.get(sq);
        return atk && PIECE_VALUES[atk.type] < movedVal;
      });
      if (attackedByLower) {
        return {
          kind: 'simple_retreat',
          pieceName: PIECE_NAMES[movedPiece.type],
          targetSquare: toSq,
        };
      }
    }
  } catch {
    return null;
  }

  return null;
}

export interface ClassifyMoveInput {
  ply: number;
  openingPly?: number;
  fenBefore: string;
  fenAfter: string;
  mover: Color;
  playedUci: string;
  bestUci: string;
  prevMoveUci?: string;
  prevMoveWasCapture?: boolean;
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
    prevMoveUci,
    prevMoveWasCapture,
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
  const routineCtx = detectRoutineMoveContext({
    fenBefore,
    fenAfter,
    mover,
    playedUci,
    prevMoveUci,
    prevMoveWasCapture,
    motifs,
  });

  if (legalMoves.length === 1) {
    classic = 'forced';
  } else if (openingPly && ply <= openingPly && epLoss <= 0.06 && winPctAfter >= 35) {
    classic = 'book';
  } else {
    // Guard against engine horizon effect: if evalBefore picked playedUci as bestUci
    // at depth N, but evalAfter (depth N+1) reveals a large win-probability drop (epLoss > 0.04),
    // never mislabel a blunder/mistake as "Best Move".
    const isBestMove = (playedUci === bestUci && epLoss <= 0.04) || epLoss <= 0.005;
    const hasSacrifice = motifs.some((m) => m.motif === 'sacrifice');
    const hasForcedStalemate = motifs.some((m) => m.motif === 'forced_stalemate');
    const hasOnlyMove = motifs.some((m) => m.motif === 'only_move');
    const missedM1 = motifs.some((m) => m.motif === 'missed_mate_in_1');

    const secondLine = evalBefore.lines[1];
    const secondWinPct = secondLine ? lineToMoverWinPct(secondLine, mover) : winPctBefore - 5;
    const gapToSecond = winPctBefore - secondWinPct;

    if (
      isBestMove &&
      ((hasSacrifice && ply > 8 && winPctAfter >= 45 && winPctBefore <= 85 && routineCtx?.kind !== 'recapture') ||
        (hasForcedStalemate && (hasSacrifice || gapToSecond >= 15)))
    ) {
      classic = 'brilliant';
    } else if (
      isBestMove &&
      (hasForcedStalemate || (!routineCtx && (hasOnlyMove || gapToSecond >= 18) && winPctBefore <= 90))
    ) {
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
      const walkedIntoTacticNotHanging =
        !motifs.some((m) => m.motif === 'hanging_piece' || m.motif === 'mate_in_1' || m.motif === 'mate_in_n') &&
        motifs.some(
          (m) =>
            m.motif === 'allowed_fork' ||
            m.motif === 'allowed_pin' ||
            m.motif === 'allowed_skewer' ||
            m.motif === 'allowed_discovered_attack'
        );
      const isStalemateBlunder = motifs.some((m) => m.motif === 'stalemate_blunder');
      // Reserve "blunder" for classic line-of-fire piece drops / walking into mate / stalemate blunders;
      // allowing a tactical fork/pin/skewer/discovered attack is graded as a "mistake" so new players aren't overly punished.
      classic = isStalemateBlunder
        ? 'blunder'
        : missedWinStillWinningOrEqual
        ? 'miss'
        : walkedIntoTacticNotHanging
        ? 'mistake'
        : 'blunder';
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
