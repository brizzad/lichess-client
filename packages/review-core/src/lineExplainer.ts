import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { Color } from './types.js';
import { isAttackerSafe, materialBalance } from './motifs.js';
import { describeMaterialGain, playOutLine } from './lineFacts.js';

/** Does `color` capture on one of `squares` within the next few plies of the line? */
function laterCapturesOn(fen: string, uciMoves: string[], color: Color, squares: string[], plies = 4): boolean {
  const sim = new Chess(fen);
  for (const uci of uciMoves.slice(0, plies)) {
    if (!uci || uci.length < 4) break;
    let m;
    try {
      m = sim.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? (uci[4] as PieceSymbol) : undefined });
    } catch {
      break;
    }
    if (!m) break;
    if (m.color === color && m.captured && squares.includes(m.to)) return true;
  }
  return false;
}

function nonPawnMaterial(chess: Chess): number {
  let n = 0;
  for (const row of chess.board()) for (const c of row) if (c && c.type !== 'p' && c.type !== 'k') n += PIECE_VALUE_LITE[c.type];
  return n;
}
const PIECE_VALUE_LITE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

const PIECE_NAME: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5']);
const EXTENDED_CENTER = new Set(['c3', 'd3', 'e3', 'f3', 'c4', 'f4', 'c5', 'f5', 'c6', 'd6', 'e6', 'f6']);

export interface ExplainedLineArrow {
  orig: string;
  dest: string;
  brush: 'green' | 'red' | 'yellow' | 'blue';
}

export interface ExplainedLineStep {
  stepIndex: number; // 0-based
  totalSteps: number;
  color: Color;
  isPlayersMove: boolean;
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  title: string;
  explanation: string;
  netMaterialDelta: number; // relative to starting position for povColor
  arrows: ExplainedLineArrow[];
}

export interface ExplainedLine {
  kind: 'best' | 'threat';
  povColor: Color;
  summary: string;
  steps: ExplainedLineStep[];
}

function findAttackedEnemyPieces(
  chessAfter: Chess,
  fromSq: Square,
  mover: Color
): Array<{ sq: Square; piece: PieceSymbol }> {
  const opp: Color = mover === 'w' ? 'b' : 'w';
  const fenParts = chessAfter.fen().split(' ');
  fenParts[1] = mover;
  fenParts[3] = '-';
  const test = new Chess();
  try {
    test.load(fenParts.join(' '));
  } catch {
    return [];
  }

  const targets: Array<{ sq: Square; piece: PieceSymbol }> = [];
  for (const m of test.moves({ square: fromSq, verbose: true })) {
    if (m.captured) {
      const target = chessAfter.get(m.to as Square);
      if (target && target.color === opp && target.type !== 'p') {
        targets.push({ sq: m.to as Square, piece: target.type });
      }
    }
  }
  return targets;
}

export interface ExplainMoveSequenceOptions {
  /** The move that was played in the game (used to frame threat explanations like "After Ke2...") */
  playedSan?: string;
  /** Name of the opponent (defaults to "Your opponent") */
  opponentName?: string;
}

/**
 * Generates an in-depth, move-by-move human explanation for a multi-move engine line (PV).
 */
