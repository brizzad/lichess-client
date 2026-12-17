import { formatClockSec } from '../clockAnalysis.js';
import { capFirst, isQueenTrade, PIECE_LABEL, PIECE_VALUE_BY_NAME } from './moveFacts.js';
import type { PieceSymbol } from 'chess.js';
import { HEADLINES } from './noteHelpers.js';
import type { NoteContext, NoteMotifs } from './noteContext.js';
import type { CoachOutput } from './noteTypes.js';

/** Moves forgiven at the player's Elo (original `if (wasForgivenByElo)` branch). */
export function forgivenByEloNote(ctx: NoteContext): CoachOutput {
  const { san, bestMoveSan, motifs, clockInfo, effectiveElo, fenBefore, uci, facts, p, headline, clockSuffix } = ctx;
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
      explanation: `With ${leftStr} left, ${san} is a practical, safe choice under clock pressure. Bonus tip: ${
        facts.bestGain ? `${bestMoveSan} would have won ${facts.bestGain} (${facts.bestLine})` : `${bestMoveSan} was a bit stronger`
      }.`,
    };
  }
  if (missedMate && missedMate.mateIn) {
    return {
      headline: 'Solid Move (Hidden Mate)',
      explanation: `${san} is reasonable at ${effectiveElo} Elo. Bonus tip: there was a hidden mate in ${missedMate.mateIn} starting with ${bestMoveSan}!` + clockSuffix,
    };
  }
  const deniesCastlingF = motifs.find((m) => m.motif === 'denies_castling');
  const why = facts.bestGain
    ? `${bestMoveSan} would have won ${facts.bestGain} (${facts.bestLine})`
    : facts.deepRefGain && !facts.refGain
    ? `this gives up ${facts.deepRefGain} in the long run (${facts.deepRefLine}); ${bestMoveSan} avoided that`
    : `${bestMoveSan} was the stronger idea`;
  const lead = deniesCastlingF
    ? `${san} ${isQueenTrade(fenBefore, uci) ? 'trades queens and ' : ''}forces ${deniesCastlingF.targetPiece}, so ${p.oppPoss} king can no longer castle — a reasonable practical choice at ${effectiveElo} Elo.`
    : facts.refGain
    ? `${san} is reasonable at ${effectiveElo} Elo, though it gives up ${facts.refGain}.`
    : `${san} is reasonable at ${effectiveElo} Elo — ${p.kept} ${p.poss} pieces safe.`;
  return {
    headline: deniesCastlingF ? `${headline} (No More Castling)` : headline,
    explanation: `${lead} Bonus tip: ${why}.` + clockSuffix,
  };
}

/** Delivered checkmate and forced-mate awareness. */
export function mateNote(ctx: NoteContext, found: NoteMotifs): CoachOutput | null {
  const {
    san,
    bestMoveSan,
    classificationEffective,
    uci,
    bestMoveUci,
    winPctBefore,
    mateBefore,
    mateAfter,
    facts,
    p,
    headline,
    clockSuffix,
  } = ctx;
  const { deliveredBackRank, deliveredMate } = found;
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
    const alreadyLost = typeof winPctBefore === 'number' && winPctBefore < 5;
    const wasBest = Boolean(uci && bestMoveUci && uci === bestMoveUci);
    if (wasBest) {
      return {
        headline: `Best Try (Mate in ${mIn})`,
        explanation: `${san} was the most stubborn defense, but there is no escape: ${p.oppSubj} ${p.oppSubj === 'you' ? 'have' : 'has'} a forced mate in ${mIn}.${clockSuffix}`,
      };
    }
    return {
      headline: `Allows Forced Mate (M${mIn})`,
      explanation: alreadyLost
        ? `${san} allows a forced mate in ${mIn}. The position was already lost, but ${bestMoveSan} would have lasted longer.${clockSuffix}`
        : `${san} allows ${p.oppSubj} to force checkmate in ${mIn} moves. ${bestMoveSan} held the position together.${clockSuffix}`,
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

  if (typeof mateAfter === 'number' && mateAfter < 0 && typeof mateBefore === 'number' && mateBefore < 0) {
    // Each move naturally brings the mate one step closer; only a bigger drop "speeds it up".
    const wasBestDefense = Boolean(uci && bestMoveUci && uci === bestMoveUci) || Math.abs(mateAfter) >= Math.abs(mateBefore) - 1;
    if (classificationEffective === 'forced') {
      return {
        headline: HEADLINES.forced,
        explanation: `${san} is the only legal move; mate in ${Math.abs(mateAfter)} follows.${clockSuffix}`,
      };
    }
    return {
      headline: wasBestDefense ? 'Best Defense' : headline,
      explanation: wasBestDefense
        ? `${san} is the most stubborn defense, but the mate can't be stopped (mate in ${Math.abs(mateAfter)}).${clockSuffix}`
        : `${san} speeds up the end: ${p.oppSubj} now ${p.oppSubj === 'you' ? 'have' : 'has'} mate in ${Math.abs(mateAfter)}. ${bestMoveSan} would have lasted longer.${clockSuffix}`,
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
    if (mateAfter >= 6) {
      // A long engine mate is usually just a won position being converted, not an "attack".
      return {
        headline: newlyForced ? `Winning (Mate in ${mateAfter})` : headline,
        explanation: `${san}${facts.playedGain && !facts.playedGain.includes('new queen') ? ` wins ${facts.playedGain} and` : ''} ${
          newlyForced ? 'leaves no defense' : 'keeps the win on track'
        }: the engine sees a forced mate in ${mateAfter}.${clockSuffix}`,
      };
    }
    return {
      headline: newlyForced ? `Forces Checkmate (M${mateAfter})` : `Mating Attack (M${mateAfter})`,
      explanation: newlyForced
        ? `${san} launches a decisive checkmate attack, forcing mate in ${mateAfter} moves!${clockSuffix}`
        : `${san} keeps the king trapped and continues the forced checkmate sequence (mate in ${mateAfter}).${clockSuffix}`,
    };
  }
  return null;
}

/** Book, forced, forced stalemate, brilliant and great moves. */
export function specialClassificationNote(ctx: NoteContext, found: NoteMotifs): CoachOutput | null {
  const {
    san,
    classificationEffective,
    openingName,
    isUserMove,
    winPctBefore,
    facts,
    isSimple,
    p,
    headline,
    clockSuffix,
  } = ctx;
  const { sac, forcedStalemate } = found;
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
          ? `${san} is a brilliant move!! ${p.Subj} ${p.subj === 'you' ? 'give' : 'gives'} up the ${sac.piece}, and the engine confirms it works. Click Explain Best Move to see why.`
          : `${san} is a brilliant move!! ${p.Subj} found a rare tactical resource.`) + clockSuffix,
    };
  }
  if (classificationEffective === 'great') {
    const isDefensiveSave = typeof winPctBefore === 'number' && winPctBefore < 45;
    if (facts.playedGain && facts.playedNet >= 1) {
      return {
        headline,
        explanation: `${san} is the only good move here, and it wins ${facts.playedGain} (${facts.playedLine}).${clockSuffix}`,
      };
    }
    return {
      headline,
      explanation: isDefensiveSave
        ? `${san} is a great defensive find! It was the only move that keeps ${isUserMove ? 'you' : p.subj} in the game.${clockSuffix}`
        : `${san} is a sharp find! It was the only move that maintains ${p.poss} advantage here.${clockSuffix}`,
    };
  }
  return null;
}

