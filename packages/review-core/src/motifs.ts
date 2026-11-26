import { Chess, type Square, type PieceSymbol } from 'chess.js';
import type { Color, MotifDetails, PositionEval } from './types.js';
import { lineToMoverWinPct } from './evalMath.js';
import { detectPositionalMotifs } from './positionalMotifs.js';

const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

const PIECE_NAME: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

function opposite(c: Color): Color {
  return c === 'w' ? 'b' : 'w';
}

function getAttackers(chess: Chess, square: Square, byColor: Color): Array<{ square: Square; type: PieceSymbol }> {
  // To find both attackers (when `square` has an enemy piece/empty) AND defenders
  // (when `square` has a friendly piece of `byColor`), temporarily place a dummy enemy
  // piece on `square` if it's currently occupied by `byColor` so `chess.js` generates
  // every legal defending capture (properly respecting pins!).
  const fenParts = chess.fen().split(' ');
  fenParts[1] = byColor;
  fenParts[3] = '-';
  const test = new Chess();
  try {
    test.load(fenParts.join(' '));
  } catch {
    return [];
  }

  const occupant = test.get(square);
  if (occupant && occupant.color === byColor) {
    if (occupant.type === 'k') return [];
    test.remove(square);
    test.put({ type: 'n', color: opposite(byColor) }, square);
  }

  const attackers: Array<{ square: Square; type: PieceSymbol }> = [];
  const moves = test.moves({ verbose: true });
  for (const m of moves) {
    if (m.to === square) {
      attackers.push({ square: m.from as Square, type: m.piece });
    }
  }
  return attackers;
}

/**
 * Checks whether a piece of `owner` on `sq` is hanging (attacked by opponent with
 * either zero defenders, or attacked by a lower-value piece).
 */
function isPieceHanging(chess: Chess, sq: Square, owner: Color, type: PieceSymbol): boolean {
  if (type === 'k' || type === 'p') return false;
  const opp = opposite(owner);
  const oppAttackers = getAttackers(chess, sq, opp);
  if (oppAttackers.length === 0) return false;

  const minOppVal = Math.min(...oppAttackers.map((a) => PIECE_VALUE[a.type]));
  if (minOppVal < PIECE_VALUE[type]) {
    return true;
  }

  const defenders = getAttackers(chess, sq, owner);
  return defenders.length === 0;
}

/**
 * Checks if a moved piece on `toSq` forks 2+ valuable or undefended enemy pieces.
 */
function detectForkOnSquare(chess: Chess, toSq: Square, mover: Color): { target1: string; target2: string } | null {
  const piece = chess.get(toSq);
  if (!piece || piece.color !== mover) return null;

  const opp = opposite(mover);
  const fenParts = chess.fen().split(' ');
  fenParts[1] = mover;
  fenParts[3] = '-';
  const test = new Chess();
  try {
    test.load(fenParts.join(' '));
  } catch {
    return null;
  }

  const attacks = test
    .moves({ square: toSq, verbose: true })
    .filter((m) => m.captured && m.captured !== 'p');

  const valuableTargets: string[] = [];
  const seenTargetSquares = new Set<string>();
  for (const m of attacks) {
    if (seenTargetSquares.has(m.to)) continue; // deduplicate promotion captures to same square
    const targetPiece = chess.get(m.to as Square);
    if (!targetPiece || targetPiece.color !== opp) continue;
    const isHigher = PIECE_VALUE[targetPiece.type] > PIECE_VALUE[piece.type];
    const undefended = getAttackers(chess, m.to as Square, opp).length === 0;
    if (isHigher || undefended || targetPiece.type === 'k') {
      seenTargetSquares.add(m.to);
      valuableTargets.push(`${PIECE_NAME[targetPiece.type]} on ${m.to}`);
    }
  }

  // Also check if giving check to enemy king
  if (chess.inCheck()) {
    const oppKingSq = findKing(chess, opp);
    if (oppKingSq && !seenTargetSquares.has(oppKingSq)) {
      seenTargetSquares.add(oppKingSq);
      const kLabel = `king on ${oppKingSq}`;
      valuableTargets.unshift(kLabel);
    }
  }

  if (valuableTargets.length >= 2) {
    return { target1: valuableTargets[0], target2: valuableTargets[1] };
  }
  return null;
}

