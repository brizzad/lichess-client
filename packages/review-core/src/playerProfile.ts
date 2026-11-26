import type { Color, GameReviewReport, GameStatus, MoveClassification, MoveReview } from './types.js';

export type GameModeBucket = 'bullet' | 'blitz' | 'rapid' | 'classical';
export type ProfileFilterMode = 'overall_non_bullet' | GameModeBucket;

export function normalizeGameModeBucket(speed?: string): GameModeBucket {
  if (speed === 'ultraBullet' || speed === 'bullet') return 'bullet';
  if (speed === 'blitz') return 'blitz';
  if (speed === 'classical' || speed === 'correspondence') return 'classical';
  return 'rapid';
}

export const GAMEMODE_LABEL: Record<ProfileFilterMode, string> = {
  overall_non_bullet: 'Overall (Non-Bullet)',
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
};

export type SkillKey =
  | 'opening_development'
  | 'piece_safety'
  | 'tactical_vision'
  | 'middlegame_play'
  | 'endgame_technique'
  | 'time_management';

export interface SkillMeta {
  key: SkillKey;
  label: string;
  praiseInGame: string;
  focusTip: string;
  bulletFocusTip: string;
}

export const SKILL_META: Record<SkillKey, SkillMeta> = {
  opening_development: {
    key: 'opening_development',
    label: 'Opening Development & Center Control',
    praiseInGame: 'developed your pieces early and fought for control of the center',
    focusTip:
      'Focus on developing your knights and bishops early, fighting for the center (e4/d4/e5/d5), and castling quickly.',
    bulletFocusTip:
      'In Bullet, stick to 1–2 fast, automatic opening setups so you develop quickly without burning clock.',
  },
  piece_safety: {
    key: 'piece_safety',
    label: 'Piece Safety & Blunder Prevention',
    praiseInGame: 'kept your pieces protected and avoided hanging material',
    focusTip:
      'Before moving, do a quick 2-second check: is the square safe, and did I leave another piece undefended?',
    bulletFocusTip:
      'In Bullet, keep your pieces defended in compact structures so you drop fewer pieces during scrambles.',
  },
  tactical_vision: {
    key: 'tactical_vision',
    label: 'Tactical Awareness',
    praiseInGame: 'spotted tactical opportunities and punished mistakes sharply',
    focusTip:
      'Look for checks, captures, and undefended enemy pieces (free captures, forks, and pins) every turn.',
    bulletFocusTip:
      'In Bullet, scan immediately for 1-move checks, forks, and hanging pieces — speed beats deep calculation.',
  },
  middlegame_play: {
    key: 'middlegame_play',
    label: 'Middlegame Strategy',
    praiseInGame: 'coordinated your pieces smoothly through the middlegame',
    focusTip:
      'In the middlegame, ask which of your pieces is least active and find a better square or open file for it.',
    bulletFocusTip:
      'In Bullet middlegames, create simple threats that force your opponent to think and burn their clock.',
  },
  endgame_technique: {
    key: 'endgame_technique',
    label: 'Endgame Technique',
    praiseInGame: 'handled the endgame cleanly and activated your king',
    focusTip: 'In endgames, bring your king toward the center and push passed pawns with piece support.',
    bulletFocusTip:
      'In Bullet endgames, pre-move safe king moves and push passed pawns fast to keep flag pressure on.',
  },
  time_management: {
    key: 'time_management',
    label: 'Clock & Time Management',
    praiseInGame: 'managed your clock smoothly without rushing blunders or overthinking',
    focusTip:
      'Avoid spending 30+ seconds on routine moves, and slow down slightly when you still have plenty of clock.',
    bulletFocusTip:
      'In Bullet, never spend more than 5–7 seconds on a single move — keep the clock ahead!',
  },
};

export const ALL_SKILL_KEYS: SkillKey[] = [
  'opening_development',
  'piece_safety',
  'tactical_vision',
  'middlegame_play',
  'endgame_technique',
  'time_management',
];

