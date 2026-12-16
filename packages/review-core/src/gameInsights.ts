import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { Color, GameReviewReport, LichessGame, MoveReview } from './types.js';

export type GameArcType =
  | 'clean_domination'
  | 'epic_comeback'
  | 'heartbreaking_throw'
  | 'wild_rollercoaster'
  | 'nail_biter'
  | 'solid_battle';

export interface OpeningDeviationInfo {
  ply: number; // 1-based
  moveIdx: number; // 0-based index into report.moves
  moveNumber: number;
  color: Color;
  moverName: string;
  san: string;
  bestMoveSan: string;
  verdict: 'sound' | 'dubious' | 'error';
}

export interface TurningPointInfo {
  ply: number;
  moveIdx: number;
  moveNumber: number;
  color: Color;
  moverName: string;
  san: string;
  swingPct: number; // absolute win-probability swing
}

export interface GameStory {
  arc: GameArcType;
  arcLabel: string;
  arcEmoji: string;
  summary: string;
  turningPoint: TurningPointInfo | null;
  openingDeviation: OpeningDeviationInfo | null;
}

const STARTING_COUNTS: Record<Exclude<PieceSymbol, 'k'>, number> = {
  q: 1,
  r: 2,
  b: 2,
  n: 2,
  p: 8,
};

const PIECE_ORDER: Array<Exclude<PieceSymbol, 'k'>> = ['q', 'r', 'b', 'n', 'p'];

const WHITE_ICONS: Record<Exclude<PieceSymbol, 'k'>, string> = {
  q: '♕',
  r: '♖',
  b: '♗',
  n: '♘',
  p: '♙',
};

const BLACK_ICONS: Record<Exclude<PieceSymbol, 'k'>, string> = {
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
};

export interface CapturedPiecesInfo {
  /** Enemy pieces captured by White (displayed on White's player bar) */
  byWhite: string[];
  /** Enemy pieces captured by Black (displayed on Black's player bar) */
  byBlack: string[];
}

/**
 * Computes the net captured pieces icons for each side from a FEN,
 * matching Chess.com's clean captured-material tray next to each player.
 */
export function getCapturedPieces(fen: string): CapturedPiecesInfo {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return { byWhite: [], byBlack: [] };
  }
  const onBoardW: Record<Exclude<PieceSymbol, 'k'>, number> = { q: 0, r: 0, b: 0, n: 0, p: 0 };
  const onBoardB: Record<Exclude<PieceSymbol, 'k'>, number> = { q: 0, r: 0, b: 0, n: 0, p: 0 };

  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell || cell.type === 'k') continue;
      if (cell.color === 'w') onBoardW[cell.type]++;
      else onBoardB[cell.type]++;
    }
  }

  const byWhite: string[] = [];
  const byBlack: string[] = [];

  for (const p of PIECE_ORDER) {
    // Missing black pieces were captured by White; missing white pieces were captured by Black.
    // Display net difference per piece type so the tray stays clean and readable.
    const capturedBlack = Math.max(0, STARTING_COUNTS[p] - onBoardB[p]);
    const capturedWhite = Math.max(0, STARTING_COUNTS[p] - onBoardW[p]);
    const netWhite = capturedBlack - capturedWhite;
    if (netWhite > 0) {
      for (let i = 0; i < netWhite; i++) byWhite.push(BLACK_ICONS[p]);
    } else if (netWhite < 0) {
      for (let i = 0; i < -netWhite; i++) byBlack.push(WHITE_ICONS[p]);
    }
  }

  return { byWhite, byBlack };
}

/**
 * Detects the first move that deviated from opening book theory, who played it,
 * and whether the deviation was sound, dubious, or an error.
 */