/** Routine recaptures, check evasions, free captures and retreats. */
export function routineMoveNote(ctx: NoteContext, stillLosesMaterial: boolean): CoachOutput | null {
  const {
    san,
    classificationEffective,
    uci,
    prevCapturedPiece,
    mateAfter,
    facts,
    routineCtx,
    isSimple,
    p,
    clockSuffix,
  } = ctx;
  // Context-aware phrasing for routine recaptures, check escapes, simple retreats, and obvious free captures
  if (
    routineCtx &&
    !stillLosesMaterial &&
    (classificationEffective === 'best' ||
      classificationEffective === 'excellent' ||
      classificationEffective === 'good')
  ) {
    if (routineCtx.kind === 'recapture' && uci && uci.length === 5) {
      return {
        headline: 'Recapture and Promote',
        explanation: `${san} takes back on ${routineCtx.targetSquare} and promotes at the same time.${clockSuffix}`,
      };
    }
    if (routineCtx.kind === 'recapture') {
      const capLabel = routineCtx.capturedPieceName ?? 'piece';
      const sq = routineCtx.targetSquare ?? '';
      const capVal = routineCtx.capturedPieceName ? PIECE_VALUE_BY_NAME[routineCtx.capturedPieceName] ?? 0 : 0;
      const prevVal = prevCapturedPiece ? PIECE_VALUE_BY_NAME[PIECE_LABEL[prevCapturedPiece as PieceSymbol]] ?? 0 : 0;
      if (prevCapturedPiece && capVal - prevVal >= 2 && facts.playedNet >= capVal - prevVal - 1) {
        const prevName = PIECE_LABEL[prevCapturedPiece as PieceSymbol];
        return {
          headline: 'Wins Material',
          explanation: `${san} takes the ${capLabel} on ${sq}. ${p.oppSubj === 'you' ? 'Your' : `${capFirst(p.oppSubj)}'s`} capture only won a ${prevName}, so this trade nets ${p.subj === 'you' ? 'you' : p.subj} ${capLabel === 'queen' ? 'the queen' : `a ${capLabel}`} for a ${prevName}.${clockSuffix}`,
        };
      }
      const variant = (sq.charCodeAt(0) + (sq.charCodeAt(1) || 0)) % 3;
      // Only call it an even trade when the pieces really were of equal value.
      const evenTrade = !prevCapturedPiece || Math.abs(capVal - prevVal) <= 0;
      if (!evenTrade) {
        const tradesContinue = facts.refOutcome?.plies[1]?.captured && facts.refOutcome.plies[1].uci.slice(2, 4) === sq;
        return {
          headline: 'Recapture',
          explanation: tradesContinue
            ? `${san} continues the exchanges on ${sq}.${clockSuffix}`
            : `${san} takes back on ${sq}, capturing the ${capLabel}.${clockSuffix}`,
        };
      }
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
      if (routineCtx.pieceName === 'king' && typeof mateAfter === 'number' && mateAfter < 0) {
        return {
          headline: 'Check Evasion',
          explanation: `${san} gets out of check, but the mating net is closing (mate in ${Math.abs(mateAfter)}).${clockSuffix}`,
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
    if (routineCtx.kind === 'obvious_free_capture' && facts.playedNet >= 1) {
      const capLabel = routineCtx.capturedPieceName ?? 'piece';
      const sq = routineCtx.targetSquare ?? '';
      return {
        headline: 'Wins Free Material',
        explanation: `${p.Subj} spotted the blunder and won ${facts.playedGain ?? `the ${capLabel}`} with ${san}${
          facts.playedLine && facts.playedLine.split(' ').length > 1 ? ` (${facts.playedLine})` : ''
        }.${clockSuffix}`,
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
  return null;
}
