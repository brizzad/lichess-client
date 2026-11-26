import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type {
  ExplanationStyle,
  GameReviewReport,
  MotifDetails,
  MoveClassification,
  MoveClockInfo,
  ReviewMode,
} from './types.js';
import { formatClockSec, formatTimeSpent } from './clockAnalysis.js';
import {
  ALL_SKILL_KEYS,
  analyzePlayerHabits,
  computeGameSkillSnapshot,
  GAMEMODE_LABEL,
  getHistoricalBaselineForGame,
  SKILL_META,
  type PlayerProfile,
  type SkillKey,
} from './playerProfile.js';
import { detectRoutineMoveContext, type RoutineMoveContext } from './classifier.js';

const PIECE_LABEL: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const CENTER_SQS = new Set(['d4', 'e4', 'd5', 'e5']);

/**
 * Deterministic Chess.com-style board action describer.
 * Explains WHAT a move actually did (captures, checks, development, center control, king safety, etc.)
 * so routine Best / Excellent / Good / Inaccuracy moves never sound generic.
 */
function describeMoveAction(
  fenBefore?: string,
  fenAfter?: string,
  uci?: string,
  san?: string
): string | null {
  if (!fenBefore || !fenAfter || !uci || uci.length < 4) return null;
  try {
    const before = new Chess(fenBefore);
    const after = new Chess(fenAfter);
    const fromSq = uci.slice(0, 2) as Square;
    const toSq = uci.slice(2, 4) as Square;
    const moved = after.get(toSq);
    const captured = before.get(toSq);
    if (!moved) return null;

    const pName = PIECE_LABEL[moved.type];
    const inCheck = after.inCheck();

    if (san === 'O-O' || san === 'O-O-O') {
      return 'It castles to keep the king safe and bring the rook into play.';
    }
    if (captured) {
      const capName = PIECE_LABEL[captured.type];
      if (captured.type === moved.type) {
        return `It trades ${pName}s on ${toSq}${inCheck ? ' with check' : ''}.`;
      }
      return `It captures a ${capName} on ${toSq}${inCheck ? ' with check' : ''}.`;
    }
    if (inCheck) {
      return `It gives check with the ${pName} on ${toSq}, forcing an immediate response.`;
    }
    if (moved.type === 'n' || moved.type === 'b') {
      const fromRank = fromSq[1];
      if ((moved.color === 'w' && fromRank === '1') || (moved.color === 'b' && fromRank === '8')) {
        return `It develops the ${pName} to an active square on ${toSq}.`;
      }
    }
    if (CENTER_SQS.has(toSq)) {
      return `It fights for control of the center on ${toSq}.`;
    }
    if (moved.type === 'p') {
      const f = toSq[0];
      const r = parseInt(toSq[1], 10);
      if (
        (moved.color === 'w' && (toSq === 'g3' || toSq === 'b3')) ||
        (moved.color === 'b' && (toSq === 'g6' || toSq === 'b6'))
      ) {
        return `It prepares a fianchetto diagonal and reinforces the king's side on ${toSq}.`;
      }
      if (
        (moved.color === 'w' && (toSq === 'h3' || toSq === 'a3')) ||
        (moved.color === 'b' && (toSq === 'h6' || toSq === 'a6'))
      ) {
        return `It pushes the wing pawn to ${toSq}, taking away key squares from enemy pieces.`;
      }
      if ((moved.color === 'w' && r >= 6) || (moved.color === 'b' && r <= 3)) {
        return `It pushes the pawn deep into enemy territory on ${toSq}, creating promotion pressure.`;
      }
      if (f === 'd' || f === 'e' || f === 'c' || f === 'f') {
        return `It advances the pawn to ${toSq}, contesting central squares.`;
      }
      return `It advances the pawn to ${toSq} to adjust the pawn structure.`;
    }
    if (moved.type === 'r' || moved.type === 'q') {
      const r = parseInt(toSq[1], 10);
      if ((moved.color === 'w' && r >= 6) || (moved.color === 'b' && r <= 3)) {
        return `It activates the ${pName} aggressively on ${toSq}.`;
      }
      return `It repositions the ${pName} to ${toSq}.`;
    }
    if (moved.type === 'k') {
      return `It moves the king to ${toSq} for better safety and control.`;
    }
    return `It repositions the ${pName} to ${toSq}, keeping the pieces coordinated.`;
  } catch {
    return null;
  }
}

export interface CoachGameSummary {
  resultLine: string;
  didWell: string[];
  workOn: string;
  fullText: string;
  /** Number of prior games in the player's profile used to personalize this summary */
  baselineGamesCount: number;
  /** Gamemode bucket used for historical comparison (e.g. "Rapid", "Overall (Non-Bullet)") */
  baselineModeLabel?: string;
}

const STRATEGIC_MOTIFS = new Set([
  'doubled_pawns_forced',
  'isolated_pawn_forced',
  'defensive_pawn_wall',
  'pawn_break',
  'space_gain',
  'open_file_seized',
  'rook_on_seventh',
  'connected_rooks',
  'doubled_rooks_battery',
  'queen_bishop_battery',
  'fianchetto',
  'bishop_pair_won',
  'outpost_knight',
  'blockade_passed_pawn',
  'centralized_piece',
  'simplification_trade',
  'prophylactic_luft',
  'king_safety_castle',
]);

/**
 * Generates a Chess.com-style Coach Game Review summary explaining:
 * 1. How the win, loss, or draw happened
 * 2. What you did well in this game (referencing motifs, phases, and your PlayerProfile strengths)
 * 3. What to work on next (noting when an error was unusual for your level vs. a recurring focus area)
 */
