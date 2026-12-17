import { Chess, type Square } from 'chess.js';
import type { NoteContext, NoteMotifs } from './noteContext.js';
import type { CoachOutput } from './noteTypes.js';

/** Stalemate blunders and tactics a bad move allowed or missed. */
export function negativeMotifNote(ctx: NoteContext, found: NoteMotifs, isNegativeMove: boolean): CoachOutput | null {
  const {
    san,
    bestMoveSan,
    classificationEffective,
    refutationLineSan,
    facts,
    p,
    headline,
    clockSuffix,
    takerOf,
  } = ctx;
  const {
    hanging,
    missedFree,
    missedM1,
    walkedIntoM1,
    bestBenefit,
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
    missedMN,
    stalemateBlunder,
    threwWinToDraw,
    missedStalemate,
    stalemateTrap,
  } = found;
  if (stalemateBlunder) {
    return {
      headline: 'Blunder (Stalemate!)',
      explanation: `${san} accidentally stalemates ${p.oppSubj} from a winning position! ${bestMoveSan} kept the win.${clockSuffix}`,
    };
  }
  if (threwWinToDraw && isNegativeMove) {
    return {
      headline: 'Threw Away the Win',
      explanation: `${san} lets a winning position slip: the engine now rates it dead level (0.00). ${bestMoveSan} kept the winning advantage${bestBenefit}.${clockSuffix}`,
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
      }, attacking ${allowedFork.targetPiece} at once${facts.refGain ? ` and winning ${facts.refGain}` : ''}. ${bestMoveSan} avoided it.${clockSuffix}`,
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
      explanation: `${san} is a ${classificationEffective}. It lets ${p.oppSubj} pin the ${allowedPin.targetPiece}${
        ref0 ? ` with ${ref0}` : ''
      }${facts.refGain ? `, winning ${facts.refGain} (${facts.refLine})` : ''}. ${bestMoveSan} was stronger.${clockSuffix}`,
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
      explanation: `${san} is a ${classificationEffective}. It leaves ${p.poss} ${hanging.piece} on ${hanging.square} en prise${
        takerOf(hanging.square) ? ` — ${takerOf(hanging.square)} wins it` : ''
      }. ${bestMoveSan} was stronger${bestBenefit}.${clockSuffix}`,
    };
  }
  if (isNegativeMove && missedFork) {
    return {
      headline: `${headline} (Missed Fork!)`,
      explanation: `${san} is a ${classificationEffective}. ${p.Subj} missed a fork with ${bestMoveSan}, attacking ${missedFork.targetPiece} at the same time${facts.bestGain ? ` and winning ${facts.bestGain} (${facts.bestLine})` : ''}.${clockSuffix}`,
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
      explanation: `${san} is a ${classificationEffective}. The ${missedFree.targetPiece} on ${missedFree.targetSquare} was en prise — ${bestMoveSan} would have won it.${clockSuffix}`,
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
  return null;
}

/** Mate defense and credit for tactics (double check, wins material, discoveries, fork, pin, ...). */
export function tacticalCreditNote(ctx: NoteContext, found: NoteMotifs, isNegativeMove: boolean): CoachOutput | null {
  const {
    san,
    classificationEffective,
    isUserMove,
    fenBefore,
    uci,
    winPctAfter,
    facts,
    p,
    headline,
    clockSuffix,
  } = ctx;
  const { fork, pin, skewer, doubleCheck, winsExchange, preventsMate, discCheck, discAttack, promo } = found;
  if (preventsMate && !isNegativeMove && typeof winPctAfter === 'number' && winPctAfter < 15) {
    return {
      headline: 'Stops Mate',
      explanation: `${san} stops the forced mate for now, but the position is still lost.${clockSuffix}`,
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
      explanation: `${san} is a double check: two pieces give check at once, so only a king move can answer.${clockSuffix}`,
    };
  }
  let hasTargetOnTo = false;
  if (fenBefore && uci && uci.length >= 4) {
    try {
      hasTargetOnTo = Boolean(new Chess(fenBefore).get(uci.slice(2, 4) as Square));
    } catch {
      hasTargetOnTo = false;
    }
  }
  const wonMaterialByCapture = facts.playedNet >= 2 && facts.playedGain && hasTargetOnTo;
  if (
    wonMaterialByCapture &&
    !fork &&
    (classificationEffective === 'best' || classificationEffective === 'excellent' || classificationEffective === 'good')
  ) {
    return {
      headline,
      explanation: facts.playedGain?.includes('new queen')
        ? `${san} wins material and clears the way to promote (${facts.playedLine}).${clockSuffix}`
        : `${san} wins ${facts.playedGain} (${facts.playedLine}).${clockSuffix}`,
    };
  }
  if (discCheck && (classificationEffective === 'best' || classificationEffective === 'excellent' || classificationEffective === 'good')) {
    return {
      headline: `${headline} (Discovered Check!)`,
      explanation: `${san} is a discovered check: moving it uncovers a check from the ${discCheck.piece}.${clockSuffix}`,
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
      explanation: `${p.Subj} played ${san}, forking the ${fork.targetPiece}${facts.playedGain ? ` and winning ${facts.playedGain} (${facts.playedLine})` : ''}.${clockSuffix}`,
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
      explanation:
        facts.playedGain && facts.playedGain !== 'the exchange'
          ? `${san} wins ${facts.playedGain} (${facts.playedLine}).${clockSuffix}`
          : `${san} wins the exchange: a rook for ${p.poss} ${winsExchange.piece}.${clockSuffix}`,
    };
  }
  if (promo) {
    return {
      headline: `${headline} (Promotion)`,
      explanation: `${p.Subj} promoted a pawn to a ${promo.piece} on ${promo.square}!${clockSuffix}`,
    };
  }
  return null;
}

/** Short beginner-friendly lines for the 'simple' explanation style. */
export function simpleStyleNote(ctx: NoteContext): CoachOutput | null {
  const { san, bestMoveSan, classificationEffective, isSimple, p, headline, clockSuffix } = ctx;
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
  return null;
}