/**
 * Detects whether moving a piece off `fromSq` unblocked a friendly slider (Rook/Bishop/Queen)
 * to deliver a discovered check or discovered attack on an enemy King/Queen/Rook.
 */
function detectDiscoveredAttack(
  afterChess: Chess,
  fromSq: Square,
  mover: Color
): { isCheck: boolean; sliderPiece: string; targetPiece: string; targetSquare: Square } | null {
  const opp = opposite(mover);
  const [ff, fr] = sqToCoords(fromSq);
  const allDirs: Array<[number, number]> = [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  for (const [df, dr] of allDirs) {
    const isDiag = df !== 0 && dr !== 0;
    let bf = ff - df;
    let br = fr - dr;
    let slider: { type: PieceSymbol; sq: Square } | null = null;
    while (bf >= 0 && bf < 8 && br >= 0 && br < 8) {
      const sq = coordsToSq(bf, br);
      const p = sq ? afterChess.get(sq) : null;
      if (p) {
        if (
          p.color === mover &&
          (p.type === 'q' || (isDiag && p.type === 'b') || (!isDiag && p.type === 'r'))
        ) {
          slider = { type: p.type, sq: sq! };
        }
        break;
      }
      bf -= df;
      br -= dr;
    }
    if (!slider) continue;

    let af = ff + df;
    let ar = fr + dr;
    while (af >= 0 && af < 8 && ar >= 0 && ar < 8) {
      const sq = coordsToSq(af, ar);
      const p = sq ? afterChess.get(sq) : null;
      if (p) {
        if (p.color === opp && (p.type === 'k' || PIECE_VALUE[p.type] >= 5)) {
          return {
            isCheck: p.type === 'k',
            sliderPiece: PIECE_NAME[slider.type],
            targetPiece: PIECE_NAME[p.type],
            targetSquare: sq!,
          };
        }
        break;
      }
      af += df;
      ar += dr;
    }
  }
  return null;
}

function findKing(chess: Chess, color: Color): Square | null {
  for (const row of chess.board()) {
    for (const sq of row) {
      if (sq && sq.type === 'k' && sq.color === color) {
        return sq.square as Square;
      }
    }
  }
  return null;
}


const SLIDER_DIRS: Record<'b' | 'r' | 'q', Array<[number, number]>> = {
  b: [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ],
  r: [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ],
  q: [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ],
};

function sqToCoords(sq: Square): [number, number] {
  return [sq.charCodeAt(0) - 97, parseInt(sq[1], 10) - 1];
}

function coordsToSq(f: number, r: number): Square | null {
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return `${String.fromCharCode(97 + f)}${r + 1}` as Square;
}

function detectPinOrSkewer(
  chess: Chess,
  sliderSq: Square,
  mover: Color
): { kind: 'pin' | 'skewer'; front: string; back: string } | null {
  const piece = chess.get(sliderSq);
  if (!piece || piece.color !== mover) return null;
  if (piece.type !== 'b' && piece.type !== 'r' && piece.type !== 'q') return null;

  const opp = opposite(mover);
  const [sf, sr] = sqToCoords(sliderSq);

  for (const [df, dr] of SLIDER_DIRS[piece.type]) {
    let f = sf + df;
    let r = sr + dr;
    let first: { sq: Square; type: PieceSymbol } | null = null;

    while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
      const sq = coordsToSq(f, r)!;
      const p = chess.get(sq);
      if (p) {
        if (p.color === mover) break;
        if (!first) {
          first = { sq, type: p.type };
        } else {
          // Found two enemy pieces on a ray
          const v1 = PIECE_VALUE[first.type];
          const v2 = PIECE_VALUE[p.type];
          // A pawn is only a meaningful pin target when pinned directly to the King (absolute pin);
          // avoid noisy false-positive "pin pawn on b2 to rook on a1" calls on ordinary diagonals.
          if (v2 > v1 && v2 >= 5 && (first.type !== 'p' || p.type === 'k')) {
            return {
              kind: 'pin',
              front: `${PIECE_NAME[first.type]} on ${first.sq}`,
              back: `${PIECE_NAME[p.type]} on ${sq}`,
            };
          }
          if (v1 > v2 && v1 >= 5 && v2 >= 3) {
            return {
              kind: 'skewer',
              front: `${PIECE_NAME[first.type]} on ${first.sq}`,
              back: `${PIECE_NAME[p.type]} on ${sq}`,
            };
          }
          break;
        }
      }
      f += df;
      r += dr;
    }
  }
  return null;
}


