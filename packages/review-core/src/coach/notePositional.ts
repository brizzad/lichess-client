import { Chess, type Square } from 'chess.js';
import { isQueenTrade } from './moveFacts.js';
import { describeBestMoveBenefit } from './noteHelpers.js';
import type { NoteContext, NoteMotifs } from './noteContext.js';
import type { CoachOutput } from './noteTypes.js';

/** Material won by a good move, then positional & strategic credit (skipped in decided games). */
export function positionalNote(ctx: NoteContext, found: NoteMotifs, isPositiveMove: boolean): CoachOutput | null {
  const { san, motifs, fenBefore, uci, winPctAfter, facts, p, headline, clockSuffix } = ctx;
  const {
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
  } = found;
  const deniesCastling = motifs.find((m) => m.motif === 'denies_castling');
  // In a decided game (one side up 4+), structural niceties are noise; describe the move plainly.
  const decided = typeof winPctAfter === 'number' && (winPctAfter >= 95 || winPctAfter <= 5);
  if (isPositiveMove && facts.playedGain && facts.playedNet >= 1) {
    return {
      headline,
      explanation: facts.playedGain.includes('new queen')
        ? `${san} clears the way to promote (${facts.playedLine}).${clockSuffix}`
        : `${san} wins ${facts.playedGain} (${facts.playedLine}).${clockSuffix}`,
    };
  }
  let isCaptureMove = false;
  if (fenBefore && uci && uci.length >= 4) {
    try {
      isCaptureMove = Boolean(new Chess(fenBefore).get(uci.slice(2, 4) as Square));
    } catch {
      isCaptureMove = false;
    }
  }
  if (isPositiveMove && !decided) {
    if (deniesCastling) {
      const trade = isQueenTrade(fenBefore, uci) ? 'trades queens and ' : '';
      return {
        headline: `${headline} (No More Castling)`,
        explanation: `${san} ${trade}forces ${deniesCastling.targetPiece}: ${p.oppPoss} king has to move, so it can no longer castle and stays stuck in the center.${clockSuffix}`,
      };
    }
    if (defensivePawnWall) {
      return {
        headline: `${headline} (Protective Pawn Wall)`,
        explanation: `${san} accepts doubled pawns to build a protective pawn wall shielding ${p.poss} king — in positions like this, doubled pawns are a defensive strength, not a weakness!${clockSuffix}`,
      };
    }
    if (doubledPawns && isolatedPawn) {
      return {
        headline: `${headline} (Damaged Pawn Structure!)`,
        explanation: `${san} leaves ${p.oppSubj} with doubled and isolated pawns — long-term weaknesses.${clockSuffix}`,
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
        explanation: `${san} leaves ${p.oppSubj} with an isolated pawn, which no other pawn can protect.${clockSuffix}`,
      };
    }
    if (bishopPair) {
      return {
        headline: `${headline} (Won Bishop Pair)`,
        explanation: `${san} leaves ${p.subj === 'you' ? 'you' : p.subj} with the bishop pair against ${p.oppPoss} single bishop — an edge that grows as the board opens up.${clockSuffix}`,
      };
    }
    if (rook7th && !isCaptureMove) {
      return {
        headline: `${headline} (Rook on the 7th!)`,
        explanation: `${san} puts the rook on ${p.oppPoss} second rank (${rook7th.square}), where it attacks pawns from behind.${clockSuffix}`,
      };
    }
    if (connectedPassed) {
      return {
        headline: `${headline} (Connected Passed Pawns!)`,
        explanation: `${san} pushes a connected passed pawn to ${connectedPassed.square}; two passed pawns side by side are very hard to stop.${clockSuffix}`,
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
        explanation: `${san} doubles the rooks on the ${doubledRooks.square?.[0]}-file.${clockSuffix}`,
      };
    }
    if (qbBattery && !isCaptureMove) {
      return {
        headline: `${headline} (Queen-Bishop Battery)`,
        explanation: `${san} lines up queen and bishop on the same diagonal, aimed at ${
          qbBattery.targetPiece === 'the king' ? `${p.oppPoss} king` : qbBattery.targetPiece ?? `${p.oppPoss} position`
        }.${clockSuffix}`,
      };
    }
    if (blockade) {
      return {
        headline: `${headline} (Blockade!)`,
        explanation: `${san} blockades ${p.oppPoss} passed pawn on ${blockade.targetSquare}, parking a piece on ${blockade.square} right in front of it.${clockSuffix}`,
      };
    }
    if (simplification) {
      return {
        headline: `${headline} (Smart Simplification)`,
        explanation: `${san} trades pieces while ahead in material — the fewer pieces left, the easier the extra material counts.${clockSuffix}`,
      };
    }
    if (passedPawn) {
      return {
        headline: `${headline} (Passed Pawn)`,
        explanation: `${san} pushes a passed pawn to ${passedPawn.square}: no enemy pawn can block or capture it.${clockSuffix}`,
      };
    }
    if (outpost && !isCaptureMove) {
      return {
        headline: `${headline} (Knight Outpost)`,
        explanation: `${san} puts the knight on an outpost on ${outpost.square}: it is protected by a pawn and no enemy pawn can chase it away.${clockSuffix}`,
      };
    }
    if (connectedRooks && !isCaptureMove) {
      return {
        headline: `${headline} (Connected Rooks)`,
        explanation: `${san} completes development and connects ${p.poss} rooks on the back rank so they defend each other.${clockSuffix}`,
      };
    }
    if (fianchetto && !isCaptureMove) {
      return {
        headline: `${headline} (Fianchetto)`,
        explanation: `${san} fianchettoes the bishop onto ${fianchetto.square}, where it controls the long diagonal.${clockSuffix}`,
      };
    }
    if (kingActive && !isCaptureMove) {
      return {
        headline: `${headline} (Active Endgame King)`,
        explanation: `${san} brings ${p.poss} king forward to ${kingActive.square} — in the endgame the king is a fighting piece.${clockSuffix}`,
      };
    }
    if (pawnBreak) {
      return {
        headline: `${headline} (Pawn Break)`,
        explanation: `${san} is a pawn break: it challenges ${p.oppPoss} pawns from ${pawnBreak.square} to open lines.${clockSuffix}`,
      };
    }
    if (luft && !isCaptureMove) {
      return {
        headline: `${headline} (Prophylactic Luft)`,
        explanation: `${san} creates a safe escape square ("luft") for ${p.poss} king, neutralizing future back-rank checkmate threats.${clockSuffix}`,
      };
    }
    if (openFile && !isCaptureMove) {
      return {
        headline: `${headline} (Open File)`,
        explanation: `${san} puts the rook on the open ${openFile.square?.[0]}-file.${clockSuffix}`,
      };
    }
    if (centralized && !isCaptureMove) {
      return {
        headline: `${headline} (Centralized Piece)`,
        explanation: `${san} brings the piece to the central square ${centralized.square}, where it controls more of the board and can't be chased away right now.${clockSuffix}`,
      };
    }
    if (spaceGain && !isCaptureMove) {
      return {
        headline: `${headline} (Space Advantage)`,
        explanation: `${san} gains space on ${spaceGain.square}, taking squares away from ${p.oppPoss} pieces.${clockSuffix}`,
      };
    }
    if (castled) {
      return {
        headline: `${headline} (King Safety)`,
        explanation: `${san} tucks ${p.poss} king safely away while bringing the rook into the game.${clockSuffix}`,
      };
    }
  }
  return null;
}