export function generateCoachGameReviewSummary(
  report: GameReviewReport,
  profile?: PlayerProfile | null,
  username?: string
): CoachGameSummary {
  const targetUser = (username || report.settingsUsed.username || '').trim().toLowerCase();
  const userColor: 'w' | 'b' | null =
    targetUser && report.white.name.trim().toLowerCase() === targetUser
      ? 'w'
      : targetUser && report.black.name.trim().toLowerCase() === targetUser
      ? 'b'
      : null;

  const focusColor: 'w' | 'b' =
    userColor ?? (report.winner === 'black' ? 'b' : 'w');
  const isUserPov = userColor !== null;
  const focusSummary = focusColor === 'w' ? report.summaryWhite : report.summaryBlack;
  const focusMoves = report.moves.filter((m) => m.color === focusColor);
  const focusName = focusColor === 'w' ? report.white.name : report.black.name;
  const oppName = focusColor === 'w' ? report.black.name : report.white.name;

  const userWon =
    (focusColor === 'w' && report.winner === 'white') ||
    (focusColor === 'b' && report.winner === 'black');
  const userLost = Boolean(report.winner) && !userWon;

  // Check momentum swings for narrative context
  let maxFocusWinPct = 50;
  let minFocusWinPct = 50;
  for (const m of report.moves) {
    const whiteWin = m.color === 'w' ? m.winPctAfter : 100 - m.winPctAfter;
    const focusWin = focusColor === 'w' ? whiteWin : 100 - whiteWin;
    maxFocusWinPct = Math.max(maxFocusWinPct, focusWin);
    minFocusWinPct = Math.min(minFocusWinPct, focusWin);
  }

  // 1. Explain the win, loss, or draw in natural Coach voice
  const lastMove = report.moves[report.moves.length - 1];
  const endedBackRank = Boolean(lastMove?.motifs.some((mo) => mo.motif === 'back_rank_mate'));
  const Subj = isUserPov ? 'You' : focusName;
  const subj = isUserPov ? 'you' : focusName;
  const poss = isUserPov ? 'your' : `${focusName}'s`;

  let resultLine: string;
  if (userWon) {
    if (report.status === 'mate') {
      resultLine = endedBackRank
        ? `${Subj} wrapped up the game with a clean back-rank checkmate.`
        : `${Subj} wrapped up the game with a satisfying checkmate.`;
    } else if (report.status === 'resign') {
      resultLine =
        minFocusWinPct <= 25
          ? `${Subj} fought back from a tough spot and forced ${oppName} to resign.`
          : `${Subj} built a decisive advantage and forced ${oppName} to resign.`;
    } else if (report.status === 'outoftime' || report.status === 'timeout') {
      resultLine = `${Subj} kept the pressure on and won on time against ${oppName}.`;
    } else {
      resultLine = `${Subj} came out on top against ${oppName} with ${focusSummary.accuracy}% accuracy.`;
    }
  } else if (userLost) {
    if (report.status === 'mate') {
      resultLine =
        maxFocusWinPct >= 72
          ? `${Subj} had strong winning chances earlier, but a late slip allowed ${oppName} to deliver checkmate.`
          : `${oppName} broke through and finished the game with checkmate.`;
    } else if (report.status === 'resign') {
      resultLine =
        maxFocusWinPct >= 72
          ? `${Subj} built a promising position early on, before the game turned in ${oppName}'s favor.`
          : `This was a tough fight against ${oppName} — let's look at the moments where the position slipped away.`;
    } else if (report.status === 'outoftime' || report.status === 'timeout') {
      resultLine =
        maxFocusWinPct >= 60
          ? `${Subj} had a very playable position, but ran out of time before converting it.`
          : `${Subj} ran out of time against ${oppName} — a bit faster clock pace will save games like this.`;
    } else {
      resultLine = `${oppName} took this one (${report.status}), with ${subj} finishing at ${focusSummary.accuracy}% accuracy.`;
    }
  } else {
    if (report.status === 'stalemate') {
      resultLine =
        maxFocusWinPct >= 80
          ? `This one slipped into a stalemate from a winning position — a useful endgame pattern to remember.`
          : `The game ended in a draw by stalemate.`;
    } else {
      resultLine = `A closely fought draw against ${oppName} (${focusSummary.accuracy}% accuracy).`;
    }
  }

  // Pull historical baseline from PlayerProfile (excluding the current game so comparison is fair!)
  const modeSummary = getHistoricalBaselineForGame(profile, report.gameId, report.speed);
  const baselineGamesCount = modeSummary?.gamesAnalyzed ?? 0;
  const baselineModeLabel = modeSummary ? GAMEMODE_LABEL[modeSummary.mode] : undefined;
  const currentSnap = isUserPov ? computeGameSkillSnapshot(report, focusName) : null;

  const openingPhase = focusSummary.phases.find((p) => p.phase === 'opening');
  const middlegamePhase = focusSummary.phases.find((p) => p.phase === 'middlegame');
  const endgamePhase = focusSummary.phases.find((p) => p.phase === 'endgame');

  const openingMoves = focusMoves.filter((m) => m.ply <= 20);
  const openingMistakes = openingMoves.filter(
    (m) =>
      m.classificationEffective === 'mistake' ||
      m.classificationEffective === 'miss' ||
      m.classificationEffective === 'blunder'
  );
  const openingMissedFree = openingMoves.some((m) =>
    m.motifs.some((mo) => mo.motif === 'missed_free_piece')
  );
  const hangingCount = focusMoves.filter((m) =>
    m.motifs.some((mo) => mo.motif === 'hanging_piece')
  ).length;
  const missedFreeCount = focusMoves.filter((m) =>
    m.motifs.some((mo) => mo.motif === 'missed_free_piece')
  ).length;
  const strategicCount = focusMoves.filter((m) =>
    m.motifs.some((mo) => STRATEGIC_MOTIFS.has(mo.motif))
  ).length;
  const tacticalFindCount =
    focusSummary.counts.brilliant +
    focusSummary.counts.great +
    focusMoves.filter((m) =>
      m.motifs.some((mo) => mo.motif === 'fork' || mo.motif === 'pin' || mo.motif === 'skewer')
    ).length;
  const createdPassedPawn = focusMoves.some((m) =>
    m.motifs.some((mo) => mo.motif === 'passed_pawn_created' || mo.motif === 'connected_passed_pawns')
  );
  const activatedEndgameKing = focusMoves.some((m) =>
    m.motifs.some((mo) => mo.motif === 'endgame_king_activation' || mo.motif === 'king_opposition')
  );

  // Detect if the player made a breakthrough improvement on a historical weakness in THIS game
  let breakthroughSkill: SkillKey | null = null;
  if (modeSummary && currentSnap) {
    const improved = ALL_SKILL_KEYS.filter(
      (k) =>
        modeSummary.skills[k].avg < 74 &&
        currentSnap.scores[k] >= modeSummary.skills[k].avg + 8 &&
        currentSnap.scores[k] >= 75
    ).sort(
      (a, b) =>
        currentSnap.scores[b] -
        modeSummary.skills[b].avg -
        (currentSnap.scores[a] - modeSummary.skills[a].avg)
    );
    if (improved.length > 0) {
      breakthroughSkill = improved[0];
    }
  }

  // 2. What went well this game (pick up to 2 concrete highlights, tied directly to PlayerProfile)
  const didWell: string[] = [];

  if (breakthroughSkill && baselineModeLabel) {
    const meta = SKILL_META[breakthroughSkill];
    didWell.push(
      `Nice progress: ${subj} ${meta.praiseInGame} — this has been a focus area in ${baselineModeLabel}, and ${subj} clearly improved here.`
    );
  }

  if (
    didWell.length < 2 &&
    (strategicCount >= 2 ||
      (middlegamePhase && middlegamePhase.accuracy >= 80 && middlegamePhase.moveCount >= 3))
  ) {
    const isProfileStrength = Boolean(
      modeSummary && modeSummary.skills.middlegame_play.recentAvg >= 78
    );
    didWell.push(
      isProfileStrength && baselineModeLabel
        ? `I really liked ${poss} strategic play in this game — it's a real strength of ${isUserPov ? 'yours' : focusName} (${modeSummary!.skills.middlegame_play.recentAvg}/100 in ${baselineModeLabel}).`
        : `I really liked ${poss} strategic play in this game, keeping ${poss} pieces active and well coordinated.`
    );
  }

  if (didWell.length < 2 && endgamePhase && endgamePhase.accuracy >= 78 && endgamePhase.moveCount >= 2) {
    const isEndgameStrength = Boolean(
      modeSummary && modeSummary.skills.endgame_technique.recentAvg >= 78
    );
    const strengthTag = isEndgameStrength ? ` — endgame technique is a real strength of ${isUserPov ? 'yours' : focusName}` : '';
    if (createdPassedPawn) {
      didWell.push(
        userWon
          ? `Nice job converting that endgame to win by creating and pushing passed pawns${strengthTag}.`
          : `Nice job in the endgame creating passed pawns and fighting actively (${endgamePhase.accuracy}% accuracy)${strengthTag}.`
      );
    } else if (activatedEndgameKing) {
      didWell.push(
        userWon
          ? `Nice job converting the endgame with an active king (${endgamePhase.accuracy}% accuracy)${strengthTag}.`
          : `Good endgame technique activating ${poss} king (${endgamePhase.accuracy}% accuracy)${strengthTag}.`
      );
    } else {
      didWell.push(
        userWon
          ? `Nice job converting the endgame cleanly (${endgamePhase.accuracy}% accuracy)${strengthTag}.`
          : `${Subj} handled the endgame cleanly (${endgamePhase.accuracy}% accuracy)${strengthTag}.`
      );
    }
  }

  if (didWell.length < 2 && tacticalFindCount >= 1) {
    const isTacticStrength = Boolean(
      modeSummary && modeSummary.skills.tactical_vision.recentAvg >= 78
    );
    didWell.push(
      isTacticStrength
        ? `${Subj} spotted sharp tactical opportunities (${tacticalFindCount} standout find${tacticalFindCount === 1 ? '' : 's'}) — tactical vision continues to be a real strength.`
        : `${Subj} spotted sharp tactical opportunities (${tacticalFindCount} standout find${tacticalFindCount === 1 ? '' : 's'}) when they appeared.`
    );
  }

  if (didWell.length < 2 && focusSummary.counts.blunder === 0 && hangingCount === 0) {
    const isSafetyStrength = Boolean(
      modeSummary && modeSummary.skills.piece_safety.recentAvg >= 80
    );
    didWell.push(
      isSafetyStrength
        ? `${Subj} kept ${poss} pieces safe and avoided blunders — consistent blunder prevention is a real strength of ${isUserPov ? 'yours' : focusName}.`
        : `${Subj} kept ${poss} pieces safe and avoided blunders throughout the game.`
    );
  }

  if (didWell.length < 2 && openingPhase && openingPhase.accuracy >= 82 && openingMistakes.length === 0) {
    didWell.push(
      `${Subj} played a solid opening (${openingPhase.accuracy}% accuracy) and reached a comfortable middlegame.`
    );
  }

  if (didWell.length === 0) {
    didWell.push(
      `${Subj} stayed resilient and kept creating practical chances (${focusSummary.accuracy}% overall accuracy).`
    );
  }

  // 3. What to work on next (comparing this game directly against PlayerProfile baseline & habits)
  let workOn: string;
  const usuallyGoodInOpening = Boolean(
    modeSummary && modeSummary.skills.opening_development.avg >= 72
  );
  const usuallySafePieces = Boolean(modeSummary && modeSummary.skills.piece_safety.avg >= 72);
  const usuallySharpTactics = Boolean(modeSummary && modeSummary.skills.tactical_vision.avg >= 74);

  const priorHabits = modeSummary
    ? analyzePlayerHabits(profile, modeSummary.mode, report.gameId)
    : [];
  const premoveHabit = priorHabits.find((h) => h.id === 'premove_blunders');
  const rushedHabit = priorHabits.find((h) => h.id === 'rushed_errors');
  const conversionHabit = priorHabits.find((h) => h.id === 'converting_wins');
  const premoveErrorsInGame =
    currentSnap?.premoveErrors ??
    focusSummary.premoveErrors ??
    focusMoves.filter((m) => m.clockInfo?.usageTag === 'premove_error').length;

  if (premoveErrorsInGame > 0) {
    workOn = premoveHabit
      ? `Watch ${poss} premoves — ${subj} had ${premoveErrorsInGame} premove error${
          premoveErrorsInGame === 1 ? '' : 's'
        } here, and this is a recurring habit (${premoveHabit.statLine}). Only premove forced recaptures or safe king moves, not sharp positions.`
      : `Watch ${poss} premoves: ${subj} had ${premoveErrorsInGame} premove error${
          premoveErrorsInGame === 1 ? '' : 's'
        } in this game. Pause half a second in non-forced positions so ${subj} don't premove into a blunder.`;
  } else if (currentSnap?.blewWinningPosition && conversionHabit) {
    workOn = `Focus on converting winning positions — ${subj} had a winning edge here before it slipped, which has been a recurring pattern (${conversionHabit.statLine}). Trade pieces, stop opponent counterplay first, and keep it simple when ahead.`;
  } else if (openingMistakes.length > 0 && (openingPhase?.accuracy ?? 100) < 76) {
    if (usuallyGoodInOpening || usuallySafePieces) {
      workOn = openingMissedFree
        ? `${Subj} usually manage to avoid mistakes and spot free pieces in the opening — something went wrong here, and that's okay. Review that early moment so it doesn't catch ${subj} again.`
        : `${Subj} usually handle the opening cleanly (${modeSummary!.skills.opening_development.avg}/100 avg in ${baselineModeLabel}) — something went wrong early in this game, and that's okay.`;
    } else {
      workOn = openingMissedFree
        ? `Work on the opening: ${subj} missed a free piece and made early mistakes. Slow down in the first 10 moves to check for undefended pieces before developing.`
        : `Focus on the opening (${openingPhase?.accuracy ?? 0}% accuracy): a few early slips put ${subj} under pressure. Developing pieces and castling early will make the middlegame much easier.`;
    }
  } else if (hangingCount > 0 || focusSummary.counts.blunder > 0) {
    workOn = usuallySafePieces
      ? `${Subj} usually keep ${poss} pieces safe (${modeSummary!.skills.piece_safety.avg}/100 avg), so the blunder${focusSummary.counts.blunder === 1 ? '' : 's'} here ${focusSummary.counts.blunder === 1 ? 'was' : 'were'} out of character — that's okay, just do a quick safety check before moving.`
      : `Work on piece safety${modeSummary ? ` (a recurring focus area in ${baselineModeLabel})` : ''}: ${hangingCount > 0 ? `${subj} left a piece undefended` : `${subj} had ${focusSummary.counts.blunder} costly blunder${focusSummary.counts.blunder === 1 ? '' : 's'}`}. A 2-second blunder check before each move will pay off right away.`;
  } else if (missedFreeCount > 0 || focusSummary.counts.miss > 0) {
    workOn = usuallySharpTactics
      ? `${Subj} usually spot tactical shots like this — ${subj} missed ${missedFreeCount > 0 ? 'a free piece' : 'a winning tactic'} here, and that's okay. Step through that moment to keep ${poss} pattern recognition sharp.`
      : `Work on tactical awareness${modeSummary ? ` (a focus area in ${baselineModeLabel})` : ''}: ${subj} missed ${missedFreeCount > 0 ? 'a free piece' : 'a winning tactical opportunity'}. Scan for checks, captures, and undefended enemy pieces every turn.`;
  } else if (focusSummary.rushedErrors > 0 || focusSummary.overthoughtMoves >= 2) {
    workOn =
      focusSummary.rushedErrors > 0
        ? rushedHabit
          ? `Work on clock discipline: ${subj} rushed ${focusSummary.rushedErrors} error${focusSummary.rushedErrors === 1 ? '' : 's'} with plenty of time left — a recurring habit (${rushedHabit.statLine}). Take 3 extra seconds in sharp positions.`
          : `Work on clock discipline: ${subj} rushed ${focusSummary.rushedErrors} error${focusSummary.rushedErrors === 1 ? '' : 's'} with plenty of time left. Take a few extra seconds in sharp positions.`
        : `Work on time management: ${subj} spent long thinks on ${focusSummary.overthoughtMoves} routine moves. Save ${poss} clock for the critical turning points.`;
  } else if (endgamePhase && endgamePhase.accuracy < 72 && endgamePhase.moveCount >= 2) {
    workOn = `Work on endgame technique (${endgamePhase.accuracy}% accuracy): bring ${poss} king toward the center early and look to create or push passed pawns.`;
  } else if (focusSummary.counts.mistake > 0) {
    workOn = `Review the ${focusSummary.counts.mistake} middlegame mistake${
      focusSummary.counts.mistake === 1 ? '' : 's'
    } to see how to keep the initiative without giving ${oppName} counterplay.`;
  } else if (priorHabits.some((h) => h.kind === 'leak')) {
    const topLeak = priorHabits.find((h) => h.kind === 'leak')!;
    workOn = `Clean game overall! Looking at ${poss} ${baselineModeLabel} habits, keep an eye on: ${topLeak.title} (${topLeak.statLine}) — ${topLeak.coachingTip}`;
  } else if (modeSummary && modeSummary.weaknesses.length > 0) {
    const profileWeak = modeSummary.weaknesses[0];
    workOn = `Clean game overall! Looking at ${poss} ${baselineModeLabel} profile, ${poss} best next focus is ${SKILL_META[profileWeak].label.toLowerCase()} (${modeSummary.skills[profileWeak].recentAvg}/100): ${SKILL_META[profileWeak].focusTip}`;
  } else {
    workOn = `Very clean game overall — keep building on ${poss} opening repertoire and look for even sharper middlegame plans.`;
  }

  const fullText = [resultLine, ...didWell.slice(0, 2), workOn].join(' ');
  return {
    resultLine,
    didWell: didWell.slice(0, 2),
    workOn,
    fullText,
    baselineGamesCount,
    baselineModeLabel,
  };
}