export function detectOpeningDeviation(report: GameReviewReport): OpeningDeviationInfo | null {
  const bookPly = report.opening?.ply;
  if (!bookPly || bookPly <= 0 || report.moves.length <= bookPly) return null;

  const moveIdx = bookPly; // 0-based index right after bookPly (which is 1-based)
  const m = report.moves[moveIdx];
  if (!m) return null;

  const moverName = m.color === 'w' ? report.white.name : report.black.name;
  let verdict: 'sound' | 'dubious' | 'error' = 'sound';
  if (
    m.classificationEffective === 'blunder' ||
    m.classificationEffective === 'mistake' ||
    m.classificationEffective === 'miss'
  ) {
    verdict = 'error';
  } else if (m.classificationEffective === 'inaccuracy') {
    verdict = 'dubious';
  }

  return {
    ply: m.ply,
    moveIdx,
    moveNumber: m.moveNumber,
    color: m.color,
    moverName,
    san: m.san,
    bestMoveSan: m.bestMoveSan,
    verdict,
  };
}

/**
 * Computes the narrative Game Arc (Comeback, Throw, Domination, Rollercoaster, Nail-Biter),
 * the single biggest Turning Point, and Opening Deviation — surpassing standard flat summaries.
 */
export function analyzeGameStory(report: GameReviewReport): GameStory {
  const moves = report.moves;
  const openingDeviation = detectOpeningDeviation(report);

  if (moves.length === 0) {
    return {
      arc: 'solid_battle',
      arcLabel: 'Balanced Match',
      arcEmoji: '',
      summary: 'No moves available to analyze.',
      turningPoint: null,
      openingDeviation,
    };
  }

  // Track White win probability across the entire game
  let minWhiteWin = 50;
  let maxWhiteWin = 50;
  let leadChanges = 0;
  let prevSide: 'w' | 'b' | 'eq' = 'eq';
  let biggestSwing = -1;
  let turningPoint: TurningPointInfo | null = null;

  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const wBefore = m.color === 'w' ? m.winPctBefore : 100 - m.winPctBefore;
    const wAfter = m.color === 'w' ? m.winPctAfter : 100 - m.winPctAfter;
    minWhiteWin = Math.min(minWhiteWin, wAfter);
    maxWhiteWin = Math.max(maxWhiteWin, wAfter);

    const swing = Math.abs(wAfter - wBefore);
    if (swing > biggestSwing && m.classificationEffective !== 'book') {
      biggestSwing = swing;
      turningPoint = {
        ply: m.ply,
        moveIdx: i,
        moveNumber: m.moveNumber,
        color: m.color,
        moverName: m.color === 'w' ? report.white.name : report.black.name,
        san: m.san,
        swingPct: Math.round(swing),
      };
    }

    const curSide: 'w' | 'b' | 'eq' = wAfter >= 65 ? 'w' : wAfter <= 35 ? 'b' : 'eq';
    if (curSide !== 'eq' && prevSide !== 'eq' && curSide !== prevSide) {
      leadChanges++;
    }
    if (curSide !== 'eq') prevSide = curSide;
  }

  let arc: GameArcType = 'solid_battle';
  let arcLabel = 'Balanced Match';
  const arcEmoji = '';
  let summary = 'A balanced game with chances for both sides.';

  const wWon = report.winner === 'white';
  const bWon = report.winner === 'black';

  if (leadChanges >= 3) {
    arc = 'wild_rollercoaster';
    arcLabel = 'Wild Match';
    summary = `Momentum swung ${leadChanges} times in a sharp, back-and-forth game.`;
  } else if ((wWon && minWhiteWin <= 22) || (bWon && maxWhiteWin >= 78)) {
    arc = 'epic_comeback';
    arcLabel = 'Comeback Win';
    const winnerName = wWon ? report.white.name : report.black.name;
    summary = `${winnerName} recovered from a losing position to turn the game around.`;
  } else if ((wWon && minWhiteWin >= 42) || (bWon && maxWhiteWin <= 58)) {
    arc = 'clean_domination';
    arcLabel = 'Clean Win';
    const winnerName = wWon ? report.white.name : report.black.name;
    summary = `${winnerName} controlled the game from start to finish.`;
  } else if (!report.winner && (maxWhiteWin >= 82 || minWhiteWin <= 18)) {
    arc = 'heartbreaking_throw';
    arcLabel = 'Saved Draw';
    summary = 'One side held a winning advantage before the game ended in a draw.';
  } else if (maxWhiteWin <= 72 && minWhiteWin >= 28) {
    arc = 'nail_biter';
    arcLabel = 'Close Match';
    summary = 'A tightly contested game with a narrow evaluation throughout.';
  }

  return {
    arc,
    arcLabel,
    arcEmoji,
    summary,
    turningPoint: turningPoint && turningPoint.swingPct >= 10 ? turningPoint : null,
    openingDeviation,
  };
}

