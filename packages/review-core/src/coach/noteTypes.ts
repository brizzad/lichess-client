import type { ExplanationStyle, MotifDetails, MoveClassification, MoveClockInfo, ReviewMode } from '../types.js';

export interface CoachInput {
  san: string;
  bestMoveSan: string;
  classificationClassic: MoveClassification;
  classificationEffective: MoveClassification;
  wasForgivenByElo: boolean;
  forgivenReason?: string;
  motifs: MotifDetails[];
  clockInfo?: MoveClockInfo;
  speed?: string;
  mode: ReviewMode;
  effectiveElo: number;
  openingName?: string;
  /** True when the logged-in user played this move; false when the opponent played it */
  isUserMove?: boolean;
  /** True when the logged-in user is the opponent (false when spectating a 3rd-party game) */
  isOpponentUser?: boolean;
  /** Name of the player who made this move (e.g. "brizzad", "cashmob", "White", "Black") */
  moverName?: string;
  /** Name of the other player */
  opponentName?: string;
  /** Optional board context for Chess.com-style concrete move descriptions */
  fenBefore?: string;
  fenAfter?: string;
  uci?: string;
  bestMoveUci?: string;
  prevMoveUci?: string;
  prevMoveWasCapture?: boolean;
  winPctBefore?: number;
  /** Engine evals in pawns from the mover's point of view (null when it is a forced mate). */
  moverEvalBefore?: number | null;
  moverEvalAfter?: number | null;
  /** Mover's win % after the move (used to describe how bad a mistake really is). */
  winPctAfter?: number;
  /** Forced mate distance from mover's perspective before/after the move (+N = mover mates in N, -N = opponent mates in N) */
  mateBefore?: number | null;
  mateAfter?: number | null;
  refutationLineSan?: string[];
  /** Piece type ('p','n',...) the opponent captured on the previous ply, if any. */
  prevCapturedPiece?: string;
  /** Full engine lines (UCI) used to verify every concrete claim the note makes. */
  bestLineUci?: string[];
  refutationLineUci?: string[];
  /** 'detailed' (default) or 'simple' (short beginner-friendly Chess.com style) */
  explanationStyle?: ExplanationStyle;
}

export interface CoachOutput {
  headline: string;
  explanation: string;
}
