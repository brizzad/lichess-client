import { normalizeGameModeBucket, type GameSkillSnapshot, type ProfileFilterMode } from './playerProfile.js';
import type { GameStatus, LichessGame, MoveClassification } from './types.js';

export interface TimeOfDayBucket {
  key: 'morning' | 'afternoon' | 'evening' | 'night';
  label: string;
  hoursLabel: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winPct: number;
  avgAccuracy: number | null;
}

export interface ColorPerformance {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winPct: number;
  avgAccuracy: number | null;
}

export interface TerminationBreakdown {
  mate: number;
  resign: number;
  timeout: number;
  draw: number;
  other: number;
}

export interface PhaseAccuracySummary {
  opening: number | null;
  middlegame: number | null;
  endgame: number | null;
}

export interface AccuracyTrendPoint {
  gameId: string;
  playedAt: number;
  accuracy: number;
  result: 'win' | 'loss' | 'draw';
  rating?: number;
}

export interface OpeningRepertoireEntry {
  name: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winPct: number;
  avgAccuracy: number | null;
}

export interface MoveQualitySummary {
  totalMoves: number;
  counts: Record<MoveClassification, number>;
}

export interface AdvancedInsightsReport {
  totalGames: number;
  reviewedGames: number;
  overallWinPct: number;
  overallAvgAccuracy: number | null;
  accuracyDelta: number | null;
  accuracyTrend: AccuracyTrendPoint[];
  timeOfDay: TimeOfDayBucket[];
  peakTimeOfDay: TimeOfDayBucket | null;
  worstTimeOfDay: TimeOfDayBucket | null;
  asWhite: ColorPerformance;
  asBlack: ColorPerformance;
  winTerminations: TerminationBreakdown;
  lossTerminations: TerminationBreakdown;
  phaseAccuracy: PhaseAccuracySummary;
  moveQuality: MoveQualitySummary;
  openingsAsWhite: OpeningRepertoireEntry[];
  openingsAsBlack: OpeningRepertoireEntry[];
  clockHabits: {
    rushedErrorsTotal: number;
    overthoughtTotal: number;
    timeoutLossPct: number;
  };
  headlineTakeaways: string[];
}

function matchesMode(speed: string | undefined, filter: ProfileFilterMode): boolean {
  const bucket = normalizeGameModeBucket(speed);
  if (filter === 'overall_non_bullet') return bucket !== 'bullet';
  return bucket === filter;
}