export function generateGameSummary(
  report: GameReviewReport,
  profile?: PlayerProfile | null,
  username?: string
): string {
  return generateCoachGameReviewSummary(report, profile, username).fullText;
}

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
  /** Forced mate distance from mover's perspective before/after the move (+N = mover mates in N, -N = opponent mates in N) */
  mateBefore?: number | null;
  mateAfter?: number | null;
  refutationLineSan?: string[];
  /** 'detailed' (default) or 'simple' (short beginner-friendly Chess.com style) */
  explanationStyle?: ExplanationStyle;
}

export interface CoachOutput {
  headline: string;
  explanation: string;
}

const HEADLINES: Record<MoveClassification, string> = {
  book: 'Book Move',
  forced: 'Only Legal Move',
  brilliant: 'Brilliant Move!!',
  great: 'Great Find!',
  best: 'Best Move',
  excellent: 'Excellent Move',
  good: 'Good Move',
  solid_missed_line: 'Solid for Level',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  miss: 'Missed Opportunity',
  blunder: 'Blunder',
};

interface Pronouns {
  Subj: string; // "You" | "cashmob"
  subj: string; // "you" | "cashmob"
  Poss: string; // "Your" | "cashmob's"
  poss: string; // "your" | "their"
  oppSubj: string; // "your opponent" | "you"
  oppPoss: string; // "your opponent's" | "your"
  has: string; // "have" | "has"
  kept: string; // "you kept" | "cashmob kept"
}

function getPronouns(
  isUserMove: boolean,
  moverName?: string,
  opponentName?: string,
  isOpponentUser = false
): Pronouns {
  if (isUserMove) {
    return {
      Subj: 'You',
      subj: 'you',
      Poss: 'Your',
      poss: 'your',
      oppSubj: opponentName || 'your opponent',
      oppPoss: opponentName ? `${opponentName}'s` : "your opponent's",
      has: 'have',
      kept: 'you kept',
    };
  }
  const name = moverName || 'The opponent';
  const opp = isOpponentUser ? 'you' : opponentName || 'the opponent';
  const oppPoss = isOpponentUser ? 'your' : opponentName ? `${opponentName}'s` : "the opponent's";
  return {
    Subj: name,
    subj: name,
    Poss: `${name}'s`,
    poss: 'their',
    oppSubj: opp,
    oppPoss,
    has: 'has',
    kept: `${name} kept`,
  };
}

