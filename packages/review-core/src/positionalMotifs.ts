import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { Color, MotifDetails } from './types.js';

const PIECE_VAL: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5']);

function opposite(c: Color): Color {
  return c === 'w' ? 'b' : 'w';
}

function sqToCoords(sq: Square): [number, number] {
  return [sq.charCodeAt(0) - 97, parseInt(sq[1], 10) - 1];
}

function coordsToSq(f: number, r: number): Square | null {
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return `${String.fromCharCode(97 + f)}${r + 1}` as Square;
}

function getPawnStructure(ch: Chess, c: Color) {
  const files = new Array<number>(8).fill(0);
  const squares: Array<{ sq: Square; f: number; r: number }> = [];
  for (const row of ch.board()) {
    for (const cell of row) {
      if (cell && cell.color === c && cell.type === 'p') {
        const [f, r] = sqToCoords(cell.square as Square);
        files[f]++;
        squares.push({ sq: cell.square as Square, f, r });
      }
    }
  }
  let doubled = 0;
  let isolated = 0;
  for (let f = 0; f < 8; f++) {
    if (files[f] >= 2) doubled += files[f] - 1;
    if (files[f] > 0) {
      const left = f > 0 ? files[f - 1] : 0;
      const right = f < 7 ? files[f + 1] : 0;
      if (left === 0 && right === 0) isolated += files[f];
    }
  }
  return { files, squares, doubled, isolated };
}

function isPassedPawn(ch: Chess, sq: Square, owner: Color): boolean {
  const opp = opposite(owner);
  const [pf, pr] = sqToCoords(sq);
  for (const row of ch.board()) {
    for (const cell of row) {
      if (!cell || cell.color !== opp || cell.type !== 'p') continue;
      const [ef, er] = sqToCoords(cell.square as Square);
      if (Math.abs(ef - pf) <= 1) {
        if ((owner === 'w' && er > pr) || (owner === 'b' && er < pr)) {
          return false;
        }
      }
    }
  }
  return true;
}

function countNonPawnMaterial(ch: Chess): number {
  let total = 0;
  for (const row of ch.board()) {
    for (const cell of row) {
      if (cell && cell.type !== 'p' && cell.type !== 'k') {
        total += PIECE_VAL[cell.type];
      }
    }
  }
  return total;
}

function materialAdv(ch: Chess, c: Color): number {
  let score = 0;
  for (const row of ch.board()) {
    for (const cell of row) {
      if (!cell || cell.type === 'k') continue;
      score += cell.color === c ? PIECE_VAL[cell.type] : -PIECE_VAL[cell.type];
    }
  }
  return score;
}

function findPieces(ch: Chess, c: Color, type: PieceSymbol): Square[] {
  const res: Square[] = [];
  for (const row of ch.board()) {
    for (const cell of row) {
      if (cell && cell.color === c && cell.type === type) {
        res.push(cell.square as Square);
      }
    }
  }
  return res;
}

function isPathClearBetween(ch: Chess, a: Square, b: Square): boolean {
  const [af, ar] = sqToCoords(a);
  const [bf, br] = sqToCoords(b);
  const df = Math.sign(bf - af);
  const dr = Math.sign(br - ar);
  if (af !== bf && ar !== br && Math.abs(bf - af) !== Math.abs(br - ar)) return false;
  let f = af + df;
  let r = ar + dr;
  while (f !== bf || r !== br) {
    const sq = coordsToSq(f, r);
    if (!sq || ch.get(sq)) return false;
    f += df;
    r += dr;
  }
  return true;
}

/**
 * A queen-bishop battery only matters if the diagonal, continued past the front piece,
 * actually reaches an enemy piece or the squares around the enemy king.
 */
const PIECE_NAMES: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

