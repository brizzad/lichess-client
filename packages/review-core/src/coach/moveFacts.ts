import { Chess, type PieceSymbol, type Square } from 'chess.js';
import { describeMaterialGain, formatLine, materialMatchesEval, playOutLine, playOutReply, pliesToShow, type LineOutcome } from '../lineFacts.js';
import type { Color } from '../types.js';

export function isQueenTrade(fenBefore?: string, uci?: string): boolean {
  if (!fenBefore || !uci) return false;
  try {
    const ch = new Chess(fenBefore);
    return ch.get(uci.slice(0, 2) as Square)?.type === 'q' && ch.get(uci.slice(2, 4) as Square)?.type === 'q';
  } catch {
    return false;
  }
}

export function capFirst(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Verified facts about the engine lines around a move; the coach may only claim these. */
export interface MoveFacts {
  /** What the opponent comes out ahead by after the move + their best reply ("a knight"), or null. */
  refGain: string | null;
  refLine: string;
  refOutcome: LineOutcome | null;
  /** Same, looking much further ahead (for "loses a pawn in the long run"). */
  deepRefGain: string | null;
  deepRefLine: string;
  /** What the played move itself nets for the mover ("a pawn"), or null. */
  playedGain: string | null;
  playedNet: number;
  playedLine: string;
  /** What the engine's best move nets, only when it is MORE than the played move nets. */
  bestGain: string | null;
  bestLine: string;
  bestOutcome: LineOutcome | null;
}

export function computeMoveFacts(input: {
  fenBefore?: string;
  fenAfter?: string;
  uci?: string;
  bestLineUci?: string[];
  refutationLineUci?: string[];
  /** Engine evals in pawns from the mover's point of view (null for mate). */
  moverEvalBefore?: number | null;
  moverEvalAfter?: number | null;
  /** Value of the piece the opponent captured on the previous ply (mid-trade baseline). */
  prevCapturedValue?: number;
}): MoveFacts {
  const facts: MoveFacts = {
    refGain: null,
    refLine: '',
    refOutcome: null,
    deepRefGain: null,
    deepRefLine: '',
    playedGain: null,
    playedNet: 0,
    playedLine: '',
    bestGain: null,
    bestLine: '',
    bestOutcome: null,
  };
  const { fenBefore, fenAfter, uci, bestLineUci, refutationLineUci, moverEvalBefore, moverEvalAfter } = input;
  const neg = (v: number | null | undefined) => (typeof v === 'number' ? -v : v);
  // Mid-trade: taking back what the opponent just captured is not "winning" anything.
  const tradeBase = input.prevCapturedValue ?? 0;
  if (!fenBefore || !fenAfter || !uci) return facts;
  const mover: Color = fenBefore.split(' ')[1] === 'b' ? 'b' : 'w';
  const opp: Color = mover === 'w' ? 'b' : 'w';
  const reply = refutationLineUci ?? [];
  // The reply line is played from BEFORE our move, so a recapture never counts as a gain;
  // the displayed line starts at the opponent's reply (skip our own move).
  let ref = playOutReply(fenBefore, uci, reply, opp, 8);
  const deep = playOutReply(fenBefore, uci, reply, opp, 12);
  // When the short window understates the damage (a pawn now, a piece a few moves later),
  // describe the longer line instead.
  const MAX_LINE_PLIES = 8;
  if (deep.net >= ref.net + 2 && materialMatchesEval(deep, neg(moverEvalAfter)) && pliesToShow(deep, 1) - 1 <= MAX_LINE_PLIES) ref = deep;
  facts.refOutcome = ref;
  facts.refGain =
    materialMatchesEval(ref, neg(moverEvalAfter)) && pliesToShow(ref, 1) - 1 <= MAX_LINE_PLIES ? describeMaterialGain(ref) : null;
  facts.refLine = formatLine(fenBefore, ref.plies, facts.refGain ? pliesToShow(ref, 1) : 2, 1);
  facts.deepRefGain =
    materialMatchesEval(deep, neg(moverEvalAfter)) && pliesToShow(deep, 1) - 1 <= MAX_LINE_PLIES ? describeMaterialGain(deep) : null;
  facts.deepRefLine = formatLine(fenBefore, deep.plies, pliesToShow(deep, 1), 1);
  const played = playOutReply(fenBefore, uci, reply, mover, 6);
  const isCapture = (() => {
    try {
      return Boolean(new Chess(fenBefore).get(uci.slice(2, 4) as Square));
    } catch {
      return false;
    }
  })();
  // Claims must be short enough to check at a glance, and a quiet move only "wins" material
  // when the engine agrees it leaves a clear advantage (otherwise it is just the engine's line).
  const MAX_CLAIM_PLIES = 7;
  const playedReal =
    materialMatchesEval(played, moverEvalAfter) &&
    pliesToShow(played) <= MAX_CLAIM_PLIES &&
    (isCapture ||
      // A quiet move only "wins" material it directly threatens: the capture must come right
      // after the opponent's reply, not four moves later in the engine's line.
      ((typeof moverEvalAfter === 'number' ? moverEvalAfter >= 1.5 : true) && played.net >= 2 && played.firstGainIndex >= 0 && played.firstGainIndex <= 2));
  const playedRealVsTrade = playedReal && played.net - tradeBase >= 1;
  facts.playedNet = playedRealVsTrade ? played.net - tradeBase : Math.min(0, played.net - tradeBase);
  facts.playedGain = playedRealVsTrade ? describeMaterialGain(played) : null;
  facts.playedLine = formatLine(fenBefore, played.plies, pliesToShow(played), 0);
  // If both moves capture on the same square, "X would have won the bishop" is misleading:
  // the played move took it too. Then we only say which capture was stronger.
  const sameTarget = Boolean(bestLineUci?.[0] && isCapture && bestLineUci[0].slice(2, 4) === uci.slice(2, 4));
  if (bestLineUci && bestLineUci.length > 0 && bestLineUci[0] !== uci && !sameTarget) {
    const o = playOutLine(fenBefore, bestLineUci, mover, 6);
    facts.bestOutcome = o;
    if (
      o.net - tradeBase >= 1 &&
      o.net - tradeBase - Math.max(0, facts.playedNet) >= 1 &&
      materialMatchesEval(o, moverEvalBefore) &&
      pliesToShow(o) <= MAX_CLAIM_PLIES
    ) {
      facts.bestGain = describeMaterialGain(o);
      facts.bestLine = formatLine(fenBefore, o.plies, pliesToShow(o), 0);
    }
  }
  return facts;
}

export const PIECE_LABEL: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const CENTER_SQS = new Set(['d4', 'e4', 'd5', 'e5']);

export const PIECE_VALUE_BY_NAME: Record<string, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };

