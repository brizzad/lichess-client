import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { Color } from './types.js';

/**
 * Line facts: plays an engine line out on a real board and reports what concretely
 * happens (material won/lost, checkmate, castling rights). Every tactical claim the
 * coach makes ("wins a knight", "fork", "hangs the rook") must be backed by one of
 * these facts, so the review never describes a tactic that does not exist.
 */

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

const NAME: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export interface LinePly {
  san: string;
  uci: string;
  color: Color;
  piece: PieceSymbol;
  captured?: PieceSymbol;
  promotion?: PieceSymbol;
  check: boolean;
  /** What the capture is worth for description purposes ('NQ' = a freshly promoted queen). */
  capturedToken?: MaterialToken;
}

/** A piece symbol, or 'NQ' for a queen that was just promoted (really worth a pawn plus the promotion). */
export type MaterialToken = PieceSymbol | 'NQ';

export interface LineOutcome {
  /** Plies actually played (the requested window, extended to finish a capture sequence). */
  plies: LinePly[];
  /** Material change for `side` over the line, in pawns (positive = `side` gained). */
  net: number;
  /** Material `side` gained / lost along the line (raw, before cancelling trades); promotions count too. */
  captured: MaterialToken[];
  lost: MaterialToken[];
  /** Index (into plies) of the first capture made by `side`, or -1. */
  firstGainIndex: number;
  /** The line ends in checkmate delivered by `side`. */
  matesOpponent: boolean;
  /** `side` promotes a pawn somewhere in the line. */
  promotes: boolean;
  /** Whose material the outcome is measured for. */
  side?: Color;
  /** `side`'s absolute material balance at the end of the line (pawns). */
  endBalance?: number;
}

/**
 * A line "wins material" in a meaningful sense only if the engine's evaluation agrees:
 * if the line nets a piece but the eval is about level, the material is compensated
 * (activity, attack) and calling it "winning a bishop" would mislead.
 * `evalPawns` is the engine eval from `side`'s point of view (null = mate/unknown: trust it).
 */
export function materialMatchesEval(outcome: LineOutcome, evalPawns: number | null | undefined): boolean {
  if (outcome.net < 1) return false;
  if (evalPawns === null || evalPawns === undefined || !Number.isFinite(evalPawns)) return true;
  const end = outcome.endBalance ?? outcome.net;
  return evalPawns >= end - 1.2;
}

function sideOf(out: LineOutcome): Color {
  return out.side ?? 'w';
}

function boardMaterial(chess: Chess, side: Color): number {
  let score = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.type === 'k') continue;
      score += sq.color === side ? VALUE[sq.type] : -VALUE[sq.type];
    }
  }
  return score;
}

function applyUci(chess: Chess, uci: string) {
  if (!uci || uci.length < 4) return null;
  try {
    return chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? (uci[4] as PieceSymbol) : undefined,
    });
  } catch {
    return null;
  }
}

/**
 * Plays `uciMoves` from `fen` for up to `maxPlies`, then keeps going (up to 4 extra plies)
 * while the line is still in the middle of a capture sequence, so a trade is never cut
 * off halfway ("wins a queen" when the queen is recaptured next move).
 */
// The same engine lines are examined by the motif detector, classifier, Elo mode and coach,
// with different windows and from both sides. Replay each line on a board ONCE, record every
// ply, and derive all of those views from the record (chess.js move generation is the cost).
interface Replay {
  plies: Array<LinePly & { mate: boolean }>;
  /** White's material balance in the starting position. */
  whiteStart: number;
}
const replayCache = new Map<string, Replay>();
const REPLAY_CACHE_MAX = 3000;
const REPLAY_MAX_PLIES = 16;

function replay(fen: string, uciMoves: string[]): Replay {
  const moves = uciMoves.slice(0, REPLAY_MAX_PLIES);
  const key = `${fen}|${moves.join(',')}`;
  const hit = replayCache.get(key);
  if (hit) return hit;
  const out: Replay = { plies: [], whiteStart: 0 };
  let chess: Chess | null = null;
  try {
    chess = new Chess(fen);
  } catch {
    chess = null;
  }
  if (chess) {
    out.whiteStart = boardMaterial(chess, 'w');
    for (const uci of moves) {
      const m = applyUci(chess, uci);
      if (!m) break;
      const mate = chess.isCheckmate();
      out.plies.push({
        san: m.san,
        uci,
        color: m.color as Color,
        piece: m.piece as PieceSymbol,
        captured: (m.captured as PieceSymbol | undefined) ?? undefined,
        promotion: (m.promotion as PieceSymbol | undefined) ?? undefined,
        check: m.san.includes('+') || m.san.includes('#'),
        mate,
      });
      if (mate) break;
    }
  }
  if (replayCache.size >= REPLAY_CACHE_MAX) replayCache.clear();
  replayCache.set(key, out);
  return out;
}

