import { Chess } from 'chess.js';
import type {
  Color,
  EngineLine,
  GameReviewReport,
  MoveClassification,
} from './types.js';
import {
  ALL_SKILL_KEYS,
  SKILL_META,
  analyzePlayerHabits,
  type PlayerProfile,
  type ProfileFilterMode,
  type SkillKey,
} from './playerProfile.js';

// ============================================================================
// 1. Personality Bots (for Play vs. Coach)
// ============================================================================

export type BotPlayStyle = 'balanced' | 'aggressive' | 'solid' | 'tactical' | 'endgame' | 'chaotic';

export interface CoachBotPersonality {
  id: string;
  name: string;
  elo: number;
  tagline: string;
  style: BotPlayStyle;
  accentColor: string;
  depth: number;
  mistakeChance: number;
  /** Short lines shown on start, good user moves, and user blunders */
  greetings: string;
  onUserGoodMove: string;
  onUserBlunder: string;
}

export const COACH_BOT_PERSONALITIES: readonly CoachBotPersonality[] = [
  {
    id: 'benny-700',
    name: 'Benny the Beginner',
    elo: 700,
    tagline: 'Leaves pieces loose — great for practicing piece safety.',
    style: 'chaotic',
    accentColor: '#7fa650',
    depth: 8,
    mistakeChance: 0.55,
    greetings: "Hey! I'm still learning where my knights go. Don't go too easy on me!",
    onUserGoodMove: 'Whoa, nice move! I definitely did not see that coming.',
    onUserBlunder: 'Ooh, I think you left something undefended — let me grab it!',
  },
  {
    id: 'clara-950',
    name: 'Clara Casual',
    elo: 950,
    tagline: 'Plays natural developing moves with occasional tactical oversights.',
    style: 'balanced',
    accentColor: '#629924',
    depth: 9,
    mistakeChance: 0.4,
    greetings: "Let's play a friendly game! Focus on developing your pieces and castling early.",
    onUserGoodMove: 'Clean, principled chess! Keep controlling the center.',
    onUserBlunder: 'Careful — scan for checks and captures before letting go of the piece.',
  },
  {
    id: 'greg-1150',
    name: 'Gambit Greg',
    elo: 1150,
    tagline: 'Loves sharp attacks, checks, and sacrifices — even sketchy ones.',
    style: 'aggressive',
    accentColor: '#e58f2a',
    depth: 10,
    mistakeChance: 0.28,
    greetings: 'Defense is boring! Watch your king — I am throwing everything forward.',
    onUserGoodMove: 'Hey, stop neutralizing my attack! Solid defense.',
    onUserBlunder: 'Aha! Now my pieces are swarming your king!',
  },
  {
    id: 'sofia-1300',
    name: 'Solid Sofia',
    elo: 1300,
    tagline: 'Calm, positional player who avoids weaknesses and waits for mistakes.',
    style: 'solid',
    accentColor: '#3692e7',
    depth: 11,
    mistakeChance: 0.2,
    greetings: 'No rush. I will keep everything defended and wait for a tiny slip.',
    onUserGoodMove: 'Very patient and accurate. Respect.',
    onUserBlunder: 'That creates a weakness I can target for the rest of the game.',
  },
  {
    id: 'tara-1500',
    name: 'Tactical Tara',
    elo: 1500,
    tagline: 'Hunts forks, pins, and skewers — punishes loose pieces instantly.',
    style: 'tactical',
    accentColor: '#1baca6',
    depth: 11,
    mistakeChance: 0.14,
    greetings: 'Keep your pieces protected! If there is a fork on the board, I will find it.',
    onUserGoodMove: 'Sharp! You spotted the tactical detail right away.',
    onUserBlunder: 'Tactic alert! There was a hidden fork or pin in that position.',
  },
  {
    id: 'eli-1700',
    name: 'Endgame Eli',
    elo: 1700,
    tagline: 'Happy to trade queens early and squeeze you in technical endgames.',
    style: 'endgame',
    accentColor: '#8b6fd6',
    depth: 12,
    mistakeChance: 0.09,
    greetings: 'Every pawn matters. Survive the middlegame and meet me in the endgame!',
    onUserGoodMove: 'Good technique — active king and clean pawn structure.',
    onUserBlunder: 'That endgame slip gives me a passed pawn.',
  },
  {
    id: 'carlos-1950',
    name: 'Club Carlos',
    elo: 1950,
    tagline: 'Strong tournament player with well-rounded calculation and pressure.',
    style: 'balanced',
    accentColor: '#d4822a',
    depth: 13,
    mistakeChance: 0.04,
    greetings: 'Tournament focus. Show me your best preparation and calculation.',
    onUserGoodMove: 'Strong move — that keeps the initiative.',
    onUserBlunder: 'At club level, small tactical slips decide the game.',
  },
  {
    id: 'vera-2250',
    name: 'Master Vera',
    elo: 2250,
    tagline: 'Near-optimal Stockfish play for serious sparring and conversion tests.',
    style: 'tactical',
    accentColor: '#ca3431',
    depth: 14,
    mistakeChance: 0,
    greetings: 'Full focus. I will test every single inaccuracy without mercy.',
    onUserGoodMove: 'Accurate. You are holding your own against master-level play.',
    onUserBlunder: 'Concrete refutation found. Check the best line afterward!',
  },
];

