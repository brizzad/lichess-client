/**
 * Player stats log: one compact, versioned record per reviewed game, plus a small activity log
 * (puzzles, Play vs Coach games, exports). Everything stays on the user's device.
 *
 * The records are deliberately richer than anything the UI shows today, so future features
 * (a yearly "Wrapped", long-term trends, rating-vs-accuracy charts) can be built from data the
 * user already has instead of re-analysing old games. Add fields freely; bump
 * PLAYER_STATS_SCHEMA_VERSION when a field's meaning changes so readers can tell old rows apart.
 */
import type { Color, GameReviewReport, GameStatus, LichessGame, MoveClassification, MoveReview } from './types.js';

export const PLAYER_STATS_SCHEMA_VERSION = 1;

export type StatsGameSource = 'lichess' | 'pgn' | 'coach';
export type StatsResult = 'win' | 'loss' | 'draw';

export interface MoveSegmentStat {
  /** First full-move number in the segment (1, 11, 21, …). */
  fromMove: number;
  toMove: number;
  moves: number;
  accuracy: number;
}

export interface GameStatsRecord {
  /** `${username}:${gameId}`, so re-reviewing a game replaces its row. */
  key: string;
  schemaVersion: number;
  username: string; // lowercase
  displayName: string;
  gameId: string;
  url: string;
  source: StatsGameSource;

  playedAt: number;
  reviewedAt: number;
  recordedAt: number;
  /** Local hour (0-23) and weekday (0 = Sunday) the game was played, captured at record time. */
  localHour: number;
  weekday: number;

  speed?: string;
  perf?: string;
  clockInitialSec?: number;
  clockIncrementSec?: number;

  color: 'white' | 'black';
  result: StatsResult;
  status: GameStatus;
  /** True when the game ended by the player's own checkmate. */
  deliveredMate: boolean;
  /** True when the player lost on time. */
  flagged: boolean;

  rating?: number;
  ratingDiff?: number;
  opponentName: string;
  opponentRating?: number;
  opponentTitle?: string;
  /** opponentRating - rating (positive = opponent was higher rated). */
  ratingGap?: number;

  openingEco?: string;
  openingName?: string;
  /** Opening name without the variation ("Sicilian Defense: Najdorf" -> "Sicilian Defense"). */
  openingFamily?: string;

  plyCount: number;
  moveCount: number;

  accuracy: number;
  opponentAccuracy: number;
  /** The review's guess at the rating this game was played at. */
  estimatedRating: number;
  opponentEstimatedRating: number;
  /** estimatedRating - rating. */
  estimateVsRating?: number;
  /** Mean expected-points loss per move (0..1). */
  avgEpLoss: number;

  counts: Partial<Record<MoveClassification, number>>;
  opponentCounts: Partial<Record<MoveClassification, number>>;
  phaseAccuracy: Partial<Record<'opening' | 'middlegame' | 'endgame', number>>;
  phaseMoves: Partial<Record<'opening' | 'middlegame' | 'endgame', number>>;
  /** Accuracy in blocks of 10 moves: where in a game the player tends to slip. */
  accuracyBySegment: MoveSegmentStat[];
  /** Longest run of the player's moves graded book/forced/best/great/brilliant. */
  bestMoveStreak: number;
  firstInaccuracyMove?: number;
  firstBlunderMove?: number;
  keyMomentCount: number;

  /** The player's win chance (0-100, rounded) before the first move and after every ply. */
  winPctSeries: number[];
  maxWinPct: number;
  minWinPct: number;
  /** Largest win-chance drop caused by one of the player's own moves. */
  biggestDrop: number;
  biggestDropMove?: number;
  comeback: boolean;
  blewWin: boolean;

  avgTimePerMoveSec?: number;
  totalThinkSec?: number;
  longestThinkSec?: number;
  longestThinkMove?: number;
  timeLeftAtEndSec?: number;
  timeTroubleMoves: number;
  premoves: number;
  premoveErrors: number;
  overthoughtMoves: number;
  rushedErrors: number;

  /** Every motif tagged on the player's moves, counted. */
  motifCounts: Record<string, number>;
  checks: number;
  captures: number;
  promotions: number;
  castled?: 'O-O' | 'O-O-O';
  castledMove?: number;

  reviewMode: string;
  reviewDepth?: number;
  /** The Elo the review graded this player's moves against. */
  gradedAtElo: number;
}

export type ActivityEventType =
  | 'puzzle'
  | 'tactic'
  | 'coach-game'
  | 'gif-export'
  | 'pgn-import'
  | (string & {});

export interface ActivityEvent {
  id?: number;
  at: number;
  type: ActivityEventType;
  username?: string;
  data: Record<string, string | number | boolean | null | undefined>;
}

const BEST_STREAK_CLASSES = new Set<MoveClassification>(['book', 'forced', 'best', 'great', 'brilliant']);
const INACCURACY_OR_WORSE = new Set<MoveClassification>(['inaccuracy', 'mistake', 'miss', 'blunder']);