export function playOutLine(
  fen: string,
  uciMoves: string[] | undefined,
  side: Color,
  maxPlies = 6,
  minPlies = 1
): LineOutcome {
  const empty: LineOutcome = {
    plies: [],
    net: 0,
    captured: [],
    lost: [],
    firstGainIndex: -1,
    matesOpponent: false,
    promotes: false,
  };
  if (!uciMoves || uciMoves.length === 0) return empty;
  const rec = replay(fen, uciMoves);
  if (rec.plies.length === 0) return empty;
  const start = side === 'w' ? rec.whiteStart : -rec.whiteStart;
  const out: LineOutcome = { ...empty, plies: [], captured: [], lost: [], side };
  const cum: number[] = [];
  // Squares holding a freshly promoted piece (so capturing it counts as winning a "new queen").
  const promoted = new Set<string>();
  const hardCap = Math.min(rec.plies.length, maxPlies + 4);
  let balance = start;

  for (let i = 0; i < hardCap; i++) {
    const r = rec.plies[i];
    if (i >= maxPlies) {
      // Past the window: only continue to finish an ongoing capture sequence.
      const prev = out.plies[out.plies.length - 1];
      if (!prev?.captured || !r.captured) break;
    }
    const ply: LinePly = {
      san: r.san,
      uci: r.uci,
      color: r.color,
      piece: r.piece,
      captured: r.captured,
      promotion: r.promotion,
      check: r.check,
    };
    out.plies.push(ply);
    const to = r.uci.slice(2, 4);
    const from = r.uci.slice(0, 2);
    if (ply.captured) {
      const token: MaterialToken = promoted.has(to) ? 'NQ' : ply.captured;
      promoted.delete(to);
      ply.capturedToken = token;
      if (ply.color === side) {
        out.captured.push(token);
        if (out.firstGainIndex < 0) out.firstGainIndex = out.plies.length - 1;
      } else {
        out.lost.push(token);
      }
    }
    if (promoted.has(from)) {
      promoted.delete(from);
      promoted.add(to);
    }
    if (ply.promotion) {
      promoted.add(to);
      if (ply.color === side) {
        out.promotes = true;
        out.captured.push('NQ');
        out.lost.push('p');
      } else {
        out.lost.push('NQ');
        out.captured.push('p');
      }
    }
    // Incremental material: captures and promotions are the only things that change it.
    const sign = ply.color === side ? 1 : -1;
    if (ply.captured) balance += sign * VALUE[ply.captured];
    if (ply.promotion) balance += sign * (VALUE[ply.promotion] - 1);
    cum.push(balance - start);
    if (r.mate) {
      out.matesOpponent = r.color === side;
      break;
    }
  }
  out.net = balance - start;
  out.endBalance = balance;
  return settle(out, cum, minPlies);
}

/**
 * Cuts the line at the first ply where the material balance reaches its final value, so a
 * description ("wins a pawn: 4...Bxg4") is not padded with later, even trades.
 */
function settle(out: LineOutcome, cum: number[], minPlies = 1): LineOutcome {
  if (out.matesOpponent || out.plies.length === 0) return out;
  // First ply where the balance reaches its final value and is not immediately undone by a
  // recapture; later even trades are left out of the description.
  let idx = cum.findIndex((v, i) => v === out.net && (i + 1 >= cum.length || cum[i + 1] === out.net));
  if (idx < 0) idx = out.plies.length - 1;
  idx = Math.min(out.plies.length - 1, Math.max(idx, minPlies - 1));
  const plies = out.plies.slice(0, idx + 1);
  const side = out.plies.length > 0 ? sideOf(out) : 'w';
  const captured: MaterialToken[] = [];
  const lost: MaterialToken[] = [];
  let firstGainIndex = -1;
  let promotes = false;
  plies.forEach((p, i) => {
    if (p.captured) {
      const token = p.capturedToken ?? p.captured;
      if (p.color === side) {
        captured.push(token);
        if (firstGainIndex < 0) firstGainIndex = i;
      } else lost.push(token);
    }
    if (p.promotion) {
      if (p.color === side) {
        promotes = true;
        captured.push('NQ');
        lost.push('p');
      } else {
        lost.push('NQ');
        captured.push('p');
      }
    }
  });
  return { ...out, plies, captured, lost, firstGainIndex, promotes };
}

