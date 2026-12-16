import { Chess } from 'chess.js';
import type {
  Color,
  GameReviewReport,
  LichessGame,
  MoveReview,
  PositionEval,
  PositionEvaluator,
  ReviewSettings,
} from './types.js';
import { DEFAULT_REVIEW_SETTINGS } from './types.js';
import { assertGameFinished } from './fairplay.js';
import {
  buildSideSummary,
  computeEpLoss,
  computeMoveAccuracy,
  lineToMoverWinPct,
} from './evalMath.js';
import { computeMoveClockBase, tagMoveTimeUsage } from './clockAnalysis.js';
import { detectMotifs, uciToSanLine } from './motifs.js';
import { classifyMove } from './classifier.js';
import { generateCoachNote } from './coach.js';
import { selectKeyMoments } from './keyMoments.js';
import { fetchCloudEval } from './lichess.js';

export function resolveEffectiveElo(
  settings: ReviewSettings,
  playerRating?: number
): number {
  if (settings.mode === 'elo-manual') {
    return Math.max(100, Math.min(3000, settings.manualElo || 800));
  }
  if (settings.mode === 'elo-auto') {
    return playerRating ?? settings.manualElo ?? 1000;
  }
  return 2800;
}

interface ParsedPly {
  ply: number;
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
}

export function parseGamePlies(game: LichessGame): { fens: string[]; plies: ParsedPly[] } {
  let chess: Chess;
  if (game.initialFen && game.initialFen !== 'startpos') {
    try {
      chess = new Chess(game.initialFen);
    } catch {
      chess = new Chess();
    }
  } else {
    chess = new Chess();
  }
  const fens: string[] = [chess.fen()];
  const plies: ParsedPly[] = [];

  const tokens = (game.moves || '')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    const fenBefore = chess.fen();
    const moveNumber = chess.moveNumber();
    let m: ReturnType<Chess['move']> | null = null;
    try {
      m = chess.move(tokens[i]);
    } catch {
      break;
    }
    if (!m) break;
    const fenAfter = chess.fen();
    fens.push(fenAfter);
    plies.push({
      ply: i + 1,
      moveNumber,
      color: m.color,
      san: m.san,
      uci: `${m.from}${m.to}${m.promotion ?? ''}`,
      fenBefore,
      fenAfter,
    });
  }

  return { fens, plies };
}

/** Piece type captured by `uci` in `fen` (handles en passant), or undefined. */
function capturedTypeOf(fen: string, uci: string): string | undefined {
  try {
    const ch = new Chess(fen);
    const m = ch.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
    return m?.captured ?? undefined;
  } catch {
    return undefined;
  }
}

/** Engine eval in pawns from `color`'s point of view; null for a forced mate. */
function moverEvalPawns(line: { scoreCp?: number; mate?: number } | undefined, color: Color): number | null {
  if (!line || typeof line.mate === 'number') return null;
  const cp = (line.scoreCp ?? 0) / 100;
  return color === 'w' ? cp : -cp;
}

function buildTerminalEval(fen: string): PositionEval | null {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  if (chess.isCheckmate()) {
    const winnerMate = chess.turn() === 'w' ? -1 : 1;
    return {
      fen,
      depth: 0,
      source: 'terminal',
      lines: [{ multipv: 1, mate: winnerMate, pv: [], depth: 0 }],
    };
  }
  if (chess.isDraw() || chess.isStalemate()) {
    return {
      fen,
      depth: 0,
      source: 'terminal',
      lines: [{ multipv: 1, scoreCp: 0, pv: [], depth: 0 }],
    };
  }
  return null;
}

export interface AnalyzeProgress {
  stage: 'cloud' | 'engine' | 'classifying' | 'done';
  completed: number;
  total: number;
}