export function explainMoveSequence(
  startFen: string,
  uciMoves: string[],
  povColor: Color,
  kind: 'best' | 'threat' = 'best',
  maxSteps = 6,
  options?: ExplainMoveSequenceOptions
): ExplainedLine {
  const chess = new Chess(startFen);
  const startMat = materialBalance(startFen, povColor);
  const rawSteps: Array<Omit<ExplainedLineStep, 'totalSteps'>> = [];
  const oppName = options?.opponentName?.trim() || 'Your opponent';
  const playedSan = options?.playedSan;

  for (let i = 0; i < Math.min(uciMoves.length, maxSteps); i++) {
    const uci = uciMoves[i];
    if (!uci || uci.length < 4) break;

    const fenBefore = chess.fen();
    const legalCountBefore = chess.moves().length;
    const turn = chess.turn();
    const isPlayersMove = turn === povColor;

    let move;
    try {
      move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? (uci[4] as PieceSymbol) : undefined,
      });
    } catch {
      break;
    }
    if (!move) break;

    const fenAfter = chess.fen();
    const netMaterialDelta = materialBalance(fenAfter, povColor) - startMat;
    const legalRepliesAfter = chess.moves().length;
    const isCheckmate = chess.isCheckmate();
    const isCheck = chess.inCheck();
    const pieceName = PIECE_NAME[move.piece];
    const attackedTargets = findAttackedEnemyPieces(chess, move.to as Square, turn);

    const arrows: ExplainedLineArrow[] = [
      {
        orig: move.from,
        dest: move.to,
        brush: kind === 'threat' && !isPlayersMove ? 'red' : isPlayersMove ? 'green' : 'blue',
      },
    ];

    for (const t of attackedTargets.slice(0, 2)) {
      arrows.push({ orig: move.to, dest: t.sq, brush: 'yellow' });
    }

    const sentences: string[] = [];
    const threatLeadIn =
      kind === 'threat' && i === 0 && !isPlayersMove && playedSan
        ? `After ${playedSan}, `
        : '';

    // 1. Primary tactical / forcing reason
    if (isCheckmate) {
      sentences.push(
        isPlayersMove
          ? `${move.san} delivers checkmate — the opponent's king has no escape!`
          : `${threatLeadIn}${oppName} plays ${move.san}, delivering checkmate against your king!`
      );
    } else if (move.promotion) {
      sentences.push(
        isPlayersMove
          ? `${move.san} promotes the pawn to a ${PIECE_NAME[move.promotion]} on ${move.to}, creating a decisive material advantage.`
          : `${threatLeadIn}${oppName} promotes a pawn to a ${PIECE_NAME[move.promotion]} on ${move.to} with ${move.san}, gaining a decisive material advantage.`
      );
    } else if (move.flags.includes('k') || move.flags.includes('q')) {
      const side = move.flags.includes('k') ? 'kingside' : 'queenside';
      sentences.push(
        isPlayersMove
          ? `${move.san} castles ${side}, tucking the king safely away while activating the rook toward the center.`
          : `${threatLeadIn}${oppName} castles ${side} with ${move.san}, securing their king and bringing the rook into the attack.`
      );
    } else if (move.captured) {
      const capName = PIECE_NAME[move.captured];
      let pawnWallNote = '';
      if (move.piece === 'p') {
        const toFile = move.to.charCodeAt(0) - 97;
        const toRank = parseInt(move.to[1], 10) - 1;
        let pawnsOnFile = 0;
        let kingSq: [number, number] | null = null;
        for (const row of chess.board()) {
          for (const cell of row) {
            if (!cell || cell.color !== turn) continue;
            const cf = cell.square.charCodeAt(0) - 97;
            const cr = parseInt(cell.square[1], 10) - 1;
            if (cell.type === 'p' && cf === toFile) pawnsOnFile++;
            if (cell.type === 'k') kingSq = [cf, cr];
          }
        }
        const kingHome = kingSq && (turn === 'w' ? kingSq[1] <= 1 : kingSq[1] >= 6);
        if (
          pawnsOnFile >= 2 &&
          kingSq &&
          kingHome &&
          nonPawnMaterial(chess) >= 20 &&
          Math.abs(toFile - kingSq[0]) <= 1 &&
          Math.abs(toRank - kingSq[1]) <= 2
        ) {
          pawnWallNote = ' — the resulting doubled pawns actually form a sturdy pawn wall shielding the king';
        }
      }
      if (isPlayersMove) {
        sentences.push(
          `${move.san} captures the ${capName} on ${move.to}${
            isCheck ? ' with check' : ''
          }${netMaterialDelta > 0 ? ` (now +${netMaterialDelta} material in this line)` : ''}${pawnWallNote}.`
        );
      } else {
        sentences.push(
          `${threatLeadIn}${oppName} plays ${move.san}, capturing your ${capName} on ${move.to}${
            isCheck ? ' with check' : ''
          }${legalCountBefore === 1 ? ' (their only legal move)' : ''}${
            netMaterialDelta < 0 ? ` (putting you down ${Math.abs(netMaterialDelta)} material in this line)` : ''
          }${pawnWallNote}.`
        );
      }
    } else if (isCheck) {
      sentences.push(
        isPlayersMove
          ? `${move.san} gives check with the ${pieceName} on ${move.to}, seizing the initiative and forcing the opponent to deal with the king threat immediately.`
          : `${threatLeadIn}${oppName} gives check with ${move.san} (${pieceName} on ${move.to}), seizing the initiative and forcing your king to respond immediately.`
      );
    } else if (!isPlayersMove && legalCountBefore === 1) {
      sentences.push(
        `${oppName} is forced to play ${move.san} — it is their only legal move.`
      );
    } else if (isPlayersMove && kind === 'threat' && legalCountBefore === 1) {
      sentences.push(
        `You are forced to respond with ${move.san} — it is your only legal move.`
      );
    } else {
      // Positional / active move reasoning
      if (CENTER_SQUARES.has(move.to)) {
        sentences.push(
          isPlayersMove
            ? `${move.san} brings the ${pieceName} to the central square ${move.to}.`
            : `${threatLeadIn}${oppName} brings the ${pieceName} to the central square ${move.to} (${move.san}).`
        );
      } else if (
        (move.piece === 'n' || move.piece === 'b') &&
        (move.from[1] === '1' || move.from[1] === '8') &&
        EXTENDED_CENTER.has(move.to)
      ) {
        sentences.push(
          isPlayersMove
            ? `${move.san} develops the ${pieceName} to ${move.to}.`
            : `${threatLeadIn}${oppName} develops the ${pieceName} to ${move.to} with ${move.san}.`
        );
      } else if (move.piece === 'r') {
        sentences.push(
          isPlayersMove
            ? `${move.san} moves the rook to the ${move.to[0]}-file.`
            : `${threatLeadIn}${oppName} moves the rook to the ${move.to[0]}-file with ${move.san}.`
        );
      } else if (move.piece === 'k') {
        sentences.push(
          isPlayersMove
            ? `${move.san} steps the king to ${move.to}.`
            : `${threatLeadIn}${oppName} steps the king to ${move.to} with ${move.san}.`
        );
      } else {
        sentences.push(
          isPlayersMove
            ? `${move.san} moves the ${pieceName} to ${move.to}.`
            : `${threatLeadIn}${oppName} moves the ${pieceName} to ${move.to} (${move.san}).`
        );
      }
    }

    // 2. Follow-up threats (forks, attacks on valuable pieces, forced reply preview)
    // Only call it a fork/threat if the attacking piece can't simply be taken, and (for a fork)
    // the line really goes on to win one of the attacked pieces.
    const attackerSafe = isAttackerSafe(chess, move.to as Square, turn);
    const forkCashesIn =
      attackedTargets.length >= 2 &&
      laterCapturesOn(fenAfter, uciMoves.slice(i + 1), turn, attackedTargets.map((t) => t.sq));
    if (!isCheckmate && attackerSafe) {
      if (attackedTargets.length >= 2 && forkCashesIn) {
        const t1 = `${PIECE_NAME[attackedTargets[0].piece]} on ${attackedTargets[0].sq}`;
        const t2 = `${PIECE_NAME[attackedTargets[1].piece]} on ${attackedTargets[1].sq}`;
        sentences.push(
          isPlayersMove
            ? `This forks the ${t1} and the ${t2}; the opponent can't save both.`
            : `This forks your ${t1} and ${t2}; you can't save both.`
        );
      } else if (attackedTargets.length >= 1 && PIECE_VALUE[attackedTargets[0].piece] >= 3) {
        const t = attackedTargets[0];
        sentences.push(
          isPlayersMove
            ? `It immediately puts pressure on the enemy ${PIECE_NAME[t.piece]} on ${t.sq}.`
            : `It immediately threatens your ${PIECE_NAME[t.piece]} on ${t.sq}.`
        );
      }

      if (isCheck && legalRepliesAfter === 1) {
        sentences.push(
          isPlayersMove
            ? 'The opponent only has one legal response, keeping you in complete control.'
            : 'You only have one legal response, leaving the opponent in complete control.'
        );
      }
    }

    const roleLabel = isPlayersMove
      ? kind === 'threat'
        ? 'Your Defense'
        : 'Recommended Move'
      : kind === 'threat'
      ? 'Opponent Threat'
      : 'Expected Reply';

    rawSteps.push({
      stepIndex: i,
      color: turn,
      isPlayersMove,
      san: move.san,
      uci,
      from: move.from,
      to: move.to,
      fenBefore,
      fenAfter,
      title: `${roleLabel}: ${move.san}`,
      explanation: sentences.join(' '),
      netMaterialDelta,
      arrows,
    });

    if (isCheckmate) break;
  }

  const totalSteps = rawSteps.length;
  const steps: ExplainedLineStep[] = rawSteps.map((s) => ({ ...s, totalSteps }));

  // Build overall multi-move plan summary
  const finalDelta = steps[steps.length - 1]?.netMaterialDelta ?? 0;
  const endsInMate = steps.length > 0 && new Chess(steps[steps.length - 1].fenAfter).isCheckmate();
  const afterPlayedPrefix = playedSan ? `After ${playedSan}, ` : '';
  let summary: string;

  if (steps.length === 0) {
    summary = 'No continuation moves available for this position.';
  } else if (endsInMate) {
    summary =
      kind === 'threat'
        ? `${afterPlayedPrefix}this ${steps.length}-ply sequence leads to forced checkmate against you.`
        : `This ${steps.length}-ply forcing sequence leads directly to checkmate!`;
  } else if (kind === 'threat' && finalDelta < 0) {
    summary = `${afterPlayedPrefix}if left unchecked, ${oppName} wins ${Math.abs(
      finalDelta
    )} points of material starting with ${steps[0].san}. Step through each move below to see how.`;
  } else if (kind === 'threat') {
    summary =
      steps.length === 1
        ? `${afterPlayedPrefix}${oppName} can punish with ${steps[0].san}, seizing the initiative and putting you under pressure.`
        : `${afterPlayedPrefix}${oppName} can punish with ${steps
            .map((s) => s.san)
            .join(' ')}, seizing the initiative and forcing you onto the defensive. Step through each move below to see why.`;
  } else if (finalDelta >= 1) {
    const gain = describeMaterialGain(playOutLine(startFen, steps.map((s) => s.uci), povColor, steps.length));
    summary = `This line wins ${gain ?? `${finalDelta} points of material`}. Step through each move below to see how.`;
  } else if (kind === 'best' && finalDelta <= -1) {
    summary = `This line gives up ${Math.abs(finalDelta)} point${Math.abs(finalDelta) === 1 ? '' : 's'} of material for a stronger position (${steps
      .map((s) => s.san)
      .join(' ')}). Step through it to see what it gets in return.`;
  } else if (steps.length === 1) {
    summary = `${steps[0].san} is the engine's top choice here.`;
  } else {
    summary = `The engine's main line: ${steps.map((s) => s.san).join(' ')}. No material changes hands; the point is a better position.`;
  }

  return { kind, povColor, summary, steps };
}
