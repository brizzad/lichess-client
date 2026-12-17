import { Chess, type Square } from 'chess.js';
import type { MoveClassification, MoveClockInfo } from '../types.js';
import { formatClockSec, formatTimeSpent } from '../clockAnalysis.js';
import { PIECE_LABEL } from './moveFacts.js';

export const HEADLINES: Record<MoveClassification, string> = {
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

export interface Pronouns {
  Subj: string; // "You" | "cashmob"
  subj: string; // "you" | "cashmob"
  Poss: string; // "Your" | "cashmob's"
  poss: string; // "your" | "their"
  oppSubj: string; // "your opponent" | "you"
  oppPoss: string; // "your opponent's" | "your"
  has: string; // "have" | "has"
  kept: string; // "you kept" | "cashmob kept"
}

export function getPronouns(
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

export function buildClockAdviceSuffix(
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
export function describeBestMoveBenefit(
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
    if (captured) {
      // Whether a capture actually wins material is decided by the verified line facts.
      return '';
    }
    if (bestMoveSan?.includes('+')) {
      return ' — it seizes the initiative with check';
    }
    if (
      (moved.type === 'n' || moved.type === 'b') &&
      ((moved.color === 'w' && fromSq[1] === '1') || (moved.color === 'b' && fromSq[1] === '8'))
    ) {
      return ` — it develops the ${PIECE_LABEL[moved.type]}`;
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