function round(n: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function mean(values: number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

export function detectStatsSource(gameId: string): StatsGameSource {
  if (gameId.startsWith('pgn-')) return 'pgn';
  if (gameId.startsWith('coach_')) return 'coach';
  return 'lichess';
}

export function openingFamilyOf(name?: string): string | undefined {
  if (!name) return undefined;
  const family = name.split(':')[0].split(',')[0].trim();
  return family || undefined;
}

function sideOf(report: GameReviewReport, username: string): Color | null {
  const u = username.trim().toLowerCase();
  if (!u) return null;
  if (report.white.name.trim().toLowerCase() === u) return 'w';
  if (report.black.name.trim().toLowerCase() === u) return 'b';
  return null;
}

/** The player's win chance after `m`, whoever moved. */
function myWinPctAfter(m: MoveReview, me: Color): number {
  return m.color === me ? m.winPctAfter : 100 - m.winPctAfter;
}

/**
 * Builds the stats record for `username`'s side of a reviewed game, or null when they didn't play in it.
 */
export function buildGameStatsRecord(
  report: GameReviewReport,
  username: string,
  options: { now?: number } = {}
): GameStatsRecord | null {
  const me = sideOf(report, username);
  if (!me) return null;
  const now = options.now ?? Date.now();
  const mine = report.moves.filter((m) => m.color === me);
  const meInfo = me === 'w' ? report.white : report.black;
  const opp = me === 'w' ? report.black : report.white;
  const summary = me === 'w' ? report.summaryWhite : report.summaryBlack;
  const oppSummary = me === 'w' ? report.summaryBlack : report.summaryWhite;
  const myColorName = me === 'w' ? 'white' : 'black';

  const result: StatsResult = !report.winner ? 'draw' : report.winner === myColorName ? 'win' : 'loss';
  const lastMove = report.moves[report.moves.length - 1];

  const nonZeroCounts = (c: Record<MoveClassification, number>) => {
    const out: Partial<Record<MoveClassification, number>> = {};
    for (const [k, v] of Object.entries(c) as [MoveClassification, number][]) if (v) out[k] = v;
    return out;
  };

  const phaseAccuracy: GameStatsRecord['phaseAccuracy'] = {};
  const phaseMoves: GameStatsRecord['phaseMoves'] = {};
  for (const p of summary.phases) {
    if (p.moveCount > 0) {
      phaseAccuracy[p.phase] = round(p.accuracy);
      phaseMoves[p.phase] = p.moveCount;
    }
  }

  const segments = new Map<number, number[]>();
  for (const m of mine) {
    const seg = Math.floor((m.moveNumber - 1) / 10);
    const list = segments.get(seg) ?? [];
    list.push(m.moveAccuracy);
    segments.set(seg, list);
  }
  const accuracyBySegment: MoveSegmentStat[] = [...segments.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([seg, accs]) => ({
      fromMove: seg * 10 + 1,
      toMove: seg * 10 + 10,
      moves: accs.length,
      accuracy: round(mean(accs)),
    }));

  let bestMoveStreak = 0;
  let run = 0;
  for (const m of mine) {
    run = BEST_STREAK_CLASSES.has(m.classificationEffective) ? run + 1 : 0;
    bestMoveStreak = Math.max(bestMoveStreak, run);
  }

  const firstInaccuracy = mine.find((m) => INACCURACY_OR_WORSE.has(m.classificationEffective));
  const firstBlunder = mine.find((m) => m.classificationEffective === 'blunder');

  const startPct = report.moves[0]
    ? report.moves[0].color === me
      ? report.moves[0].winPctBefore
      : 100 - report.moves[0].winPctBefore
    : 50;
  const winPctSeries = [Math.round(startPct), ...report.moves.map((m) => Math.round(myWinPctAfter(m, me)))];
  const maxWinPct = Math.max(...winPctSeries);
  const minWinPct = Math.min(...winPctSeries);

  let biggestDrop = 0;
  let biggestDropMove: number | undefined;
  for (const m of mine) {
    const drop = m.winPctBefore - m.winPctAfter;
    if (drop > biggestDrop) {
      biggestDrop = drop;
      biggestDropMove = m.moveNumber;
    }
  }

  const spent = mine
    .map((m) => m.clockInfo?.timeSpentSec)
    .filter((s): s is number => typeof s === 'number' && Number.isFinite(s) && s >= 0);
  let longestThinkSec: number | undefined;
  let longestThinkMove: number | undefined;
  for (const m of mine) {
    const s = m.clockInfo?.timeSpentSec;
    if (typeof s === 'number' && Number.isFinite(s) && (longestThinkSec === undefined || s > longestThinkSec)) {
      longestThinkSec = s;
      longestThinkMove = m.moveNumber;
    }
  }
  const lastMine = mine[mine.length - 1];

  const motifCounts: Record<string, number> = {};
  for (const m of mine) for (const mo of m.motifs) motifCounts[mo.motif] = (motifCounts[mo.motif] ?? 0) + 1;

  const castleMove = mine.find((m) => m.san.startsWith('O-O'));
  const castled = castleMove ? (castleMove.san.startsWith('O-O-O') ? 'O-O-O' : 'O-O') : undefined;

  const ratingGap =
    typeof meInfo.rating === 'number' && typeof opp.rating === 'number' ? opp.rating - meInfo.rating : undefined;
  const estimateVsRating =
    typeof meInfo.rating === 'number' ? Math.round(summary.estimatedRating - meInfo.rating) : undefined;

  const played = new Date(report.createdAt || report.reviewedAt || now);

  return {
    key: `${username.trim().toLowerCase()}:${report.gameId}`,
    schemaVersion: PLAYER_STATS_SCHEMA_VERSION,
    username: username.trim().toLowerCase(),
    displayName: meInfo.name,
    gameId: report.gameId,
    url: report.url,
    source: detectStatsSource(report.gameId),

    playedAt: report.createdAt,
    reviewedAt: report.reviewedAt,
    recordedAt: now,
    localHour: played.getHours(),
    weekday: played.getDay(),

    speed: report.speed,
    perf: report.perf,
    clockInitialSec: report.clock?.initial,
    clockIncrementSec: report.clock?.increment,

    color: myColorName,
    result,
    status: report.status,
    deliveredMate: result === 'win' && Boolean(lastMove && lastMove.color === me && lastMove.san.includes('#')),
    flagged: result === 'loss' && report.status === 'outoftime',

    rating: meInfo.rating,
    ratingDiff: meInfo.ratingDiff,
    opponentName: opp.name,
    opponentRating: opp.rating,
    opponentTitle: opp.title,
    ratingGap,

    openingEco: report.opening?.eco,
    openingName: report.opening?.name,
    openingFamily: openingFamilyOf(report.opening?.name),

    plyCount: report.moves.length,
    moveCount: mine.length,

    accuracy: round(summary.accuracy),
    opponentAccuracy: round(oppSummary.accuracy),
    estimatedRating: Math.round(summary.estimatedRating),
    opponentEstimatedRating: Math.round(oppSummary.estimatedRating),
    estimateVsRating,
    avgEpLoss: round(mean(mine.map((m) => m.epLoss)), 4),

    counts: nonZeroCounts(summary.counts),
    opponentCounts: nonZeroCounts(oppSummary.counts),
    phaseAccuracy,
    phaseMoves,
    accuracyBySegment,
    bestMoveStreak,
    firstInaccuracyMove: firstInaccuracy?.moveNumber,
    firstBlunderMove: firstBlunder?.moveNumber,
    keyMomentCount: report.keyMoments.filter((ply) => report.moves[ply - 1]?.color === me).length,

    winPctSeries,
    maxWinPct,
    minWinPct,
    biggestDrop: round(biggestDrop),
    biggestDropMove,
    comeback: result === 'win' && minWinPct <= 20,
    blewWin: result !== 'win' && maxWinPct >= 80,

    avgTimePerMoveSec: summary.avgTimePerMoveSec !== undefined ? round(summary.avgTimePerMoveSec) : undefined,
    totalThinkSec: spent.length ? round(spent.reduce((a, b) => a + b, 0)) : undefined,
    longestThinkSec: longestThinkSec !== undefined ? round(longestThinkSec) : undefined,
    longestThinkMove,
    timeLeftAtEndSec: lastMine?.clockInfo?.clockAfterSec,
    timeTroubleMoves: mine.filter(
      (m) => m.clockInfo?.pressure === 'scramble' || m.clockInfo?.pressure === 'flagging'
    ).length,
    premoves: summary.premoveCount ?? mine.filter((m) => m.clockInfo?.isPremove).length,
    premoveErrors: summary.premoveErrors ?? 0,
    overthoughtMoves: summary.overthoughtMoves,
    rushedErrors: summary.rushedErrors,

    motifCounts,
    checks: mine.filter((m) => m.san.includes('+') || m.san.includes('#')).length,
    captures: mine.filter((m) => m.san.includes('x')).length,
    promotions: mine.filter((m) => m.san.includes('=')).length,
    castled,
    castledMove: castleMove?.moveNumber,

    reviewMode: report.settingsUsed.mode,
    reviewDepth: report.settingsUsed.depth,
    gradedAtElo: me === 'w' ? report.effectiveEloWhite : report.effectiveEloBlack,
  };
}

// ---------------------------------------------------------------------------------------------
// Games played (every finished game, reviewed or not)
// ---------------------------------------------------------------------------------------------

export interface PlayedGameRecord {
  /** `${username}:${gameId}`. */
  key: string;
  schemaVersion: number;
  /** 'api' = built from Lichess game data (complete); 'review' = built from a saved review. */
  origin: 'api' | 'review';
  username: string; // lowercase
  gameId: string;
  url: string;

  playedAt: number;
  endedAt?: number;
  /** Seconds from game creation to the last move. */
  durationSec?: number;
  localHour: number;
  weekday: number;

  speed?: string;
  perf?: string;
  rated?: boolean;
  variant?: string;
  lichessSource?: string;
  tournament?: string;
  clockInitialSec?: number;
  clockIncrementSec?: number;

  color: 'white' | 'black';
  result: StatsResult;
  status: GameStatus;
  deliveredMate: boolean;
  flagged: boolean;
  berserk: boolean;

  rating?: number;
  ratingDiff?: number;
  opponentName: string;
  opponentRating?: number;
  opponentTitle?: string;
  opponentIsBot: boolean;
  ratingGap?: number;

  openingEco?: string;
  openingName?: string;
  openingFamily?: string;

  plyCount: number;
  moveCount: number;
  timeLeftAtEndSec?: number;
}

const NOT_PLAYED: ReadonlySet<GameStatus> = new Set<GameStatus>(['created', 'started', 'aborted', 'noStart']);

function isReport(g: LichessGame | GameReviewReport): g is GameReviewReport {
  return 'gameId' in g && Array.isArray((g as GameReviewReport).moves);
}

/**
 * Builds the games-played record for `username` from Lichess game data or a saved review.
 * Returns null when they didn't play in it, the game never really started (aborted), or it wasn't
 * played on Lichess (imported PGNs and Play vs Coach games).
 */
export function buildPlayedGameRecord(
  game: LichessGame | GameReviewReport,
  username: string
): PlayedGameRecord | null {
  const u = username.trim().toLowerCase();
  if (!u) return null;
  const me: Color | null =
    game.white.name.trim().toLowerCase() === u ? 'w' : game.black.name.trim().toLowerCase() === u ? 'b' : null;
  if (!me || NOT_PLAYED.has(game.status)) return null;

  const report = isReport(game) ? game : null;
  const lg = report ? null : (game as LichessGame);
  const gameId = report ? report.gameId : (lg as LichessGame).id;
  if (detectStatsSource(gameId) !== 'lichess') return null;
  const sans = report ? report.moves.map((m) => m.san) : (lg as LichessGame).moves.split(/\s+/).filter(Boolean);
  const myColorName = me === 'w' ? 'white' : 'black';
  const meInfo = me === 'w' ? game.white : game.black;
  const opp = me === 'w' ? game.black : game.white;
  const result: StatsResult = !game.winner ? 'draw' : game.winner === myColorName ? 'win' : 'loss';
  const lastSan = sans[sans.length - 1] ?? '';
  const lastByMe = sans.length > 0 && (sans.length - 1) % 2 === (me === 'w' ? 0 : 1);

  let timeLeftAtEndSec: number | undefined;
  if (report) {
    const mine = report.moves.filter((m) => m.color === me);
    timeLeftAtEndSec = mine[mine.length - 1]?.clockInfo?.clockAfterSec;
  } else if (lg?.clocks?.length) {
    const first = me === 'w' ? 0 : 1;
    let idx = -1;
    for (let i = first; i < lg.clocks.length; i += 2) idx = i;
    if (idx >= 0) timeLeftAtEndSec = Math.round(lg.clocks[idx]) / 100;
  }

  const endedAt = lg?.lastMoveAt;
  const played = new Date(game.createdAt);
  const ratingGap =
    typeof meInfo.rating === 'number' && typeof opp.rating === 'number' ? opp.rating - meInfo.rating : undefined;

  return {
    key: `${u}:${gameId}`,
    schemaVersion: PLAYER_STATS_SCHEMA_VERSION,
    origin: report ? 'review' : 'api',
    username: u,
    gameId,
    url: game.url,

    playedAt: game.createdAt,
    endedAt,
    durationSec: endedAt && endedAt >= game.createdAt ? Math.round((endedAt - game.createdAt) / 1000) : undefined,
    localHour: played.getHours(),
    weekday: played.getDay(),

    speed: game.speed,
    perf: game.perf,
    rated: lg?.rated,
    variant: lg?.variant,
    lichessSource: lg?.source,
    tournament: lg?.tournament,
    clockInitialSec: game.clock?.initial,
    clockIncrementSec: game.clock?.increment,

    color: myColorName,
    result,
    status: game.status,
    deliveredMate: result === 'win' && lastByMe && lastSan.includes('#'),
    flagged: result === 'loss' && game.status === 'outoftime',
    berserk: Boolean(meInfo.berserk),

    rating: meInfo.rating,
    ratingDiff: meInfo.ratingDiff,
    opponentName: opp.name,
    opponentRating: opp.rating,
    opponentTitle: opp.title,
    opponentIsBot: opp.title === 'BOT' || /^Stockfish Level \d+$/.test(opp.name),
    ratingGap,

    openingEco: game.opening?.eco,
    openingName: game.opening?.name,
    openingFamily: openingFamilyOf(game.opening?.name),

    plyCount: sans.length,
    moveCount: sans.filter((_, i) => i % 2 === (me === 'w' ? 0 : 1)).length,
    timeLeftAtEndSec,
  };
}

export interface ResultCounts {
  games: number;
  wins: number;
  draws: number;
  losses: number;
}

export interface PlayedSpeedStats extends ResultCounts {
  firstRating?: number;
  lastRating?: number;
  peakRating?: number;
  lowestRating?: number;
  ratingChange: number;
}

export interface PlayedGamesSummary extends ResultCounts {
  winRate: number;
  rated: ResultCounts;
  casual: ResultCounts;
  bySpeed: Record<string, PlayedSpeedStats>;
  favoriteSpeed?: string;
  byColor: Record<'white' | 'black', ResultCounts>;
  /** How games ended, split by result ("mate", "resign", "outoftime", "draw", …). */
  winsBy: Record<string, number>;
  lossesBy: Record<string, number>;
  drawsBy: Record<string, number>;
  topOpponents: (ResultCounts & { name: string })[];
  topOpenings: (ResultCounts & { name: string; winRate: number })[];
  byHour: number[];
  byWeekday: number[];
  byMonth: Record<string, number>;
  busiestDay?: { date: string; games: number };
  daysPlayed: number;
  longestDailyStreak: number;
  /** Correspondence is left out: those games last for days without anyone playing. */
  playHours: number;
  longestWinStreak: number;
  longestLossStreak: number;
  longestUnbeatenStreak: number;
  bestWin?: { gameId: string; url: string; opponentName: string; opponentRating: number; playedAt: number };
  worstLoss?: { gameId: string; url: string; opponentName: string; opponentRating: number; playedAt: number };
  vsTitled: ResultCounts;
  vsBots: ResultCounts;
  tournamentGames: number;
  berserks: number;
  matesDelivered: number;
  flaggedGames: number;
  /** Games that also have a review record, when reviewedKeys is passed. */
  reviewedGames?: number;
}

function tally(rs: { result: StatsResult }[]): ResultCounts {
  return {
    games: rs.length,
    wins: rs.filter((r) => r.result === 'win').length,
    draws: rs.filter((r) => r.result === 'draw').length,
    losses: rs.filter((r) => r.result === 'loss').length,
  };
}

function groupTally<T extends { result: StatsResult }>(rs: T[], keyOf: (r: T) => string | undefined) {
  const groups = new Map<string, T[]>();
  for (const r of rs) {
    const k = keyOf(r);
    if (!k) continue;
    const list = groups.get(k) ?? [];
    list.push(r);
    groups.set(k, list);
  }
  return [...groups.entries()].map(([name, list]) => ({ name, ...tally(list) }));
}

function streaks(results: StatsResult[]) {
  let win = 0, loss = 0, unbeaten = 0, w = 0, l = 0, u = 0;
  for (const r of results) {
    w = r === 'win' ? w + 1 : 0;
    l = r === 'loss' ? l + 1 : 0;
    u = r !== 'loss' ? u + 1 : 0;
    win = Math.max(win, w);
    loss = Math.max(loss, l);
    unbeaten = Math.max(unbeaten, u);
  }
  return { win, loss, unbeaten };
}

/**
 * Games played, won and lost between `from` and `to` (inclusive, ms). Pass `reviewedKeys`
 * (GameStatsRecord keys) to also count how many of them were reviewed.
 */
export function summarizePlayedGames(
  all: PlayedGameRecord[],
  options: { from?: number; to?: number; reviewedKeys?: Iterable<string> } = {}
): PlayedGamesSummary {
  const games = all
    .filter(
      (r) => (options.from === undefined || r.playedAt >= options.from) && (options.to === undefined || r.playedAt <= options.to)
    )
    .sort((a, b) => a.playedAt - b.playedAt);
  const total = tally(games);

  const bySpeed: Record<string, PlayedSpeedStats> = {};
  for (const g of games) {
    const key = g.speed ?? 'unknown';
    const s = (bySpeed[key] ??= { games: 0, wins: 0, draws: 0, losses: 0, ratingChange: 0 });
    s.games++;
    if (g.result === 'win') s.wins++;
    else if (g.result === 'draw') s.draws++;
    else s.losses++;
    if (typeof g.rating === 'number' && g.rated !== false) {
      const after = g.rating + (g.ratingDiff ?? 0);
      s.firstRating ??= g.rating;
      s.lastRating = after;
      s.peakRating = Math.max(s.peakRating ?? -Infinity, g.rating, after);
      s.lowestRating = Math.min(s.lowestRating ?? Infinity, g.rating, after);
      s.ratingChange += g.ratingDiff ?? 0;
    }
  }

  const endings = (result: StatsResult) => {
    const out: Record<string, number> = {};
    for (const g of games) if (g.result === result) out[g.status] = (out[g.status] ?? 0) + 1;
    return out;
  };

  const byHour = new Array<number>(24).fill(0);
  const byWeekday = new Array<number>(7).fill(0);
  const byMonth: Record<string, number> = {};
  const byDay = new Map<string, number>();
  for (const g of games) {
    byHour[g.localHour] = (byHour[g.localHour] ?? 0) + 1;
    byWeekday[g.weekday] = (byWeekday[g.weekday] ?? 0) + 1;
    const day = localDateKey(g.playedAt);
    byMonth[day.slice(0, 7)] = (byMonth[day.slice(0, 7)] ?? 0) + 1;
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  const days = [...byDay.keys()].sort();
  let longestDailyStreak = 0;
  let run = 0;
  let prev: number | undefined;
  for (const d of days) {
    const [y, m, dd] = d.split('-').map(Number);
    const t = Date.UTC(y, m - 1, dd) / 86400000;
    run = prev !== undefined && t - prev === 1 ? run + 1 : 1;
    longestDailyStreak = Math.max(longestDailyStreak, run);
    prev = t;
  }
  const busiest = [...byDay.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];

  const st = streaks(games.map((g) => g.result));
  const humans = games.filter((g) => !g.opponentIsBot);
  const bestWin = maxBy(
    humans.filter((g) => g.result === 'win' && typeof g.opponentRating === 'number'),
    (g) => g.opponentRating
  );
  const worstLoss = maxBy(
    humans.filter((g) => g.result === 'loss' && typeof g.opponentRating === 'number'),
    (g) => -(g.opponentRating as number)
  );
  const pick = (g?: PlayedGameRecord) =>
    g && {
      gameId: g.gameId,
      url: g.url,
      opponentName: g.opponentName,
      opponentRating: g.opponentRating as number,
      playedAt: g.playedAt,
    };

  const reviewed = options.reviewedKeys ? new Set(options.reviewedKeys) : null;
  const favoriteSpeed = Object.entries(bySpeed).sort((a, b) => b[1].games - a[1].games)[0]?.[0];

  return {
    ...total,
    winRate: total.games ? round((total.wins / total.games) * 100) : 0,
    rated: tally(games.filter((g) => g.rated === true)),
    casual: tally(games.filter((g) => g.rated === false)),
    bySpeed,
    favoriteSpeed,
    byColor: { white: tally(games.filter((g) => g.color === 'white')), black: tally(games.filter((g) => g.color === 'black')) },
    winsBy: endings('win'),
    lossesBy: endings('loss'),
    drawsBy: endings('draw'),
    topOpponents: groupTally(humans, (g) => g.opponentName)
      .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name))
      .slice(0, 10),
    topOpenings: groupTally(games, (g) => g.openingFamily)
      .map((o) => ({ ...o, winRate: round((o.wins / o.games) * 100) }))
      .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name))
      .slice(0, 10),
    byHour,
    byWeekday,
    byMonth,
    busiestDay: busiest ? { date: busiest[0], games: busiest[1] } : undefined,
    daysPlayed: days.length,
    longestDailyStreak,
    playHours: round(
      games.reduce((a, g) => a + (g.speed === 'correspondence' ? 0 : g.durationSec ?? 0), 0) / 3600,
      2
    ),
    longestWinStreak: st.win,
    longestLossStreak: st.loss,
    longestUnbeatenStreak: st.unbeaten,
    bestWin: pick(bestWin),
    worstLoss: pick(worstLoss),
    vsTitled: tally(humans.filter((g) => Boolean(g.opponentTitle))),
    vsBots: tally(games.filter((g) => g.opponentIsBot)),
    tournamentGames: games.filter((g) => Boolean(g.tournament)).length,
    berserks: games.filter((g) => g.berserk).length,
    matesDelivered: games.filter((g) => g.deliveredMate).length,
    flaggedGames: games.filter((g) => g.flagged).length,
    reviewedGames: reviewed ? games.filter((g) => reviewed.has(g.key)).length : undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// Summary ("Wrapped")
// ---------------------------------------------------------------------------------------------

export interface StatsGameRef {
  gameId: string;
  url: string;
  playedAt: number;
  opponentName: string;
  opponentRating?: number;
  result: StatsResult;
  accuracy: number;
  value: number;
}

export interface SpeedStats {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  avgAccuracy: number;
  avgEstimatedRating: number;
  avgRating?: number;
  firstRating?: number;
  lastRating?: number;
  peakRating?: number;
  /** Net rating change from the recorded ratingDiffs. */
  ratingChange: number;
}

export interface NamedStat {
  name: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  avgAccuracy: number;
}

export interface PlayerStatsSummary {
  from?: number;
  to?: number;
  /** Every finished game (reviewed or not), when `played` records are passed in. */
  played?: PlayedGamesSummary;
  /** The fields below cover reviewed games only. */
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  avgAccuracy: number;
  avgOpponentAccuracy: number;
  avgEstimatedRating: number;
  avgRating?: number;
  /** Average of (estimated - actual) over games that had a rating. */
  avgEstimateVsRating?: number;
  bySpeed: Record<string, SpeedStats>;
  favoriteSpeed?: string;
  byColor: Record<'white' | 'black', { games: number; wins: number; draws: number; losses: number; avgAccuracy: number }>;
  totals: {
    moves: number;
    brilliant: number;
    great: number;
    best: number;
    inaccuracies: number;
    mistakes: number;
    misses: number;
    blunders: number;
    checks: number;
    captures: number;
    promotions: number;
    matesDelivered: number;
    thinkHours: number;
    premoves: number;
    timeTroubleMoves: number;
    flaggedGames: number;
    comebacks: number;
    blownWins: number;
  };
  topOpenings: NamedStat[];
  topOpponents: NamedStat[];
  topMotifs: { motif: string; count: number }[];
  /** Average accuracy by 10-move block across all games. */
  accuracyBySegment: MoveSegmentStat[];
  byHour: number[];
  byWeekday: number[];
  byMonth: Record<string, number>;
  busiestHour?: number;
  busiestWeekday?: number;
  busiestDay?: { date: string; games: number };
  longestWinStreak: number;
  longestUnbeatenStreak: number;
  longestBestMoveStreak: number;
  highlights: {
    bestGame?: StatsGameRef;
    biggestUpset?: StatsGameRef;
    highestEstimatedRating?: StatsGameRef;
    longestGame?: StatsGameRef;
    mostBrilliants?: StatsGameRef;
    biggestComeback?: StatsGameRef;
  };
  activity: {
    /** A puzzle counts once per day however many tries it took; failed = never solved that day. */
    puzzlesSolved: number;
    puzzlesFailed: number;
    tacticsSolved: number;
    tacticsFailed: number;
    coachGames: number;
    coachWins: number;
    coachDraws: number;
    coachLosses: number;
    gifExports: number;
    pgnImports: number;
  };
}

function ref(r: GameStatsRecord, value: number): StatsGameRef {
  return {
    gameId: r.gameId,
    url: r.url,
    playedAt: r.playedAt,
    opponentName: r.opponentName,
    opponentRating: r.opponentRating,
    result: r.result,
    accuracy: r.accuracy,
    value,
  };
}

function maxBy<T>(items: T[], score: (t: T) => number | undefined): T | undefined {
  let best: T | undefined;
  let bestScore = -Infinity;
  for (const it of items) {
    const s = score(it);
    if (s !== undefined && Number.isFinite(s) && s > bestScore) {
      bestScore = s;
      best = it;
    }
  }
  return best;
}

function argMax(values: number[]): number | undefined {
  let idx: number | undefined;
  for (let i = 0; i < values.length; i++) if (values[i] > 0 && (idx === undefined || values[i] > values[idx])) idx = i;
  return idx;
}

function namedStats(records: GameStatsRecord[], nameOf: (r: GameStatsRecord) => string | undefined, limit: number): NamedStat[] {
  const groups = new Map<string, GameStatsRecord[]>();
  for (const r of records) {
    const name = nameOf(r);
    if (!name) continue;
    const list = groups.get(name) ?? [];
    list.push(r);
    groups.set(name, list);
  }
  return [...groups.entries()]
    .map(([name, rs]) => ({
      name,
      games: rs.length,
      wins: rs.filter((r) => r.result === 'win').length,
      draws: rs.filter((r) => r.result === 'draw').length,
      losses: rs.filter((r) => r.result === 'loss').length,
      avgAccuracy: round(mean(rs.map((r) => r.accuracy))),
    }))
    .sort((a, b) => b.games - a.games || b.wins - a.wins || a.name.localeCompare(b.name))
    .slice(0, limit);
}

function localDateKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Every try is logged, so retries of one puzzle on the same day are merged into one outcome. */
function puzzleOutcomes(events: ActivityEvent[], type: string): { solved: number; failed: number } {
  const outcomes = new Map<string, boolean>();
  events.forEach((e, i) => {
    if (e.type !== type) return;
    const id = e.data.puzzleId ?? `#${i}`;
    const key = JSON.stringify([e.username ?? '', localDateKey(e.at), id]);
    outcomes.set(key, outcomes.get(key) === true || e.data.solved === true);
  });
  const solved = [...outcomes.values()].filter(Boolean).length;
  return { solved, failed: outcomes.size - solved };
}

/**
 * Summarises records (and optionally activity events) between `from` and `to` (inclusive, ms).
 * Pass the start and end of a year for a yearly "Wrapped".
 */
export function summarizePlayerStats(
  allRecords: GameStatsRecord[],
  options: { from?: number; to?: number; events?: ActivityEvent[]; played?: PlayedGameRecord[] } = {}
): PlayerStatsSummary {
  const inRange = (t: number) =>
    (options.from === undefined || t >= options.from) && (options.to === undefined || t <= options.to);
  const records = allRecords.filter((r) => inRange(r.playedAt)).sort((a, b) => a.playedAt - b.playedAt);
  const events = (options.events ?? []).filter((e) => inRange(e.at));

  const wins = records.filter((r) => r.result === 'win').length;
  const draws = records.filter((r) => r.result === 'draw').length;
  const losses = records.length - wins - draws;
  const rated = records.filter((r) => typeof r.rating === 'number');
  const withGap = records.filter((r) => typeof r.estimateVsRating === 'number');

  const bySpeed: Record<string, SpeedStats> = {};
  for (const r of records) {
    const key = r.speed ?? 'unknown';
    const s = (bySpeed[key] ??= {
      games: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      avgAccuracy: 0,
      avgEstimatedRating: 0,
      ratingChange: 0,
    });
    s.games++;
    if (r.result === 'win') s.wins++;
    else if (r.result === 'draw') s.draws++;
    else s.losses++;
    if (typeof r.rating === 'number') {
      s.firstRating ??= r.rating;
      s.lastRating = r.rating + (r.ratingDiff ?? 0);
      s.peakRating = Math.max(s.peakRating ?? -Infinity, r.rating, r.rating + (r.ratingDiff ?? 0));
    }
    s.ratingChange += r.ratingDiff ?? 0;
  }
  for (const [key, s] of Object.entries(bySpeed)) {
    const rs = records.filter((r) => (r.speed ?? 'unknown') === key);
    s.avgAccuracy = round(mean(rs.map((r) => r.accuracy)));
    s.avgEstimatedRating = Math.round(mean(rs.map((r) => r.estimatedRating)));
    const ratings = rs.map((r) => r.rating).filter((x): x is number => typeof x === 'number');
    s.avgRating = ratings.length ? Math.round(mean(ratings)) : undefined;
  }
  const favoriteSpeed = Object.entries(bySpeed).sort((a, b) => b[1].games - a[1].games)[0]?.[0];

  const colorStats = (color: 'white' | 'black') => {
    const rs = records.filter((r) => r.color === color);
    return {
      games: rs.length,
      wins: rs.filter((r) => r.result === 'win').length,
      draws: rs.filter((r) => r.result === 'draw').length,
      losses: rs.filter((r) => r.result === 'loss').length,
      avgAccuracy: round(mean(rs.map((r) => r.accuracy))),
    };
  };

  const sumCount = (c: MoveClassification) => records.reduce((a, r) => a + (r.counts[c] ?? 0), 0);
  const sum = (f: (r: GameStatsRecord) => number | undefined) => records.reduce((a, r) => a + (f(r) ?? 0), 0);

  const motifTotals = new Map<string, number>();
  for (const r of records) for (const [m, n] of Object.entries(r.motifCounts)) motifTotals.set(m, (motifTotals.get(m) ?? 0) + n);

  const segTotals = new Map<number, { moves: number; weighted: number }>();
  for (const r of records) {
    for (const s of r.accuracyBySegment) {
      const t = segTotals.get(s.fromMove) ?? { moves: 0, weighted: 0 };
      t.moves += s.moves;
      t.weighted += s.accuracy * s.moves;
      segTotals.set(s.fromMove, t);
    }
  }

  const byHour = new Array<number>(24).fill(0);
  const byWeekday = new Array<number>(7).fill(0);
  const byMonth: Record<string, number> = {};
  const byDay = new Map<string, number>();
  for (const r of records) {
    byHour[r.localHour] = (byHour[r.localHour] ?? 0) + 1;
    byWeekday[r.weekday] = (byWeekday[r.weekday] ?? 0) + 1;
    const day = localDateKey(r.playedAt);
    byMonth[day.slice(0, 7)] = (byMonth[day.slice(0, 7)] ?? 0) + 1;
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  const busiestDayEntry = [...byDay.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];

  let longestWinStreak = 0;
  let longestUnbeatenStreak = 0;
  let w = 0;
  let u = 0;
  for (const r of records) {
    w = r.result === 'win' ? w + 1 : 0;
    u = r.result !== 'loss' ? u + 1 : 0;
    longestWinStreak = Math.max(longestWinStreak, w);
    longestUnbeatenStreak = Math.max(longestUnbeatenStreak, u);
  }

  const substantial = records.filter((r) => r.moveCount >= 10);
  const bestGame = maxBy(substantial, (r) => r.accuracy);
  const upset = maxBy(
    records.filter((r) => r.result === 'win'),
    (r) => r.ratingGap
  );
  const highestEst = maxBy(substantial, (r) => r.estimatedRating);
  const longest = maxBy(records, (r) => r.plyCount);
  const brilliants = maxBy(records, (r) => r.counts.brilliant);
  const comeback = maxBy(
    records.filter((r) => r.comeback),
    (r) => 100 - r.minWinPct
  );

  const ev = (type: string, pred: (e: ActivityEvent) => boolean = () => true) =>
    events.filter((e) => e.type === type && pred(e)).length;

  const puzzles = puzzleOutcomes(events, 'puzzle');
  const tactics = puzzleOutcomes(events, 'tactic');

  return {
    from: options.from,
    to: options.to,
    played: options.played
      ? summarizePlayedGames(options.played, {
          from: options.from,
          to: options.to,
          reviewedKeys: allRecords.map((r) => r.key),
        })
      : undefined,
    games: records.length,
    wins,
    draws,
    losses,
    winRate: records.length ? round((wins / records.length) * 100) : 0,
    avgAccuracy: round(mean(records.map((r) => r.accuracy))),
    avgOpponentAccuracy: round(mean(records.map((r) => r.opponentAccuracy))),
    avgEstimatedRating: Math.round(mean(records.map((r) => r.estimatedRating))),
    avgRating: rated.length ? Math.round(mean(rated.map((r) => r.rating as number))) : undefined,
    avgEstimateVsRating: withGap.length ? Math.round(mean(withGap.map((r) => r.estimateVsRating as number))) : undefined,
    bySpeed,
    favoriteSpeed,
    byColor: { white: colorStats('white'), black: colorStats('black') },
    totals: {
      moves: sum((r) => r.moveCount),
      brilliant: sumCount('brilliant'),
      great: sumCount('great'),
      best: sumCount('best'),
      inaccuracies: sumCount('inaccuracy'),
      mistakes: sumCount('mistake'),
      misses: sumCount('miss'),
      blunders: sumCount('blunder'),
      checks: sum((r) => r.checks),
      captures: sum((r) => r.captures),
      promotions: sum((r) => r.promotions),
      matesDelivered: records.filter((r) => r.deliveredMate).length,
      thinkHours: round(sum((r) => r.totalThinkSec) / 3600, 2),
      premoves: sum((r) => r.premoves),
      timeTroubleMoves: sum((r) => r.timeTroubleMoves),
      flaggedGames: records.filter((r) => r.flagged).length,
      comebacks: records.filter((r) => r.comeback).length,
      blownWins: records.filter((r) => r.blewWin).length,
    },
    topOpenings: namedStats(records, (r) => r.openingFamily, 5),
    topOpponents: namedStats(records, (r) => r.opponentName, 5),
    topMotifs: [...motifTotals.entries()]
      .map(([motif, count]) => ({ motif, count }))
      .sort((a, b) => b.count - a.count || a.motif.localeCompare(b.motif))
      .slice(0, 10),
    accuracyBySegment: [...segTotals.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([fromMove, t]) => ({
        fromMove,
        toMove: fromMove + 9,
        moves: t.moves,
        accuracy: round(t.weighted / Math.max(1, t.moves)),
      })),
    byHour,
    byWeekday,
    byMonth,
    busiestHour: argMax(byHour),
    busiestWeekday: argMax(byWeekday),
    busiestDay: busiestDayEntry ? { date: busiestDayEntry[0], games: busiestDayEntry[1] } : undefined,
    longestWinStreak,
    longestUnbeatenStreak,
    longestBestMoveStreak: records.reduce((a, r) => Math.max(a, r.bestMoveStreak), 0),
    highlights: {
      bestGame: bestGame && ref(bestGame, bestGame.accuracy),
      biggestUpset: upset && upset.ratingGap !== undefined && upset.ratingGap > 0 ? ref(upset, upset.ratingGap) : undefined,
      highestEstimatedRating: highestEst && ref(highestEst, highestEst.estimatedRating),
      longestGame: longest && ref(longest, longest.plyCount),
      mostBrilliants: brilliants && (brilliants.counts.brilliant ?? 0) > 0 ? ref(brilliants, brilliants.counts.brilliant ?? 0) : undefined,
      biggestComeback: comeback && ref(comeback, comeback.minWinPct),
    },
    activity: {
      puzzlesSolved: puzzles.solved,
      puzzlesFailed: puzzles.failed,
      tacticsSolved: tactics.solved,
      tacticsFailed: tactics.failed,
      coachGames: ev('coach-game'),
      coachWins: ev('coach-game', (e) => e.data.result === 'win'),
      coachDraws: ev('coach-game', (e) => e.data.result === 'draw'),
      coachLosses: ev('coach-game', (e) => e.data.result === 'loss'),
      gifExports: ev('gif-export'),
      pgnImports: ev('pgn-import'),
    },
  };
}

/** Start and end (inclusive, local time) of a calendar year, for summarizePlayerStats. */
export function yearRange(year: number): { from: number; to: number } {
  return { from: new Date(year, 0, 1).getTime(), to: new Date(year + 1, 0, 1).getTime() - 1 };
}