/**
 * Picks a move from Stockfish MultiPV lines using the bot's Elo mistake rate
 * AND its personality style bias (aggressive prefers checks/captures; solid/endgame
 * prefers quiet moves or queen trades).
 */
function lineScoreCp(line: EngineLine): number {
  if (typeof line.scoreCp === 'number') return line.scoreCp;
  if (typeof line.mate === 'number' && line.mate !== 0) {
    return Math.sign(line.mate) * (10000 - Math.min(999, Math.abs(line.mate)) * 10);
  }
  return 0;
}

export function pickPersonalityBotMove(
  fen: string,
  lines: readonly EngineLine[],
  bot: CoachBotPersonality,
  rng: () => number = Math.random
): string | null {
  const candidates = lines.filter((l) => l.pv[0] && l.pv[0].length >= 4);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0].pv[0];

  const bestCp = lineScoreCp(candidates[0]);

  // If the bot decides to play an imprecise move based on its Elo preset
  if (bot.mistakeChance > 0 && rng() < bot.mistakeChance) {
    const idx = Math.min(candidates.length - 1, rng() < 0.65 ? 1 : 2);
    return candidates[idx].pv[0];
  }

  // Otherwise, among reasonable top lines (within style tolerance), apply personality bias
  const toleranceCp = bot.style === 'aggressive' || bot.style === 'chaotic' ? 75 : 40;
  let bestChoice = candidates[0].pv[0];
  let bestScore = -Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const line = candidates[i];
    const uci = line.pv[0];
    const cp = lineScoreCp(line);
    // Keep evaluations relative to the mover's perspective difference
    const cpGap = Math.abs(bestCp - cp);
    if (i > 0 && cpGap > toleranceCp) continue;

    let styleBonus = -i * 12;
    try {
      const ch = new Chess(fen);
      const m = ch.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: (uci[4] as 'q' | 'r' | 'b' | 'n' | undefined) ?? 'q',
      });
      if (m) {
        const isCapture = Boolean(m.captured);
        const isCheck = ch.inCheck();
        const isQueenTrade = m.piece === 'q' && m.captured === 'q';
        if (bot.style === 'aggressive' || bot.style === 'tactical') {
          if (isCheck) styleBonus += 24;
          if (isCapture) styleBonus += 18;
        } else if (bot.style === 'solid') {
          if (!isCapture && !isCheck) styleBonus += 16;
          if (m.san === 'O-O' || m.san === 'O-O-O') styleBonus += 25;
        } else if (bot.style === 'endgame') {
          if (isQueenTrade) styleBonus += 30;
          if (isCapture) styleBonus += 10;
        }
      }
    } catch {
      // ignore invalid move inspection
    }

    const total = -cpGap * 0.5 + styleBonus;
    if (total > bestScore) {
      bestScore = total;
      bestChoice = uci;
    }
  }

  return bestChoice;
}