export interface GameSkillSnapshot {
  gameId: string;
  playedAt: number;
  color: Color;
  speed?: string;
  modeBucket: GameModeBucket;
  openingName?: string;
  accuracy: number;
  result: 'win' | 'loss' | 'draw';
  scores: Record<SkillKey, number>;
  /** Enriched Diamond+ Insights fields (optional for backward compatibility with older cached snapshots) */
  status?: GameStatus;
  openingAcc?: number;
  middlegameAcc?: number;
  endgameAcc?: number;
  counts?: Partial<Record<MoveClassification, number>>;
  rushedErrors?: number;
  overthoughtMoves?: number;
  playerRating?: number;
}

export interface SkillTrend {
  key: SkillKey;
  avg: number;
  recentAvg: number;
  delta: number;
  status: 'strength' | 'weakness' | 'improving' | 'neutral';
}

export interface ModeSkillSummary {
  mode: ProfileFilterMode;
  gamesAnalyzed: number;
  skills: Record<SkillKey, SkillTrend>;
  strengths: SkillKey[];
  weaknesses: SkillKey[];
  improvingAreas: SkillKey[];
}

export interface PlayerProfile {
  username: string;
  displayName: string;
  updatedAt: number;
  gamesAnalyzed: number; // total across all modes
  snapshots: GameSkillSnapshot[];
  /** Overall non-bullet profile (Blitz + Rapid + Classical; Bullet is excluded so bullet blunders never skew it!) */
  skills: Record<SkillKey, SkillTrend>;
  strengths: SkillKey[];
  weaknesses: SkillKey[];
  improvingAreas: SkillKey[];
  /** Per-gamemode isolated profiles */
  byMode: Record<ProfileFilterMode, ModeSkillSummary>;
}