function getTimeBucketKey(timestampMs: number): TimeOfDayBucket['key'] {
  const hour = new Date(timestampMs).getHours();
  if (hour >= 6 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  if (hour >= 18 && hour < 24) return 'evening';
  return 'night';
}

function classifyTermination(status?: GameStatus): keyof TerminationBreakdown {
  if (status === 'mate') return 'mate';
  if (status === 'resign') return 'resign';
  if (status === 'outoftime' || status === 'timeout') return 'timeout';
  if (status === 'draw' || status === 'stalemate') return 'draw';
  return 'other';
}

function emptyTermination(): TerminationBreakdown {
  return { mate: 0, resign: 0, timeout: 0, draw: 0, other: 0 };
}

function avgOrNull(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

const ALL_CLASSIFICATIONS: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'solid_missed_line',
  'book',
  'forced',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

/**
 * Computes Chess.com Diamond-level (and beyond) multi-game Insights locally
 * by combining synced Lichess games with Stockfish-reviewed GameSkillSnapshots.
 */
export function computeAdvancedInsights(
  username: string,
  snapshots: GameSkillSnapshot[],
  syncedGames: LichessGame[],
  filter: ProfileFilterMode = 'overall_non_bullet'
): AdvancedInsightsReport {
  const target = username.trim().toLowerCase();

  const filteredSnaps = snapshots
    .filter((s) => matchesMode(s.speed, filter))
    .sort((a, b) => a.playedAt - b.playedAt);

  const snapById = new Map<string, GameSkillSnapshot>();
  for (const s of filteredSnaps) {
    snapById.set(s.gameId, s);
  }

  interface UnifiedGame {
    id: string;
    playedAt: number;
    color: 'w' | 'b';
    result: 'win' | 'loss' | 'draw';
    status?: GameStatus;
    openingName?: string;
    accuracy?: number;
    rating?: number;
  }

  const unifiedMap = new Map<string, UnifiedGame>();

  for (const g of syncedGames) {
    if (!matchesMode(g.speed, filter)) continue;
    let color: 'w' | 'b' | null = null;
    if (g.white.name.trim().toLowerCase() === target) color = 'w';
    else if (g.black.name.trim().toLowerCase() === target) color = 'b';
    if (!color) continue;

    const result: 'win' | 'loss' | 'draw' = !g.winner
      ? 'draw'
      : (g.winner === 'white' && color === 'w') || (g.winner === 'black' && color === 'b')
      ? 'win'
      : 'loss';

    const snap = snapById.get(g.id);
    unifiedMap.set(g.id, {
      id: g.id,
      playedAt: g.createdAt || snap?.playedAt || 0,
      color,
      result,
      status: g.status,
      openingName: g.opening?.name || snap?.openingName,
      accuracy: snap?.accuracy,
      rating: color === 'w' ? g.white.rating : g.black.rating,
    });
  }

  // Include any reviewed snapshots that aren't in syncedGames yet
  for (const s of filteredSnaps) {
    if (!unifiedMap.has(s.gameId)) {
      unifiedMap.set(s.gameId, {
        id: s.gameId,
        playedAt: s.playedAt,
        color: s.color,
        result: s.result,
        status: s.status,
        openingName: s.openingName,
        accuracy: s.accuracy,
        rating: s.playerRating,
      });
    }
  }

  const allGames = Array.from(unifiedMap.values()).sort((a, b) => a.playedAt - b.playedAt);

  // 1. Accuracy trend & delta
  const accuracyTrend: AccuracyTrendPoint[] = filteredSnaps.slice(-30).map((s) => ({
    gameId: s.gameId,
    playedAt: s.playedAt,
    accuracy: s.accuracy,
    result: s.result,
    rating: s.playerRating,
  }));

  const allAccs = filteredSnaps.map((s) => s.accuracy);
  const overallAvgAccuracy = avgOrNull(allAccs);
  let accuracyDelta: number | null = null;
  if (allAccs.length >= 6) {
    const recent = avgOrNull(allAccs.slice(-5))!;
    const prev = avgOrNull(allAccs.slice(0, -5))!;
    accuracyDelta = Math.round((recent - prev) * 10) / 10;
  }

  // 2. Time of day buckets
  const todMeta: Array<{ key: TimeOfDayBucket['key']; label: string; hoursLabel: string }> = [
    { key: 'morning', label: 'Morning', hoursLabel: '6am–12pm' },
    { key: 'afternoon', label: 'Afternoon', hoursLabel: '12pm–6pm' },
    { key: 'evening', label: 'Evening', hoursLabel: '6pm–12am' },
    { key: 'night', label: 'Late Night', hoursLabel: '12am–6am' },
  ];
  const todAccs: Record<TimeOfDayBucket['key'], number[]> = {
    morning: [],
    afternoon: [],
    evening: [],
    night: [],
  };
  const todMap = new Map<TimeOfDayBucket['key'], TimeOfDayBucket>();
  for (const m of todMeta) {
    todMap.set(m.key, {
      ...m,
      games: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winPct: 0,
      avgAccuracy: null,
    });
  }

  // 3. White vs Black, Terminations, Openings
  const whiteStats = { games: 0, wins: 0, draws: 0, losses: 0, accs: [] as number[] };
  const blackStats = { games: 0, wins: 0, draws: 0, losses: 0, accs: [] as number[] };
  const winTerminations = emptyTermination();
  const lossTerminations = emptyTermination();

  const openingWhiteMap = new Map<
    string,
    { games: number; wins: number; draws: number; losses: number; accs: number[] }
  >();
  const openingBlackMap = new Map<
    string,
    { games: number; wins: number; draws: number; losses: number; accs: number[] }
  >();

  let totalWins = 0;
  let totalLosses = 0;

  for (const g of allGames) {
    if (g.result === 'win') totalWins++;
    if (g.result === 'loss') totalLosses++;

    if (g.playedAt > 0) {
      const k = getTimeBucketKey(g.playedAt);
      const b = todMap.get(k)!;
      b.games++;
      if (g.result === 'win') b.wins++;
      else if (g.result === 'draw') b.draws++;
      else b.losses++;
      if (g.accuracy !== undefined) todAccs[k].push(g.accuracy);
    }

    const colorRef = g.color === 'w' ? whiteStats : blackStats;
    colorRef.games++;
    if (g.result === 'win') colorRef.wins++;
    else if (g.result === 'draw') colorRef.draws++;
    else colorRef.losses++;
    if (g.accuracy !== undefined) colorRef.accs.push(g.accuracy);

    const term = classifyTermination(g.status);
    if (g.result === 'win') winTerminations[term]++;
    else if (g.result === 'loss') lossTerminations[term]++;

    if (g.openingName) {
      const shortName = g.openingName.split(':')[0].trim();
      const oMap = g.color === 'w' ? openingWhiteMap : openingBlackMap;
      const cur = oMap.get(shortName) ?? { games: 0, wins: 0, draws: 0, losses: 0, accs: [] };
      cur.games++;
      if (g.result === 'win') cur.wins++;
      else if (g.result === 'draw') cur.draws++;
      else cur.losses++;
      if (g.accuracy !== undefined) cur.accs.push(g.accuracy);
      oMap.set(shortName, cur);
    }
  }

  const timeOfDay = todMeta.map((m) => {
    const b = todMap.get(m.key)!;
    b.winPct = b.games > 0 ? Math.round((b.wins / b.games) * 100) : 0;
    b.avgAccuracy = avgOrNull(todAccs[m.key]);
    return b;
  });

  const qualifiedTod = timeOfDay.filter((b) => b.games >= 3);
  const peakTimeOfDay =
    qualifiedTod.length >= 2
      ? [...qualifiedTod].sort((a, b) => b.winPct - a.winPct)[0]
      : null;
  const worstTimeOfDay =
    qualifiedTod.length >= 2
      ? [...qualifiedTod].sort((a, b) => a.winPct - b.winPct)[0]
      : null;

  const toColorPerf = (s: typeof whiteStats): ColorPerformance => ({
    games: s.games,
    wins: s.wins,
    draws: s.draws,
    losses: s.losses,
    winPct: s.games > 0 ? Math.round((s.wins / s.games) * 100) : 0,
    avgAccuracy: avgOrNull(s.accs),
  });

  const toOpenings = (m: typeof openingWhiteMap): OpeningRepertoireEntry[] =>
    Array.from(m.entries())
      .map(([name, v]) => ({
        name,
        games: v.games,
        wins: v.wins,
        draws: v.draws,
        losses: v.losses,
        winPct: v.games > 0 ? Math.round((v.wins / v.games) * 100) : 0,
        avgAccuracy: avgOrNull(v.accs),
      }))
      .sort((a, b) => b.games - a.games)
      .slice(0, 8);

  // 4. Phase accuracy, move quality, and clock habits from reviewed snapshots
  const openAccs: number[] = [];
  const midAccs: number[] = [];
  const endAccs: number[] = [];
  let rushedErrorsTotal = 0;
  let overthoughtTotal = 0;

  const moveCounts = Object.fromEntries(ALL_CLASSIFICATIONS.map((c) => [c, 0])) as Record<
    MoveClassification,
    number
  >;
  let totalMoves = 0;

  for (const s of filteredSnaps) {
    if (s.openingAcc !== undefined) openAccs.push(s.openingAcc);
    if (s.middlegameAcc !== undefined) midAccs.push(s.middlegameAcc);
    if (s.endgameAcc !== undefined) endAccs.push(s.endgameAcc);
    rushedErrorsTotal += s.rushedErrors ?? 0;
    overthoughtTotal += s.overthoughtMoves ?? 0;
    if (s.counts) {
      for (const cls of ALL_CLASSIFICATIONS) {
        const n = s.counts[cls] ?? 0;
        moveCounts[cls] += n;
        totalMoves += n;
      }
    }
  }

  const timeoutLossPct =
    totalLosses > 0 ? Math.round((lossTerminations.timeout / totalLosses) * 100) : 0;

  // 5. Generate punchy Chess.com-style headline takeaways
  const headlineTakeaways: string[] = [];
  if (peakTimeOfDay && worstTimeOfDay && peakTimeOfDay.key !== worstTimeOfDay.key) {
    if (peakTimeOfDay.winPct - worstTimeOfDay.winPct >= 8) {
      headlineTakeaways.push(
        `You play best in the ${peakTimeOfDay.label} (${peakTimeOfDay.winPct}% wins) vs ${worstTimeOfDay.label} (${worstTimeOfDay.winPct}% wins).`
      );
    }
  }
  if (whiteStats.games >= 5 && blackStats.games >= 5) {
    const wPct = Math.round((whiteStats.wins / whiteStats.games) * 100);
    const bPct = Math.round((blackStats.wins / blackStats.games) * 100);
    if (Math.abs(wPct - bPct) >= 10) {
      headlineTakeaways.push(
        wPct > bPct
          ? `Stronger with White (${wPct}% wins) than Black (${bPct}% wins) — consider tightening your Black openings.`
          : `Unusually dangerous with Black (${bPct}% wins vs ${wPct}% with White)!`
      );
    }
  }
  if (timeoutLossPct >= 25 && lossTerminations.timeout >= 3) {
    headlineTakeaways.push(
      `${timeoutLossPct}% of your losses are on time — practicing faster middlegame decisions will immediately boost your rating.`
    );
  }
  if (accuracyDelta !== null && Math.abs(accuracyDelta) >= 2.5) {
    headlineTakeaways.push(
      accuracyDelta > 0
        ? `Your recent accuracy is trending UP (+${accuracyDelta}% over your last 5 reviewed games)!`
        : `Recent accuracy dipped (${accuracyDelta}% vs baseline) — slow down on tactical checks.`
    );
  }

  return {
    totalGames: allGames.length,
    reviewedGames: filteredSnaps.length,
    overallWinPct: allGames.length > 0 ? Math.round((totalWins / allGames.length) * 100) : 0,
    overallAvgAccuracy,
    accuracyDelta,
    accuracyTrend,
    timeOfDay,
    peakTimeOfDay,
    worstTimeOfDay,
    asWhite: toColorPerf(whiteStats),
    asBlack: toColorPerf(blackStats),
    winTerminations,
    lossTerminations,
    phaseAccuracy: {
      opening: avgOrNull(openAccs),
      middlegame: avgOrNull(midAccs),
      endgame: avgOrNull(endAccs),
    },
    moveQuality: {
      totalMoves,
      counts: moveCounts,
    },
    openingsAsWhite: toOpenings(openingWhiteMap),
    openingsAsBlack: toOpenings(openingBlackMap),
    clockHabits: {
      rushedErrorsTotal,
      overthoughtTotal,
      timeoutLossPct,
    },
    headlineTakeaways,
  };
}