export async function analyzeGame(
  game: LichessGame,
  evaluator: PositionEvaluator,
  settingsInput: Partial<ReviewSettings> = {},
  onProgress?: (p: AnalyzeProgress) => void
): Promise<GameReviewReport> {
  assertGameFinished(game);

  const settings: ReviewSettings = { ...DEFAULT_REVIEW_SETTINGS, ...settingsInput };
  const depth = settings.depth ?? 18;
  const { fens, plies } = parseGamePlies(game);

  const evalByFen = new Map<string, PositionEval>();

  for (const fen of fens) {
    const term = buildTerminalEval(fen);
    if (term) evalByFen.set(fen, term);
  }

  if (settings.useCloudEval !== false) {
    const cloudCandidates = Array.from(
      new Set(fens.slice(0, Math.min(16, fens.length)).filter((f) => !evalByFen.has(f)))
    );
    let cloudDone = 0;
    let consecutiveMisses = 0;
    for (const fen of cloudCandidates) {
      const ce = await fetchCloudEval(fen, 2);
      if (ce) {
        evalByFen.set(fen, ce);
        consecutiveMisses = 0;
      } else {
        consecutiveMisses++;
      }
      cloudDone++;
      onProgress?.({ stage: 'cloud', completed: cloudDone, total: cloudCandidates.length });
      // Once we leave opening theory (2 consecutive cloud misses), stop querying cloud-eval
      if (consecutiveMisses >= 2) {
        onProgress?.({ stage: 'cloud', completed: cloudCandidates.length, total: cloudCandidates.length });
        break;
      }
    }
  }

  const missingFens = Array.from(new Set(fens.filter((f) => !evalByFen.has(f))));
  if (missingFens.length > 0) {
    const results = await evaluator.evaluatePositions(
      missingFens,
      { depth, multiPv: 2 },
      (completed, total) => onProgress?.({ stage: 'engine', completed, total })
    );
    for (const res of results) {
      evalByFen.set(res.fen, res);
    }
  }

  onProgress?.({ stage: 'classifying', completed: 0, total: plies.length });

  const effectiveEloWhite = resolveEffectiveElo(settings, game.white.rating);
  const effectiveEloBlack = resolveEffectiveElo(settings, game.black.rating);

  const userLower = settings.username?.trim().toLowerCase();
  const userColor: Color | null =
    settings.perspective === 'white'
      ? 'w'
      : settings.perspective === 'black'
      ? 'b'
      : userLower && game.white.name.trim().toLowerCase() === userLower
      ? 'w'
      : userLower && game.black.name.trim().toLowerCase() === userLower
      ? 'b'
      : null;

  const moves: MoveReview[] = plies.map((p, idx) => {
    const prevPly = idx > 0 ? plies[idx - 1] : undefined;
    const prevMoveUci = prevPly?.uci;
    const prevMoveWasCapture = prevPly ? prevPly.san.includes('x') : false;
    const prevCapturedPiece = prevPly && prevMoveWasCapture ? capturedTypeOf(prevPly.fenBefore, prevPly.uci) : undefined;

    const evalBefore = evalByFen.get(p.fenBefore) ?? {
      fen: p.fenBefore,
      depth: 0,
      lines: [{ multipv: 1, scoreCp: 0, pv: [p.uci], depth: 0 }],
      source: 'terminal',
    };
    const evalAfter = evalByFen.get(p.fenAfter) ?? {
      fen: p.fenAfter,
      depth: 0,
      lines: [{ multipv: 1, scoreCp: 0, pv: [], depth: 0 }],
      source: 'terminal',
    };

    const bestLine = evalBefore.lines[0];
    const bestMoveUci = bestLine?.pv?.[0] ?? p.uci;
    const bestLineUci = bestLine?.pv ?? [bestMoveUci];
    const bestLineSan = uciToSanLine(p.fenBefore, bestLineUci, 6);
    const bestMoveSan = bestLineSan[0] ?? p.san;

    const refutationLineUci = evalAfter.lines[0]?.pv ?? [];
    const refutationLineSan = uciToSanLine(p.fenAfter, refutationLineUci, 6);

    const winPctBefore = lineToMoverWinPct(bestLine, p.color);
    const winPctAfter = lineToMoverWinPct(evalAfter.lines[0], p.color);
    // Playing Stockfish's #1 best move should never be penalized by 1-ply horizon noise
    const playedEngineBest = p.uci === bestMoveUci;
    const epLoss = playedEngineBest ? 0 : computeEpLoss(winPctBefore, winPctAfter);
    const moveAccuracy = playedEngineBest ? 100 : computeMoveAccuracy(winPctBefore, winPctAfter);

    const motifs = detectMotifs({
      fenBefore: p.fenBefore,
      fenAfter: p.fenAfter,
      mover: p.color,
      playedUci: p.uci,
      bestUci: bestMoveUci,
      evalBefore,
      evalAfter,
      prevFenBefore: prevPly?.fenBefore,
      prevMoveWasCapture,
    });

    const clockBase = computeMoveClockBase({
      ply: p.ply,
      speed: game.speed,
      clockConfig: game.clock,
      clocksCentis: game.clocks,
    });

    const effectiveElo = p.color === 'w' ? effectiveEloWhite : effectiveEloBlack;
    const graded = classifyMove({
      ply: p.ply,
      openingPly: game.opening?.ply,
      fenBefore: p.fenBefore,
      fenAfter: p.fenAfter,
      mover: p.color,
      playedUci: p.uci,
      bestUci: bestMoveUci,
      prevMoveUci,
      prevMoveWasCapture,
      evalBefore,
      evalAfter,
      winPctBefore,
      winPctAfter,
      epLoss,
      motifs,
      clockInfo: clockBase,
      settings,
      effectiveElo,
    });

    const beforeLine0 = evalBefore.lines[0];
    const moverMateBefore =
      typeof beforeLine0?.mate === 'number'
        ? p.color === 'w'
          ? beforeLine0.mate
          : -beforeLine0.mate
        : null;
    const afterLine0 = evalAfter.lines[0];
    const moverMateAfter =
      typeof afterLine0?.mate === 'number'
        ? p.color === 'w'
          ? afterLine0.mate
          : -afterLine0.mate
        : null;
    const isMateOrForcedMate =
      p.san.includes('#') ||
      (moverMateAfter !== null && moverMateAfter > 0) ||
      motifs.some((mo) => mo.motif === 'back_rank_mate' || (mo.motif === 'mate_in_1' && mo.mateIn === 1));
    const isOnlyMove = motifs.some((mo) => mo.motif === 'only_move');

    const clockInfo = tagMoveTimeUsage(clockBase, graded.classificationEffective, game.speed, {
      initialClockSec: game.clock?.initial,
      isMateOrForcedMate,
      isOnlyMove,
    });

    const moverName = p.color === 'w' ? game.white.name : game.black.name;
    const opponentName = p.color === 'w' ? game.black.name : game.white.name;
    const isUserMove = userColor ? p.color === userColor : false;
    const isOpponentUser = Boolean(userColor && p.color !== userColor);

    const coach = generateCoachNote({
      san: p.san,
      bestMoveSan,
      classificationClassic: graded.classificationClassic,
      classificationEffective: graded.classificationEffective,
      wasForgivenByElo: graded.wasForgivenByElo,
      forgivenReason: graded.forgivenReason,
      motifs,
      clockInfo,
      speed: game.speed,
      mode: settings.mode,
      effectiveElo,
      openingName: game.opening?.name,
      isUserMove,
      isOpponentUser,
      moverName,
      opponentName,
      fenBefore: p.fenBefore,
      fenAfter: p.fenAfter,
      uci: p.uci,
      bestMoveUci,
      prevMoveUci,
      prevMoveWasCapture,
      prevCapturedPiece,
      winPctBefore,
      winPctAfter,
      moverEvalBefore: moverEvalPawns(evalBefore.lines[0], p.color),
      moverEvalAfter: moverEvalPawns(evalAfter.lines[0], p.color),
      mateBefore: moverMateBefore,
      mateAfter: moverMateAfter,
      refutationLineSan,
      bestLineUci,
      refutationLineUci,
      explanationStyle: settings.explanationStyle,
    });

    return {
      ply: p.ply,
      moveNumber: p.moveNumber,
      color: p.color,
      san: p.san,
      uci: p.uci,
      fenBefore: p.fenBefore,
      fenAfter: p.fenAfter,
      evalBefore,
      evalAfter,
      bestMoveUci,
      bestMoveSan,
      bestLineUci,
      bestLineSan,
      refutationLineUci,
      refutationLineSan,
      winPctBefore,
      winPctAfter,
      epLoss,
      moveAccuracy,
      classificationClassic: graded.classificationClassic,
      classificationEffective: graded.classificationEffective,
      wasForgivenByElo: graded.wasForgivenByElo,
      forgivenReason: graded.forgivenReason,
      motifs,
      clockInfo,
      coachHeadline: coach.headline,
      coachExplanation: coach.explanation,
      isKeyMoment: false,
    };
  });

  const keyMoments = selectKeyMoments(moves, 6);
  const whiteMoves = moves.filter((m) => m.color === 'w');
  const blackMoves = moves.filter((m) => m.color === 'b');

  onProgress?.({ stage: 'done', completed: plies.length, total: plies.length });

  return {
    gameId: game.id,
    url: game.url,
    createdAt: game.createdAt,
    reviewedAt: Date.now(),
    status: game.status,
    white: game.white,
    black: game.black,
    winner: game.winner,
    speed: game.speed,
    perf: game.perf,
    clock: game.clock,
    opening: game.opening,
    settingsUsed: settings,
    effectiveEloWhite,
    effectiveEloBlack,
    moves,
    summaryWhite: buildSideSummary(whiteMoves, game.white.rating, game.black.rating),
    summaryBlack: buildSideSummary(blackMoves, game.black.rating, game.white.rating),
    keyMoments,
  };
}