/**
 * Deterministic Chess.com-style board action describer.
 * Explains WHAT a move actually did (captures, checks, development, center control, king safety, etc.)
 * so routine Best / Excellent / Good / Inaccuracy moves never sound generic.
 */
export function describeMoveAction(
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
        return `It develops the ${pName} to ${toSq}.`;
      }
    }
    if (moved.type === 'p') {
      const f = toSq.charCodeAt(0) - 97;
      const r = parseInt(toSq[1], 10);
      const fwd = moved.color === 'w' ? 1 : -1;
      // Squares this pawn now covers (pawns only ever control the two diagonal squares ahead).
      const covered = [f - 1, f + 1]
        .filter((cf) => cf >= 0 && cf <= 7 && r + fwd >= 1 && r + fwd <= 8)
        .map((cf) => `${String.fromCharCode(97 + cf)}${r + fwd}`);
      const centerCovered = covered.filter((sq) => CENTER_SQS.has(sq));
      const promoRankDist = moved.color === 'w' ? 8 - r : r - 1;
      if (promoRankDist <= 2) {
        return `It pushes the pawn to ${toSq}, ${promoRankDist === 1 ? 'one step' : 'two steps'} from promoting.`;
      }
      if (CENTER_SQS.has(toSq)) {
        return `It puts a pawn in the center on ${toSq}.`;
      }
      if (centerCovered.length > 0) {
        return `It pushes the ${toSq[0]}-pawn to ${toSq}, adding control of ${centerCovered.join(' and ')}.`;
      }
      if (
        (moved.color === 'w' && (toSq === 'g3' || toSq === 'b3')) ||
        (moved.color === 'b' && (toSq === 'g6' || toSq === 'b6'))
      ) {
        const bishopSq = toSq[0] === 'g' ? (moved.color === 'w' ? 'g2' : 'g7') : moved.color === 'w' ? 'b2' : 'b7';
        return `It opens the ${bishopSq} square for a fianchettoed bishop.`;
      }
      return `It pushes the ${toSq[0]}-pawn to ${toSq}, covering ${covered.join(' and ')}.`;
    }
    if (CENTER_SQS.has(toSq)) {
      return `It brings the ${pName} to the central square ${toSq}.`;
    }
    if (moved.type === 'r' || moved.type === 'q') {
      const r = parseInt(toSq[1], 10);
      if ((moved.color === 'w' && r >= 6) || (moved.color === 'b' && r <= 3)) {
        return `It activates the ${pName} on ${toSq}, deep in the opponent's half.`;
      }
      return `It repositions the ${pName} to ${toSq}.`;
    }
    if (moved.type === 'k') {
      return `It steps the king to ${toSq}.`;
    }
    return `It repositions the ${pName} to ${toSq}, keeping the pieces coordinated.`;
  } catch {
    return null;
  }
}