const NAG_MAP: Partial<Record<MoveReview['classificationEffective'], string>> = {
  brilliant: '!!',
  great: '!',
  inaccuracy: '?!',
  mistake: '?',
  miss: '?',
  blunder: '??',
};

function escapePgnTagValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Exports the full reviewed game as a rich, annotated PGN (with classifications,
 * Stockfish evals, and Coach explanations) ready to paste into Lichess Studies.
 */
export function exportAnnotatedPgn(report: GameReviewReport): string {
  const result =
    report.winner === 'white' ? '1-0' : report.winner === 'black' ? '0-1' : '1/2-1/2';
  const headers = [
    `[Event "${escapePgnTagValue(`LichessReview (${report.speed ?? 'chess'})`)}"]`,
    `[Site "${escapePgnTagValue(report.url)}"]`,
    `[White "${escapePgnTagValue(report.white.name)}"]`,
    `[Black "${escapePgnTagValue(report.black.name)}"]`,
    `[Result "${result}"]`,
  ];
  if (report.white.rating) headers.push(`[WhiteElo "${report.white.rating}"]`);
  if (report.black.rating) headers.push(`[BlackElo "${report.black.rating}"]`);
  if (report.opening?.eco) headers.push(`[ECO "${escapePgnTagValue(report.opening.eco)}"]`);
  if (report.opening?.name) headers.push(`[Opening "${escapePgnTagValue(report.opening.name)}"]`);

  const bodyParts: string[] = [];
  for (const m of report.moves) {
    const prefix = m.color === 'w' ? `${m.moveNumber}. ` : m.ply === 1 ? `${m.moveNumber}... ` : '';
    const nag = NAG_MAP[m.classificationEffective] ?? '';
    const line0 = m.evalAfter.lines[0];
    const evalTag =
      typeof line0?.mate === 'number'
        ? `[%eval #${line0.mate}]`
        : typeof line0?.scoreCp === 'number'
        ? `[%eval ${(line0.scoreCp / 100).toFixed(2)}]`
        : '';

    const shouldComment =
      m.isKeyMoment ||
      m.classificationEffective === 'brilliant' ||
      m.classificationEffective === 'great' ||
      m.classificationEffective === 'mistake' ||
      m.classificationEffective === 'miss' ||
      m.classificationEffective === 'blunder' ||
      m.clockInfo?.usageTag === 'premove_error' ||
      m.clockInfo?.usageTag === 'overthought';

    const cleanNote = m.coachExplanation.replace(/[{}]/g, '');
    const comment = shouldComment
      ? ` {${evalTag ? `${evalTag} ` : ''}${m.coachHeadline}: ${cleanNote}}`
      : evalTag
      ? ` {${evalTag}}`
      : '';

    bodyParts.push(`${prefix}${m.san}${nag}${comment}`);
  }

  return `${headers.join('\n')}\n\n${bodyParts.join(' ')} ${result}\n`;
}

export interface SquareControlCell {
  square: Square;
  whiteAttacks: number;
  blackAttacks: number;
  /** Positive = White controls more, Negative = Black controls more */
  balance: number;
}

/**
 * En Croissant-style Square Control Heatmap:
 * Computes how many White vs Black pieces attack/control every square on the board.
 */