function article(name: string): string {
  return name === 'queen' ? 'the queen' : /^[aeiou]/.test(name) ? `an ${name}` : `a ${name}`;
}

function listPieces(types: MaterialToken[]): string {
  const counts = new Map<MaterialToken, number>();
  for (const t of types) counts.set(t, (counts.get(t) ?? 0) + 1);
  const order: MaterialToken[] = ['q', 'NQ', 'r', 'b', 'n', 'p'];
  const parts: string[] = [];
  for (const t of order) {
    const n = counts.get(t) ?? 0;
    if (n === 0) continue;
    const words = ['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
    if (t === 'NQ') {
      parts.push(n === 1 ? 'a new queen' : `${words[n] ?? n} new queens`);
      continue;
    }
    parts.push(n === 1 ? article(NAME[t]) : `${words[n] ?? n} ${NAME[t]}s`);
  }
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * Human phrase for what `side` comes out ahead by in a line ("a knight", "the exchange",
 * "a rook for a bishop"), or null when `side` does not come out ahead.
 */
export function describeMaterialGain(outcome: LineOutcome): string | null {
  if (outcome.net < 1) return null;
  const gained = [...outcome.captured];
  const lost = [...outcome.lost];
  // Cancel like-for-like trades.
  for (let i = gained.length - 1; i >= 0; i--) {
    const j = lost.indexOf(gained[i]);
    if (j >= 0) {
      gained.splice(i, 1);
      lost.splice(j, 1);
    }
  }
  // Bishop-for-knight trades are even too.
  for (let i = gained.length - 1; i >= 0; i--) {
    if (gained[i] !== 'n' && gained[i] !== 'b') continue;
    const j = lost.findIndex((t) => t === 'n' || t === 'b');
    if (j >= 0) {
      gained.splice(i, 1);
      lost.splice(j, 1);
    }
  }
  if (gained.length === 0) return null;
  if (lost.length === 0) return listPieces(gained);
  if (gained.length === 1 && gained[0] === 'r' && lost.length === 1 && (lost[0] === 'n' || lost[0] === 'b')) {
    return 'the exchange';
  }
  return `${listPieces(gained)} for ${listPieces(lost)}`;
}

/** SAN sequence for display, with move numbers ("13...Nxc5 14.Bxc5 Bxc5"). */
export function formatLine(fen: string, plies: LinePly[], maxPlies = 4, skip = 0): string {
  const parts = fen.split(' ');
  let moveNo = Number(parts[5] || 1);
  let color: Color = parts[1] === 'b' ? 'b' : 'w';
  // Advance the move counter past skipped plies (e.g. the played move itself).
  for (let i = 0; i < skip; i++) {
    if (color === 'b') moveNo++;
    color = color === 'w' ? 'b' : 'w';
  }
  const out: string[] = [];
  for (const [i, p] of plies.slice(skip, Math.max(skip, maxPlies)).entries()) {
    if (color === 'w') out.push(`${moveNo}.${p.san}`);
    else out.push(i === 0 ? `${moveNo}...${p.san}` : p.san);
    if (color === 'b') moveNo++;
    color = color === 'w' ? 'b' : 'w';
  }
  return out.join(' ');
}

/**
 * Plies of `outcome` needed to show how the material changes hands: through the last
 * capture or promotion in the line (so "wins two pawns" shows both pawns falling).
 */
export function pliesToShow(outcome: LineOutcome, from = 0): number {
  let last = -1;
  for (let i = from; i < outcome.plies.length; i++) {
    if (outcome.plies[i].captured || outcome.plies[i].promotion) last = i;
  }
  if (last < 0) return Math.min(from + 1, outcome.plies.length);
  return last + 1;
}

/**
 * What `side` gets out of a reply sequence, measured from BEFORE the played move, so a
 * plain recapture after our capture never counts as "winning" the piece back.
 */
export function playOutReply(
  fenBefore: string,
  playedUci: string,
  replyPv: string[] | undefined,
  side: Color,
  maxReplyPlies = 6
): LineOutcome {
  // Always keep at least the opponent's reply, even when nothing is won.
  return playOutLine(fenBefore, [playedUci, ...(replyPv ?? [])], side, maxReplyPlies + 1, 2);
}

export function castlingRightsOf(fen: string, color: Color): string {
  const rights = fen.split(' ')[2] ?? '-';
  return color === 'w' ? rights.replace(/[a-z-]/g, '') : rights.replace(/[A-Z-]/g, '');
}

export function pieceName(t: PieceSymbol): string {
  return NAME[t];
}

export function squareOf(uci: string): Square {
  return uci.slice(2, 4) as Square;
}