function batteryAimsAtTarget(ch: Chess, a: Square, b: Square, mover: Color): string | null {
  const opp = opposite(mover);
  const oppKing = findPieces(ch, opp, 'k')[0];
  const [kf, kr] = oppKing ? sqToCoords(oppKing) : [-9, -9];
  const [af, ar] = sqToCoords(a);
  const [bf, br] = sqToCoords(b);
  // Try both directions (either piece can be in front).
  for (const [from, to] of [
    [[af, ar], [bf, br]],
    [[bf, br], [af, ar]],
  ] as const) {
    const df = Math.sign(to[0] - from[0]);
    const dr = Math.sign(to[1] - from[1]);
    let f = to[0] + df;
    let r = to[1] + dr;
    while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
      if (Math.abs(f - kf) <= 1 && Math.abs(r - kr) <= 1) return 'the king';
      const p = ch.get(coordsToSq(f, r)!);
      if (p) {
        if (p.color === opp && p.type !== 'p') return `the ${PIECE_NAMES[p.type]} on ${coordsToSq(f, r)}`;
        break;
      }
      f += df;
      r += dr;
    }
  }
  return null;
}

/** Can `byColor` capture on `sq` right now? */
function isAttackedBy(ch: Chess, sq: Square, byColor: Color): boolean {
  const parts = ch.fen().split(' ');
  parts[1] = byColor;
  parts[3] = '-';
  try {
    const probe = new Chess(parts.join(' '));
    return probe.moves({ verbose: true }).some((m) => m.to === sq);
  } catch {
    return false;
  }
}

export interface PositionalEvalContext {
  moverWinBefore: number;
  moverWinAfter: number;
  /** The opponent's best reply (UCI), to check that a gain survives it. */
  replyUci?: string;
}

/**
 * Checks whether newly created doubled/isolated pawns on `owner`'s side are actually
 * advantageous (or well-compensated) rather than a real weakness:
 * - Engine says `owner` is clearly better (moverWinAfter <= 45)
 * - Pawns form a defensive wall shielding `owner`'s king (especially in endgames/king defense)
 * - Affected pawn is a passed pawn
 * - Doubled pawns control central squares or open a rook file while `owner` holds >= 48% win pct
 */
function isPawnStructureAdvantageousForOwner(
  beforeChess: Chess,
  afterChess: Chess,
  owner: Color,
  affectedFiles: number[],
  ownerWinAfter: number
): boolean {
  // 1. Engine ground truth: if the owner of the doubled/isolated pawns is clearly better,
  //    they are NOT suffering from a structural weakness.
  if (ownerWinAfter >= 55) return true;

  const ownerKing = findPieces(afterChess, owner, 'k')[0];
  const ownerRooks = findPieces(afterChess, owner, 'r');
  const pawnsBefore = getPawnStructure(beforeChess, owner);
  const pawnsAfter = getPawnStructure(afterChess, owner);

  const affectedPawns = pawnsAfter.squares.filter((p) => affectedFiles.includes(p.f));

  // 2. King shield / pawn wall: doubled or isolated pawns directly protecting the king
  if (ownerKing) {
    const [kf, kr] = sqToCoords(ownerKing);
    const shieldsKing = affectedPawns.some((p) => {
      const fileDist = Math.abs(p.f - kf);
      const rankDist = Math.abs(p.r - kr);
      const inFrontOrBeside =
        owner === 'w' ? p.r >= kr && p.r <= kr + 2 : p.r <= kr && p.r >= kr - 2;
      return fileDist <= 1 && rankDist <= 2 && (inFrontOrBeside || rankDist <= 1);
    });
    if (shieldsKing) return true;
  }

  // 3. Passed pawn: an isolated or doubled passed pawn is a major asset, not a liability
  if (affectedPawns.some((p) => isPassedPawn(afterChess, p.sq, owner))) {
    return true;
  }

  // 4. Compensation (central control or newly opened rook file) when evaluation is equal/better
  if (ownerWinAfter >= 48) {
    const controlsCenter = affectedPawns.some((p) => {
      const atkRank = owner === 'w' ? p.r + 1 : p.r - 1;
      const left = coordsToSq(p.f - 1, atkRank);
      const right = coordsToSq(p.f + 1, atkRank);
      return (left && CENTER_SQUARES.has(left)) || (right && CENTER_SQUARES.has(right));
    });
    if (controlsCenter) return true;

    if (ownerRooks.length > 0) {
      const openedFile = pawnsBefore.files.some((cnt, f) => cnt > 0 && pawnsAfter.files[f] === 0);
      if (openedFile) return true;
    }
  }

  return false;
}