function buildClockAdviceSuffix(
  clockInfo: MoveClockInfo | undefined,
  san: string,
  speed: string | undefined,
  p: Pronouns,
  isUserMove: boolean
): string {
  if (!clockInfo || clockInfo.timeSpentSec === undefined) return '';
  const spentStr = formatTimeSpent(clockInfo.timeSpentSec);
  const leftStr = formatClockSec(clockInfo.clockAfterSec);
  const speedLabel = speed ? `${speed} ` : '';
  const isRapidOrClassical = speed === 'rapid' || speed === 'classical';
  const isBullet = speed === 'bullet' || speed === 'ultraBullet';

  switch (clockInfo.usageTag) {
    case 'smart_premove':
      return isUserMove
        ? ` Clean premove (0.0s)! Saving clock on predictable, safe moves like this is sharp technique.`
        : ` (${p.Subj} premoved ${san} cleanly in 0.0s.)`;
    case 'premove_error':
      if (!isUserMove) {
        return ` (${p.Subj} premoved ${san} and walked into trouble!)`;
      }
      if (clockInfo.pressure === 'scramble' || clockInfo.pressure === 'flagging') {
        return ` Premove slip under time pressure (${leftStr} left) — when flagging, stick to safe king moves, automatic recaptures, or retreats that can't get trapped.`;
      }
      return ` Premove warning: you premoved ${san} with ${leftStr} still on the clock and walked into trouble. Premoving is great for safe opening setups, obvious recaptures, and clean endgame pushes, but pause to see ${p.oppPoss} reply before committing in sharp positions!`;
    case 'clock_as_weapon': {
      const oppLeft = formatClockSec(clockInfo.opponentClockSec);
      return isUserMove
        ? ` Smart clock pressure! With ${leftStr} to ${p.oppSubj}'s ${oppLeft}, playing ${san} in ${spentStr} uses the clock as a weapon and forces them to burn precious time.`
        : ` ${p.Subj} used the clock as a weapon here (${leftStr} vs ${oppLeft}), moving in ${spentStr} to keep time pressure on.`;
    }
    case 'fast_precision':
      return isBullet
        ? ` Lightning-fast bullet find (${spentStr})!`
        : ` Sharp and fast (${spentStr}) — great pattern recognition!`;
    case 'overthought':
      if (!isUserMove) {
        return ` (${p.Subj} spent ${spentStr} here, leaving ${leftStr} on the clock.)`;
      }
      return isBullet
        ? ` Bullet time tip: spending ${spentStr} on a routine move in Bullet is costly (${leftStr} left) — playing a simple solid move in a couple seconds keeps your clock healthy.`
        : ` Time tip: you spent ${spentStr} here${
            clockInfo.pctOfRemainingClock
              ? ` (${clockInfo.pctOfRemainingClock}% of your clock, ${leftStr} left)`
              : ''
          } on a non-critical move. In a ${speedLabel}game, playing a simple solid move in ~5 seconds is often better practically so you save your clock for critical moments.`;
    case 'rushed_error':
      if (!isUserMove) {
        return ` (${p.Subj} rushed ${san} in ${spentStr} with ${leftStr} still left!)`;
      }
      return isRapidOrClassical
        ? ` ${speed === 'classical' ? 'Classical' : 'Rapid'} clock check: you played ${san} in just ${spentStr} with ${leftStr} left! In ${speedLabel}games you have plenty of time — pause 10 seconds for a blunder check.`
        : ` Clock check: you played ${san} in just ${spentStr} with ${leftStr} still on the clock — take a few extra seconds to check for tactics before moving!`;
    case 'clutch_time_trouble':
      return ` Clutch ${speedLabel}find under heavy time pressure (only ${leftStr} left, played in ${spentStr})!`;
    case 'practical_time_trouble':
      return ` Practical ${speedLabel}choice in time trouble (${leftStr} left).`;
    default:
      return '';
  }
}

/**
 * Deterministic Clock-Aware & Perspective-Aware Coach NLG.
 * Clearly distinguishes YOUR moves vs. YOUR OPPONENT'S moves!
 */
function describeBestMoveBenefit(
  fenBefore?: string,
  bestMoveUci?: string,
  bestMoveSan?: string
): string {
  if (!fenBefore || !bestMoveUci || bestMoveUci.length < 4) return '';
  try {
    const ch = new Chess(fenBefore);
    const fromSq = bestMoveUci.slice(0, 2) as Square;
    const toSq = bestMoveUci.slice(2, 4) as Square;
    const moved = ch.get(fromSq);
    const captured = ch.get(toSq);
    if (!moved) return '';
    if (bestMoveSan === 'O-O' || bestMoveSan === 'O-O-O') {
      return ' — it tucks the king safely away and brings the rook into play';
    }
    if (captured && PIECE_LABEL[captured.type]) {
      return ` — it wins the ${PIECE_LABEL[captured.type]} on ${toSq}`;
    }
    if (bestMoveSan?.includes('+')) {
      return ' — it seizes the initiative with check';
    }
    if (
      (moved.type === 'n' || moved.type === 'b') &&
      ((moved.color === 'w' && fromSq[1] === '1') || (moved.color === 'b' && fromSq[1] === '8'))
    ) {
      return ` — it develops the ${PIECE_LABEL[moved.type]} to an active square`;
    }
    if (CENTER_SQUARES_COACH.has(toSq)) {
      return ' — it fights for control of the center';
    }
    return '';
  } catch {
    return '';
  }
}

const CENTER_SQUARES_COACH = new Set(['d4', 'e4', 'd5', 'e5']);

