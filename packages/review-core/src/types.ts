export type Color = 'w' | 'b';

export type GameStatus =
  | 'created'
  | 'started'
  | 'aborted'
  | 'mate'
  | 'resign'
  | 'stalemate'
  | 'timeout'
  | 'draw'
  | 'outoftime'
  | 'cheat'
  | 'noStart'
  | 'unknownFinish'
  | 'variantEnd';

export interface PlayerInfo {
  name: string;
  rating?: number;
  ratingDiff?: number;
  title?: string;
  berserk?: boolean;
}

export interface GameClockConfig {
  initial: number; // initial seconds
  increment: number; // increment seconds per move
  totalTime?: number;
}

export interface LichessGame {
  id: string;
  url: string;
  status: GameStatus;
  createdAt: number;
  lastMoveAt?: number;
  speed?: string; // ultraBullet, bullet, blitz, rapid, classical, correspondence
  perf?: string;
  /** Lichess's own fields, when the game came from the Lichess API. */
  rated?: boolean;
  variant?: string; // standard, chess960, crazyhouse, …
  source?: string; // pool, lobby, friend, ai, arena, swiss, simul, …
  tournament?: string; // arena or swiss id
  winner?: 'white' | 'black';
  white: PlayerInfo;
  black: PlayerInfo;
  opening?: {
    eco?: string;
    name?: string;
    ply?: number;
  };
  moves: string; // space-separated SAN moves
  pgn?: string;
  initialFen?: string;
  clock?: GameClockConfig;
  clocks?: number[]; // remaining centiseconds after each ply (from Lichess clocks=true)
}

export type ReviewMode = 'classic' | 'elo-auto' | 'elo-manual';
export type ExplanationStyle = 'detailed' | 'simple';

export interface ReviewSettings {
  mode: ReviewMode;
  manualElo: number;
  perspective?: 'white' | 'black' | 'auto';
  username?: string;
  depth?: number;
  useCloudEval?: boolean;
  explanationStyle?: ExplanationStyle;
}

export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = {
  mode: 'classic',
  manualElo: 800,
  perspective: 'auto',
  depth: 18,
  useCloudEval: true,
  explanationStyle: 'detailed',
};

export type MoveClassification =
  | 'book'
  | 'forced'
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'solid_missed_line'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export interface EngineLine {
  multipv: number;
  scoreCp?: number;
  mate?: number;
  pv: string[];
  depth: number;
}

export interface PositionEval {
  fen: string;
  depth: number;
  lines: EngineLine[];
  source: 'cloud' | 'local-daemon' | 'wasm' | 'native-android' | 'terminal';
}

export type TacticalMotif =
  | 'hanging_piece'
  | 'missed_free_piece'
  | 'fork'
  | 'pin'
  | 'skewer'
  | 'discovered_attack'
  | 'discovered_check'
  | 'double_check'
  | 'wins_exchange'
  | 'prevents_mate'
  | 'missed_fork'
  | 'missed_pin'
  | 'missed_skewer'
  | 'missed_discovered_attack'
  | 'missed_promotion'
  | 'allowed_fork'
  | 'allowed_pin'
  | 'allowed_skewer'
  | 'allowed_discovered_attack'
  | 'allowed_promotion'
  | 'back_rank_mate'
  | 'mate_in_1'
  | 'mate_in_n'
  | 'missed_mate_in_1'
  | 'missed_mate_in_n'
  | 'stalemate_blunder'
  | 'threw_win_to_draw'
  | 'forced_stalemate'
  | 'missed_stalemate'
  | 'stalemate_trap'
  | 'promotion'
  | 'sacrifice'
  | 'only_move'
  | 'doubled_pawns_forced'
  | 'isolated_pawn_forced'
  | 'defensive_pawn_wall'
  | 'passed_pawn_created'
  | 'connected_passed_pawns'
  | 'backward_pawn_forced'
  | 'pawn_break'
  | 'space_gain'
  | 'open_file_seized'
  | 'rook_on_seventh'
  | 'connected_rooks'
  | 'doubled_rooks_battery'
  | 'queen_bishop_battery'
  | 'fianchetto'
  | 'bishop_pair_won'
  | 'outpost_knight'
  | 'blockade_passed_pawn'
  | 'centralized_piece'
  | 'simplification_trade'
  | 'bad_bishop_trade'
  | 'prophylactic_luft'
  | 'endgame_king_activation'
  | 'king_opposition'
  | 'king_safety_castle'
  /** Forces the enemy king to move (e.g. recapture a queen trade), losing its castling rights. */
  | 'denies_castling';