// ============================================================================
// 2. Structured Drills (Endgames, Checkmates & Conversions)
// ============================================================================

export type DrillCategory =
  | 'checkmates'
  | 'pawn-endgames'
  | 'rook-endgames'
  | 'conversions'
  | 'stalemate-saves';

export interface ChessDrill {
  id: string;
  title: string;
  category: DrillCategory;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  goal: 'win' | 'draw';
  userColor: Color;
  fen: string;
  description: string;
  coachTip: string;
  botElo: number;
}

export const DRILL_CATEGORY_LABELS: Record<DrillCategory, string> = {
  checkmates: 'Essential Checkmates',
  'pawn-endgames': 'Pawn Endgames',
  'rook-endgames': 'Rook Endgames',
  conversions: 'Winning Conversions & Defense',
  'stalemate-saves': 'Forced Stalemate Saves',
};

export const STRUCTURED_DRILLS: readonly ChessDrill[] = [
  {
    id: 'mate-queen-king',
    title: 'King & Queen Checkmate',
    category: 'checkmates',
    difficulty: 'Beginner',
    goal: 'win',
    userColor: 'w',
    fen: '8/8/8/4k3/8/8/3Q4/4K3 w - - 0 1',
    description: 'Box the enemy king to the edge of the board and deliver mate without stalemating.',
    coachTip: 'Use your Queen a knight-jump away to shrink the box, then bring your King in for the final mate.',
    botElo: 1400,
  },
  {
    id: 'mate-rook-king',
    title: 'King & Rook Checkmate',
    category: 'checkmates',
    difficulty: 'Beginner',
    goal: 'win',
    userColor: 'w',
    fen: '8/8/8/3k4/8/8/8/R3K3 w - - 0 1',
    description: 'Cut off the enemy king with your rook and use opposition to force checkmate on the edge.',
    coachTip: 'Cut the king off along a rank or file, then bring your own king directly opposite it before giving check.',
    botElo: 1400,
  },
  {
    id: 'mate-ladder',
    title: 'Two Rooks Ladder Mate',
    category: 'checkmates',
    difficulty: 'Beginner',
    goal: 'win',
    userColor: 'w',
    fen: '8/8/8/4k3/8/8/1R6/R3K3 w - - 0 1',
    description: 'Walk the enemy king smoothly to the back rank using alternating rook checks.',
    coachTip: 'Keep your rooks on adjacent ranks/files and alternate checks. Slide a rook far away if the king attacks it.',
    botElo: 1300,
  },
  {
    id: 'mate-two-bishops',
    title: 'Two Bishops Checkmate',
    category: 'checkmates',
    difficulty: 'Intermediate',
    goal: 'win',
    userColor: 'w',
    fen: '8/8/8/3k4/8/8/2BB4/4K3 w - - 0 1',
    description: 'Coordinate both bishops side-by-side to herd the king into a corner and deliver mate.',
    coachTip: 'Place your bishops on adjacent diagonals to build a wall, advance your king, and drive the enemy king to a corner.',
    botElo: 1600,
  },
  {
    id: 'pawn-opposition-win',
    title: 'Key Squares & Opposition',
    category: 'pawn-endgames',
    difficulty: 'Beginner',
    goal: 'win',
    userColor: 'w',
    fen: '4k3/8/8/4P3/4K3/8/8/8 w - - 0 1',
    description: 'Lead with your King — not your pawn — to seize the key squares and promote.',
    coachTip: 'Keep your king IN FRONT of your pawn! Take the opposition and outflank the Black king.',
    botElo: 1600,
  },
  {
    id: 'pawn-outside-passer',
    title: 'Outside Passed Pawn Decoy',
    category: 'pawn-endgames',
    difficulty: 'Intermediate',
    goal: 'win',
    userColor: 'w',
    fen: '8/5pp1/4k3/8/P3K3/8/5PP1/8 w - - 0 1',
    description: 'Use your distant a-pawn as a decoy to pull Black’s king away and gobble the kingside pawns.',
    coachTip: 'Push your outside passed pawn to force Black’s king to chase it, then march your king into the kingside.',
    botElo: 1700,
  },
  {
    id: 'pawn-breakthrough',
    title: '3-vs-3 Pawn Breakthrough',
    category: 'pawn-endgames',
    difficulty: 'Intermediate',
    goal: 'win',
    userColor: 'w',
    fen: '8/ppp5/8/PPP5/8/6k1/8/6K1 w - - 0 1',
    description: 'Sacrifice pawns tactically to create an unstoppable passed pawn.',
    coachTip: 'Look for b6! After axb6 (or cxb6), sacrifice a second pawn to let one pawn race to promotion.',
    botElo: 1700,
  },
  {
    id: 'rook-lucena',
    title: 'The Lucena Position (Build a Bridge)',
    category: 'rook-endgames',
    difficulty: 'Advanced',
    goal: 'win',
    userColor: 'w',
    fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1',
    description: 'The most important winning rook endgame in chess: shelter your king from vertical checks.',
    coachTip: 'First push the Black king away with Rc4/Rd1, then lift your rook to the 4th rank to "build a bridge" blocking checks.',
    botElo: 1900,
  },
  {
    id: 'rook-philidor-draw',
    title: 'Philidor Defense (Hold the Draw)',
    category: 'rook-endgames',
    difficulty: 'Intermediate',
    goal: 'draw',
    userColor: 'b',
    fen: '4k3/8/3r4/4P3/4K3/8/8/R7 b - - 0 1',
    description: 'Keep your rook on the 6th rank to stop the enemy king, then switch to back-rank checks once the pawn advances.',
    coachTip: 'Keep your rook passive on the 6th rank until White pushes e6 — then immediately drop to the 1st rank to check from behind!',
    botElo: 1800,
  },
  {
    id: 'conv-up-a-piece',
    title: 'Convert an Extra Knight Cleanly',
    category: 'conversions',
    difficulty: 'Beginner',
    goal: 'win',
    userColor: 'w',
    fen: 'r2q1rk1/ppp2ppp/5n2/3p4/3P4/2NBPN2/PPP2PPP/R2Q1RK1 w - - 0 10',
    description: 'You are up a full knight in a clean middlegame. Trade pieces, keep your king safe, and convert.',
    coachTip: 'When ahead in material, trade pieces (not pawns), keep your king safe, and avoid giving counterplay.',
    botElo: 1500,
  },
  {
    id: 'conv-extra-rook',
    title: 'Convert an Extra Rook vs. Counterplay',
    category: 'conversions',
    difficulty: 'Beginner',
    goal: 'win',
    userColor: 'w',
    fen: '4r1k1/ppp2ppp/8/3p4/3P4/4P3/PPP2PPP/R3R1K1 w - - 0 20',
    description: 'You are up a full rook. Activate both rooks, trade off Black’s only rook, and win effortlessly.',
    coachTip: 'Challenge the open e-file and force a rook trade — once Black has no rook left, your win is trivial.',
    botElo: 1500,
  },
  {
    id: 'conv-queen-vs-rook',
    title: 'Win Queen vs. Rook',
    category: 'conversions',
    difficulty: 'Advanced',
    goal: 'win',
    userColor: 'w',
    fen: '4k3/4r3/8/8/4Q3/8/8/4K3 w - - 0 1',
    description: 'Drive the enemy king to the edge and separate the rook from its king with forks and zugzwang.',
    coachTip: 'Advance your king together with your queen. Look for double attacks that check the king and hit the rook.',
    botElo: 1850,
  },
  {
    id: 'stalemate-desperado-queen',
    title: 'Desperado Queen Sacrifice Stalemate',
    category: 'stalemate-saves',
    difficulty: 'Intermediate',
    goal: 'draw',
    userColor: 'w',
    fen: '5r1k/7p/6p1/8/2Q5/7p/3q1p1P/7K w - - 0 1',
    description: 'You are down a full Rook and three pawns with mate looming — find the rare forced stalemate sacrifice!',
    coachTip: 'Your King on h1 and h2-pawn have zero legal moves! Sacrifice your Queen with Qg8+ — both Rxg8 and Kxg8 are immediate stalemate.',
    botElo: 1800,
  },
  {
    id: 'stalemate-crazy-rook',
    title: 'The Crazy Rook Forced Stalemate',
    category: 'stalemate-saves',
    difficulty: 'Intermediate',
    goal: 'draw',
    userColor: 'w',
    fen: '1r4k1/R5p1/8/8/8/7p/3q1p1P/7K w - - 0 1',
    description: 'Down a Queen and a Rook in a hopeless position, unleash a desperado "Crazy Rook" that Black can never capture.',
    coachTip: 'Your King is frozen on h1! Check with Rxg7+! If Black takes the rook it is instant stalemate; if they run, keep chasing the King with checks!',
    botElo: 1800,
  },
  {
    id: 'stalemate-corner-c-pawn',
    title: 'Queen vs. 7th-Rank Bishop Pawn Stalemate',
    category: 'stalemate-saves',
    difficulty: 'Advanced',
    goal: 'draw',
    userColor: 'w',
    fen: '8/1KP1q3/8/5k2/8/8/8/8 w - - 0 1',
    description: 'You are down a full Queen, but a bishop-file (c or f) pawn on the 7th rank unlocks a famous corner stalemate fortress.',
    coachTip: 'Tuck your King into the corner with Ka8! Abandon the c7 pawn — if Black captures Qxc7, your King has no legal moves and the game is a draw.',
    botElo: 1900,
  },
];