export function regradeReport(
  report: GameReviewReport,
  newSettingsInput: Partial<ReviewSettings>
): GameReviewReport {
  const settings: ReviewSettings = { ...report.settingsUsed, ...newSettingsInput };
  const effectiveEloWhite = resolveEffectiveElo(settings, report.white.rating);
  const effectiveEloBlack = resolveEffectiveElo(settings, report.black.rating);

  const userLower = settings.username?.trim().toLowerCase();
  const userColor: Color | null =
    settings.perspective === 'white'
      ? 'w'
      : settings.perspective === 'black'
      ? 'b'
      : userLower && report.white.name.toLowerCase() === userLower
      ? 'w'
      : userLower && report.black.name.toLowerCase() === userLower
      ? 'b'
      : null;

  const updatedMoves: MoveReview[] = report.moves.map((m, idx) => {
    const prevMove = idx > 0 ? report.moves[idx - 1] : undefined;
    const prevMoveUci = prevMove?.uci;
    const prevMoveWasCapture = prevMove ? prevMove.san.includes('x') : false;
    const prevCapturedPiece = prevMove && prevMoveWasCapture ? capturedTypeOf(prevMove.fenBefore, prevMove.uci) : undefined;

    const effectiveElo = m.color === 'w' ? effectiveEloWhite : effectiveEloBlack;
    const baseClock = m.clockInfo ?? { pressure: 'none', isFastTimeControl: report.speed === 'bullet' || report.speed === 'ultraBullet' };

    const graded = classifyMove({
      ply: m.ply,
      openingPly: report.opening?.ply,
      fenBefore: m.fenBefore,
      fenAfter: m.fenAfter,
      mover: m.color,
      playedUci: m.uci,
      bestUci: m.bestMoveUci,
      prevMoveUci,
      prevMoveWasCapture,
      evalBefore: m.evalBefore,
      evalAfter: m.evalAfter,
      winPctBefore: m.winPctBefore,
      winPctAfter: m.winPctAfter,
      epLoss: m.epLoss,
      motifs: m.motifs,
      clockInfo: baseClock,
      settings,
      effectiveElo,
    });

    const beforeLine0 = m.evalBefore.lines[0];
    const moverMateBefore =
      typeof beforeLine0?.mate === 'number'
        ? m.color === 'w'
          ? beforeLine0.mate
          : -beforeLine0.mate
        : null;
    const afterLine0 = m.evalAfter.lines[0];
    const moverMateAfter =
      typeof afterLine0?.mate === 'number'
        ? m.color === 'w'
          ? afterLine0.mate
          : -afterLine0.mate
        : null;
    const isMateOrForcedMate =
      m.san.includes('#') ||
      (moverMateAfter !== null && moverMateAfter > 0) ||
      m.motifs.some((mo) => mo.motif === 'back_rank_mate' || (mo.motif === 'mate_in_1' && mo.mateIn === 1));
    const isOnlyMove = m.motifs.some((mo) => mo.motif === 'only_move');

    const clockInfo = tagMoveTimeUsage(baseClock, graded.classificationEffective, report.speed, {
      initialClockSec: report.clock?.initial,
      isMateOrForcedMate,
      isOnlyMove,
    });

    const moverName = m.color === 'w' ? report.white.name : report.black.name;
    const opponentName = m.color === 'w' ? report.black.name : report.white.name;
    const isUserMove = userColor ? m.color === userColor : false;
    const isOpponentUser = Boolean(userColor && m.color !== userColor);

    const coach = generateCoachNote({
      san: m.san,
      bestMoveSan: m.bestMoveSan,
      classificationClassic: graded.classificationClassic,
      classificationEffective: graded.classificationEffective,
      wasForgivenByElo: graded.wasForgivenByElo,
      forgivenReason: graded.forgivenReason,
      motifs: m.motifs,
      clockInfo,
      speed: report.speed,
      mode: settings.mode,
      effectiveElo,
      openingName: report.opening?.name,
      isUserMove,
      isOpponentUser,
      moverName,
      opponentName,
      fenBefore: m.fenBefore,
      fenAfter: m.fenAfter,
      uci: m.uci,
      bestMoveUci: m.bestMoveUci,
      prevMoveUci,
      prevMoveWasCapture,
      prevCapturedPiece,
      winPctBefore: m.winPctBefore,
      winPctAfter: m.winPctAfter,
      moverEvalBefore: moverEvalPawns(m.evalBefore.lines[0], m.color),
      moverEvalAfter: moverEvalPawns(m.evalAfter.lines[0], m.color),
      mateBefore: moverMateBefore,
      mateAfter: moverMateAfter,
      refutationLineSan: m.refutationLineSan,
      bestLineUci: m.bestLineUci,
      refutationLineUci: m.refutationLineUci,
      explanationStyle: settings.explanationStyle,
    });

    return {
      ...m,
      classificationClassic: graded.classificationClassic,
      classificationEffective: graded.classificationEffective,
      wasForgivenByElo: graded.wasForgivenByElo,
      forgivenReason: graded.forgivenReason,
      clockInfo,
      coachHeadline: coach.headline,
      coachExplanation: coach.explanation,
      isKeyMoment: false,
      keyMomentReason: undefined,
    };
  });

  const keyMoments = selectKeyMoments(updatedMoves, 6);
  const whiteMoves = updatedMoves.filter((m) => m.color === 'w');
  const blackMoves = updatedMoves.filter((m) => m.color === 'b');

  return {
    ...report,
    settingsUsed: settings,
    effectiveEloWhite,
    effectiveEloBlack,
    moves: updatedMoves,
    summaryWhite: buildSideSummary(whiteMoves, report.white.rating, report.black.rating),
    summaryBlack: buildSideSummary(blackMoves, report.black.rating, report.white.rating),
    keyMoments,
  };
}