function clamp100(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function scoreOpeningDevelopment(
  sideMoves: MoveReview[],
  color: Color,
  openingPhaseAcc?: number
): number {
  const early = sideMoves.filter((m) => m.moveNumber <= 12);
  if (early.length === 0) return openingPhaseAcc ?? 70;

  let castled = false;
  let centerMoves = 0;
  const developedSquares = new Set<string>();
  const backRank = color === 'w' ? '1' : '8';
  const centerTargets = new Set(['d4', 'e4', 'd5', 'e5', 'c4', 'f4', 'c5', 'f5']);

  for (const m of early) {
    if (m.san === 'O-O' || m.san === 'O-O-O') castled = true;
    const dest = m.uci.slice(2, 4);
    const orig = m.uci.slice(0, 2);
    if (centerTargets.has(dest)) centerMoves++;
    if (
      orig[1] === backRank &&
      (orig[0] === 'b' || orig[0] === 'c' || orig[0] === 'f' || orig[0] === 'g')
    ) {
      developedSquares.add(orig);
    }
  }

  const devPts = Math.min(40, developedSquares.size * 10);
  const castlePts = castled ? 20 : 6;
  const centerPts = Math.min(20, centerMoves * 7);
  const accPts = ((openingPhaseAcc ?? 70) / 100) * 20;
  return clamp100(devPts + castlePts + centerPts + accPts);
}

export function computeGameSkillSnapshot(
  report: GameReviewReport,
  username: string
): GameSkillSnapshot | null {
  const target = username.trim().toLowerCase();
  let color: Color | null = null;
  if (report.white.name.trim().toLowerCase() === target) color = 'w';
  else if (report.black.name.trim().toLowerCase() === target) color = 'b';
  if (!color) return null;

  const sideMoves = report.moves.filter((m) => m.color === color);
  const summary = color === 'w' ? report.summaryWhite : report.summaryBlack;
  const modeBucket = normalizeGameModeBucket(report.speed);

  const result: 'win' | 'loss' | 'draw' =
    !report.winner
      ? 'draw'
      : (report.winner === 'white' && color === 'w') ||
        (report.winner === 'black' && color === 'b')
      ? 'win'
      : 'loss';

  const phaseAcc = (p: 'opening' | 'middlegame' | 'endgame') =>
    summary.phases.find((x) => x.phase === p)?.accuracy;

  const totalMoves = Math.max(1, sideMoves.length);
  const hangingCount = sideMoves.filter((m) =>
    m.motifs.some((mo) => mo.motif === 'hanging_piece')
  ).length;
  const blunderCount = summary.counts.blunder;
  const missCount = summary.counts.miss;
  const tacticalFinds =
    summary.counts.brilliant +
    summary.counts.great +
    sideMoves.filter((m) =>
      m.motifs.some((mo) => mo.motif === 'fork' || mo.motif === 'pin' || mo.motif === 'skewer')
    ).length;

  const strategicMotifCount = sideMoves.filter((m) =>
    m.motifs.some(
      (mo) =>
        mo.motif === 'outpost_knight' ||
        mo.motif === 'open_file_seized' ||
        mo.motif === 'rook_on_seventh' ||
        mo.motif === 'doubled_rooks_battery' ||
        mo.motif === 'queen_bishop_battery' ||
        mo.motif === 'pawn_break' ||
        mo.motif === 'space_gain' ||
        mo.motif === 'bishop_pair_won' ||
        mo.motif === 'simplification_trade' ||
        mo.motif === 'blockade_passed_pawn' ||
        mo.motif === 'doubled_pawns_forced' ||
        mo.motif === 'isolated_pawn_forced' ||
        mo.motif === 'defensive_pawn_wall'
    )
  ).length;
  const endgameMotifCount = sideMoves.filter((m) =>
    m.motifs.some(
      (mo) =>
        mo.motif === 'passed_pawn_created' ||
        mo.motif === 'connected_passed_pawns' ||
        mo.motif === 'endgame_king_activation' ||
        mo.motif === 'king_opposition'
    )
  ).length;

  // Bullet uses softer blunder penalties internally since everyone blunders more under 1-minute clocks
  const blunderPenalty = modeBucket === 'bullet' ? 9 : 15;
  const hangingPenalty = modeBucket === 'bullet' ? 14 : 22;

  const opening_development = scoreOpeningDevelopment(sideMoves, color, phaseAcc('opening'));
  const piece_safety = clamp100(100 - hangingCount * hangingPenalty - blunderCount * blunderPenalty);
  const tactical_vision = clamp100(
    75 + tacticalFinds * 8 - missCount * 16 - (summary.counts.mistake / totalMoves) * 45
  );
  const middlegame_play = clamp100(
    (phaseAcc('middlegame') ?? summary.accuracy) + Math.min(10, strategicMotifCount * 2)
  );
  const endgame_technique = clamp100(
    (phaseAcc('endgame') ?? summary.accuracy) + Math.min(9, endgameMotifCount * 3)
  );
  const time_management = clamp100(
    90 - summary.overthoughtMoves * 10 - summary.rushedErrors * 16
  );

  return {
    gameId: report.gameId,
    playedAt: report.createdAt || report.reviewedAt,
    color,
    speed: report.speed,
    modeBucket,
    openingName: report.opening?.name,
    accuracy: summary.accuracy,
    result,
    scores: {
      opening_development,
      piece_safety,
      tactical_vision,
      middlegame_play,
      endgame_technique,
      time_management,
    },
    status: report.status,
    openingAcc: phaseAcc('opening'),
    middlegameAcc: phaseAcc('middlegame'),
    endgameAcc: phaseAcc('endgame'),
    counts: summary.counts,
    rushedErrors: summary.rushedErrors,
    overthoughtMoves: summary.overthoughtMoves,
    playerRating: color === 'w' ? report.white.rating : report.black.rating,
  };
}

function summarizeSnapshotsForMode(
  mode: ProfileFilterMode,
  snapshots: GameSkillSnapshot[]
): ModeSkillSummary {
  const skills = {} as Record<SkillKey, SkillTrend>;
  const strengths: SkillKey[] = [];
  const weaknesses: SkillKey[] = [];
  const improvingAreas: SkillKey[] = [];

  if (snapshots.length === 0) {
    for (const key of ALL_SKILL_KEYS) {
      skills[key] = { key, avg: 0, recentAvg: 0, delta: 0, status: 'neutral' };
    }
    return { mode, gamesAnalyzed: 0, skills, strengths, weaknesses, improvingAreas };
  }

  for (const key of ALL_SKILL_KEYS) {
    const vals = snapshots.map((s) => s.scores[key]);
    const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    const recentSlice = vals.slice(-3);
    const recentAvg = Math.round(recentSlice.reduce((a, b) => a + b, 0) / recentSlice.length);
    const olderSlice =
      vals.length > 3 ? vals.slice(0, -3) : vals.slice(0, Math.max(1, vals.length - 1));
    const olderAvg = Math.round(olderSlice.reduce((a, b) => a + b, 0) / olderSlice.length);
    const delta = vals.length >= 2 ? recentAvg - olderAvg : 0;

    let status: SkillTrend['status'] = 'neutral';
    if (vals.length >= 2 && olderAvg < 74 && delta >= 8) {
      status = 'improving';
      improvingAreas.push(key);
    } else if (recentAvg >= 80) {
      status = 'strength';
      strengths.push(key);
    } else if (recentAvg < 68) {
      status = 'weakness';
      weaknesses.push(key);
    }

    skills[key] = { key, avg, recentAvg, delta, status };
  }

  if (strengths.length === 0) {
    const best = [...ALL_SKILL_KEYS].sort((a, b) => skills[b].recentAvg - skills[a].recentAvg)[0];
    strengths.push(best);
  }
  if (weaknesses.length === 0) {
    const lowest = [...ALL_SKILL_KEYS].sort((a, b) => skills[a].recentAvg - skills[b].recentAvg)[0];
    if (skills[lowest].recentAvg < 85) weaknesses.push(lowest);
  }

  return {
    mode,
    gamesAnalyzed: snapshots.length,
    skills,
    strengths,
    weaknesses,
    improvingAreas,
  };
}

/**
 * Recomputes a user's persistent PlayerProfile with Bullet strictly isolated from
 * Blitz/Rapid/Classical so bullet blunders NEVER skew long-term chess strengths & weaknesses.
 */
export function updatePlayerProfile(
  existing: PlayerProfile | null,
  displayName: string,
  snapshot: GameSkillSnapshot
): PlayerProfile {
  const username = displayName.trim().toLowerCase();
  const prevSnapshots = (existing?.snapshots ?? []).map((s) => ({
    ...s,
    modeBucket: s.modeBucket ?? normalizeGameModeBucket(s.speed),
  }));
  const filtered = prevSnapshots.filter((s) => s.gameId !== snapshot.gameId);
  const snapshots = [...filtered, snapshot].sort((a, b) => a.playedAt - b.playedAt);

  const nonBullet = snapshots.filter((s) => s.modeBucket !== 'bullet');
  const byMode: Record<ProfileFilterMode, ModeSkillSummary> = {
    overall_non_bullet: summarizeSnapshotsForMode('overall_non_bullet', nonBullet),
    bullet: summarizeSnapshotsForMode(
      'bullet',
      snapshots.filter((s) => s.modeBucket === 'bullet')
    ),
    blitz: summarizeSnapshotsForMode(
      'blitz',
      snapshots.filter((s) => s.modeBucket === 'blitz')
    ),
    rapid: summarizeSnapshotsForMode(
      'rapid',
      snapshots.filter((s) => s.modeBucket === 'rapid')
    ),
    classical: summarizeSnapshotsForMode(
      'classical',
      snapshots.filter((s) => s.modeBucket === 'classical')
    ),
  };

  // Top-level skills default to non-bullet overall (or bullet only if user has ONLY played bullet)
  const primary =
    byMode.overall_non_bullet.gamesAnalyzed > 0 ? byMode.overall_non_bullet : byMode.bullet;

  return {
    username,
    displayName: displayName.trim(),
    updatedAt: Date.now(),
    gamesAnalyzed: snapshots.length,
    snapshots,
    skills: primary.skills,
    strengths: primary.strengths,
    weaknesses: primary.weaknesses,
    improvingAreas: primary.improvingAreas,
    byMode,
  };
}

export interface PersonalizedWrapUp {
  headline: string;
  message: string;
  modeLabel: string;
  improvedSkill?: SkillKey;
  strengthSkill?: SkillKey;
  nextFocusSkill?: SkillKey;
}

/**
 * Generates a gamemode-aware End-of-Game Coach Wrap-Up.
 * Compares Bullet games ONLY against your Bullet history, and Blitz/Rapid/Classical
 * against their matching gamemode (or non-bullet overall) — never mixing Bullet into Rapid/Blitz!
 */
export function generatePersonalizedWrapUp(
  report: GameReviewReport,
  profile: PlayerProfile | null,
  username?: string
): PersonalizedWrapUp {
  const effectiveUser = username?.trim() || report.white.name;
  const modeBucket = normalizeGameModeBucket(report.speed);
  const modeLabel = GAMEMODE_LABEL[modeBucket];
  const currentSnap = computeGameSkillSnapshot(report, effectiveUser);

  if (!currentSnap) {
    return {
      headline: `${modeLabel} Review Complete!`,
      modeLabel,
      message:
        'Enter your Lichess username in the Profile tab so I can track your personal strengths, weaknesses, and improvement per gamemode!',
    };
  }

  // Pick the right historical baseline: Bullet stays strictly in Bullet; other modes use their own mode or non-bullet overall
  const modeSummary =
    profile?.byMode?.[modeBucket]?.gamesAnalyzed && profile.byMode[modeBucket].gamesAnalyzed >= 2
      ? profile.byMode[modeBucket]
      : modeBucket !== 'bullet' && (profile?.byMode?.overall_non_bullet?.gamesAnalyzed ?? 0) >= 2
      ? profile!.byMode.overall_non_bullet
      : null;

  const sentences: string[] = [];
  let improvedSkill: SkillKey | undefined;
  let strengthSkill: SkillKey | undefined;
  let nextFocusSkill: SkillKey | undefined;

  if (modeSummary) {
    const historicalWeaknesses = ALL_SKILL_KEYS.filter(
      (k) =>
        modeSummary.skills[k].avg < 74 &&
        currentSnap.scores[k] >= modeSummary.skills[k].avg + 8 &&
        currentSnap.scores[k] >= 75
    ).sort(
      (a, b) =>
        currentSnap.scores[b] -
        modeSummary.skills[b].avg -
        (currentSnap.scores[a] - modeSummary.skills[a].avg)
    );

    if (historicalWeaknesses.length > 0) {
      improvedSkill = historicalWeaknesses[0];
      const meta = SKILL_META[improvedSkill];
      sentences.push(
        `In this ${modeLabel} game, it's nice to see that you ${meta.praiseInGame} — this has been a weakness of yours in ${GAMEMODE_LABEL[modeSummary.mode]}, and you're clearly improving in it!`
      );
    }

    const topStrength = modeSummary.strengths.find((k) => k !== improvedSkill);
    if (topStrength) {
      strengthSkill = topStrength;
      sentences.push(
        `Your ${SKILL_META[topStrength].label.toLowerCase()} continues to be a real ${modeLabel} strength (${modeSummary.skills[topStrength].recentAvg}/100).`
      );
    }

    const topWeakness = [...ALL_SKILL_KEYS]
      .filter((k) => k !== improvedSkill)
      .sort((a, b) => modeSummary.skills[a].recentAvg - modeSummary.skills[b].recentAvg)[0];
    if (topWeakness && modeSummary.skills[topWeakness].recentAvg < 80) {
      nextFocusSkill = topWeakness;
      const tip =
        modeBucket === 'bullet'
          ? SKILL_META[topWeakness].bulletFocusTip
          : SKILL_META[topWeakness].focusTip;
      sentences.push(`Next ${modeLabel} game focus: ${tip}`);
    }
  } else {
    const bestKey = [...ALL_SKILL_KEYS].sort(
      (a, b) => currentSnap.scores[b] - currentSnap.scores[a]
    )[0];
    const worstKey = [...ALL_SKILL_KEYS].sort(
      (a, b) => currentSnap.scores[a] - currentSnap.scores[b]
    )[0];
    strengthSkill = bestKey;
    nextFocusSkill = worstKey;
    const tip =
      modeBucket === 'bullet'
        ? SKILL_META[worstKey].bulletFocusTip
        : SKILL_META[worstKey].focusTip;
    sentences.push(
      `Nice ${modeLabel} game — you ${SKILL_META[bestKey].praiseInGame} (${currentSnap.scores[bestKey]}/100).`
    );
    sentences.push(`Focus for your next ${modeLabel} game: ${tip}`);
    if (modeBucket === 'bullet') {
      sentences.push(
        `(Your Bullet stats are tracked separately so fast bullet scrambles never skew your Blitz/Rapid/Classical profile.)`
      );
    }
  }

  return {
    headline: improvedSkill
      ? `${modeLabel} Improvement: ${SKILL_META[improvedSkill].label}!`
      : `${modeLabel} Coach Wrap-Up for ${effectiveUser}`,
    message: sentences.join(' '),
    modeLabel,
    improvedSkill,
    strengthSkill,
    nextFocusSkill,
  };
}

/**
 * Returns the player's historical ModeSkillSummary for the given game's time control,
 * excluding `excludeGameId` so the current game is compared fairly against prior games.
 * Strictly isolates Bullet from Blitz/Rapid/Classical.
 */
export function getHistoricalBaselineForGame(
  profile: PlayerProfile | null | undefined,
  excludeGameId: string,
  speed?: string
): ModeSkillSummary | null {
  if (!profile || !profile.snapshots || profile.snapshots.length === 0) return null;
  const modeBucket = normalizeGameModeBucket(speed);
  const prior = profile.snapshots
    .filter((s) => s.gameId !== excludeGameId)
    .map((s) => ({
      ...s,
      modeBucket: s.modeBucket ?? normalizeGameModeBucket(s.speed),
    }));

  const sameMode = prior.filter((s) => s.modeBucket === modeBucket);
  if (sameMode.length >= 2) {
    return summarizeSnapshotsForMode(modeBucket, sameMode);
  }
  if (modeBucket !== 'bullet') {
    const nonBullet = prior.filter((s) => s.modeBucket !== 'bullet');
    if (nonBullet.length >= 2) {
      return summarizeSnapshotsForMode('overall_non_bullet', nonBullet);
    }
  }
  return null;
}

/**
 * Builds a concise Coach scouting report for the Profile tab summarizing
 * what the player is consistently good at, where they're improving, and what to focus on.
 */
export function generateProfileScoutingReport(
  profile: PlayerProfile | null | undefined,
  mode: ProfileFilterMode
): string | null {
  const summary = profile?.byMode?.[mode];
  if (!summary || summary.gamesAnalyzed === 0) return null;

  const modeLabel = GAMEMODE_LABEL[mode];
  const parts: string[] = [];

  if (summary.strengths.length > 0) {
    const topStr = summary.strengths
      .slice(0, 2)
      .map((k) => `${SKILL_META[k].label.toLowerCase()} (${summary.skills[k].recentAvg}/100)`)
      .join(' and ');
    parts.push(`Your strongest areas in ${modeLabel} are ${topStr}.`);
  }

  if (summary.improvingAreas.length > 0) {
    const imp = summary.improvingAreas[0];
    parts.push(
      `You are trending up in ${SKILL_META[imp].label.toLowerCase()} (+${summary.skills[imp].delta} recently).`
    );
  }

  if (summary.weaknesses.length > 0) {
    const weak = summary.weaknesses[0];
    const tip = mode === 'bullet' ? SKILL_META[weak].bulletFocusTip : SKILL_META[weak].focusTip;
    parts.push(`Main focus right now: ${SKILL_META[weak].label} (${summary.skills[weak].recentAvg}/100) — ${tip}`);
  }

  return parts.join(' ');
}