// ============================================================================
// 3. "My Mistakes" Spaced-Repetition Puzzle Bank
// ============================================================================

export interface MistakePuzzle {
  id: string; // `${gameId}:${ply}`
  gameId: string;
  ply: number;
  moveNumber: number;
  color: Color;
  fen: string; // fenBefore — position where the user blundered
  playedSan: string;
  playedUci: string;
  bestMoveUci: string;
  bestMoveSan: string;
  classification: MoveClassification;
  epLoss: number;
  coachHint: string;
  opponentName: string;
  reviewedAt: number;
}

export interface MistakeProgressEntry {
  box: number; // 0 = learning, 1..4 = spaced-repetition Leitner boxes
  attempts: number;
  solves: number;
  lastReviewedAt: number;
  nextDueAt: number;
}

export type MistakeProgressMap = Record<string, MistakeProgressEntry>;

const LEITNER_INTERVAL_DAYS = [0, 1, 3, 7, 14] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Extracts trainable blunder / miss / mistake puzzles made by `username` across
 * all locally reviewed games. Sorted by severity & recency.
 */
export function extractMistakePuzzlesFromReports(
  reports: readonly GameReviewReport[],
  username: string,
  maxPuzzles = 80
): MistakePuzzle[] {
  const userLower = username.trim().toLowerCase();
  const seen = new Set<string>();
  const puzzles: MistakePuzzle[] = [];

  for (const report of reports) {
    const isWhite = userLower && report.white.name.trim().toLowerCase() === userLower;
    const isBlack = userLower && report.black.name.trim().toLowerCase() === userLower;
    const targetColor: Color | null = isWhite ? 'w' : isBlack ? 'b' : null;
    if (!targetColor) continue;

    const opponentName = targetColor === 'w' ? report.black.name : report.white.name;

    for (const m of report.moves) {
      if (m.color !== targetColor) continue;
      if (
        m.classificationEffective !== 'blunder' &&
        m.classificationEffective !== 'miss' &&
        m.classificationEffective !== 'mistake'
      ) {
        continue;
      }
      if (!m.bestMoveUci || m.bestMoveUci.length < 4 || m.bestMoveUci === m.uci) continue;
      const id = `${report.gameId}:${m.ply}`;
      if (seen.has(id)) continue;
      seen.add(id);

      puzzles.push({
        id,
        gameId: report.gameId,
        ply: m.ply,
        moveNumber: m.moveNumber,
        color: m.color,
        fen: m.fenBefore,
        playedSan: m.san,
        playedUci: m.uci,
        bestMoveUci: m.bestMoveUci,
        bestMoveSan: m.bestMoveSan,
        classification: m.classificationEffective,
        epLoss: m.epLoss,
        coachHint: m.coachExplanation,
        opponentName,
        reviewedAt: report.reviewedAt ?? 0,
      });
    }
  }

  // Prioritize bigger blunders and more recent games
  puzzles.sort((a, b) => {
    const sevA = a.classification === 'blunder' ? 3 : a.classification === 'miss' ? 2 : 1;
    const sevB = b.classification === 'blunder' ? 3 : b.classification === 'miss' ? 2 : 1;
    if (sevB !== sevA) return sevB - sevA;
    if (b.reviewedAt !== a.reviewedAt) return b.reviewedAt - a.reviewedAt;
    return b.epLoss - a.epLoss;
  });

  return puzzles.slice(0, maxPuzzles);
}