export function generateCoachNote(input: CoachInput): CoachOutput {
  const {
    san,
    bestMoveSan,
    classificationEffective,
    wasForgivenByElo,
    motifs,
    clockInfo,
    speed,
    effectiveElo,
    openingName,
    isUserMove = true,
    isOpponentUser = false,
    moverName,
    opponentName,
    fenBefore,
    fenAfter,
    uci,
    bestMoveUci,
    prevMoveUci,
    prevMoveWasCapture,
    winPctBefore,
    mateBefore,
    mateAfter,
    refutationLineSan,
    explanationStyle = 'detailed',
  } = input;

  const routineCtx: RoutineMoveContext | null =
    fenBefore && fenAfter && uci
      ? detectRoutineMoveContext({
          fenBefore,
          fenAfter,
          mover: fenBefore.split(' ')[1] === 'b' ? 'b' : 'w',
          playedUci: uci,
          prevMoveUci,
          prevMoveWasCapture,
          motifs,
        })
      : null;

  const isSimple = explanationStyle === 'simple';
  const p = getPronouns(isUserMove, moverName, opponentName, isOpponentUser);
  const headline = HEADLINES[classificationEffective];
  const clockSuffix = buildClockAdviceSuffix(clockInfo, san, speed, p, isUserMove);
  const actionDesc = isSimple ? null : describeMoveAction(fenBefore, fenAfter, uci, san);
  const topThreatSan = refutationLineSan?.[0];

  if (wasForgivenByElo) {
    const missedMate = motifs.find((m) => m.motif === 'missed_mate_in_n');
    if (
      clockInfo &&
      (clockInfo.pressure === 'scramble' ||
        clockInfo.pressure === 'flagging' ||
        clockInfo.isFastTimeControl)
    ) {
      const leftStr = formatClockSec(clockInfo.clockAfterSec);
      return {
        headline: clockInfo.isFastTimeControl ? 'Practical Bullet Move' : 'Practical Time-Trouble Move',
        explanation: `With ${leftStr} left, ${isUserMove ? 'your' : p.Poss} move ${san} is practical and safe under clock pressure. (Bonus: ${bestMoveSan} was the deeper engine idea if you want to click Explain Best Move.)`,
      };
    }
    if (missedMate && missedMate.mateIn) {
      return {
        headline: 'Solid Move (Hidden Mate)',
        explanation: `${p.Poss} move ${san} is totally fine for ${effectiveElo} Elo — ${p.kept} ${p.poss} pieces safe. (Bonus tip: there was a hidden Mate in ${missedMate.mateIn} starting with ${bestMoveSan}!)` + clockSuffix,
      };
    }
    return {
      headline,
      explanation: `${p.Poss} move ${san} is totally fine for ${effectiveElo} Elo — ${p.kept} ${p.poss} pieces safe. (Bonus tip: the engine preferred a deeper line starting with ${bestMoveSan}.)` + clockSuffix,
    };
  }

  const hanging = motifs.find((m) => m.motif === 'hanging_piece');
  const missedFree = motifs.find((m) => m.motif === 'missed_free_piece');
  const missedM1 = motifs.find((m) => m.motif === 'missed_mate_in_1');
  const walkedIntoM1 = motifs.find((m) => m.motif === 'mate_in_1' && (m.mateIn ?? 0) < 0);
  const deliveredBackRank = motifs.find((m) => m.motif === 'back_rank_mate');
  const deliveredMate = motifs.find((m) => m.motif === 'mate_in_1' && m.mateIn === 1);
  const fork = motifs.find((m) => m.motif === 'fork');
  const pin = motifs.find((m) => m.motif === 'pin');
  const skewer = motifs.find((m) => m.motif === 'skewer');
  const doubleCheck = motifs.find((m) => m.motif === 'double_check');
  const winsExchange = motifs.find((m) => m.motif === 'wins_exchange');
  const preventsMate = motifs.find((m) => m.motif === 'prevents_mate');
  const discCheck = motifs.find((m) => m.motif === 'discovered_check');
  const bestBenefit = describeBestMoveBenefit(fenBefore, bestMoveUci, bestMoveSan);
  const discAttack = motifs.find((m) => m.motif === 'discovered_attack');
  const missedFork = motifs.find((m) => m.motif === 'missed_fork');
  const missedPin = motifs.find((m) => m.motif === 'missed_pin');
  const missedSkewer = motifs.find((m) => m.motif === 'missed_skewer');
  const missedDisc = motifs.find((m) => m.motif === 'missed_discovered_attack');
  const missedPromo = motifs.find((m) => m.motif === 'missed_promotion');
  const allowedFork = motifs.find((m) => m.motif === 'allowed_fork');
  const allowedPin = motifs.find((m) => m.motif === 'allowed_pin');
  const allowedSkewer = motifs.find((m) => m.motif === 'allowed_skewer');
  const allowedDisc = motifs.find((m) => m.motif === 'allowed_discovered_attack');
  const allowedPromo = motifs.find((m) => m.motif === 'allowed_promotion');
  const sac = motifs.find((m) => m.motif === 'sacrifice');
  const promo = motifs.find((m) => m.motif === 'promotion');
  const missedMN = motifs.find((m) => m.motif === 'missed_mate_in_n');
  const stalemateBlunder = motifs.find((m) => m.motif === 'stalemate_blunder');
  const threwWinToDraw = motifs.find((m) => m.motif === 'threw_win_to_draw');
  const forcedStalemate = motifs.find((m) => m.motif === 'forced_stalemate');
  const missedStalemate = motifs.find((m) => m.motif === 'missed_stalemate');
  const stalemateTrap = motifs.find((m) => m.motif === 'stalemate_trap');
  const doubledPawns = motifs.find((m) => m.motif === 'doubled_pawns_forced');
  const isolatedPawn = motifs.find((m) => m.motif === 'isolated_pawn_forced');
  const defensivePawnWall = motifs.find((m) => m.motif === 'defensive_pawn_wall');
  const connectedPassed = motifs.find((m) => m.motif === 'connected_passed_pawns');
  const passedPawn = motifs.find((m) => m.motif === 'passed_pawn_created');
  const pawnBreak = motifs.find((m) => m.motif === 'pawn_break');
  const spaceGain = motifs.find((m) => m.motif === 'space_gain');
  const rook7th = motifs.find((m) => m.motif === 'rook_on_seventh');
  const doubledRooks = motifs.find((m) => m.motif === 'doubled_rooks_battery');
  const qbBattery = motifs.find((m) => m.motif === 'queen_bishop_battery');
  const connectedRooks = motifs.find((m) => m.motif === 'connected_rooks');
  const fianchetto = motifs.find((m) => m.motif === 'fianchetto');
  const openFile = motifs.find((m) => m.motif === 'open_file_seized');
  const bishopPair = motifs.find((m) => m.motif === 'bishop_pair_won');
  const outpost = motifs.find((m) => m.motif === 'outpost_knight');
  const blockade = motifs.find((m) => m.motif === 'blockade_passed_pawn');
  const centralized = motifs.find((m) => m.motif === 'centralized_piece');
  const simplification = motifs.find((m) => m.motif === 'simplification_trade');
  const luft = motifs.find((m) => m.motif === 'prophylactic_luft');
  const kingActive = motifs.find((m) => m.motif === 'endgame_king_activation');
  const opposition = motifs.find((m) => m.motif === 'king_opposition');
  const castled = motifs.find((m) => m.motif === 'king_safety_castle');

  if (deliveredBackRank) {
    return {
      headline: 'Checkmate! (Back Rank)',
      explanation: `${p.Subj} delivered a classic back-rank checkmate with ${san}!`,
    };
  }
  if (deliveredMate) {
    return {
      headline: 'Checkmate!',
      explanation: `${p.Subj} finished the game with checkmate (${san}).`,
    };
  }

  // ===== Priority Forced-Checkmate & Mating-Attack Awareness =====
  // Always surface forced checkmate attacks, missed mates, and allowed mates BEFORE routine positional motifs!
  if (typeof mateAfter === 'number' && mateAfter < 0 && (mateBefore == null || mateBefore >= 0)) {
    const mIn = Math.abs(mateAfter);
    if (mIn === 1) {
      return {
        headline: 'Allows Checkmate in 1!',
        explanation: `${san} walks straight into checkmate on the next move! ${bestMoveSan} was needed to defend.${clockSuffix}`,
      };
    }
    return {
      headline: `Allows Forced Mate (M${mIn})`,
      explanation: `${san} allows ${p.oppSubj} to force checkmate in ${mIn} moves. ${bestMoveSan} held the position together.${clockSuffix}`,
    };
  }

  if (typeof mateBefore === 'number' && mateBefore > 0 && (mateAfter == null || mateAfter <= 0)) {
    return {
      headline: mateBefore === 1 ? 'Missed Checkmate in 1' : `Missed Forced Mate (M${mateBefore})`,
      explanation:
        mateBefore === 1
          ? `${san} misses checkmate in one move — ${bestMoveSan} won on the spot!${clockSuffix}`
          : `${san} lets a forced checkmate in ${mateBefore} slip away — ${bestMoveSan} started the winning mating sequence!${clockSuffix}`,
    };
  }

  if (typeof mateBefore === 'number' && mateBefore === 1 && typeof mateAfter === 'number' && mateAfter > 1) {
    return {
      headline: 'Missed Immediate Mate',
      explanation: `${san} keeps a winning attack (mate in ${mateAfter}), though ${bestMoveSan} delivered checkmate immediately!${clockSuffix}`,
    };
  }

  if (typeof mateAfter === 'number' && mateAfter > 0) {
    const newlyForced = mateBefore == null || mateBefore <= 0;
    if (mateAfter === 1) {
      return {
        headline: 'Unstoppable Mate in 1!',
        explanation: newlyForced
          ? `${san} sets up an unstoppable checkmate on the very next move!${clockSuffix}`
          : `${san} closes the mating net — checkmate is unstoppable next move!${clockSuffix}`,
      };
    }
    return {
      headline: newlyForced ? `Forces Checkmate (M${mateAfter})` : `Mating Attack (M${mateAfter})`,
      explanation: newlyForced
        ? `${san} launches a decisive checkmate attack, forcing mate in ${mateAfter} moves!${clockSuffix}`
        : `${san} keeps the king trapped and continues the forced checkmate sequence (mate in ${mateAfter}).${clockSuffix}`,
    };
  }
  if (classificationEffective === 'book') {
    return {
      headline,
      explanation: isSimple
        ? `${san} is a book move.${clockSuffix}`
        : openingName
        ? `${san} is a book move. This is standard opening theory in the ${openingName}.${clockSuffix}`
        : `${san} is a book move. This follows standard opening theory.${clockSuffix}`,
    };
  }
  if (classificationEffective === 'forced') {
    return {
      headline,
      explanation: isSimple
        ? `${san} was the only legal move.${clockSuffix}`
        : `${san} is forced — it was ${p.poss} only legal move in this position.${clockSuffix}`,
    };
  }
  if (forcedStalemate) {
    const isBrilliantSave = classificationEffective === 'brilliant';
    const captureHint = forcedStalemate.targetPiece
      ? ` If ${p.oppSubj} captures with ${forcedStalemate.targetPiece}, it's instant stalemate!`
      : '';
    return {
      headline: isBrilliantSave ? 'Brilliant Forced Stalemate!!' : 'Forced Stalemate!',
      explanation: `${san} is a ${isBrilliantSave ? 'brilliant ' : ''}stalemate resource that saves a losing endgame!${captureHint}${clockSuffix}`,
    };
  }
  if (classificationEffective === 'brilliant') {
    return {
      headline,
      explanation:
        (sac
          ? `${san} is a brilliant move!! ${p.Subj} sacrificed a ${sac.piece} for a decisive tactical advantage. Click Explain Best Move to see why it works.`
          : `${san} is a brilliant move!! ${p.Subj} found a rare tactical resource.`) + clockSuffix,
    };
  }
  if (classificationEffective === 'great') {
    const isDefensiveSave = typeof winPctBefore === 'number' && winPctBefore < 45;
    return {
      headline,
      explanation: isDefensiveSave
        ? `${san} is a great defensive find! It was the only move that keeps ${isUserMove ? 'you' : p.subj} in the game.${clockSuffix}`
        : `${san} is a sharp find! It was the only move that maintains ${p.poss} advantage here.${clockSuffix}`,
    };
  }

  // Context-aware phrasing for routine recaptures, check escapes, simple retreats, and obvious free captures
  if (
    routineCtx &&
    (classificationEffective === 'best' ||
      classificationEffective === 'excellent' ||
      classificationEffective === 'good')
  ) {
    if (routineCtx.kind === 'recapture') {
      const capLabel = routineCtx.capturedPieceName ?? 'piece';
      const sq = routineCtx.targetSquare ?? '';
      const variant = (sq.charCodeAt(0) + (sq.charCodeAt(1) || 0)) % 3;
      const simpleLines = [
        `${san} is a natural recapture on ${sq}.`,
        `${san} completes the trade on ${sq}.`,
        `${san} is a logical recapture on ${sq}.`,
      ];
      const detailLines = [
        `${san} is a straightforward recapture, taking back the ${capLabel} on ${sq} to complete the trade and keep material balanced.`,
        `${san} cleanly recaptures the ${capLabel} on ${sq}, keeping the material count level.`,
        `${san} is a natural recapture on ${sq}, finishing the exchange on equal terms.`,
      ];
      return {
        headline: variant === 1 ? 'Clean Recapture' : 'Natural Recapture',
        explanation: `${isSimple ? simpleLines[variant] : detailLines[variant]}${clockSuffix}`,
      };
    }
    if (routineCtx.kind === 'routine_check_evasion') {
      const sq = routineCtx.targetSquare ?? '';
      if (routineCtx.capturedPieceName) {
        return {
          headline: 'Clean Response to Check',
          explanation: `${san} gets out of check cleanly by removing the attacking ${routineCtx.capturedPieceName} on ${sq}.${clockSuffix}`,
        };
      }
      if (routineCtx.pieceName === 'king') {
        return {
          headline: 'Safe King Escape',
          explanation: `${san} answers the check sensibly, stepping the king to safety on ${sq}.${clockSuffix}`,
        };
      }
      return {
        headline: 'Solid Block',
        explanation: `${san} cleanly blocks the check on ${sq}.${clockSuffix}`,
      };
    }
    if (routineCtx.kind === 'obvious_free_capture') {
      const capLabel = routineCtx.capturedPieceName ?? 'piece';
      const sq = routineCtx.targetSquare ?? '';
      return {
        headline: 'Wins Free Material',
        explanation: `${p.Subj} spotted the blunder and won the undefended ${capLabel} on ${sq} with ${san}.${clockSuffix}`,
      };
    }
    if (routineCtx.kind === 'simple_retreat') {
      const pLabel = routineCtx.pieceName ?? 'piece';
      const sq = routineCtx.targetSquare ?? '';
      const variant = (sq.charCodeAt(0) + (sq.charCodeAt(1) || 0)) % 3;
      const lines = [
        `${san} moves ${p.poss} attacked ${pLabel} out of danger to ${sq}.`,
        `${san} safely retreats the ${pLabel} to ${sq}, avoiding the threat.`,
        `${san} tucks the ${pLabel} back to ${sq} where it is safe from attack.`,
      ];
      return {
        headline: variant === 1 ? 'Safe Retreat' : 'Sensible Retreat',
        explanation: `${lines[variant]}${clockSuffix}`,
      };
    }
  }
  const isNegativeMove =
    classificationEffective === 'inaccuracy' ||
    classificationEffective === 'mistake' ||
    classificationEffective === 'miss' ||
    classificationEffective === 'blunder';

  if (stalemateBlunder) {
    return {
      headline: 'Blunder (Stalemate!)',
      explanation: `${san} accidentally stalemates ${p.oppSubj} from a winning position! ${bestMoveSan} kept the win.${clockSuffix}`,
    };
  }
  if (threwWinToDraw && isNegativeMove) {
    return {
      headline: 'Threw Away Win (Allows Draw)',
      explanation: `${san} lets a winning position slip into a draw (0.00)! ${bestMoveSan} kept the winning advantage${bestBenefit}.${clockSuffix}`,
    };
  }
  if (missedStalemate && isNegativeMove) {
    return {
      headline: 'Missed Stalemate Save!',
      explanation: `${san} misses a miraculous stalemate resource in a losing endgame! ${bestMoveSan} saved the game by forcing stalemate.${clockSuffix}`,
    };
  }
  if (stalemateTrap && !isNegativeMove) {
    const trapMove = stalemateTrap.targetPiece;
    return {
      headline: 'Sneaky Stalemate Trap!',
      explanation: trapMove
        ? `Clever stalemate swindle with ${san}! Even in a losing endgame, if ${p.oppSubj} gets greedy and plays ${trapMove}, it's instant stalemate (classic Rosen-trap style trickery)!${clockSuffix}`
        : `Smart practical try with ${san} in a losing endgame — setting up a stalemate trap forces ${p.oppSubj} to stay sharp!${clockSuffix}`,
    };
  }
  if (isNegativeMove && walkedIntoM1) {
    return {
      headline: 'Blunder (Allowed Mate in 1)',
      explanation: `${san} is a blunder. It allows ${p.oppSubj} to deliver checkmate on the next move! ${bestMoveSan} defended against mate.${clockSuffix}`,
    };
  }
  if (isNegativeMove && missedM1) {
    return {
      headline: 'Missed Checkmate in 1',
      explanation: `${san} is a miss. ${p.Subj} had checkmate in one move with ${bestMoveSan}!${clockSuffix}`,
    };
  }
  if (isNegativeMove && allowedFork) {
    const ref0 = refutationLineSan?.[0];
    return {
      headline: `${headline} (Allows Fork!)`,
      explanation: `${san} is a ${classificationEffective}. It walks into a fork${
        ref0 ? ` — ${p.oppSubj} can play ${ref0}` : ''
      }, attacking ${allowedFork.targetPiece} at once! ${bestMoveSan} avoided it.${clockSuffix}`,
    };
  }
  if (isNegativeMove && allowedSkewer) {
    const ref0 = refutationLineSan?.[0];
    return {
      headline: `${headline} (Allows Skewer)`,
      explanation: `${san} is a ${classificationEffective}. It allows a skewer${
        ref0 ? ` with ${ref0}` : ''
      } (${allowedSkewer.targetPiece}). ${bestMoveSan} was much safer.${clockSuffix}`,
    };
  }
  if (isNegativeMove && allowedDisc) {
    const ref0 = refutationLineSan?.[0];
    return {
      headline: `${headline} (Allows Discovered Attack)`,
      explanation: `${san} is a ${classificationEffective}. It lets ${p.oppSubj} unleash a discovered attack${
        ref0 ? ` with ${ref0}` : ''
      } against ${p.poss} ${allowedDisc.targetPiece}. ${bestMoveSan} prevented it.${clockSuffix}`,
    };
  }
  if (isNegativeMove && allowedPin) {
    const ref0 = refutationLineSan?.[0];
    return {
      headline: `${headline} (Allows Pin)`,
      explanation: `${san} is a ${classificationEffective}. It lets ${p.oppSubj} pin ${allowedPin.targetPiece}${
        ref0 ? ` with ${ref0}` : ''
      }. ${bestMoveSan} was better.${clockSuffix}`,
    };
  }
  if (isNegativeMove && allowedPromo) {
    const ref0 = refutationLineSan?.[0];
    return {
      headline: `${headline} (Allows Promotion)`,
      explanation: `${san} is a ${classificationEffective}. It lets ${p.oppSubj} promote to a ${allowedPromo.piece}${
        ref0 ? ` (${ref0})` : ''
      }. ${bestMoveSan} stopped the pawn.${clockSuffix}`,
    };
  }
  if (isNegativeMove && hanging) {
    return {
      headline: `${headline} (Hanging Piece)`,
      explanation: `${san} is a ${classificationEffective}. It leaves ${p.poss} ${hanging.piece} on ${hanging.square} undefended and allows ${p.oppSubj} to capture it. A better move was ${bestMoveSan}.${clockSuffix}`,
    };
  }
  if (isNegativeMove && missedFork) {
    return {
      headline: `${headline} (Missed Fork!)`,
      explanation: `${san} is a ${classificationEffective}. ${p.Subj} missed a strong fork with ${bestMoveSan}, attacking ${missedFork.targetPiece} at the same time!${clockSuffix}`,
    };
  }
  if (isNegativeMove && missedSkewer) {
    return {
      headline: `${headline} (Missed Skewer)`,
      explanation: `${san} is a ${classificationEffective}. ${p.Subj} missed a winning skewer with ${bestMoveSan} (${missedSkewer.targetPiece})!${clockSuffix}`,
    };
  }
  if (isNegativeMove && missedDisc) {
    return {
      headline: `${headline} (Missed Discovered Attack)`,
      explanation: `${san} is a ${classificationEffective}. ${p.Subj} missed a discovered attack starting with ${bestMoveSan}, targeting the ${missedDisc.targetPiece}!${clockSuffix}`,
    };
  }
  if (isNegativeMove && missedPin) {
    return {
      headline: `${headline} (Missed Pin)`,
      explanation: `${san} is a ${classificationEffective}. ${p.Subj} missed a strong pin with ${bestMoveSan} (${missedPin.targetPiece}).${clockSuffix}`,
    };
  }
  if (isNegativeMove && missedPromo) {
    return {
      headline: `${headline} (Missed Promotion)`,
      explanation: `${san} is a ${classificationEffective}. ${p.Subj} could have promoted to a ${missedPromo.piece} with ${bestMoveSan}!${clockSuffix}`,
    };
  }
  if (isNegativeMove && missedFree) {
    return {
      headline: `${headline} (Free Piece)`,
      explanation: `${san} is a ${classificationEffective}. ${p.oppSubj === 'you' ? 'You' : p.oppSubj} left a ${missedFree.targetPiece} on ${missedFree.targetSquare} hanging — ${p.subj} could have won it for free with ${bestMoveSan}.${clockSuffix}`,
    };
  }
  if (
    missedMN &&
    (classificationEffective === 'miss' ||
      classificationEffective === 'blunder' ||
      classificationEffective === 'mistake')
  ) {
    return {
      headline: `Missed Mate in ${missedMN.mateIn}`,
      explanation: `${san} is a ${classificationEffective}. ${p.Subj} missed a forced checkmate in ${missedMN.mateIn} starting with ${bestMoveSan}.${clockSuffix}`,
    };
  }

  if (preventsMate && !isNegativeMove) {
    return {
      headline: 'Clutch Defense! (Stops Mate)',
      explanation: `${san} neutralizes ${p.oppPoss} checkmate threat and keeps ${isUserMove ? 'you' : p.subj} in the fight!${clockSuffix}`,
    };
  }
  if (doubleCheck && (classificationEffective === 'best' || classificationEffective === 'excellent' || classificationEffective === 'good')) {
    return {
      headline: `${headline} (Double Check!!)`,
      explanation: `${p.Subj} unleashed a devastating double check with ${san} — only a king move can answer!${clockSuffix}`,
    };
  }
  if (discCheck && (classificationEffective === 'best' || classificationEffective === 'excellent' || classificationEffective === 'good')) {
    return {
      headline: `${headline} (Discovered Check!)`,
      explanation: `${p.Subj} played ${san}, unleashing a dangerous discovered check with the ${discCheck.piece}!${clockSuffix}`,
    };
  }
  if (discAttack && (classificationEffective === 'best' || classificationEffective === 'excellent' || classificationEffective === 'good')) {
    return {
      headline: `${headline} (Discovered Attack!)`,
      explanation: `${p.Subj} played ${san}, uncovering a discovered attack on ${p.oppPoss} ${discAttack.targetPiece} on ${discAttack.targetSquare}!${clockSuffix}`,
    };
  }
  if (fork && (classificationEffective === 'best' || classificationEffective === 'excellent' || classificationEffective === 'good')) {
    return {
      headline: `${headline} (Fork!)`,
      explanation: `${p.Subj} played ${san}, creating a strong fork attacking the ${fork.targetPiece}.${clockSuffix}`,
    };
  }
  if (pin && (classificationEffective === 'best' || classificationEffective === 'excellent' || classificationEffective === 'good')) {
    return {
      headline: `${headline} (Pin)`,
      explanation: `${p.Subj} played ${san}, pinning the ${pin.targetPiece}.${clockSuffix}`,
    };
  }
  if (skewer && (classificationEffective === 'best' || classificationEffective === 'excellent' || classificationEffective === 'good')) {
    return {
      headline: `${headline} (Skewer!)`,
      explanation: `${p.Subj} played ${san}, skewering the ${skewer.targetPiece}.${clockSuffix}`,
    };
  }
  if (winsExchange && (classificationEffective === 'best' || classificationEffective === 'excellent' || classificationEffective === 'good')) {
    return {
      headline: `${headline} (Wins the Exchange!)`,
      explanation: `${p.Subj} played ${san}, winning the exchange (rook for ${winsExchange.piece}) on ${winsExchange.square}!${clockSuffix}`,
    };
  }
  if (promo) {
    return {
      headline: `${headline} (Promotion)`,
      explanation: `${p.Subj} promoted a pawn to a ${promo.piece} on ${promo.square}!${clockSuffix}`,
    };
  }

  // In Simple mode, skip dense positional motif jargon and give crisp beginner-friendly Chess.com lines
  if (isSimple) {
    switch (classificationEffective) {
      case 'best':
        return {
          headline,
          explanation: `Well done! ${san} is the best move.${clockSuffix}`,
        };
      case 'excellent':
        return {
          headline,
          explanation: `Well done! ${san} is an excellent move.${clockSuffix}`,
        };
      case 'good':
        return {
          headline,
          explanation: `${san} is a good move.${clockSuffix}`,
        };
      case 'inaccuracy':
        return {
          headline,
          explanation: `${san} is an inaccuracy. ${bestMoveSan} was a bit better.${clockSuffix}`,
        };
      case 'mistake':
        return {
          headline,
          explanation: `${san} is a mistake. ${bestMoveSan} was much better.${clockSuffix}`,
        };
      case 'miss':
        return {
          headline,
          explanation: `${san} is a miss. ${bestMoveSan} was a big opportunity.${clockSuffix}`,
        };
      case 'blunder':
        return {
          headline,
          explanation: `${san} is a blunder! ${bestMoveSan} was much safer.${clockSuffix}`,
        };
      default:
        return {
          headline,
          explanation: `${p.Subj} played ${san}; ${bestMoveSan} was best.${clockSuffix}`,
        };
    }
  }

  // Positional & Strategic credit (Chess.com-style positional coaching!)
  const isPositiveMove =
    classificationEffective === 'best' ||
    classificationEffective === 'excellent' ||
    classificationEffective === 'good';

  if (isPositiveMove) {
    if (defensivePawnWall) {
      return {
        headline: `${headline} (Protective Pawn Wall)`,
        explanation: `${san} accepts doubled pawns to build a protective pawn wall shielding ${p.poss} king — in positions like this, doubled pawns are a defensive strength, not a weakness!${clockSuffix}`,
      };
    }
    if (doubledPawns && isolatedPawn) {
      return {
        headline: `${headline} (Damaged Pawn Structure!)`,
        explanation: `${p.Subj} played ${san}, forcing both doubled and isolated pawns on ${p.oppSubj} — creating permanent long-term targets!${clockSuffix}`,
      };
    }
    if (doubledPawns) {
      return {
        headline: `${headline} (Forced Doubled Pawns)`,
        explanation: `${san} forces doubled pawns in ${p.oppPoss} camp, weakening their pawn structure for the middlegame and endgame.${clockSuffix}`,
      };
    }
    if (isolatedPawn) {
      return {
        headline: `${headline} (Created Isolated Pawn)`,
        explanation: `${san} saddles ${p.oppSubj} with an isolated pawn that can't be defended by neighboring pawns — a great positional target!${clockSuffix}`,
      };
    }
    if (bishopPair) {
      return {
        headline: `${headline} (Won Bishop Pair)`,
        explanation: `${p.Subj} secured the bishop pair advantage with ${san}, giving long-term control over both light and dark squares.${clockSuffix}`,
      };
    }
    if (rook7th) {
      return {
        headline: `${headline} (Rook on the 7th!)`,
        explanation: `${san} invades the 7th rank on ${rook7th.square}, tying down ${p.oppPoss} king and attacking pawns from behind.${clockSuffix}`,
      };
    }
    if (connectedPassed) {
      return {
        headline: `${headline} (Connected Passed Pawns!)`,
        explanation: `${san} creates or pushes connected passed pawns on ${connectedPassed.square} — one of the strongest winning assets in chess!${clockSuffix}`,
      };
    }
    if (opposition) {
      return {
        headline: `${headline} (King Opposition!)`,
        explanation: `${san} seizes direct king opposition on ${opposition.square}, restricting ${p.oppPoss} king in this endgame.${clockSuffix}`,
      };
    }
    if (doubledRooks) {
      return {
        headline: `${headline} (Doubled Rooks Battery)`,
        explanation: `${san} doubles the rooks on the ${doubledRooks.square?.[0]}-file, building overwhelming pressure along the file.${clockSuffix}`,
      };
    }
    if (qbBattery) {
      return {
        headline: `${headline} (Queen-Bishop Battery)`,
        explanation: `${san} aligns a dangerous Queen and Bishop battery along the diagonal!${clockSuffix}`,
      };
    }
    if (blockade) {
      return {
        headline: `${headline} (Blockade!)`,
        explanation: `${san} establishes a textbook blockade on ${blockade.square}, stopping ${p.oppPoss} weak pawn on ${blockade.targetSquare} dead in its tracks.${clockSuffix}`,
      };
    }
    if (simplification) {
      return {
        headline: `${headline} (Smart Simplification)`,
        explanation: `${san} trades down pieces while ahead in material — clean technique to convert the advantage without counterplay.${clockSuffix}`,
      };
    }
    if (passedPawn) {
      return {
        headline: `${headline} (Passed Pawn)`,
        explanation: `${san} advances a dangerous passed pawn to ${passedPawn.square} with no enemy pawns left to stop it!${clockSuffix}`,
      };
    }
    if (outpost) {
      return {
        headline: `${headline} (Knight Outpost)`,
        explanation: `${san} plants the knight on a strong central outpost on ${outpost.square}, supported by a pawn and dominating the board.${clockSuffix}`,
      };
    }
    if (connectedRooks) {
      return {
        headline: `${headline} (Connected Rooks)`,
        explanation: `${san} completes development and connects ${p.poss} rooks on the back rank so they defend each other.${clockSuffix}`,
      };
    }
    if (fianchetto) {
      return {
        headline: `${headline} (Fianchetto)`,
        explanation: `${san} fianchettoes the bishop onto ${fianchetto.square}, controlling the long diagonal while guarding the king.${clockSuffix}`,
      };
    }
    if (kingActive) {
      return {
        headline: `${headline} (Active Endgame King)`,
        explanation: `${san} marches ${p.poss} king toward the center (${kingActive.square}) — in the endgame, the king becomes a powerful fighting piece!${clockSuffix}`,
      };
    }
    if (pawnBreak) {
      return {
        headline: `${headline} (Pawn Break)`,
        explanation: `${san} launches a timely pawn break on ${pawnBreak.square} to challenge ${p.oppPoss} pawn structure and open lines.${clockSuffix}`,
      };
    }
    if (luft) {
      return {
        headline: `${headline} (Prophylactic Luft)`,
        explanation: `${san} creates a safe escape square ("luft") for ${p.poss} king, neutralizing future back-rank checkmate threats.${clockSuffix}`,
      };
    }
    if (openFile) {
      return {
        headline: `${headline} (Open File)`,
        explanation: `${san} seizes control of the open ${openFile.square?.[0]}-file with the rook, activating it immediately.${clockSuffix}`,
      };
    }
    if (centralized) {
      return {
        headline: `${headline} (Centralized Piece)`,
        explanation: `${san} centralizes the piece onto ${centralized.square}, maximizing its scope across the entire board.${clockSuffix}`,
      };
    }
    if (spaceGain) {
      return {
        headline: `${headline} (Space Advantage)`,
        explanation: `${san} claims valuable space on ${spaceGain.square}, cramping ${p.oppPoss} pieces.${clockSuffix}`,
      };
    }
    if (castled) {
      return {
        headline: `${headline} (King Safety)`,
        explanation: `${san} tucks ${p.poss} king safely away while bringing the rook into the game.${clockSuffix}`,
      };
    }
  }

  switch (classificationEffective) {
    case 'best':
      return {
        headline:
          clockInfo?.usageTag === 'overthought'
            ? 'Best Move (Slow)'
            : clockInfo?.usageTag === 'fast_precision'
            ? 'Best Move (Fast!)'
            : headline,
        explanation: `${san} is the best move.${actionDesc ? ` ${actionDesc}` : ''}${clockSuffix}`,
      };
    case 'excellent':
      return {
        headline:
          clockInfo?.usageTag === 'overthought'
            ? 'Excellent Move (Slow)'
            : clockInfo?.usageTag === 'fast_precision'
            ? 'Excellent Move (Fast!)'
            : headline,
        explanation: `${san} is an excellent move.${actionDesc ? ` ${actionDesc}` : ''}${
          bestMoveSan && bestMoveSan !== san ? ` ${bestMoveSan} was slightly more accurate.` : ''
        }${clockSuffix}`,
      };
    case 'good':
      return {
        headline,
        explanation: `${san} is a good move.${actionDesc ? ` ${actionDesc}` : ''}${
          bestMoveSan && bestMoveSan !== san ? ` ${bestMoveSan} was a bit stronger.` : ''
        }${clockSuffix}`,
      };
    case 'inaccuracy':
      return {
        headline,
        explanation: `${san} is an inaccuracy.${
          topThreatSan
            ? topThreatSan.includes('x')
              ? ` It allows ${p.oppSubj} to capture with ${topThreatSan}.`
              : topThreatSan.includes('+')
              ? ` It allows ${p.oppSubj} to answer with check (${topThreatSan}).`
              : ` It gives ${p.oppSubj} a comfortable reply in ${topThreatSan}.`
            : ` It gives ${p.oppSubj} a bit more breathing room.`
        } A better move was ${bestMoveSan}${bestBenefit}.${clockSuffix}`,
      };
    case 'mistake':
      return {
        headline,
        explanation: `${san} is a mistake.${
          topThreatSan
            ? topThreatSan.includes('x') && topThreatSan.includes('+')
              ? ` This lets ${p.oppSubj} capture with check (${topThreatSan})!`
              : topThreatSan.includes('x')
              ? ` This lets ${p.oppSubj} win material with ${topThreatSan}.`
              : topThreatSan.includes('+')
              ? ` This lets ${p.oppSubj} strike with check (${topThreatSan}).`
              : topThreatSan.includes('=')
              ? ` This lets ${p.oppSubj} promote with ${topThreatSan}.`
              : ` This lets ${p.oppSubj} answer strongly with ${topThreatSan}.`
            : ` This weakens ${p.poss} position.`
        } ${bestMoveSan} was much better${bestBenefit}.${clockSuffix}`,
      };
    case 'miss':
      return {
        headline,
        explanation: `${san} is a miss. ${p.Subj} missed a decisive tactical chance with ${bestMoveSan}${
          bestBenefit || (bestMoveSan.includes('x') ? ' to win material' : bestMoveSan.includes('+') ? ' with check' : '')
        }.${clockSuffix}`,
      };
    case 'blunder':
      return {
        headline,
        explanation: `${san} is a blunder.${
          topThreatSan
            ? topThreatSan.includes('x') && topThreatSan.includes('+')
              ? ` This lets ${p.oppSubj} capture with check (${topThreatSan}) for a winning attack!`
              : topThreatSan.includes('x')
              ? ` This lets ${p.oppSubj} win decisive material with ${topThreatSan}.`
              : topThreatSan.includes('+')
              ? ` This lets ${p.oppSubj} seize a winning attack with check (${topThreatSan}).`
              : topThreatSan.includes('=')
              ? ` This allows ${p.oppSubj} to promote with ${topThreatSan}.`
              : ` This gives ${p.oppSubj} a winning reply in ${topThreatSan}.`
            : ` This drops the evaluation sharply.`
        } ${bestMoveSan} was much safer${bestBenefit}.${clockSuffix}`,
      };
    default:
      return {
        headline,
        explanation: `${p.Subj} played ${san}; best was ${bestMoveSan}.${clockSuffix}`,
      };
  }
}