export function computeSquareControlHeatmap(fen: string): SquareControlCell[] {
  const countsW = new Map<string, number>();
  const countsB = new Map<string, number>();

  for (const side of ['w', 'b'] as const) {
    const parts = fen.split(' ');
    parts[1] = side;
    parts[3] = '-';
    const test = new Chess();
    try {
      test.load(parts.join(' '));
    } catch {
      continue;
    }
    const targetMap = side === 'w' ? countsW : countsB;
    for (const m of test.moves({ verbose: true })) {
      // Skip non-capturing pawn pushes since pawns control diagonally, not straight ahead
      if (m.piece === 'p' && !m.captured) continue;
      targetMap.set(m.to, (targetMap.get(m.to) ?? 0) + 1);
    }
    // Add pawn diagonal control squares explicitly (including empty squares)
    for (const row of test.board()) {
      for (const cell of row) {
        if (!cell || cell.color !== side || cell.type !== 'p') continue;
        const f = cell.square.charCodeAt(0) - 97;
        const r = parseInt(cell.square[1], 10) - 1;
        const nr = side === 'w' ? r + 1 : r - 1;
        if (nr < 0 || nr > 7) continue;
        for (const df of [-1, 1]) {
          const nf = f + df;
          if (nf >= 0 && nf <= 7) {
            const sq = `${String.fromCharCode(97 + nf)}${nr + 1}`;
            // Avoid double-counting if already counted via capture move
            const occupiedByOpp = test.get(sq as Square)?.color === (side === 'w' ? 'b' : 'w');
            if (!occupiedByOpp) {
              targetMap.set(sq, (targetMap.get(sq) ?? 0) + 1);
            }
          }
        }
      }
    }
  }

  const cells: SquareControlCell[] = [];
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = `${String.fromCharCode(97 + f)}${r + 1}` as Square;
      const w = countsW.get(sq) ?? 0;
      const b = countsB.get(sq) ?? 0;
      if (w > 0 || b > 0) {
        cells.push({ square: sq, whiteAttacks: w, blackAttacks: b, balance: w - b });
      }
    }
  }
  return cells;
}

export interface PositionDecode360 {
  turnLabel: string;
  candidates: Array<{ moveSan: string; evalText: string }>;
  threatText: string;
  pawnStructure: string;
  pieceActivity: string;
  kingSafety: string;
}

/**
 * DecodeChess-style 360° Position Breakdown (100% deterministic, zero LLM cost).
 */