function findImmediateStalemateMove(
  chess: Chess,
  preferTargetSq?: Square
): { san: string; isCapture: boolean } | null {
  try {
    const moves = chess.moves({ verbose: true });
    // First prioritize captures on preferTargetSq (classic desperado / Rosen trap bait!)
    const ordered = [
      ...moves.filter((m) => m.captured && preferTargetSq && m.to === preferTargetSq),
      ...moves.filter((m) => m.captured && (!preferTargetSq || m.to !== preferTargetSq)),
    ];
    for (const m of ordered) {
      const sim = new Chess(chess.fen());
      sim.move(m);
      if (sim.isStalemate()) {
        return { san: m.san, isCapture: Boolean(m.captured) };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function pvEndsInStalemate(fen: string, pv: string[], maxPlies = 6): boolean {
  if (!pv || pv.length === 0) return false;
  try {
    const sim = new Chess(fen);
    for (const uci of pv.slice(0, maxPlies)) {
      if (!uci || uci.length < 4) break;
      const m = sim.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? (uci[4] as PieceSymbol) : undefined,
      });
      if (!m) break;
      if (sim.isStalemate()) return true;
    }
  } catch {
    // ignore
  }
  return false;
}

function countNonKingPieces(chess: Chess, color: Color): number {
  let n = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (sq && sq.color === color && sq.type !== 'k' && sq.type !== 'p') n++;
    }
  }
  return n;
}

export function materialBalance(fen: string, mover: Color): number {
  const chess = new Chess(fen);
  let score = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.type === 'k') continue;
      const val = PIECE_VALUE[sq.type];
      score += sq.color === mover ? val : -val;
    }
  }
  return score;
}

export function uciToSanLine(fen: string, uciMoves: string[], maxPlies = 6): string[] {
  const chess = new Chess(fen);
  const sans: string[] = [];
  for (const uci of uciMoves.slice(0, maxPlies)) {
    if (!uci || uci.length < 4) break;
    try {
      const m = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? (uci[4] as PieceSymbol) : undefined,
      });
      if (!m) break;
      sans.push(m.san);
    } catch {
      break;
    }
  }
  return sans;
}

export interface DetectMotifsInput {
  fenBefore: string;
  fenAfter: string;
  mover: Color;
  playedUci: string;
  bestUci: string;
  evalBefore: PositionEval;
  evalAfter: PositionEval;
}

/**
 * Deterministic Motif Detector using chess.js + Stockfish PVs.
 * Zero LLM cost, zero hallucinations.
 */