/**
 * Comprehensive deterministic Positional Chess Motif Detector.
 * Grounded in engine evaluation so positional features (like doubled/isolated pawns)
 * are NEVER mislabeled as weaknesses when they are actually advantageous (e.g. king pawn wall).
 */
export function detectPositionalMotifs(
  beforeChess: Chess,
  afterChess: Chess,
  mover: Color,
  playedUci: string,
  evalCtx?: PositionalEvalContext
): MotifDetails[] {
  const motifs: MotifDetails[] = [];
  const opp = opposite(mover);
  const fromSq = playedUci.slice(0, 2) as Square;
  const toSq = playedUci.slice(2, 4) as Square;
  const movedPiece = afterChess.get(toSq);
  // En passant lands on an empty square, but it is still a capture.
  const isEnPassant = beforeChess.get(fromSq)?.type === 'p' && fromSq[0] !== toSq[0] && !beforeChess.get(toSq);
  const capturedPiece = beforeChess.get(toSq) ?? (isEnPassant ? { type: 'p' as PieceSymbol, color: opposite(mover) } : undefined);

  if (!movedPiece || movedPiece.color !== mover) return motifs;

  const moverWinAfter = evalCtx?.moverWinAfter ?? 55;
  const oppWinAfter = 100 - moverWinAfter;

  const [ff, fr] = sqToCoords(fromSq);
  const [tf, tr] = sqToCoords(toSq);

  const oppPawnsBefore = getPawnStructure(beforeChess, opp);
  const oppPawnsAfter = getPawnStructure(afterChess, opp);
  const myPawnsBefore = getPawnStructure(beforeChess, mover);
  const myPawnsAfter = getPawnStructure(afterChess, mover);
  const npmAfter = countNonPawnMaterial(afterChess);

  // 1. Castling into king safety
  if (movedPiece.type === 'k' && Math.abs(ff - tf) === 2) {
    motifs.push({ motif: 'king_safety_castle', square: toSq, isFundamental: false });
  }

  // 2. Forcing doubled / isolated pawns on the opponent — ONLY when genuinely a weakness
  //    (never when the engine says the opponent is fine/better, or the pawns shield their king / are passed)
  if (moverWinAfter >= 46) {
    if (oppPawnsAfter.doubled > oppPawnsBefore.doubled) {
      const newlyDoubledFiles: number[] = [];
      for (let f = 0; f < 8; f++) {
        if (oppPawnsAfter.files[f] >= 2 && oppPawnsAfter.files[f] > oppPawnsBefore.files[f]) {
          newlyDoubledFiles.push(f);
        }
      }
      if (
        !isPawnStructureAdvantageousForOwner(
          beforeChess,
          afterChess,
          opp,
          newlyDoubledFiles,
          oppWinAfter
        )
      ) {
        motifs.push({ motif: 'doubled_pawns_forced', isFundamental: false });
      }
    }
    if (oppPawnsAfter.isolated > oppPawnsBefore.isolated) {
      const newlyIsolatedFiles: number[] = [];
      for (let f = 0; f < 8; f++) {
        if (oppPawnsAfter.files[f] > 0) {
          const leftA = f > 0 ? oppPawnsAfter.files[f - 1] : 0;
          const rightA = f < 7 ? oppPawnsAfter.files[f + 1] : 0;
          const leftB = f > 0 ? oppPawnsBefore.files[f - 1] : 0;
          const rightB = f < 7 ? oppPawnsBefore.files[f + 1] : 0;
          const isoAfter = leftA === 0 && rightA === 0;
          const isoBefore = oppPawnsBefore.files[f] > 0 && leftB === 0 && rightB === 0;
          if (isoAfter && !isoBefore) {
            newlyIsolatedFiles.push(f);
          }
        }
      }
      if (
        !isPawnStructureAdvantageousForOwner(
          beforeChess,
          afterChess,
          opp,
          newlyIsolatedFiles,
          oppWinAfter
        )
      ) {
        motifs.push({ motif: 'isolated_pawn_forced', isFundamental: false });
      }
    }
  }

  // 2b. Beneficial self-doubled pawns: building a protective pawn wall to safeguard your king
  if (myPawnsAfter.doubled > myPawnsBefore.doubled && moverWinAfter >= 45 && npmAfter >= 20) {
    const myKing = findPieces(afterChess, mover, 'k')[0];
    const kingHome = myKing && (mover === 'w' ? sqToCoords(myKing)[1] <= 1 : sqToCoords(myKing)[1] >= 6);
    if (myKing && kingHome) {
      const [kf, kr] = sqToCoords(myKing);
      const newlyDoubledFiles: number[] = [];
      for (let f = 0; f < 8; f++) {
        if (myPawnsAfter.files[f] >= 2 && myPawnsAfter.files[f] > myPawnsBefore.files[f]) {
          newlyDoubledFiles.push(f);
        }
      }
      // The pawn that just moved must itself be part of the king's shield (e.g. gxf6 next to
      // a g8 king); a capture far from the king never "builds a pawn wall".
      const shieldsMyKing = myPawnsAfter.squares
        .filter((p) => newlyDoubledFiles.includes(p.f) && p.sq === toSq)
        .some((p) => {
          const fileDist = Math.abs(p.f - kf);
          const rankDist = Math.abs(p.r - kr);
          const inFrontOrBeside =
            mover === 'w' ? p.r >= kr && p.r <= kr + 2 : p.r <= kr && p.r >= kr - 2;
          return fileDist <= 1 && rankDist <= 2 && (inFrontOrBeside || rankDist <= 1);
        });
      if (shieldsMyKing) {
        motifs.push({ motif: 'defensive_pawn_wall', square: toSq, isFundamental: false });
      }
    }
  }

  // 3. Passed pawn & connected passed pawns
  if (movedPiece.type === 'p' && isPassedPawn(afterChess, toSq, mover)) {
    const hasAdjacentPassed = myPawnsAfter.squares.some(
      (p) => p.sq !== toSq && Math.abs(p.f - tf) === 1 && isPassedPawn(afterChess, p.sq, mover)
    );
    if (hasAdjacentPassed && ((mover === 'w' && tr >= 3) || (mover === 'b' && tr <= 4))) {
      motifs.push({ motif: 'connected_passed_pawns', square: toSq, isFundamental: false });
    } else if ((mover === 'w' && tr >= 4) || (mover === 'b' && tr <= 3)) {
      motifs.push({ motif: 'passed_pawn_created', square: toSq, isFundamental: false });
    }
  }

  // 4. Pawn Break (pushing a pawn to challenge an enemy pawn in the center or flank)
  if (movedPiece.type === 'p' && !capturedPiece && moverWinAfter >= 35) {
    const attackRank = mover === 'w' ? tr + 1 : tr - 1;
    const leftAtk = coordsToSq(tf - 1, attackRank);
    const rightAtk = coordsToSq(tf + 1, attackRank);
    const challengesEnemyPawn =
      (leftAtk && afterChess.get(leftAtk)?.type === 'p' && afterChess.get(leftAtk)?.color === opp) ||
      (rightAtk && afterChess.get(rightAtk)?.type === 'p' && afterChess.get(rightAtk)?.color === opp);
    if (challengesEnemyPawn && tf >= 1 && tf <= 6) {
      motifs.push({ motif: 'pawn_break', square: toSq, isFundamental: false });
    }
  }

  // 5. Space Gain (advancing a pawn onto the 4th/5th rank safely without hanging it)
  if (
    movedPiece.type === 'p' &&
    !capturedPiece &&
    moverWinAfter >= 40 &&
    ((mover === 'w' && tr === 4 && fr <= 3) || (mover === 'b' && tr === 3 && fr >= 4)) &&
    tf >= 1 &&
    tf <= 6
  ) {
    motifs.push({ motif: 'space_gain', square: toSq, isFundamental: false });
  }

  const fullMoveNum = Number(afterChess.fen().split(' ')[5] || 1);
  // 6. Prophylactic Luft (making an escape square h3/g3/h6/g6 for a castled king on the back rank)
  if (movedPiece.type === 'p' && !capturedPiece) {
    const myKing = findPieces(afterChess, mover, 'k')[0];
    if (myKing) {
      const [kf, kr] = sqToCoords(myKing);
      const onBackRank = (mover === 'w' && kr === 0) || (mover === 'b' && kr === 7);
      const isOneStepPawn = Math.abs(tr - fr) === 1;
      // Real luft: the pawn vacates a square next to the king, and before the move the king had
      // no free square on the rank in front of it.
      const [vf, vr] = sqToCoords(fromSq);
      const vacatesKingSquare = Math.abs(vf - kf) <= 1 && Math.abs(vr - kr) === 1;
      const fwdRank = mover === 'w' ? kr + 1 : kr - 1;
      const hadNoFlight = [kf - 1, kf, kf + 1]
        .filter((f) => f >= 0 && f <= 7)
        .every((f) => {
          const sq = coordsToSq(f, fwdRank);
          return !sq || Boolean(beforeChess.get(sq));
        });
      const castledSide = kf >= 5 || kf <= 2;
      const pastOpening = fullMoveNum > 8;
      if (onBackRank && castledSide && pastOpening && isOneStepPawn && vacatesKingSquare && hadNoFlight) {
        motifs.push({ motif: 'prophylactic_luft', square: toSq, isFundamental: false });
      }
    }
  }

  // 7. Rook on 7th, Doubled Rooks Battery, Connected Rooks, Open File Seized
  //    (Only praise offensive/dominance positional themes when not clearly losing and not in an empty-board endgame)
  const totalPawnsAfter = myPawnsAfter.squares.length + oppPawnsAfter.squares.length;
  if (movedPiece.type === 'r' && moverWinAfter >= 40 && !afterChess.inCheck()) {
    const rankChar = toSq[1];
    const fromRankChar = fromSq[1];
    if (
      ((mover === 'w' && rankChar === '7' && fromRankChar !== '7') ||
        (mover === 'b' && rankChar === '2' && fromRankChar !== '2')) &&
      oppPawnsAfter.squares.length >= 2
    ) {
      motifs.push({ motif: 'rook_on_seventh', square: toSq, isFundamental: false });
    }

    const myRooks = findPieces(afterChess, mover, 'r');
    const otherRook = myRooks.find((r) => r !== toSq);
    if (otherRook && tf !== ff && totalPawnsAfter >= 6) {
      const [orf] = sqToCoords(otherRook);
      if (orf === tf && isPathClearBetween(afterChess, toSq, otherRook)) {
        motifs.push({ motif: 'doubled_rooks_battery', square: toSq, isFundamental: false });
      }
    }

    // Only credit "open file seized" when moving laterally from a closed file onto an open/semi-open file
    // in a position that still has a real pawn structure (never in a bare endgame or corner retreat!)
    const isCornerSquare = toSq === 'a1' || toSq === 'h1' || toSq === 'a8' || toSq === 'h8';
    if (
      totalPawnsAfter >= 7 &&
      !isCornerSquare &&
      tf !== ff &&
      myPawnsAfter.files[tf] === 0 &&
      myPawnsBefore.files[ff] > 0
    ) {
      motifs.push({ motif: 'open_file_seized', square: toSq, isFundamental: false });
    }
  }

  // Connected Rooks (any move that newly connects your two rooks on the back rank in opening/early middlegame)
  const rooksBefore = findPieces(beforeChess, mover, 'r');
  const rooksAfter = findPieces(afterChess, mover, 'r');
  if (rooksBefore.length === 2 && rooksAfter.length === 2 && fullMoveNum <= 18 && npmAfter >= 24 && moverWinAfter >= 35) {
    const backRankIdx = mover === 'w' ? 0 : 7;
    const onBackAfter =
      sqToCoords(rooksAfter[0])[1] === backRankIdx && sqToCoords(rooksAfter[1])[1] === backRankIdx;
    if (
      onBackAfter &&
      isPathClearBetween(afterChess, rooksAfter[0], rooksAfter[1]) &&
      !isPathClearBetween(beforeChess, rooksBefore[0], rooksBefore[1])
    ) {
      motifs.push({ motif: 'connected_rooks', isFundamental: false });
    }
  }

  // 8. Queen + Bishop Battery on a diagonal
  if ((movedPiece.type === 'q' || movedPiece.type === 'b') && moverWinAfter >= 30) {
    const queens = findPieces(afterChess, mover, 'q');
    const bishops = findPieces(afterChess, mover, 'b');
    for (const qSq of queens) {
      for (const bSq of bishops) {
        if (qSq !== toSq && bSq !== toSq) continue;
        const [qf, qr] = sqToCoords(qSq);
        const [bf, br] = sqToCoords(bSq);
        const aim =
          Math.abs(qf - bf) === Math.abs(qr - br) && isPathClearBetween(afterChess, qSq, bSq)
            ? batteryAimsAtTarget(afterChess, qSq, bSq, mover)
            : null;
        if (aim) {
          motifs.push({ motif: 'queen_bishop_battery', square: toSq, targetPiece: aim, isFundamental: false });
          break;
        }
      }
    }
  }

  // 9. Fianchetto (bishop placed on g2/b2 for White or g7/b7 for Black in opening/middlegame)
  if (movedPiece.type === 'b' && moverWinAfter >= 35 && npmAfter >= 24) {
    const isFianchettoSq =
      (mover === 'w' && (toSq === 'g2' || toSq === 'b2')) ||
      (mover === 'b' && (toSq === 'g7' || toSq === 'b7'));
    if (isFianchettoSq) {
      motifs.push({ motif: 'fianchetto', square: toSq, isFundamental: false });
    }
  }

  // 10. Winning the Bishop Pair
  const oppBishopsBefore = findPieces(beforeChess, opp, 'b').length;
  const oppBishopsAfter = findPieces(afterChess, opp, 'b').length;
  const myBishopsAfter = findPieces(afterChess, mover, 'b').length;
  // If our capturing bishop can simply be taken back, nobody ends up with the pair.
  const capturerCanBeTaken = movedPiece.type === 'b' && isAttackedBy(afterChess, toSq, opp);
  // ...and the pair must survive the opponent's best reply (e.g. Bxg7 taking our other bishop).
  const pairSurvivesReply = (() => {
    const r = evalCtx?.replyUci;
    if (!r || r.length < 4) return true;
    try {
      const sim = new Chess(afterChess.fen());
      sim.move({ from: r.slice(0, 2), to: r.slice(2, 4), promotion: r.length > 4 ? (r[4] as PieceSymbol) : undefined });
      return findPieces(sim, mover, 'b').length === 2;
    } catch {
      return true;
    }
  })();
  if (
    oppBishopsBefore === 2 &&
    oppBishopsAfter === 1 &&
    myBishopsAfter === 2 &&
    moverWinAfter >= 35 &&
    !capturerCanBeTaken &&
    pairSurvivesReply
  ) {
    motifs.push({ motif: 'bishop_pair_won', isFundamental: false });
  }

  // 11. Knight Outpost
  if (movedPiece.type === 'n' && moverWinAfter >= 30) {
    const isAdvanced = mover === 'w' ? tr >= 3 && tr <= 5 : tr >= 2 && tr <= 4;
    if (isAdvanced && tf >= 2 && tf <= 5) {
      const supportRank = mover === 'w' ? tr - 1 : tr + 1;
      const leftSup = coordsToSq(tf - 1, supportRank);
      const rightSup = coordsToSq(tf + 1, supportRank);
      const supportedByPawn =
        (leftSup && afterChess.get(leftSup)?.type === 'p' && afterChess.get(leftSup)?.color === mover) ||
        (rightSup && afterChess.get(rightSup)?.type === 'p' && afterChess.get(rightSup)?.color === mover);
      // A true outpost can never be attacked by an enemy pawn: no enemy pawn on an adjacent
      // file that is still behind (and so could advance to hit) the square.
      const enemyCanChase = afterChess
        .board()
        .flat()
        .some((c) => {
          if (!c || c.color !== opp || c.type !== 'p') return false;
          const [pf, pr] = sqToCoords(c.square as Square);
          if (Math.abs(pf - tf) !== 1) return false;
          return opp === 'b' ? pr > tr : pr < tr;
        });
      if (supportedByPawn && !enemyCanChase) {
        motifs.push({ motif: 'outpost_knight', square: toSq, isFundamental: false });
      }
    }
  }

  // 12. Blockading an enemy passed or isolated pawn (parking a piece directly in front of it)
  if (movedPiece.type !== 'p' && movedPiece.type !== 'k' && moverWinAfter >= 30) {
    const enemyPawnRank = mover === 'w' ? tr + 1 : tr - 1;
    const frontSq = coordsToSq(tf, enemyPawnRank);
    if (frontSq) {
      const ep = afterChess.get(frontSq);
      if (ep && ep.color === opp && ep.type === 'p') {
        // Only a passed pawn that has started to advance (4th rank or beyond for its owner)
        // needs blockading; a piece in front of an unmoved pawn is not a blockade.
        const isOppPassed = isPassedPawn(afterChess, frontSq, opp);
        const pawnRank = sqToCoords(frontSq)[1];
        const advanced = opp === 'w' ? pawnRank >= 3 : pawnRank <= 4;
        if (isOppPassed && advanced) {
          motifs.push({
            motif: 'blockade_passed_pawn',
            square: toSq,
            targetSquare: frontSq,
            isFundamental: false,
          });
        }
      }
    }
  }

  // 13. Centralizing a piece onto d4/e4/d5/e5
  if (
    moverWinAfter >= 30 &&
    (movedPiece.type === 'n' || movedPiece.type === 'b' || movedPiece.type === 'q') &&
    CENTER_SQUARES.has(toSq) &&
    !CENTER_SQUARES.has(fromSq) &&
    !capturedPiece &&
    !isAttackedBy(afterChess, toSq, opp)
  ) {
    motifs.push({ motif: 'centralized_piece', square: toSq, isFundamental: false });
  }

  // 14. Simplification Trade (trading equal/heavy pieces when genuinely ahead and winning)
  if (
    moverWinAfter >= 60 &&
    capturedPiece &&
    capturedPiece.color === opp &&
    capturedPiece.type !== 'p' &&
    PIECE_VAL[capturedPiece.type] === PIECE_VAL[movedPiece.type] &&
    materialAdv(beforeChess, mover) >= 2
  ) {
    motifs.push({ motif: 'simplification_trade', square: toSq, isFundamental: false });
  }

  // 15. Endgame King Activation & King Opposition (never praise walking into a mating net)
  if (movedPiece.type === 'k' && npmAfter <= 16 && moverWinAfter >= 35 && !afterChess.inCheck()) {
    const distBefore = Math.abs(ff - 3.5) + Math.abs(fr - 3.5);
    const distAfter = Math.abs(tf - 3.5) + Math.abs(tr - 3.5);
    const oppKing = findPieces(afterChess, opp, 'k')[0];
    if (oppKing) {
      const [okf, okr] = sqToCoords(oppKing);
      const isDirectOpposition =
        (tf === okf && Math.abs(tr - okr) === 2) || (tr === okr && Math.abs(tf - okf) === 2);
      if (isDirectOpposition && npmAfter <= 10) {
        motifs.push({ motif: 'king_opposition', square: toSq, isFundamental: false });
      } else if (distAfter < distBefore - 0.5) {
        motifs.push({ motif: 'endgame_king_activation', square: toSq, isFundamental: false });
      }
    }
  }

  return motifs;
}