export function decodePosition360(move: MoveReview): PositionDecode360 {
  const chess = new Chess(move.fenAfter);
  const turn = chess.turn();
  const turnLabel = turn === 'w' ? 'White to move' : 'Black to move';

  // Top candidate moves from evalBefore (what the mover could play)
  const candidates: Array<{ moveSan: string; evalText: string }> = [];
  for (const line of move.evalBefore.lines.slice(0, 2)) {
    const uci = line.pv?.[0];
    if (!uci || uci.length < 4) continue;
    let san = uci;
    try {
      const tmp = new Chess(move.fenBefore);
      const mv = tmp.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? (uci[4] as PieceSymbol) : undefined,
      });
      if (mv) san = mv.san;
    } catch {
      // keep uci
    }
    const evalText =
      typeof line.mate === 'number'
        ? `${line.mate > 0 ? '+' : '-'}M${Math.abs(line.mate)}`
        : `${(line.scoreCp ?? 0) >= 0 ? '+' : ''}${((line.scoreCp ?? 0) / 100).toFixed(1)}`;
    candidates.push({ moveSan: san, evalText });
  }

  // Immediate threat
  const threatText =
    move.refutationLineSan && move.refutationLineSan.length > 0
      ? `Next expected reply / threat: ${move.refutationLineSan.slice(0, 3).join(' ')}`
      : 'No immediate forcing tactical threat detected.';

  // Pawn structure & piece activity
  let wMinorActive = 0;
  let bMinorActive = 0;
  const wFiles = new Array<number>(8).fill(0);
  const bFiles = new Array<number>(8).fill(0);
  let wKingSq: Square | null = null;
  let bKingSq: Square | null = null;

  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell) continue;
      const f = cell.square.charCodeAt(0) - 97;
      const r = parseInt(cell.square[1], 10) - 1;
      if (cell.type === 'p') {
        if (cell.color === 'w') wFiles[f]++;
        else bFiles[f]++;
      } else if (cell.type === 'n' || cell.type === 'b') {
        if (cell.color === 'w' && r > 0) wMinorActive++;
        if (cell.color === 'b' && r < 7) bMinorActive++;
      } else if (cell.type === 'k') {
        if (cell.color === 'w') wKingSq = cell.square as Square;
        else bKingSq = cell.square as Square;
      }
    }
  }

  const countStruct = (files: number[]) => {
    let doubled = 0;
    let isolated = 0;
    for (let f = 0; f < 8; f++) {
      if (files[f] >= 2) doubled += files[f] - 1;
      if (files[f] > 0 && (f === 0 || files[f - 1] === 0) && (f === 7 || files[f + 1] === 0)) {
        isolated += files[f];
      }
    }
    return { doubled, isolated };
  };
  const ws = countStruct(wFiles);
  const bs = countStruct(bFiles);

  const pawnStructure = `White: ${ws.doubled} doubled, ${ws.isolated} isolated · Black: ${bs.doubled} doubled, ${bs.isolated} isolated`;
  const pieceActivity = `Developed minor pieces — White: ${wMinorActive}, Black: ${bMinorActive} · Legal moves available: ${chess.moves().length}`;

  const isCastledW = wKingSq === 'g1' || wKingSq === 'h1' || wKingSq === 'c1' || wKingSq === 'b1';
  const isCastledB = bKingSq === 'g8' || bKingSq === 'h8' || bKingSq === 'c8' || bKingSq === 'b8';
  const kingSafety = `White king on ${wKingSq ?? '?'} (${isCastledW ? 'sheltered' : 'central/unshielded'}) · Black king on ${bKingSq ?? '?'} (${isCastledB ? 'sheltered' : 'central/unshielded'})`;

  return {
    turnLabel,
    candidates,
    threatText,
    pawnStructure,
    pieceActivity,
    kingSafety,
  };
}

export interface OpeningStatRow {
  openingName: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winPct: number;
}

/**
 * Audit Chess / Chess X-Ray style Whole-History Opening Win-Rate Breakdown.
 * Aggregates a player's saved Lichess games by opening family so they immediately
 * see which openings win them rating and which ones bleed rating.
 */
export function computeOpeningWinRates(
  games: LichessGame[],
  username: string,
  limit = 6
): OpeningStatRow[] {
  const userLower = username.trim().toLowerCase();
  if (!userLower || games.length === 0) return [];

  const buckets = new Map<string, { games: number; wins: number; draws: number; losses: number }>();

  for (const g of games) {
    const rawName = g.opening?.name;
    if (!rawName) continue;
    // Group by opening family (before colon) so sub-variations aggregate cleanly
    const family = rawName.split(':')[0].trim();
    const isWhite = g.white.name.trim().toLowerCase() === userLower;
    const isBlack = g.black.name.trim().toLowerCase() === userLower;
    if (!isWhite && !isBlack) continue;

    const entry = buckets.get(family) ?? { games: 0, wins: 0, draws: 0, losses: 0 };
    entry.games++;
    if (!g.winner) entry.draws++;
    else if ((g.winner === 'white' && isWhite) || (g.winner === 'black' && isBlack)) entry.wins++;
    else entry.losses++;
    buckets.set(family, entry);
  }

  return Array.from(buckets.entries())
    .map(([openingName, s]) => ({
      openingName,
      games: s.games,
      wins: s.wins,
      draws: s.draws,
      losses: s.losses,
      winPct: Math.round((s.wins / Math.max(1, s.games)) * 100),
    }))
    .sort((a, b) => b.games - a.games)
    .slice(0, limit);
}