/**
 * Updates Leitner spaced-repetition state after a user attempts a mistake puzzle.
 * - Solved: advances one box (1d → 3d → 7d → 14d).
 * - Missed: resets to box 0 (due immediately).
 */
export function applySpacedRepetitionReview(
  progress: MistakeProgressMap,
  puzzleId: string,
  solved: boolean,
  nowMs = Date.now()
): MistakeProgressMap {
  const prev = progress[puzzleId];
  const nextBox = solved ? Math.min(4, (prev?.box ?? 0) + 1) : 0;
  const intervalDays = LEITNER_INTERVAL_DAYS[nextBox] ?? 14;
  return {
    ...progress,
    [puzzleId]: {
      box: nextBox,
      attempts: (prev?.attempts ?? 0) + 1,
      solves: (prev?.solves ?? 0) + (solved ? 1 : 0),
      lastReviewedAt: nowMs,
      nextDueAt: nowMs + intervalDays * DAY_MS,
    },
  };
}

export function isPuzzleDue(entry: MistakeProgressEntry | undefined, nowMs = Date.now()): boolean {
  if (!entry) return true;
  return entry.nextDueAt <= nowMs;
}

// ============================================================================
// 4. Personal Training Plan ("What to Work On Next")
// ============================================================================

export interface TrainingPlanAction {
  id: string;
  title: string;
  reason: string;
  ctaLabel: string;
  target:
    | { kind: 'mistakes' }
    | { kind: 'drill'; drillId: string }
    | { kind: 'vision' }
    | { kind: 'coach-bot'; botId: string }
    | { kind: 'external'; url: string };
}