/** Material given back by a good move, then the per-classification default note. */
export function fallbackNote(ctx: NoteContext, isPositiveMove: boolean, stillLosesMaterial: boolean): CoachOutput {
  const {
    san,
    bestMoveSan,
    classificationEffective,
    clockInfo,
    fenBefore,
    bestMoveUci,
    winPctBefore,
    winPctAfter,
    facts,
    p,
    headline,
    clockSuffix,
    actionDesc,
    topThreatSan,
    OppSubj,
    bestWinsText,
  } = ctx;
  if (isPositiveMove && stillLosesMaterial && facts.refGain && typeof winPctAfter === 'number' && winPctAfter >= 60) {
    return {
      headline,
      explanation: `${san} gives back ${facts.refGain} (${facts.refLine}), but ${p.subj === 'you' ? 'you stay' : `${p.subj} stays`} clearly ahead.${clockSuffix}`,
    };
  }
  if (isPositiveMove && stillLosesMaterial && facts.refGain) {
    const lostAnyway = typeof winPctBefore === 'number' && winPctBefore < 15;
    return {
      headline,
      explanation: facts.refGain.includes('new queen')
        ? `${san} lets ${p.oppSubj} promote a pawn (${facts.refLine})${lostAnyway ? ', but the position was already lost and the alternatives were no better' : ''}.${clockSuffix}`
        : lostAnyway
        ? `${san} gives up ${facts.refGain} (${facts.refLine}), but the position was already lost and the alternatives were no better.${clockSuffix}`
        : `${san} gives up ${facts.refGain} (${facts.refLine}), but the engine sees enough compensation for it.${clockSuffix}`,
    };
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
    case 'mistake':
    case 'blunder':
    case 'miss': {
      const article = classificationEffective === 'inaccuracy' ? 'an' : 'a';
      const consequence = (() => {
        const refChecks = facts.refOutcome?.plies.filter((pl, i) => i > 0 && pl.check && pl.color !== facts.refOutcome?.plies[0].color).length ?? 0;
        const bigSwing = typeof winPctAfter === 'number' && typeof winPctBefore === 'number' && winPctBefore - winPctAfter >= 25;
        if (facts.refGain && (facts.refOutcome?.net ?? 0) <= 1 && refChecks >= 2 && bigSwing) {
          // The pawn is a side effect; the real problem is the attack on the king.
          return ` It exposes ${p.poss} king: ${facts.refLine}, and ${p.oppSubj} ${p.oppSubj === 'you' ? 'have' : 'has'} a winning attack.`;
        }
        if (facts.refGain) {
          // When the eval says far more than the material does, say so: the pawn isn't the point.
          const muchWorse =
            (facts.refOutcome?.net ?? 0) <= 2 &&
            typeof winPctAfter === 'number' &&
            winPctAfter < 25 &&
            typeof winPctBefore === 'number' &&
            winPctBefore - winPctAfter >= 30;
          return ` ${OppSubj} can win ${facts.refGain}${facts.refLine ? `: ${facts.refLine}` : ''}${
            muchWorse ? `, and the position after it is winning for ${p.oppSubj === 'you' ? 'you' : 'them'}` : ''
          }.`;
        }
        const deepPlies = facts.deepRefLine.split(' ').length;
        if (
          facts.deepRefGain &&
          (facts.deepRefGain !== 'a pawn' || deepPlies <= 6) &&
          classificationEffective !== 'inaccuracy' &&
          classificationEffective !== 'miss'
        ) {
          return ` ${OppSubj} eventually wins ${facts.deepRefGain}: ${facts.deepRefLine}.`;
        }
        if (!topThreatSan) return '';
        const ref = facts.refLine || topThreatSan;
        const after = typeof winPctAfter === 'number' ? winPctAfter : null;
        const youAre = p.subj === 'you';
        if (after === null) return ` ${OppSubj} answers with ${ref}.`;
        if (after >= 60) return ` After ${ref}, ${youAre ? 'you are' : `${p.subj} is`} still better, but the advantage shrinks.`;
        if (after >= 42) return ` After ${ref}, the position is about equal.`;
        if (after >= 22) return ` After ${ref}, ${p.oppSubj} ${p.oppSubj === 'you' ? 'are' : 'is'} better.`;
        return ` After ${ref}, ${p.oppSubj} ${p.oppSubj === 'you' ? 'are' : 'is'} winning.`;
      })();
      const better = bestWinsText
        ? ` Instead, ${bestWinsText}.`
        : classificationEffective === 'miss'
        ? ` ${bestMoveSan} would have kept a much bigger advantage${describeBestMoveBenefit(fenBefore, bestMoveUci, bestMoveSan)}.`
        : ` ${bestMoveSan} was stronger${describeBestMoveBenefit(fenBefore, bestMoveUci, bestMoveSan)}.`;
      return {
        headline,
        explanation: `${san} is ${article} ${classificationEffective}.${consequence}${better}${clockSuffix}`,
      };
    }
    default:
      return {
        headline,
        explanation: `${p.Subj} played ${san}; best was ${bestMoveSan}.${clockSuffix}`,
      };
  }
}
