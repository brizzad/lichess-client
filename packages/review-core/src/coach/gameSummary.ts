import type { GameReviewReport } from '../types.js';
import {
  ALL_SKILL_KEYS,
  analyzePlayerHabits,
  computeGameSkillSnapshot,
  GAMEMODE_LABEL,
  getHistoricalBaselineForGame,
  SKILL_META,
  type PlayerProfile,
  type SkillKey,
} from '../playerProfile.js';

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