export interface PersonalTrainingPlan {
  focusHeadline: string;
  focusSummary: string;
  actions: TrainingPlanAction[];
}

export function buildPersonalTrainingPlan(params: {
  profile: PlayerProfile | null;
  modeFilter: ProfileFilterMode;
  dueMistakesCount: number;
  completedDrillIds: readonly string[];
}): PersonalTrainingPlan {
  const { profile, modeFilter, dueMistakesCount, completedDrillIds } = params;
  const completedSet = new Set(completedDrillIds);
  const actions: TrainingPlanAction[] = [];

  const modeSummary = profile?.byMode?.[modeFilter];
  const habits = analyzePlayerHabits(profile, modeFilter).filter((h) => h.kind === 'leak');
  let weakestSkillKey: SkillKey | null = modeSummary?.weaknesses?.[0] ?? null;
  if (!weakestSkillKey && modeSummary && modeSummary.gamesAnalyzed > 0) {
    let minAvg = Infinity;
    for (const k of ALL_SKILL_KEYS) {
      const avg = modeSummary.skills[k]?.recentAvg ?? 100;
      if (avg < minAvg) {
        minAvg = avg;
        weakestSkillKey = k;
      }
    }
  }
  const weakestSkill =
    weakestSkillKey && modeSummary
      ? {
          key: weakestSkillKey,
          label: SKILL_META[weakestSkillKey].label,
          recentAvg: modeSummary.skills[weakestSkillKey]?.recentAvg ?? 0,
        }
      : null;
  const topHabit = habits[0];

  if (dueMistakesCount > 0) {
    actions.push({
      id: 'drill-mistakes',
      title: `Review ${Math.min(5, dueMistakesCount)} of Your Recent Blunders`,
      reason: `You have ${dueMistakesCount} unmastered mistake${dueMistakesCount === 1 ? '' : 's'} queued in your personal Blunder Bank.`,
      ctaLabel: 'Open My Mistakes',
      target: { kind: 'mistakes' },
    });
  }

  let focusHeadline = 'Build Your All-Around Chess Foundation';
  let focusSummary =
    'Analyze a few recent games to unlock personalized weakness tracking, or jump straight into structured drills below.';

  if (topHabit) {
    focusHeadline = `Priority Focus: ${topHabit.title}`;
    focusSummary = `${topHabit.statLine}. ${topHabit.coachingTip}`;
  } else if (weakestSkill) {
    focusHeadline = `Priority Skill: ${weakestSkill.label} (${weakestSkill.recentAvg}/100)`;
    focusSummary = `Your ${weakestSkill.label.toLowerCase()} score is currently your biggest rating lever. Focused drills here will pay off fastest.`;
  }

  // Pick a smart next drill based on weakest skill or first incomplete drill
  const preferredDrillCategory: DrillCategory =
    weakestSkill?.key === 'endgame_technique'
      ? 'rook-endgames'
      : weakestSkill?.key === 'piece_safety' || weakestSkill?.key === 'tactical_vision'
      ? 'conversions'
      : 'pawn-endgames';

  const nextDrill =
    STRUCTURED_DRILLS.find((d) => d.category === preferredDrillCategory && !completedSet.has(d.id)) ??
    STRUCTURED_DRILLS.find((d) => !completedSet.has(d.id)) ??
    STRUCTURED_DRILLS[0];

  if (nextDrill) {
    actions.push({
      id: `drill-${nextDrill.id}`,
      title: `Drill: ${nextDrill.title}`,
      reason: nextDrill.description,
      ctaLabel: 'Start Drill',
      target: { kind: 'drill', drillId: nextDrill.id },
    });
  }

  // Recommend a personality bot matching their focus
  const recommendedBot =
    weakestSkill?.key === 'endgame_technique'
      ? COACH_BOT_PERSONALITIES.find((b) => b.id === 'eli-1700') ?? COACH_BOT_PERSONALITIES[0]
      : weakestSkill?.key === 'tactical_vision' || weakestSkill?.key === 'piece_safety'
      ? COACH_BOT_PERSONALITIES.find((b) => b.id === 'tara-1500') ?? COACH_BOT_PERSONALITIES[0]
      : COACH_BOT_PERSONALITIES.find((b) => b.id === 'sofia-1300') ?? COACH_BOT_PERSONALITIES[0];

  actions.push({
    id: `sparring-${recommendedBot.id}`,
    title: `Spar vs. ${recommendedBot.name} (${recommendedBot.elo})`,
    reason: recommendedBot.tagline,
    ctaLabel: 'Play vs. Bot',
    target: { kind: 'coach-bot', botId: recommendedBot.id },
  });

  // Add Vision Trainer warm-up
  actions.push({
    id: 'vision-warmup',
    title: '30-Second Board Vision Warm-Up',
    reason: 'Sharpen coordinate recall so you spot tactics and read variations faster.',
    ctaLabel: 'Start Vision Drill',
    target: { kind: 'vision' },
  });

  // Free Lichess Practice / Puzzles link tailored to weakest skill
  const lichessStudy =
    weakestSkill?.key === 'endgame_technique'
      ? {
          title: 'Free Lichess Practice: Basic Endgames',
          url: 'https://lichess.org/practice/pawn-endgames/key-squares/xebr8L22',
        }
      : weakestSkill?.key === 'opening_development'
      ? {
          title: 'Free Lichess Opening Explorer & Practice',
          url: 'https://lichess.org/practice',
        }
      : {
          title: 'Free Lichess Themed Puzzles: Hanging Pieces & Forks',
          url: 'https://lichess.org/training/hangingPiece',
        };

  actions.push({
    id: 'lichess-study',
    title: lichessStudy.title,
    reason: 'Supplement your local training with Lichess’s free interactive practice modules.',
    ctaLabel: 'Open on Lichess ↗',
    target: { kind: 'external', url: lichessStudy.url },
  });

  return { focusHeadline, focusSummary, actions };
}
