import type { PieceSymbol } from 'chess.js';
import { detectRoutineMoveContext, type RoutineMoveContext } from '../classifier.js';
import { formatLine } from '../lineFacts.js';
import { capFirst, computeMoveFacts, describeMoveAction, PIECE_LABEL, PIECE_VALUE_BY_NAME } from './moveFacts.js';
import { buildClockAdviceSuffix, describeBestMoveBenefit, getPronouns, HEADLINES } from './noteHelpers.js';
import type { CoachInput } from './noteTypes.js';

/** Everything generateCoachNote derives from its input before choosing a note. */
export function buildNoteContext(input: CoachInput) {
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
    prevCapturedPiece,
    winPctBefore,
    winPctAfter,
    mateBefore,
    mateAfter,
    refutationLineSan,
    bestLineUci,
    refutationLineUci,
    explanationStyle = 'detailed',
  } = input;
  const facts = computeMoveFacts({
    fenBefore,
    fenAfter,
    uci,
    bestLineUci,
    refutationLineUci,
    moverEvalBefore: input.moverEvalBefore,
    moverEvalAfter: input.moverEvalAfter,
    prevCapturedValue: prevCapturedPiece ? PIECE_VALUE_BY_NAME[PIECE_LABEL[prevCapturedPiece as PieceSymbol]] ?? 0 : 0,
  });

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
  const allowsMate = typeof mateAfter === 'number' && mateAfter < 0;
  const isBadMove = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(classificationEffective);
  const praisesClock = ['smart_premove', 'clock_as_weapon', 'fast_precision', 'clutch_time_trouble'].includes(
    clockInfo?.usageTag ?? ''
  );
  // Never praise how fast a move was played when the move itself was bad or allowed mate.
  const missedQuickerMate = mateBefore === 1 && !san.includes('#');
  const clockSuffix =
    praisesClock && (allowsMate || isBadMove || missedQuickerMate) ? '' : buildClockAdviceSuffix(clockInfo, san, speed, p, isUserMove);
  const actionDesc = isSimple ? null : describeMoveAction(fenBefore, fenAfter, uci, san);
  const topThreatSan = refutationLineSan?.[0];
  const takerOf = (sq?: string): string | null => {
    const plies = facts.refOutcome?.plies ?? [];
    const idx = plies.findIndex((pl, i) => i > 0 && pl.captured && pl.uci.slice(2, 4) === sq);
    if (idx < 0 || !fenBefore) return null;
    // Number the move as it appears in the game, including any lead-in moves of the reply.
    return idx > 3
      ? `${formatLine(fenBefore, plies, 3, 1)} … ${formatLine(fenBefore, plies, idx + 1, idx)}`
      : formatLine(fenBefore, plies, idx + 1, 1);
  };
  // Capitalize pronouns ("you", "the opponent") but never a username.
  const OppSubj = /^(you|your |the )/.test(p.oppSubj) ? capFirst(p.oppSubj) : p.oppSubj;
  // "Nxc5 would have won a pawn instead (14...Nxc5 15.Bxc5)": only when the line proves it.
  const bestWinsText = facts.bestGain ? `${bestMoveSan} would have won ${facts.bestGain} (${facts.bestLine})` : '';
  return {
    input,
    san,
    bestMoveSan,
    classificationEffective,
    wasForgivenByElo,
    motifs,
    clockInfo,
    speed,
    effectiveElo,
    openingName,
    isUserMove,
    isOpponentUser,
    moverName,
    opponentName,
    fenBefore,
    fenAfter,
    uci,
    bestMoveUci,
    prevMoveUci,
    prevMoveWasCapture,
    prevCapturedPiece,
    winPctBefore,
    winPctAfter,
    mateBefore,
    mateAfter,
    refutationLineSan,
    bestLineUci,
    refutationLineUci,
    explanationStyle,
    facts,
    routineCtx,
    isSimple,
    p,
    headline,
    allowsMate,
    isBadMove,
    praisesClock,
    missedQuickerMate,
    clockSuffix,
    actionDesc,
    topThreatSan,
    takerOf,
    OppSubj,
    bestWinsText,
  };
}

export type NoteContext = ReturnType<typeof buildNoteContext>;

/** Motifs (and the best move's benefit) the note branches look for, in their original lookup order. */
export function findNoteMotifs(ctx: NoteContext) {
  const { bestMoveSan, motifs, fenBefore, bestMoveUci, facts } = ctx;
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
  const bestBenefit = facts.bestGain
    ? ` — it wins ${facts.bestGain} (${facts.bestLine})`
    : describeBestMoveBenefit(fenBefore, bestMoveUci, bestMoveSan);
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
  return {
    hanging,
    missedFree,
    missedM1,
    walkedIntoM1,
    deliveredBackRank,
    deliveredMate,
    fork,
    pin,
    skewer,
    doubleCheck,
    winsExchange,
    preventsMate,
    discCheck,
    bestBenefit,
    discAttack,
    missedFork,
    missedPin,
    missedSkewer,
    missedDisc,
    missedPromo,
    allowedFork,
    allowedPin,
    allowedSkewer,
    allowedDisc,
    allowedPromo,
    sac,
    promo,
    missedMN,
    stalemateBlunder,
    threwWinToDraw,
    forcedStalemate,
    missedStalemate,
    stalemateTrap,
    doubledPawns,
    isolatedPawn,
    defensivePawnWall,
    connectedPassed,
    passedPawn,
    pawnBreak,
    spaceGain,
    rook7th,
    doubledRooks,
    qbBattery,
    connectedRooks,
    fianchetto,
    openFile,
    bishopPair,
    outpost,
    blockade,
    centralized,
    simplification,
    luft,
    kingActive,
    opposition,
    castled,
  };
}

export type NoteMotifs = ReturnType<typeof findNoteMotifs>;