export interface MotifDetails {
  motif: TacticalMotif;
  piece?: string;
  square?: string;
  targetPiece?: string;
  targetSquare?: string;
  mateIn?: number;
  isFundamental: boolean;
}

export type TimePressureLevel = 'none' | 'low' | 'scramble' | 'flagging';

export type TimeUsageTag =
  | 'fast_precision'
  | 'overthought'
  | 'rushed_error'
  | 'clutch_time_trouble'
  | 'practical_time_trouble'
  | 'clock_as_weapon'
  | 'smart_premove'
  | 'premove_error';

export interface MoveClockInfo {
  clockBeforeSec?: number;
  clockAfterSec?: number;
  opponentClockSec?: number;
  timeSpentSec?: number;
  pctOfRemainingClock?: number; // 0..100
  pressure: TimePressureLevel;
  usageTag?: TimeUsageTag;
  isFastTimeControl: boolean; // bullet / ultraBullet
  /** True when Lichess clock timestamp shows 0.00s spent (exact 0 centiseconds after ply 2) */
  isPremove?: boolean;
}

export interface MoveReview {
  ply: number;
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  evalBefore: PositionEval;
  evalAfter: PositionEval;
  bestMoveUci: string;
  bestMoveSan: string;
  bestLineUci: string[];
  bestLineSan: string[];
  refutationLineUci: string[];
  refutationLineSan: string[];
  winPctBefore: number;
  winPctAfter: number;
  epLoss: number;
  moveAccuracy: number;
  classificationClassic: MoveClassification;
  classificationEffective: MoveClassification;
  wasForgivenByElo: boolean;
  forgivenReason?: string;
  motifs: MotifDetails[];
  clockInfo: MoveClockInfo;
  coachHeadline: string;
  coachExplanation: string;
  isKeyMoment: boolean;
  keyMomentReason?: string;
}

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

export interface PhaseGrade {
  phase: GamePhase;
  accuracy: number;
  grade: string;
  moveCount: number;
}

export interface SideSummary {
  accuracy: number;
  estimatedRating: number;
  counts: Record<MoveClassification, number>;
  phases: PhaseGrade[];
  avgTimePerMoveSec?: number;
  overthoughtMoves: number;
  rushedErrors: number;
  premoveCount?: number;
  premoveErrors?: number;
}

export interface GameReviewReport {
  gameId: string;
  url: string;
  createdAt: number;
  reviewedAt: number;
  status: GameStatus;
  white: PlayerInfo;
  black: PlayerInfo;
  winner?: 'white' | 'black';
  speed?: string;
  perf?: string;
  clock?: GameClockConfig;
  opening?: {
    eco?: string;
    name?: string;
    ply?: number;
  };
  settingsUsed: ReviewSettings;
  effectiveEloWhite: number;
  effectiveEloBlack: number;
  moves: MoveReview[];
  summaryWhite: SideSummary;
  summaryBlack: SideSummary;
  keyMoments: number[];
}

export interface PositionEvaluator {
  evaluatePositions(
    fens: string[],
    options: { depth: number; multiPv: number },
    onProgress?: (completed: number, total: number) => void
  ): Promise<PositionEval[]>;
}