export function detectMotifs(input: DetectMotifsInput): MotifDetails[] {
  const { fenBefore, fenAfter, mover, playedUci, bestUci, evalBefore, evalAfter } = input;
  const motifs: MotifDetails[] = [];
  const beforeChess = new Chess(fenBefore);
  const afterChess = new Chess(fenAfter);
  const opp = opposite(mover);

  const bestLineBefore = evalBefore.lines[0];
  const secondLineBefore = evalBefore.lines[1];
  const bestLineAfter = evalAfter.lines[0];

  // 1. Mate detection (missed mate or delivered/allowed mate)
  const moverMateBefore =
    typeof bestLineBefore?.mate === 'number'
      ? mover === 'w'
        ? bestLineBefore.mate
        : -bestLineBefore.mate
      : undefined;

  const moverMateAfter =
    typeof bestLineAfter?.mate === 'number'
      ? mover === 'w'
        ? bestLineAfter.mate
        : -bestLineAfter.mate
      : undefined;

  const playedIsBest = Boolean(bestUci && playedUci === bestUci);
  const winBeforeAll = lineToMoverWinPct(bestLineBefore, mover);
  const winAfterAll = lineToMoverWinPct(bestLineAfter, mover);

  if (afterChess.isCheckmate()) {
    const oppKing = findKing(afterChess, opp);
    const isBackRank = oppKing && (oppKing[1] === '1' || oppKing[1] === '8');
    motifs.push({
      motif: isBackRank ? 'back_rank_mate' : 'mate_in_1',
      mateIn: 1,
      isFundamental: true,
    });
  } else if (
    !playedIsBest &&
    moverMateBefore === 1 &&
    (!moverMateAfter || moverMateAfter <= 0)
  ) {
    // Only flag Missed Mate in 1 when the player actually gave up forced checkmate
    // (never condemn playing Mate in 2 when you still force mate!)
    motifs.push({
      motif: 'missed_mate_in_1',
      mateIn: 1,
      isFundamental: true,
    });
  } else if (
    !playedIsBest &&
    moverMateBefore &&
    moverMateBefore > 1 &&
    (!moverMateAfter || moverMateAfter <= 0) &&
    winAfterAll < 98
  ) {
    // Never condemn a move that still has forced mate or remains 98%+ winning!
    motifs.push({
      motif: 'missed_mate_in_n',
      mateIn: moverMateBefore,
      isFundamental: false, // Elo-Reasonable may forgive deep missed mates (e.g., M5 at 400 Elo)
    });
  }

  // Walking into opponent's mate-in-1 (fundamental) or mate-in-N
  if (moverMateAfter === -1) {
    motifs.push({
      motif: 'mate_in_1',
      mateIn: -1,
      isFundamental: true,
    });
  } else if (moverMateAfter && moverMateAfter < -1) {
    motifs.push({
      motif: 'mate_in_n',
      mateIn: Math.abs(moverMateAfter),
      isFundamental: false,
    });
  }

  // 1b. Stalemate blunder, throwing a win to 0.00 draw, forced stalemate saves & Rosen-style stalemate traps
  const matBalBefore = materialBalance(fenBefore, mover);
  const toSqEarly = playedUci.slice(2, 4) as Square;
  const movedPieceEarly = afterChess.get(toSqEarly);
  const isDrawEvalAfter =
    bestLineAfter?.scoreCp === 0 &&
    bestLineAfter?.mate === undefined &&
    winAfterAll >= 46 &&
    winAfterAll <= 54;

  if (afterChess.isStalemate() && winBeforeAll >= 70) {
    motifs.push({
      motif: 'stalemate_blunder',
      isFundamental: true,
    });
  } else if (
    !playedIsBest &&
    winBeforeAll >= 80 &&
    isDrawEvalAfter
  ) {
    motifs.push({
      motif: 'threw_win_to_draw',
      isFundamental: true,
    });
  }

  // Forced stalemate resource (desperado sacrifice / forced stalemate saving a losing endgame!)
  const oppStalemateCaptureAfter = findImmediateStalemateMove(afterChess, toSqEarly);
  const pvStalemateAfter = isDrawEvalAfter && pvEndsInStalemate(fenAfter, bestLineAfter?.pv ?? [], 6);
  if (
    matBalBefore <= -3 &&
    isDrawEvalAfter &&
    (oppStalemateCaptureAfter !== null || pvStalemateAfter)
  ) {
    motifs.push({
      motif: 'forced_stalemate',
      piece: movedPieceEarly ? PIECE_NAME[movedPieceEarly.type] : undefined,
      square: toSqEarly,
      targetPiece: oppStalemateCaptureAfter?.san,
      isFundamental: true,
    });
  } else if (
    !playedIsBest &&
    matBalBefore <= -3 &&
    winAfterAll <= 25 &&
    bestLineBefore?.scoreCp === 0 &&
    bestLineBefore?.mate === undefined &&
    bestUci &&
    bestUci.length >= 4
  ) {
    // Missed forced stalemate save!
    try {
      const simBest = new Chess(fenBefore);
      const bTo = bestUci.slice(2, 4) as Square;
      const bMv = simBest.move({
        from: bestUci.slice(0, 2),
        to: bTo,
        promotion: bestUci.length > 4 ? (bestUci[4] as PieceSymbol) : undefined,
      });
      if (
        bMv &&
        (findImmediateStalemateMove(simBest, bTo) !== null ||
          pvEndsInStalemate(fenBefore, bestLineBefore?.pv ?? [], 6))
      ) {
        motifs.push({
          motif: 'missed_stalemate',
          piece: PIECE_NAME[bMv.piece],
          square: bTo,
          isFundamental: true,
        });
      }
    } catch {
      // ignore
    }
  } else if (
    matBalBefore <= -3 &&
    winBeforeAll <= 22 &&
    winAfterAll <= 25 &&
    !afterChess.isCheckmate() &&
    countNonKingPieces(afterChess, mover) <= 1 &&
    (oppStalemateCaptureAfter !== null ||
      (movedPieceEarly?.type === 'k' &&
        matBalBefore <= -5 &&
        countNonKingPieces(afterChess, mover) === 0 &&
        ['a1', 'h1', 'a8', 'h8'].includes(toSqEarly) &&
        !['a1', 'h1', 'a8', 'h8'].includes(playedUci.slice(0, 2))))
  ) {
    // Practical stalemate trap (e.g., Eric Rosen trap / swindle in a losing endgame):
    // Either a greedy capture immediately stalemates, or the lone king tucks into the corner to fish for stalemate!
    motifs.push({
      motif: 'stalemate_trap',
      piece: movedPieceEarly ? PIECE_NAME[movedPieceEarly.type] : undefined,
      square: toSqEarly,
      targetPiece: oppStalemateCaptureAfter?.san,
      isFundamental: false,
    });
  }

  // 2. Promotion
  if (playedUci.length === 5) {
    motifs.push({
      motif: 'promotion',
      piece: PIECE_NAME[playedUci[4] as PieceSymbol] ?? 'queen',
      square: playedUci.slice(2, 4),
      isFundamental: true,
    });
  }

  // 3. Hanging piece / genuine sacrifice check
  const toSq = playedUci.slice(2, 4) as Square;
  const movedPiece = afterChess.get(toSq);
  const capturedBefore = beforeChess.get(toSq);
  const capturedVal = capturedBefore ? PIECE_VALUE[capturedBefore.type] : 0;
  if (movedPiece && movedPiece.color === mover && isPieceHanging(afterChess, toSq, mover, movedPiece.type)) {
    const movedVal = PIECE_VALUE[movedPiece.type];
    // Genuine sacrifice requires risking MORE material than what was just captured (never a routine equal trade!)
    if (winBeforeAll - winAfterAll <= 6 && movedPiece.type !== 'p' && movedVal > capturedVal) {
      motifs.push({
        motif: 'sacrifice',
        piece: PIECE_NAME[movedPiece.type],
        square: toSq,
        isFundamental: false,
      });
    } else if (!playedIsBest && winBeforeAll - winAfterAll >= 10) {
      motifs.push({
        motif: 'hanging_piece',
        piece: PIECE_NAME[movedPiece.type],
        square: toSq,
        isFundamental: true,
      });
    }
  } else if (!playedIsBest && winBeforeAll - winAfterAll >= 12) {
    // Check if another friendly non-pawn piece is newly hanging and eval dropped significantly
    for (const row of afterChess.board()) {
      for (const sq of row) {
        if (!sq || sq.color !== mover || sq.type === 'p' || sq.type === 'k') continue;
        if (isPieceHanging(afterChess, sq.square as Square, mover, sq.type)) {
          motifs.push({
            motif: 'hanging_piece',
            piece: PIECE_NAME[sq.type],
            square: sq.square,
            isFundamental: true,
          });
          break;
        }
      }
      if (motifs.some((m) => m.motif === 'hanging_piece')) break;
    }
  }

  // 4. Missed free piece (bestMove captures an undefended/hanging enemy piece and player didn't)
  if (!playedIsBest && bestUci && bestUci.length >= 4) {
    const bestTargetSq = bestUci.slice(2, 4) as Square;
    const targetPiece = beforeChess.get(bestTargetSq);
    if (
      targetPiece &&
      targetPiece.color === opp &&
      targetPiece.type !== 'p' &&
      isPieceHanging(beforeChess, bestTargetSq, opp, targetPiece.type)
    ) {
      if (winBeforeAll - winAfterAll >= 10) {
        motifs.push({
          motif: 'missed_free_piece',
          targetPiece: PIECE_NAME[targetPiece.type],
          targetSquare: bestTargetSq,
          isFundamental: true,
        });
      }
    }
  }

  // 5. Fork / Pin / Skewer / Discovered Attack created by played move
  // Only credit positive tactical motifs when the move actually holds/improves the position
  // (never praise a losing trade or eval-dropping move as a "strong fork"!).
  const fromSq = playedUci.slice(0, 2) as Square;
  const moveMaintainsEval = winAfterAll >= winBeforeAll - 5;
  if (moveMaintainsEval) {
    const fork = detectForkOnSquare(afterChess, toSq, mover);
    if (fork) {
      motifs.push({
        motif: 'fork',
        piece: movedPiece ? PIECE_NAME[movedPiece.type] : undefined,
        square: toSq,
        targetPiece: `${fork.target1} and ${fork.target2}`,
        isFundamental: true,
      });
    }

    const pinSkewer = detectPinOrSkewer(afterChess, toSq, mover);
    if (pinSkewer) {
      motifs.push({
        motif: pinSkewer.kind,
        piece: movedPiece ? PIECE_NAME[movedPiece.type] : undefined,
        square: toSq,
        targetPiece: `${pinSkewer.front} to ${pinSkewer.back}`,
        isFundamental: true,
      });
    }

    const playedDiscovered = detectDiscoveredAttack(afterChess, fromSq, mover);
    if (playedDiscovered) {
      // Check if the moved piece ITSELF also gives check -> Double Check!
      let isDoubleCheck = false;
      if (playedDiscovered.isCheck) {
        const oppKingSq = findKing(afterChess, opp);
        if (oppKingSq) {
          const parts = afterChess.fen().split(' ');
          parts[1] = mover;
          parts[3] = '-';
          try {
            const probe = new Chess(parts.join(' '));
            isDoubleCheck = probe.moves({ square: toSq, verbose: true }).some((m) => m.to === oppKingSq);
          } catch {
            // ignore
          }
        }
      }
      motifs.push({
        motif: isDoubleCheck
          ? 'double_check'
          : playedDiscovered.isCheck
          ? 'discovered_check'
          : 'discovered_attack',
        piece: playedDiscovered.sliderPiece,
        square: toSq,
        targetPiece: playedDiscovered.targetPiece,
        targetSquare: playedDiscovered.targetSquare,
        isFundamental: true,
      });
    }
  }

  // Winning the exchange (capturing a Rook with a Knight or Bishop while keeping a good eval)
  if (
    capturedBefore &&
    capturedBefore.type === 'r' &&
    movedPiece &&
    (movedPiece.type === 'n' || movedPiece.type === 'b') &&
    winAfterAll >= winBeforeAll - 5
  ) {
    motifs.push({
      motif: 'wins_exchange',
      piece: PIECE_NAME[movedPiece.type],
      square: toSq,
      targetPiece: 'rook',
      isFundamental: false,
    });
  }

  // Stopping an opponent's forced mate threat (clutch defensive save!)
  if (
    typeof moverMateBefore === 'number' &&
    moverMateBefore < 0 &&
    (moverMateAfter === undefined || moverMateAfter >= 0)
  ) {
    motifs.push({
      motif: 'prevents_mate',
      isFundamental: true,
    });
  }

  // 5b. Missed tactics in bestMove (when the player didn't play bestMove and lost >= 6% win prob)
  if (!playedIsBest && bestUci && bestUci.length >= 4 && winBeforeAll - winAfterAll >= 6) {
    try {
      const simBest = new Chess(fenBefore);
      const bFrom = bestUci.slice(0, 2) as Square;
      const bTo = bestUci.slice(2, 4) as Square;
      const bMv = simBest.move({
        from: bFrom,
        to: bTo,
        promotion: (bestUci[4] as PieceSymbol | undefined) ?? 'q',
      });
      if (bMv) {
        if (bestUci.length === 5) {
          motifs.push({
            motif: 'missed_promotion',
            piece: PIECE_NAME[(bestUci[4] as PieceSymbol) || 'q'],
            square: bTo,
            isFundamental: true,
          });
        }
        const mFork = detectForkOnSquare(simBest, bTo, mover);
        if (mFork) {
          motifs.push({
            motif: 'missed_fork',
            piece: PIECE_NAME[bMv.piece],
            square: bTo,
            targetPiece: `${mFork.target1} and ${mFork.target2}`,
            isFundamental: true,
          });
        }
        const mPinSkewer = detectPinOrSkewer(simBest, bTo, mover);
        if (mPinSkewer) {
          motifs.push({
            motif: mPinSkewer.kind === 'skewer' ? 'missed_skewer' : 'missed_pin',
            piece: PIECE_NAME[bMv.piece],
            square: bTo,
            targetPiece: `${mPinSkewer.front} to ${mPinSkewer.back}`,
            isFundamental: true,
          });
        }
        const mDisc = detectDiscoveredAttack(simBest, bFrom, mover);
        if (mDisc) {
          motifs.push({
            motif: 'missed_discovered_attack',
            piece: mDisc.sliderPiece,
            square: bTo,
            targetPiece: mDisc.targetPiece,
            targetSquare: mDisc.targetSquare,
            isFundamental: true,
          });
        }
      }
    } catch {
      // ignore invalid simulation
    }
  }

  // 5c. Allowed opponent tactics in refutationLineUci[0] (when the player blundered/made a mistake)
  const refUci = bestLineAfter?.pv?.[0];
  if (!playedIsBest && refUci && refUci.length >= 4 && winBeforeAll - winAfterAll >= 8) {
    try {
      const simOpp = new Chess(fenAfter);
      const rFrom = refUci.slice(0, 2) as Square;
      const rTo = refUci.slice(2, 4) as Square;
      const rMv = simOpp.move({
        from: rFrom,
        to: rTo,
        promotion: (refUci[4] as PieceSymbol | undefined) ?? 'q',
      });
      if (rMv) {
        if (refUci.length === 5) {
          motifs.push({
            motif: 'allowed_promotion',
            piece: PIECE_NAME[(refUci[4] as PieceSymbol) || 'q'],
            square: rTo,
            isFundamental: true,
          });
        }
        const aFork = detectForkOnSquare(simOpp, rTo, opp);
        if (aFork) {
          motifs.push({
            motif: 'allowed_fork',
            piece: PIECE_NAME[rMv.piece],
            square: rTo,
            targetPiece: `${aFork.target1} and ${aFork.target2}`,
            isFundamental: true,
          });
        }
        const aPinSkewer = detectPinOrSkewer(simOpp, rTo, opp);
        if (aPinSkewer) {
          motifs.push({
            motif: aPinSkewer.kind === 'skewer' ? 'allowed_skewer' : 'allowed_pin',
            piece: PIECE_NAME[rMv.piece],
            square: rTo,
            targetPiece: `${aPinSkewer.front} to ${aPinSkewer.back}`,
            isFundamental: true,
          });
        }
        const aDisc = detectDiscoveredAttack(simOpp, rFrom, opp);
        if (aDisc) {
          motifs.push({
            motif: 'allowed_discovered_attack',
            piece: aDisc.sliderPiece,
            square: rTo,
            targetPiece: aDisc.targetPiece,
            targetSquare: aDisc.targetSquare,
            isFundamental: true,
          });
        }
      }
    } catch {
      // ignore invalid simulation
    }
  }

  // 6. Only-move detection (large gap between PV1 and PV2)
  if (bestLineBefore && secondLineBefore && playedUci === bestUci) {
    const win1 = lineToMoverWinPct(bestLineBefore, mover);
    const win2 = lineToMoverWinPct(secondLineBefore, mover);
    if (win1 - win2 >= 20) {
      motifs.push({
        motif: 'only_move',
        isFundamental: false,
      });
    }
  }

  // 7. Positional & Strategic Motifs (context- & eval-aware, only credited when sound)
  const winB = lineToMoverWinPct(bestLineBefore, mover);
  const winA = lineToMoverWinPct(bestLineAfter, mover);
  if (winB - winA <= 8) {
    motifs.push(
      ...detectPositionalMotifs(beforeChess, afterChess, mover, playedUci, {
        moverWinBefore: winB,
        moverWinAfter: winA,
      })
    );
  }

  return motifs;
}
