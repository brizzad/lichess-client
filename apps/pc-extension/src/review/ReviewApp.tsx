import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api as CgApi } from 'chessground/api';
import { Chess } from 'chess.js';
import {
  ALL_SKILL_KEYS,
  analyzeGame,
  analyzeGameStory,
  computeOpeningWinRates,
  computeSquareControlHeatmap,
  decodePosition360,
  explainMoveSequence,
  exportAnnotatedPgn,
  extractLichessGameId,
  fetchAllUserGames,
  fetchLichessGame,
  formatClockSec,
  formatTimeSpent,
  GAMEMODE_LABEL,
  generateCoachGameReviewSummary,
  generatePersonalizedWrapUp,
  generateProfileScoutingReport,
  getCapturedPieces,
  lineToWhiteWinPct,
  materialBalance,
  normalizeGameModeBucket,
  regradeReport,
  SKILL_META,
  type ExplainedLine,
  type ExplanationStyle,
  type GameReviewReport,
  type LichessGame,
  type MoveClassification,
  type MoveReview,
  type PlayerProfile,
  type PositionEval,
  type ProfileFilterMode,
  type ReviewMode,
  type ReviewSettings,
} from '@lichessreview/review-core';
import { getEngineStatus, StandaloneEvaluator, type EngineStatus } from '../engine/hybridEvaluator';
import { playMoveSound, preloadSounds, unlockSoundEngine } from './soundEngine';
import {
  getPlayerProfile,
  getReviewReport,
  listReviewedGameIds,
  listUserGames,
  recordReviewedGameInProfile,
  saveReviewReport,
  saveUserGames,
} from '../storage/reviewDb';
import {
  ClassSymbolIcon,
  GameArcIcon,
  IconAlertTriangle,
  IconBarChart,
  IconBolt,
  IconBook,
  IconCheck,
  IconClock,
  IconCompass,
  IconCopy,
  IconEye,
  IconEyeOff,
  IconFlame,
  IconGrid,
  IconKnight,
  IconLightbulb,
  IconMessage,
  IconPause,
  IconPlay,
  IconRefresh,
  IconSearch,
  IconSkipBack,
  IconSkipForward,
  IconSliders,
  IconStar,
  IconTarget,
  IconTrendingUp,
  IconTrophy,
  IconVolume,
  IconVolumeOff,
  IconX,
} from '../components/Icons';

interface ClassMeta {
  label: string;
  color: string;
  textColor?: string;
}

const CLASS_META: Record<MoveClassification, ClassMeta> = {
  brilliant: { label: 'Brilliant', color: '#1baca6' },
  great: { label: 'Great', color: '#5c8bb0' },
  best: { label: 'Best', color: '#81b64c' },
  excellent: { label: 'Excellent', color: '#96bc4b' },
  good: { label: 'Good', color: '#7fa650' },
  solid_missed_line: { label: 'Solid (Elo)', color: '#629924' },
  book: { label: 'Book', color: '#a88865' },
  forced: { label: 'Forced', color: '#7c7a76' },
  inaccuracy: { label: 'Inaccuracy', color: '#f7c631', textColor: '#111' },
  mistake: { label: 'Mistake', color: '#e58f2a', textColor: '#111' },
  miss: { label: 'Miss', color: '#e06c75' },
  blunder: { label: 'Blunder', color: '#ca3431' },
};

const TALLY_ORDER: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'solid_missed_line',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

const ELO_PRESETS = [100, 400, 800, 1200, 1600, 2000];

const CoachAvatar: React.FC = () => (
  <div className="coach-avatar" title="Game Review Coach">
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
      <path
        d="M12 3L9 7H7l1 4-2 2v3h12v-3l-2-2 1-4h-2l-3-4z"
        fill="#ececec"
      />
      <rect x="6" y="18" width="12" height="3" rx="1" fill="#629924" />
    </svg>
  </div>
);

function formatEvalBarText(move?: MoveReview): string {
  const line = move?.evalAfter.lines[0];
  if (!line) return '0.0';
  if (typeof line.mate === 'number') {
    return `${line.mate > 0 ? '+' : '-'}M${Math.abs(line.mate)}`;
  }
  const pawns = (line.scoreCp ?? 0) / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

function squareToPercent(sq: string, orientation: 'white' | 'black'): { left: number; top: number } | null {
  if (!sq || sq.length < 2) return null;
  const file = sq.charCodeAt(0) - 97; // 0..7
  const rank = parseInt(sq[1], 10) - 1; // 0..7
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return { left: col * 12.5 + 6.25, top: row * 12.5 };
}

function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '');
}

function resolveUserOrientation(
  report: Pick<GameReviewReport, 'white' | 'black'>,
  username: string
): 'white' | 'black' {
  const clean = normalizeUsername(username).toLowerCase();
  if (!clean) return 'white';
  if (report.black.name.trim().toLowerCase() === clean) return 'black';
  return 'white';
}

export const ReviewApp: React.FC = () => {
  const [gameIdInput, setGameIdInput] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('gameId') ?? '';
  });
  const [report, setReport] = useState<GameReviewReport | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'review' | 'profile'>('overview');
  const [savedUsername, setSavedUsername] = useState<string>('');
  const [usernameLoaded, setUsernameLoaded] = useState<boolean>(false);
  const [usernameDraft, setUsernameDraft] = useState<string>('');
  const [usernameError, setUsernameError] = useState<string>('');
  const [profileUser, setProfileUser] = useState<string>('');
  const [profileModeFilter, setProfileModeFilter] = useState<ProfileFilterMode>('overall_non_bullet');
  const [trainBatchCount, setTrainBatchCount] = useState<number>(10);
  const [isTraining, setIsTraining] = useState<boolean>(false);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [savedUserGames, setSavedUserGames] = useState<LichessGame[]>([]);
  const [reviewedIds, setReviewedIds] = useState<Set<string>>(new Set());
  const [syncingMsg, setSyncingMsg] = useState<string>('');
  const [loadingMsg, setLoadingMsg] = useState<string>('');
  const trainCancelRef = useRef(false);
  const [progressPct, setProgressPct] = useState<number>(0);
  const [error, setError] = useState<string>('');
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [plyIdx, setPlyIdx] = useState<number>(0);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [explainLine, setExplainLine] = useState<ExplainedLine | null>(null);
  const [explainStepIdx, setExplainStepIdx] = useState<number>(0);
  const [retryActive, setRetryActive] = useState(false);
  const [retryHintSquare, setRetryHintSquare] = useState<string | null>(null);
  const [retryFeedback, setRetryFeedback] = useState<string>('');
  const [retryResetTick, setRetryResetTick] = useState<number>(0);
  const [exploreFen, setExploreFen] = useState<string | null>(null);
  const [exploreEval, setExploreEval] = useState<PositionEval | null>(null);
  const exploreReqIdRef = useRef(0);
  const [practiceQueue, setPracticeQueue] = useState<number[]>([]);
  const [practiceIdx, setPracticeIdx] = useState<number>(0);
  const [practiceSolved, setPracticeSolved] = useState<number>(0);
  const [practiceStepDone, setPracticeStepDone] = useState<boolean>(false);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('lichessreview_sound');
      if (saved === 'false') return false;
    } catch {
      // ignore storage restrictions
    }
    return true;
  });
  const lastSoundKeyRef = useRef<string>('');
  const [hideEvalBar, setHideEvalBar] = useState(false);
  const [graphMode, setGraphMode] = useState<'eval' | 'time'>('eval');
  const [pgnCopied, setPgnCopied] = useState(false);
  const [fenCopied, setFenCopied] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [showThreatArrows, setShowThreatArrows] = useState(false);
  const [showDecode360, setShowDecode360] = useState(false);
  const [autoPlay, setAutoPlay] = useState(false);

  const boardRef = useRef<HTMLDivElement | null>(null);
  const cgRef = useRef<CgApi | null>(null);
  const evaluatorRef = useRef<StandaloneEvaluator | null>(null);

  const persistUsername = (raw: string): string | null => {
    const clean = normalizeUsername(raw);
    if (!clean) {
      setUsernameError('Please enter your Lichess username to continue.');
      return null;
    }
    setUsernameError('');
    setSavedUsername(clean);
    setProfileUser(clean);
    setUsernameDraft(clean);
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      chrome.storage.sync.set({ lichessUsername: clean });
    }
    try {
      window.localStorage.setItem('lichessUsername', clean);
    } catch {
      // ignore storage restrictions
    }
    if (report) {
      setOrientation(resolveUserOrientation(report, clean));
      if (report.settingsUsed.username !== clean) {
        const updated = regradeReport(report, { username: clean });
        setReport(updated);
        saveReviewReport(updated).catch(() => {});
      }
    }
    return clean;
  };

  useEffect(() => {
    preloadSounds();
    getEngineStatus().then(setEngineStatus);
    listReviewedGameIds().then(setReviewedIds).catch(() => {});

    const finishLoad = (storedUser: string) => {
      const clean = normalizeUsername(storedUser);
      if (clean) {
        setSavedUsername(clean);
        setProfileUser(clean);
        setUsernameDraft(clean);
      }
      setUsernameLoaded(true);
      if (clean && gameIdInput) {
        runReview(gameIdInput, false, clean);
      }
    };

    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      chrome.storage.sync.get(['lichessUsername'], (res) => {
        finishLoad(typeof res.lichessUsername === 'string' ? res.lichessUsername : '');
      });
    } else {
      let fallback = '';
      try {
        fallback = window.localStorage.getItem('lichessUsername') ?? '';
      } catch {
        // ignore
      }
      finishLoad(fallback);
    }

    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string
    ) => {
      if (area === 'sync' && changes.lichessUsername) {
        const nextUser = normalizeUsername(String(changes.lichessUsername.newValue ?? ''));
        setSavedUsername(nextUser);
        if (nextUser) {
          setProfileUser(nextUser);
          setUsernameDraft(nextUser);
        }
      }
    };
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(onStorageChange);
    }

    return () => {
      if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
        chrome.storage.onChanged.removeListener(onStorageChange);
      }
      evaluatorRef.current?.shutdown();
      window.speechSynthesis?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-orient board automatically whenever savedUsername changes for an open report
  useEffect(() => {
    if (report && savedUsername) {
      setOrientation(resolveUserOrientation(report, savedUsername));
    }
  }, [savedUsername, report?.gameId]);

  // Load profile + saved games whenever profileUser changes
  useEffect(() => {
    const u = profileUser.trim();
    if (!u) return;
    getPlayerProfile(u).then(setProfile).catch(() => {});
    listUserGames(u).then(setSavedUserGames).catch(() => {});
  }, [profileUser]);

  const getSavedToken = (): Promise<string | undefined> =>
    new Promise((resolve) => {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.get(['lichessToken'], (res) => {
          const t = typeof res.lichessToken === 'string' ? res.lichessToken.trim() : '';
          resolve(t || undefined);
        });
      } else {
        resolve(undefined);
      }
    });

  const syncAllGamesForUser = async () => {
    const u = persistUsername(profileUser);
    if (!u) return;
    setSyncingMsg(`Grabbing all finished games for ${u} from Lichess...`);
    try {
      const token = await getSavedToken();
      const games = await fetchAllUserGames(u, {
        token,
        onProgress: (n) => setSyncingMsg(`Downloading games for ${u}: ${n} grabbed...`),
      });
      await saveUserGames(u, games);
      const stored = await listUserGames(u);
      setSavedUserGames(stored);
      setSyncingMsg(`Saved ${stored.length} games for ${u} in local database.`);
      setTimeout(() => setSyncingMsg(''), 3500);
    } catch (err) {
      setSyncingMsg(err instanceof Error ? err.message : 'Failed to sync games.');
    }
  };

  const filteredUserGames = useMemo(() => {
    if (profileModeFilter === 'overall_non_bullet') {
      return savedUserGames.filter((g) => normalizeGameModeBucket(g.speed) !== 'bullet');
    }
    return savedUserGames.filter((g) => normalizeGameModeBucket(g.speed) === profileModeFilter);
  }, [savedUserGames, profileModeFilter]);

  const batchAnalyzeRecentGames = async (count = trainBatchCount) => {
    const u = profileUser.trim();
    if (!u) return;

    const token = await getSavedToken();
    const savedSettings = await new Promise<Partial<ReviewSettings>>((resolve) => {
      if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
        chrome.storage.sync.get(['mode', 'manualElo', 'explanationStyle'], (res) =>
          resolve(res as Partial<ReviewSettings>)
        );
      } else {
        resolve({});
      }
    });

    let pool = filteredUserGames;
    if (pool.length === 0) {
      setSyncingMsg(`Grabbing ${GAMEMODE_LABEL[profileModeFilter]} games for ${u} first...`);
      try {
        const fetched = await fetchAllUserGames(u, { max: Math.max(count * 2, 50), token });
        await saveUserGames(u, fetched);
        const stored = await listUserGames(u);
        setSavedUserGames(stored);
        pool =
          profileModeFilter === 'overall_non_bullet'
            ? stored.filter((g) => normalizeGameModeBucket(g.speed) !== 'bullet')
            : stored.filter((g) => normalizeGameModeBucket(g.speed) === profileModeFilter);
      } catch (err) {
        setSyncingMsg(err instanceof Error ? err.message : 'Failed to fetch games.');
        return;
      }
    }

    const unreviewed = pool.filter((g) => !reviewedIds.has(g.id)).slice(0, count);
    if (unreviewed.length === 0) {
      setSyncingMsg(`All ${pool.length} saved ${GAMEMODE_LABEL[profileModeFilter]} games are already analyzed!`);
      setTimeout(() => setSyncingMsg(''), 3000);
      return;
    }

    if (!evaluatorRef.current) {
      evaluatorRef.current = new StandaloneEvaluator();
    }

    trainCancelRef.current = false;
    setIsTraining(true);
    let doneCount = 0;

    for (let i = 0; i < unreviewed.length; i++) {
      if (trainCancelRef.current) break;
      const g = unreviewed[i];
      setSyncingMsg(
        `Training Coach on ${GAMEMODE_LABEL[profileModeFilter]} (${i + 1}/${unreviewed.length}): ${g.white.name} vs ${g.black.name}...`
      );
      try {
        const reviewed = await analyzeGame(g, evaluatorRef.current, {
          ...savedSettings,
          username: u,
          depth: 11,
        });
        await saveReviewReport(reviewed);
        const updatedProfile = await recordReviewedGameInProfile(reviewed, u);
        if (updatedProfile) setProfile(updatedProfile);
        setReviewedIds((prev) => new Set([...prev, g.id]));
        doneCount++;
      } catch {
        // skip individual error and continue
      }
    }

    setIsTraining(false);
    setSyncingMsg(
      trainCancelRef.current
        ? `Stopped training after ${doneCount} games (all progress saved!).`
        : `Trained Coach on ${doneCount} ${GAMEMODE_LABEL[profileModeFilter]} games.`
    );
    setTimeout(() => setSyncingMsg(''), 4000);
  };

  const runReview = async (rawId: string, forceReanalyze = false, usernameOverride?: string) => {
    const cleaned = extractLichessGameId(rawId);
    if (!cleaned) {
      setError('Could not find a valid Lichess game ID. Paste a link like https://lichess.org/game/uCdR5fh53LK9');
      return;
    }

    setError('');
    setProgressPct(5);
    setLoadingMsg('Checking local cache...');
    try {
      const cached = forceReanalyze ? null : await getReviewReport(cleaned);
      const savedSettings = await new Promise<Partial<ReviewSettings> & { lichessUsername?: string }>((resolve) => {
        if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
          chrome.storage.sync.get(['mode', 'manualElo', 'lichessUsername', 'explanationStyle'], (res) =>
            resolve(res as Partial<ReviewSettings> & { lichessUsername?: string })
          );
        } else {
          resolve({});
        }
      });
      const activeUser = normalizeUsername(
        usernameOverride || savedUsername || profileUser || savedSettings.lichessUsername || ''
      );
      if (!activeUser) {
        setLoadingMsg('');
        setProgressPct(0);
        setUsernameError('Enter your Lichess username first so the board puts you on the bottom.');
        return;
      }

      if (cached && cached.moves[0]?.refutationLineSan !== undefined) {
        const finalCached =
          cached.settingsUsed.username !== activeUser
            ? regradeReport(cached, { username: activeUser })
            : cached;
        recordReviewedGameInProfile(finalCached, activeUser)
          .then((updatedProfile) => {
            if (updatedProfile) setProfile(updatedProfile);
          })
          .catch(() => {});
        setReport(finalCached);
        setOrientation(resolveUserOrientation(finalCached, activeUser));
        setPlyIdx(0);
        setActiveTab('overview');
        setLoadingMsg('');
        setProgressPct(0);
        return;
      }

      setLoadingMsg(`Fetching game ${cleaned} from Lichess...`);
      const token = await getSavedToken();
      const game = await fetchLichessGame(cleaned, token);

      if (!evaluatorRef.current) {
        evaluatorRef.current = new StandaloneEvaluator();
      }

      const reviewed = await analyzeGame(
        game,
        evaluatorRef.current,
        { ...savedSettings, username: activeUser, depth: 14 },
        (p) => {
          if (p.stage === 'cloud') {
            setProgressPct(Math.round((p.completed / Math.max(1, p.total)) * 20));
            setLoadingMsg(`Checking Lichess cloud-eval (${p.completed}/${p.total})...`);
          } else if (p.stage === 'engine') {
            setProgressPct(20 + Math.round((p.completed / Math.max(1, p.total)) * 75));
            setLoadingMsg(`Analyzing with Stockfish 19 (${p.completed}/${p.total} positions)...`);
          } else if (p.stage === 'classifying') {
            setProgressPct(98);
            setLoadingMsg('Building Coach Report...');
          }
        }
      );

      await saveReviewReport(reviewed);
      setReviewedIds((prev) => new Set([...prev, reviewed.gameId]));
      const updatedProfile = await recordReviewedGameInProfile(reviewed, activeUser);
      if (updatedProfile) setProfile(updatedProfile);

      setReport(reviewed);
      setOrientation(resolveUserOrientation(reviewed, activeUser));
      setPlyIdx(0);
      setActiveTab('overview');
      setLoadingMsg('');
      setProgressPct(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setLoadingMsg('');
      setProgressPct(0);
    }
  };

  const currentMove = report?.moves[plyIdx];
  const currentExplainStep = explainLine?.steps[explainStepIdx] ?? null;

  // Move-specific auto-relevance for optional tools (purely derived — never mutates user's pinned toggles!)
  const autoShowThreatArrow = useMemo(() => {
    if (!currentMove || activeTab !== 'review' || retryActive || explainLine || exploreFen) return false;
    const isError =
      currentMove.classificationEffective === 'blunder' ||
      currentMove.classificationEffective === 'mistake' ||
      currentMove.classificationEffective === 'miss';
    return isError && Boolean(currentMove.refutationLineUci?.[0] && currentMove.refutationLineUci[0].length >= 4);
  }, [currentMove, activeTab, retryActive, explainLine, exploreFen]);

  const autoShowHeatmap = useMemo(() => {
    if (!currentMove || activeTab !== 'review' || retryActive || explainLine || exploreFen) return false;
    return currentMove.motifs.some(
      (m) =>
        m.motif === 'space_gain' ||
        m.motif === 'centralized_piece' ||
        m.motif === 'outpost_knight' ||
        m.motif === 'open_file_seized' ||
        m.motif === 'fianchetto' ||
        m.motif === 'defensive_pawn_wall'
    );
  }, [currentMove, activeTab, retryActive, explainLine, exploreFen]);

  const autoShowDecode360 = useMemo(() => {
    if (!currentMove || activeTab !== 'review' || retryActive || explainLine || exploreFen) return false;
    return (
      currentMove.classificationEffective === 'brilliant' ||
      currentMove.classificationEffective === 'great' ||
      Boolean(currentMove.isKeyMoment)
    );
  }, [currentMove, activeTab, retryActive, explainLine, exploreFen]);

  const effectiveShowThreatArrows = showThreatArrows || autoShowThreatArrow;
  const effectiveShowHeatmap = showHeatmap || autoShowHeatmap;
  const effectiveShowDecode360 = showDecode360 || autoShowDecode360;

  const stopExplaining = () => {
    setExplainLine(null);
    setExplainStepIdx(0);
  };

  const startExplaining = (kind: 'best' | 'threat') => {
    if (!currentMove) return;
    setRetryActive(false);
    setRetryHintSquare(null);
    const startFen = kind === 'best' ? currentMove.fenBefore : currentMove.fenAfter;
    const ucis = kind === 'best' ? currentMove.bestLineUci : currentMove.refutationLineUci;
    const opponentName =
      report && currentMove
        ? currentMove.color === 'w'
          ? report.black.name
          : report.white.name
        : undefined;
    const explained = explainMoveSequence(startFen, ucis, currentMove.color, kind, 6, {
      playedSan: currentMove.san,
      opponentName,
    });
    if (explained.steps.length > 0) {
      setExplainLine(explained);
      setExplainStepIdx(0);
    }
  };

  const jumpToPly = (idx: number, openReviewTab = false) => {
    exploreReqIdRef.current++;
    setExplainLine(null);
    setExplainStepIdx(0);
    setExploreFen(null);
    setExploreEval(null);
    setRetryActive(false);
    setRetryHintSquare(null);
    setRetryFeedback('');
    setPracticeQueue([]);
    setPracticeIdx(0);
    setPracticeStepDone(false);
    setPlyIdx(idx);
    if (openReviewTab) setActiveTab('review');
  };

  const startExploreMode = async (fen: string) => {
    const reqId = ++exploreReqIdRef.current;
    setExplainLine(null);
    setRetryActive(false);
    setExploreFen(fen);
    if (!evaluatorRef.current) {
      evaluatorRef.current = new StandaloneEvaluator();
    }
    try {
      const [res] = await evaluatorRef.current.evaluatePositions([fen], { depth: 12, multiPv: 2 });
      if (exploreReqIdRef.current === reqId) {
        setExploreEval(res);
      }
    } catch {
      // ignore
    }
  };

  const startPracticeAllMistakes = () => {
    if (!report) return;
    const uLower = profileUser.trim().toLowerCase();
    const userCol =
      uLower && report.white.name.toLowerCase() === uLower
        ? 'w'
        : uLower && report.black.name.toLowerCase() === uLower
        ? 'b'
        : null;
    const mistakeIdxs = report.moves
      .map((m, idx) => ({ m, idx }))
      .filter(
        ({ m }) =>
          (!userCol || m.color === userCol) &&
          (m.classificationEffective === 'mistake' ||
            m.classificationEffective === 'miss' ||
            m.classificationEffective === 'blunder')
      )
      .map((x) => x.idx);

    if (mistakeIdxs.length === 0) return;
    setPracticeQueue(mistakeIdxs);
    setPracticeIdx(0);
    setPracticeSolved(0);
    setPracticeStepDone(false);
    setExplainLine(null);
    setExploreFen(null);
    setPlyIdx(mistakeIdxs[0]);
    setActiveTab('review');
    setRetryActive(true);
    setRetryHintSquare(null);
    setRetryFeedback(`Practice Mode (1/${mistakeIdxs.length}): Find a better move on the board!`);
  };

  const advancePracticeMistake = () => {
    const nextIdx = practiceIdx + 1;
    if (nextIdx >= practiceQueue.length) {
      setPracticeQueue([]);
      setPracticeIdx(0);
      setPracticeStepDone(false);
      setRetryActive(false);
      setRetryHintSquare(null);
      setRetryFeedback('');
      return;
    }
    setPracticeIdx(nextIdx);
    setPracticeStepDone(false);
    setPlyIdx(practiceQueue[nextIdx]);
    setRetryActive(true);
    setRetryHintSquare(null);
    setRetryFeedback(
      `Practice Mode (${nextIdx + 1}/${practiceQueue.length}): Find a better move on the board!`
    );
  };

  // Auto-Play movie replay timer
  useEffect(() => {
    if (!autoPlay || !report) return;
    if (plyIdx >= report.moves.length - 1) {
      setAutoPlay(false);
      return;
    }
    const t = window.setTimeout(() => {
      setPlyIdx((p) => Math.min(report.moves.length - 1, p + 1));
    }, 1150);
    return () => window.clearTimeout(t);
  }, [autoPlay, plyIdx, report]);

  // Play Lichess classic chess sound effects when stepping through moves
  useEffect(() => {
    if (!voiceEnabled) return;
    if (currentExplainStep) {
      const key = `explain:${explainLine?.kind}:${explainStepIdx}:${currentExplainStep.uci}`;
      if (lastSoundKeyRef.current === key) return;
      lastSoundKeyRef.current = key;
      playMoveSound(currentExplainStep.san, 'best');
      return;
    }
    if (!currentMove || !report) return;
    const key = `move:${report.gameId}:${currentMove.ply}`;
    if (lastSoundKeyRef.current === '') {
      // Skip phantom sound on initial report load; play on all subsequent moves
      lastSoundKeyRef.current = key;
      return;
    }
    if (lastSoundKeyRef.current === key) return;
    lastSoundKeyRef.current = key;
    playMoveSound(currentMove.san, currentMove.classificationEffective);
  }, [voiceEnabled, report?.gameId, currentMove?.ply, explainStepIdx, explainLine]);

  // Keyboard navigation (handles both normal game nav and step-by-step Explain Mode)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!report) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (explainLine) {
        if (e.key === 'Escape') {
          stopExplaining();
        } else if (e.key === 'ArrowRight') {
          setExplainStepIdx((i) => Math.min(explainLine.steps.length - 1, i + 1));
        } else if (e.key === 'ArrowLeft') {
          setExplainStepIdx((i) => Math.max(0, i - 1));
        }
        return;
      }
      if (e.key === 'ArrowRight') {
        jumpToPly(Math.min(report.moves.length - 1, plyIdx + 1));
      } else if (e.key === 'ArrowLeft') {
        jumpToPly(Math.max(0, plyIdx - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [report, plyIdx, explainLine]);

  // Update Chessground board
  useEffect(() => {
    if (!boardRef.current) return;
    if (!cgRef.current) {
      cgRef.current = Chessground(boardRef.current, {
        orientation,
        animation: { enabled: true, duration: 220 },
      });
    }
    if (!currentMove) return;

    // Interactive Free-Play Explore Mode with live Stockfish 19 eval
    if (exploreFen) {
      const exChess = new Chess(exploreFen);
      const exDests = new Map<string, string[]>();
      for (const m of exChess.moves({ verbose: true })) {
        const list = exDests.get(m.from) ?? [];
        list.push(m.to);
        exDests.set(m.from, list);
      }
      const bestUci = exploreEval?.lines[0]?.pv?.[0];
      cgRef.current.set({
        fen: exploreFen,
        orientation,
        drawable: {
          autoShapes:
            bestUci && bestUci.length >= 4
              ? [{ orig: bestUci.slice(0, 2) as never, dest: bestUci.slice(2, 4) as never, brush: 'green' }]
              : [],
        },
        movable: {
          free: false,
          color: exChess.turn() === 'w' ? 'white' : 'black',
          dests: exDests as never,
          events: {
            after: (orig, dest) => {
              try {
                const nextChess = new Chess(exploreFen);
                const mv = nextChess.move({ from: orig, to: dest, promotion: 'q' });
                if (mv) {
                  if (voiceEnabled) playMoveSound(mv.san, 'good');
                  startExploreMode(nextChess.fen());
                }
              } catch {
                // ignore illegal
              }
            },
          },
        },
      });
      return;
    }

    // Interactive Step-by-Step Explanation Mode takes over the board cleanly
    if (currentExplainStep) {
      cgRef.current.set({
        fen: currentExplainStep.fenAfter,
        orientation,
        lastMove: [currentExplainStep.from as never, currentExplainStep.to as never],
        drawable: {
          autoShapes: currentExplainStep.arrows.map((a) => ({
            orig: a.orig as never,
            dest: a.dest as never,
            brush: a.brush,
          })),
        },
        movable: { free: false, color: undefined },
      });
      return;
    }

    const fenToShow = retryActive ? currentMove.fenBefore : currentMove.fenAfter;
    const shapes: Array<{ orig: never; dest?: never; brush: string }> = [];

    if (!retryActive && currentMove.bestMoveUci.length >= 4 && currentMove.bestMoveUci !== currentMove.uci) {
      shapes.push({
        orig: currentMove.bestMoveUci.slice(0, 2) as never,
        dest: currentMove.bestMoveUci.slice(2, 4) as never,
        brush: 'green',
      });
    }
    if (!retryActive && effectiveShowThreatArrows && currentMove.refutationLineUci?.[0]?.length >= 4) {
      const th = currentMove.refutationLineUci[0];
      shapes.push({
        orig: th.slice(0, 2) as never,
        dest: th.slice(2, 4) as never,
        brush: 'red',
      });
    }
    if (retryActive && retryHintSquare) {
      shapes.push({
        orig: retryHintSquare as never,
        brush: 'yellow',
      });
    }

    const chess = new Chess(fenToShow);
    const dests = new Map<string, string[]>();
    if (retryActive) {
      for (const m of chess.moves({ verbose: true })) {
        const list = dests.get(m.from) ?? [];
        list.push(m.to);
        dests.set(m.from, list);
      }
    }

    cgRef.current.set({
      fen: fenToShow,
      orientation,
      lastMove: retryActive
        ? undefined
        : [currentMove.uci.slice(0, 2) as never, currentMove.uci.slice(2, 4) as never],
      drawable: { autoShapes: shapes },
      movable: retryActive
        ? {
            free: false,
            color: currentMove.color === 'w' ? 'white' : 'black',
            dests: dests as never,
            events: {
              after: (orig, dest) => {
                const attempted = `${orig}${dest}`;
                if (currentMove.bestMoveUci.startsWith(attempted)) {
                  setRetryHintSquare(null);
                  if (practiceQueue.length > 0 && !practiceStepDone) {
                    const nextSolved = practiceSolved + 1;
                    setPracticeSolved(nextSolved);
                    setPracticeStepDone(true);
                    setRetryFeedback(
                      practiceIdx + 1 >= practiceQueue.length
                        ? `Practice Complete! You found ${currentMove.bestMoveSan} (${nextSolved}/${practiceQueue.length} solved).`
                        : `Correct! ${currentMove.bestMoveSan} is best (${nextSolved}/${practiceQueue.length} solved). Click Next Mistake.`
                    );
                  } else {
                    setRetryFeedback(
                      `Nailed it! ${currentMove.bestMoveSan} is the best move in this position!`
                    );
                  }
                } else {
                  setRetryFeedback(
                    `Not quite — try another move, click Hint to highlight the right piece, or Explain Best Move to see ${currentMove.bestMoveSan}.`
                  );
                  setRetryResetTick((t) => t + 1);
                }
              },
            },
          }
        : { free: false, color: undefined },
    });
  }, [
    currentMove,
    orientation,
    retryActive,
    retryHintSquare,
    retryResetTick,
    practiceQueue,
    practiceIdx,
    practiceSolved,
    practiceStepDone,
    currentExplainStep,
    exploreFen,
    exploreEval,
    effectiveShowThreatArrows,
  ]);

  const switchMode = (mode: ReviewMode, manualElo?: number) => {
    if (!report) return;
    const updated = regradeReport(report, {
      mode,
      manualElo: manualElo ?? report.settingsUsed.manualElo,
    });
    setReport(updated);
    saveReviewReport(updated).catch(() => {});
  };

  const switchExplanationStyle = (explanationStyle: ExplanationStyle) => {
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      chrome.storage.sync.set({ explanationStyle });
    }
    if (!report) return;
    const updated = regradeReport(report, { explanationStyle });
    setReport(updated);
    saveReviewReport(updated).catch(() => {});
  };

  const jumpToClassification = (cls: MoveClassification) => {
    if (!report) return;
    // Find next move of this classification after current ply (wrapping around)
    const after = report.moves.findIndex((m, idx) => idx > plyIdx && m.classificationEffective === cls);
    const target =
      after !== -1
        ? after
        : report.moves.findIndex((m) => m.classificationEffective === cls);
    if (target !== -1) {
      jumpToPly(target, true);
    }
  };

  const nextKeyMomentIdx = useMemo(() => {
    if (!report || report.keyMoments.length === 0) return -1;
    const nextPly = report.keyMoments.find((p) => p - 1 > plyIdx);
    return nextPly ? nextPly - 1 : report.keyMoments[0] - 1;
  }, [report, plyIdx]);

  const evalGraphArea = useMemo(() => {
    if (!report || report.moves.length === 0) return { line: '', fill: '' };
    const pts = report.moves.map((m, i) => {
      const x = (i / Math.max(1, report.moves.length - 1)) * 400;
      const whiteWin = m.color === 'w' ? m.winPctAfter : 100 - m.winPctAfter;
      const y = 70 - (whiteWin / 100) * 70;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return {
      line: pts.join(' '),
      fill: `0,70 ${pts.join(' ')} 400,70`,
    };
  }, [report]);

  const activeEvalLine = exploreFen ? exploreEval?.lines[0] : currentMove?.evalAfter.lines[0];
  const whiteBarPct = activeEvalLine ? lineToWhiteWinPct(activeEvalLine) : 50;
  const evalBarText = activeEvalLine
    ? typeof activeEvalLine.mate === 'number'
      ? `${activeEvalLine.mate > 0 ? '+' : '-'}M${Math.abs(activeEvalLine.mate)}`
      : `${(activeEvalLine.scoreCp ?? 0) >= 0 ? '+' : ''}${((activeEvalLine.scoreCp ?? 0) / 100).toFixed(1)}`
    : formatEvalBarText(currentMove);
  const currentFenForMaterial =
    exploreFen ?? currentExplainStep?.fenAfter ?? currentMove?.fenAfter;
  const whiteMatAdv = currentFenForMaterial ? materialBalance(currentFenForMaterial, 'w') : 0;
  const topMatAdv = orientation === 'white' ? -whiteMatAdv : whiteMatAdv;
  const bottomMatAdv = orientation === 'white' ? whiteMatAdv : -whiteMatAdv;
  const capturedIcons = useMemo(
    () => (currentFenForMaterial ? getCapturedPieces(currentFenForMaterial) : { byWhite: [], byBlack: [] }),
    [currentFenForMaterial]
  );
  const topCaptured = orientation === 'white' ? capturedIcons.byBlack : capturedIcons.byWhite;
  const bottomCaptured = orientation === 'white' ? capturedIcons.byWhite : capturedIcons.byBlack;
  const gameStory = useMemo(() => (report ? analyzeGameStory(report) : null), [report]);
  const heatmapCells = useMemo(
    () => (effectiveShowHeatmap && currentFenForMaterial ? computeSquareControlHeatmap(currentFenForMaterial) : []),
    [effectiveShowHeatmap, currentFenForMaterial]
  );
  const decode360 = useMemo(
    () => (effectiveShowDecode360 && currentMove ? decodePosition360(currentMove) : null),
    [effectiveShowDecode360, currentMove]
  );
  const openingWinRates = useMemo(
    () => computeOpeningWinRates(filteredUserGames, profileUser, 6),
    [filteredUserGames, profileUser]
  );
  const hasClockData = useMemo(
    () => Boolean(report?.moves.some((m) => m.clockInfo?.timeSpentSec !== undefined)),
    [report]
  );
  const maxMoveTimeSec = useMemo(() => {
    if (!report) return 10;
    let mx = 10;
    for (const m of report.moves) {
      if (m.clockInfo?.timeSpentSec && m.clockInfo.timeSpentSec > mx) {
        mx = m.clockInfo.timeSpentSec;
      }
    }
    return mx;
  }, [report]);
  const currentMarkerX = report ? (plyIdx / Math.max(1, report.moves.length - 1)) * 400 : 0;

  // Group moves into White/Black pairs for Lichess two-column notation table
  const moveRows = useMemo(() => {
    if (!report) return [];
    const rows: Array<{ num: number; white?: { m: MoveReview; idx: number }; black?: { m: MoveReview; idx: number } }> = [];
    for (let i = 0; i < report.moves.length; i++) {
      const m = report.moves[i];
      if (m.color === 'w') {
        rows.push({ num: m.moveNumber, white: { m, idx: i } });
      } else {
        const last = rows[rows.length - 1];
        if (last && last.num === m.moveNumber && !last.black) {
          last.black = { m, idx: i };
        } else {
          rows.push({ num: m.moveNumber, black: { m, idx: i } });
        }
      }
    }
    return rows;
  }, [report]);

  // Player clocks at current ply
  const { whiteClockAtPly, blackClockAtPly } = useMemo(() => {
    let w: number | undefined;
    let b: number | undefined;
    if (report) {
      for (let i = 0; i <= plyIdx && i < report.moves.length; i++) {
        const m = report.moves[i];
        if (m.clockInfo?.clockAfterSec !== undefined) {
          if (m.color === 'w') w = m.clockInfo.clockAfterSec;
          else b = m.clockInfo.clockAfterSec;
        }
      }
    }
    return { whiteClockAtPly: w, blackClockAtPly: b };
  }, [report, plyIdx]);

  const topPlayer = orientation === 'white' ? report?.black : report?.white;
  const bottomPlayer = orientation === 'white' ? report?.white : report?.black;
  const topClock = orientation === 'white' ? blackClockAtPly : whiteClockAtPly;
  const bottomClock = orientation === 'white' ? whiteClockAtPly : blackClockAtPly;

  const badgePos =
    currentMove && !retryActive && !explainLine
      ? squareToPercent(currentMove.uci.slice(2, 4), orientation)
      : null;
  const currentMeta = currentMove ? CLASS_META[currentMove.classificationEffective] : null;

  const isImprovableMove =
    currentMove &&
    (currentMove.classificationEffective === 'inaccuracy' ||
      currentMove.classificationEffective === 'mistake' ||
      currentMove.classificationEffective === 'miss' ||
      currentMove.classificationEffective === 'blunder');

  return (
    <div>
      {/* Lichess-style top header */}
      <header className="li-header">
        <div className="li-brand">
          {typeof window !== 'undefined' &&
            (window as unknown as { lichessReviewDesktop?: { backToLichess?: () => void } })
              .lichessReviewDesktop?.backToLichess && (
              <button
                type="button"
                className="li-btn"
                onClick={() =>
                  (
                    window as unknown as { lichessReviewDesktop?: { backToLichess?: () => void } }
                  ).lichessReviewDesktop?.backToLichess?.()
                }
                title="Return to Lichess (Alt+B)"
                style={{ marginRight: 6 }}
              >
                ← Back to Lichess
              </button>
            )}
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconKnight size={16} /> Lichess Client
          </span>
          {engineStatus && <span className="li-engine-pill">{engineStatus.label}</span>}
          {savedUsername && (
            <button
              type="button"
              className="li-engine-pill"
              onClick={() => setActiveTab('profile')}
              title="Your Lichess username (used to place you on the bottom of the board). Click to change."
              style={{
                background: '#262421',
                color: '#ececec',
                borderColor: '#3a3733',
                cursor: 'pointer',
              }}
            >
              @{savedUsername}
            </button>
          )}
          {report?.speed && (
            <span className="li-engine-pill" style={{ background: '#262421', color: '#bababa', borderColor: '#3a3733' }}>
              {report.speed.toUpperCase()}
            </span>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runReview(gameIdInput);
          }}
          style={{ display: 'flex', gap: 6 }}
        >
          <input
            value={gameIdInput}
            onChange={(e) => setGameIdInput(e.target.value)}
            placeholder="Paste Lichess game URL or ID"
            style={{
              padding: '6px 10px',
              borderRadius: 3,
              border: '1px solid var(--li-border)',
              background: 'var(--li-inset)',
              color: 'var(--li-text-bright)',
              width: 240,
            }}
          />
          <button type="submit" className="li-btn green" disabled={!savedUsername}>
            Review
          </button>
          {report && (
            <button
              type="button"
              className="li-btn"
              title="Force fresh Stockfish 19 re-analysis"
              onClick={() => runReview(report.gameId, true)}
            >
              ↻ Re-Analyze
            </button>
          )}
        </form>
      </header>

      <main className="li-shell">
        {usernameLoaded && !savedUsername ? (
          <div
            className="li-panel"
            style={{ maxWidth: 480, margin: '48px auto', padding: 24 }}
          >
            <h2
              style={{
                margin: '0 0 8px 0',
                color: 'var(--li-text-bright)',
                fontSize: 20,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <IconKnight size={20} /> Enter Your Lichess Username
            </h2>
            <p style={{ margin: '0 0 16px 0', lineHeight: 1.5, color: 'var(--li-text)' }}>
              Your Lichess username is required so LichessReview always places{' '}
              <strong style={{ color: 'var(--li-text-bright)' }}>you on the bottom of the board</strong>{' '}
              — matching how you viewed the game when you played it (White or Black) — and tailors Coach
              feedback to your side.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const saved = persistUsername(usernameDraft);
                if (saved && gameIdInput) {
                  runReview(gameIdInput, false, saved);
                }
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
            >
              <label style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--li-text-bright)' }}>
                Lichess Username <span style={{ color: '#ff8a80' }}>*</span>
              </label>
              <input
                value={usernameDraft}
                onChange={(e) => setUsernameDraft(e.target.value)}
                placeholder="your_lichess_username"
                autoFocus
                required
                style={{
                  padding: '10px 12px',
                  borderRadius: 3,
                  border: '1px solid var(--li-border)',
                  background: 'var(--li-inset)',
                  color: 'var(--li-text-bright)',
                  fontSize: 14,
                }}
              />
              {usernameError && (
                <div style={{ fontSize: 12.5, color: '#ff8a80' }}>{usernameError}</div>
              )}
              <button type="submit" className="li-btn green full">
                {gameIdInput ? 'Save Username & Review Game' : 'Save Username & Continue'}
              </button>
            </form>
          </div>
        ) : (
        <>
        {loadingMsg && (
          <div className="li-panel" style={{ padding: 16, marginBottom: 16 }}>
            <div style={{ marginBottom: 8, color: 'var(--li-text-bright)', fontWeight: 600 }}>
              {loadingMsg}
            </div>
            <div style={{ height: 6, background: 'var(--li-inset)', borderRadius: 3, overflow: 'hidden' }}>
              <div
                style={{
                  width: `${progressPct}%`,
                  height: '100%',
                  background: 'var(--li-green)',
                  transition: 'width 180ms ease',
                }}
              />
            </div>
          </div>
        )}

        {error && (
          <div
            className="li-panel"
            style={{ padding: 14, marginBottom: 16, borderColor: '#ca3431', color: '#ff8a80' }}
          >
            {error}
          </div>
        )}

        {report && currentMove && currentMeta && (
          <div className="li-grid">
            {/* LEFT COLUMN: Board + Vertical Eval Bar + Player Clocks */}
            <div>
              {topPlayer && (
                <div className="player-bar top">
                  <span>
                    <strong>{topPlayer.name}</strong>{' '}
                    <span style={{ color: 'var(--li-muted)' }}>({topPlayer.rating ?? '?'})</span>
                    {topCaptured.length > 0 && (
                      <span style={{ marginLeft: 8, letterSpacing: 1, fontSize: 13, color: '#d8d4ce' }}>
                        {topCaptured.join('')}
                      </span>
                    )}
                    {topMatAdv > 0 && (
                      <span style={{ marginLeft: 6, color: '#a4d96c', fontWeight: 700, fontSize: 12 }}>
                        +{topMatAdv}
                      </span>
                    )}
                  </span>
                  <span className="player-clock">{formatClockSec(topClock)}</span>
                </div>
              )}

              <div className="board-stage">
                <div
                  className="eval-bar"
                  title={hideEvalBar || retryActive ? 'Eval hidden (Blind Mode)' : `Evaluation: ${evalBarText}`}
                  style={{
                    justifyContent: orientation === 'white' ? 'flex-end' : 'flex-start',
                    opacity: hideEvalBar || retryActive ? 0.28 : 1,
                  }}
                >
                  <div
                    className="eval-bar-white"
                    style={{
                      height: `${hideEvalBar || retryActive ? 50 : whiteBarPct}%`,
                    }}
                  />
                  <span
                    className="eval-bar-label"
                    style={{
                      top:
                        (orientation === 'white' && whiteBarPct < 50) ||
                        (orientation === 'black' && whiteBarPct >= 50)
                          ? 4
                          : undefined,
                      bottom:
                        (orientation === 'white' && whiteBarPct >= 50) ||
                        (orientation === 'black' && whiteBarPct < 50)
                          ? 4
                          : undefined,
                      color:
                        hideEvalBar || retryActive
                          ? '#ececec'
                          : whiteBarPct >= 50
                          ? '#161512'
                          : '#ececec',
                    }}
                  >
                    {hideEvalBar || retryActive ? '?' : evalBarText}
                  </span>
                </div>

                <div className="board-outer">
                  <div className="board-mount" ref={boardRef} />
                  {effectiveShowHeatmap && heatmapCells.length > 0 && (
                    <div className="heatmap-overlay">
                      {heatmapCells.map((c) => {
                        const file = c.square.charCodeAt(0) - 97;
                        const rank = parseInt(c.square[1], 10) - 1;
                        const col = orientation === 'white' ? file : 7 - file;
                        const row = orientation === 'white' ? 7 - rank : rank;
                        const myBalance = orientation === 'white' ? c.balance : -c.balance;
                        const alpha = Math.min(0.42, 0.14 + Math.abs(myBalance) * 0.1);
                        const bg =
                          myBalance > 0
                            ? `rgba(98, 153, 36, ${alpha})`
                            : myBalance < 0
                            ? `rgba(202, 52, 49, ${alpha})`
                            : 'rgba(247, 198, 49, 0.18)';
                        return (
                          <div
                            key={c.square}
                            className="heatmap-cell"
                            style={{
                              left: `${col * 12.5}%`,
                              top: `${row * 12.5}%`,
                              background: bg,
                            }}
                          />
                        );
                      })}
                    </div>
                  )}
                  {badgePos && (
                    <div
                      className="board-badge"
                      style={{
                        left: `${badgePos.left}%`,
                        top: `${badgePos.top}%`,
                        background: currentMeta.color,
                        color: currentMeta.textColor ?? '#fff',
                      }}
                    >
                      <ClassSymbolIcon cls={currentMove.classificationEffective} size={13} />
                    </div>
                  )}
                </div>
              </div>

              {bottomPlayer && (
                <div className="player-bar bottom">
                  <span>
                    <strong>{bottomPlayer.name}</strong>{' '}
                    <span style={{ color: 'var(--li-muted)' }}>({bottomPlayer.rating ?? '?'})</span>
                    {bottomCaptured.length > 0 && (
                      <span style={{ marginLeft: 8, letterSpacing: 1, fontSize: 13, color: '#d8d4ce' }}>
                        {bottomCaptured.join('')}
                      </span>
                    )}
                    {bottomMatAdv > 0 && (
                      <span style={{ marginLeft: 6, color: '#a4d96c', fontWeight: 700, fontSize: 12 }}>
                        +{bottomMatAdv}
                      </span>
                    )}
                  </span>
                  <span className="player-clock">{formatClockSec(bottomClock)}</span>
                </div>
              )}

              {/* Primary navigation bar */}
              <div className="board-nav">
                <button className="li-btn" onClick={() => { setAutoPlay(false); jumpToPly(0); }} title="First move">
                  <IconSkipBack size={14} />
                </button>
                <button
                  className="li-btn"
                  onClick={() => { setAutoPlay(false); jumpToPly(Math.max(0, plyIdx - 1)); }}
                  title="Previous move (←)"
                >
                  ◀
                </button>
                <button
                  className="li-btn"
                  onClick={() => { setAutoPlay(false); jumpToPly(Math.min(report.moves.length - 1, plyIdx + 1)); }}
                  title="Next move (→)"
                >
                  ▶
                </button>
                <button
                  className="li-btn"
                  onClick={() => { setAutoPlay(false); jumpToPly(report.moves.length - 1); }}
                  title="Last move"
                >
                  <IconSkipForward size={14} />
                </button>
                <button
                  className="li-btn"
                  onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
                  title="Flip board"
                >
                  <IconRefresh size={13} /> Flip
                </button>
              </div>

              {/* Compact optional / niche tools tray */}
              <div className="niche-tray">
                <button
                  className={`niche-btn ${autoPlay ? 'active' : ''}`}
                  onClick={() => setAutoPlay((v) => !v)}
                  title="Auto-play moves like a replay"
                >
                  {autoPlay ? <><IconPause size={12} /> Pause</> : <><IconPlay size={12} /> Auto</>}
                </button>
                <button
                  className={`niche-btn ${showHeatmap ? 'active' : autoShowHeatmap ? 'auto-active' : ''}`}
                  onClick={() => setShowHeatmap((v) => !v)}
                  title={
                    showHeatmap
                      ? 'Square Control Heatmap pinned ON (click to unpin)'
                      : autoShowHeatmap
                      ? 'Auto-shown for this positional move (click to pin ON for all moves)'
                      : 'Square Control Heatmap (Green=You, Red=Opponent, Yellow=Contested)'
                  }
                >
                  <IconFlame size={12} /> Control
                </button>
                <button
                  className={`niche-btn ${showThreatArrows ? 'active' : autoShowThreatArrow ? 'auto-active' : ''}`}
                  onClick={() => setShowThreatArrows((v) => !v)}
                  title={
                    showThreatArrows
                      ? 'Threat Arrows pinned ON (click to unpin)'
                      : autoShowThreatArrow
                      ? 'Auto-shown for this move’s threat (click to pin ON for all moves)'
                      : "Show red arrow for opponent's top threat"
                  }
                >
                  <IconTarget size={12} /> Threats
                </button>
                <button
                  className={`niche-btn ${hideEvalBar ? 'active' : retryActive ? 'auto-active' : ''}`}
                  onClick={() => setHideEvalBar((v) => !v)}
                  title={
                    hideEvalBar
                      ? 'Eval Bar pinned hidden (click to show)'
                      : retryActive
                      ? 'Auto-hidden during Retry/Practice Mode'
                      : 'Hide Eval Bar (Blind Mode)'
                  }
                >
                  {hideEvalBar || retryActive ? <><IconEye size={12} /> Eval</> : <><IconEyeOff size={12} /> Eval</>}
                </button>
                <button
                  className={`niche-btn ${voiceEnabled ? 'active' : ''}`}
                  onClick={() => {
                    const next = !voiceEnabled;
                    setVoiceEnabled(next);
                    try {
                      window.localStorage.setItem('lichessreview_sound', String(next));
                    } catch {
                      // ignore
                    }
                    if (next) {
                      unlockSoundEngine();
                    }
                  }}
                  title="Toggle Lichess Classic Chess Sound FX"
                >
                  {voiceEnabled ? <><IconVolume size={12} /> Sound</> : <><IconVolumeOff size={12} /> Sound</>}
                </button>
                <button
                  className="niche-btn"
                  onClick={() => {
                    if (currentFenForMaterial) {
                      navigator.clipboard?.writeText(currentFenForMaterial).then(() => {
                        setFenCopied(true);
                        setTimeout(() => setFenCopied(false), 1500);
                      });
                    }
                  }}
                  title="Copy current position FEN"
                >
                  {fenCopied ? <><IconCheck size={12} /> FEN</> : <><IconCopy size={12} /> FEN</>}
                </button>
              </div>
            </div>

            {/* RIGHT COLUMN: Lichess-Styled Interactive Coach Panel */}
            <div className="li-panel">
              <div className="li-tabs">
                <button
                  className={`li-tab ${activeTab === 'overview' ? 'active' : ''}`}
                  onClick={() => setActiveTab('overview')}
                >
                  Overview
                </button>
                <button
                  className={`li-tab ${activeTab === 'review' ? 'active' : ''}`}
                  onClick={() => setActiveTab('review')}
                >
                  Coach ({plyIdx + 1}/{report.moves.length})
                </button>
                <button
                  className={`li-tab ${activeTab === 'profile' ? 'active' : ''}`}
                  onClick={() => setActiveTab('profile')}
                >
                  My Profile & Games
                </button>
              </div>

              {/* Live Classic vs Reasonable-for-Elo Switcher */}
              <div className="mode-bar">
                <span style={{ fontSize: 11, color: 'var(--li-muted)', marginRight: 4 }}>
                  Coach Mode:
                </span>
                <button
                  className={`mode-btn ${report.settingsUsed.mode === 'classic' ? 'active' : ''}`}
                  onClick={() => switchMode('classic')}
                >
                  Classic
                </button>
                <button
                  className={`mode-btn ${report.settingsUsed.mode === 'elo-auto' ? 'active' : ''}`}
                  onClick={() => switchMode('elo-auto')}
                >
                  Reasonable for Elo (Auto)
                </button>
                <button
                  className={`mode-btn ${report.settingsUsed.mode === 'elo-manual' ? 'active' : ''}`}
                  onClick={() => switchMode('elo-manual', report.settingsUsed.manualElo || 800)}
                >
                  Manual Elo
                </button>
                {report.settingsUsed.mode === 'elo-manual' && (
                  <select
                    value={report.settingsUsed.manualElo}
                    onChange={(e) => switchMode('elo-manual', Number(e.target.value))}
                    className="mode-btn"
                  >
                    {ELO_PRESETS.map((elo) => (
                      <option key={elo} value={elo}>
                        {elo} Elo
                      </option>
                    ))}
                  </select>
                )}
                <button
                  className={`mode-btn ${(report.settingsUsed.explanationStyle ?? 'detailed') === 'simple' ? 'active' : ''}`}
                  style={{ marginLeft: 'auto' }}
                  onClick={() =>
                    switchExplanationStyle(
                      (report.settingsUsed.explanationStyle ?? 'detailed') === 'simple'
                        ? 'detailed'
                        : 'simple'
                    )
                  }
                  title="Toggle Simple beginner-friendly one-line explanations vs Detailed in-depth coaching"
                >
                  {(report.settingsUsed.explanationStyle ?? 'detailed') === 'simple'
                    ? <><IconSliders size={11} /> Simple</>
                    : <><IconMessage size={11} /> Detailed</>}
                </button>
              </div>

              <div className="li-panel-body">
                {activeTab === 'profile' ? (
                  <div>
                    <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
                      <input
                        value={profileUser}
                        onChange={(e) => setProfileUser(e.target.value)}
                        placeholder="Lichess username"
                        style={{
                          flex: 1,
                          padding: '7px 10px',
                          borderRadius: 3,
                          border: '1px solid var(--li-border)',
                          background: 'var(--li-inset)',
                          color: 'var(--li-text-bright)',
                        }}
                      />
                      <button
                        className="li-btn"
                        onClick={() => {
                          const saved = persistUsername(profileUser);
                          if (saved) {
                            setSyncingMsg(`Saved username @${saved}. Board oriented to your side.`);
                            setTimeout(() => setSyncingMsg(''), 3000);
                          }
                        }}
                      >
                        Save User
                      </button>
                      <button className="li-btn green" onClick={syncAllGamesForUser}>
                        ⬇ Grab All Games
                      </button>
                    </div>

                    {/* Gamemode Filter / Sort Pills (Bullet isolated from Overall!) */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 10 }}>
                      {(['overall_non_bullet', 'bullet', 'blitz', 'rapid', 'classical'] as ProfileFilterMode[]).map(
                        (m) => {
                          const modeCount =
                            m === 'overall_non_bullet'
                              ? savedUserGames.filter((g) => normalizeGameModeBucket(g.speed) !== 'bullet').length
                              : savedUserGames.filter((g) => normalizeGameModeBucket(g.speed) === m).length;
                          return (
                            <button
                              key={m}
                              className={`mode-btn ${profileModeFilter === m ? 'active' : ''}`}
                              onClick={() => setProfileModeFilter(m)}
                            >
                              {GAMEMODE_LABEL[m]}
                              {modeCount > 0 ? ` (${modeCount})` : ''}
                            </button>
                          );
                        }
                      )}
                    </div>

                    {/* Train Coach on N Games (5 / 10 / 20 / 50) */}
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: 6,
                        marginBottom: 10,
                        padding: '8px 10px',
                        background: 'var(--li-inset)',
                        border: '1px solid var(--li-border)',
                        borderRadius: 4,
                      }}
                    >
                      <span style={{ fontSize: 12, color: 'var(--li-text-bright)', fontWeight: 600 }}>
                        Train Coach on:
                      </span>
                      {[5, 10, 20, 50].map((n) => (
                        <button
                          key={n}
                          className={`mode-btn ${trainBatchCount === n ? 'active' : ''}`}
                          onClick={() => setTrainBatchCount(n)}
                          disabled={isTraining}
                        >
                          {n}
                        </button>
                      ))}
                      {isTraining ? (
                        <button
                          className="li-btn"
                          style={{ marginLeft: 'auto', borderColor: '#ca3431', color: '#ff8a80' }}
                          onClick={() => {
                            trainCancelRef.current = true;
                          }}
                        >
                          <IconX size={13} /> Stop Training
                        </button>
                      ) : (
                        <button
                          className="li-btn blue"
                          style={{ marginLeft: 'auto' }}
                          onClick={() => batchAnalyzeRecentGames(trainBatchCount)}
                        >
                          <IconBolt size={13} /> Train on {trainBatchCount} {GAMEMODE_LABEL[profileModeFilter]}
                        </button>
                      )}
                    </div>

                    {syncingMsg && (
                      <div
                        style={{
                          fontSize: 12,
                          color: '#a4d96c',
                          marginBottom: 10,
                          padding: '6px 8px',
                          background: '#23271e',
                          borderRadius: 3,
                        }}
                      >
                        {syncingMsg}
                      </div>
                    )}

                    {/* Persistent Strengths, Weaknesses & Improving Areas (Per-Gamemode!) */}
                    {(() => {
                      const activeSummary = profile?.byMode?.[profileModeFilter];
                      return (
                        <div className="coach-card" style={{ borderLeftColor: '#3692e7' }}>
                          <CoachAvatar />
                          <div>
                            <h3 className="coach-title" style={{ marginBottom: 4 }}>
                              {GAMEMODE_LABEL[profileModeFilter]} Profile (
                              {activeSummary?.gamesAnalyzed ?? 0} games analyzed)
                            </h3>
                            <div style={{ fontSize: 11, color: 'var(--li-muted)', marginBottom: 8 }}>
                              {profileModeFilter === 'bullet'
                                ? 'Bullet is tracked completely separately so fast bullet blunders never skew your Blitz, Rapid, or Classical stats.'
                                : 'Bullet games are excluded from Overall so chaotic 1-minute scrambles never distort your core chess strengths & weaknesses.'}
                            </div>
                            {activeSummary && activeSummary.gamesAnalyzed > 0 ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                {(() => {
                                  const scouting = generateProfileScoutingReport(profile, profileModeFilter);
                                  return scouting ? (
                                    <p
                                      className="coach-text"
                                      style={{
                                        margin: '0 0 6px 0',
                                        padding: '6px 8px',
                                        background: '#171512',
                                        border: '1px solid #302d29',
                                        borderRadius: 3,
                                        color: 'var(--li-text-bright)',
                                      }}
                                    >
                                      {scouting}
                                    </p>
                                  ) : null;
                                })()}
                                {ALL_SKILL_KEYS.map((k) => {
                                  const tr = activeSummary.skills[k];
                                  const meta = SKILL_META[k];
                                  const badgeColor =
                                    tr.status === 'improving'
                                      ? '#3692e7'
                                      : tr.status === 'strength'
                                      ? '#629924'
                                      : tr.status === 'weakness'
                                      ? '#e58f2a'
                                      : '#55524d';
                                  return (
                                    <div key={k}>
                                      <div
                                        style={{
                                          display: 'flex',
                                          justifyContent: 'space-between',
                                          fontSize: 12,
                                          marginBottom: 2,
                                        }}
                                      >
                                        <span style={{ color: 'var(--li-text-bright)', fontWeight: 600 }}>
                                          {meta.label}
                                        </span>
                                        <span>
                                          <strong style={{ color: badgeColor, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                            {tr.status === 'improving'
                                              ? <><IconTrendingUp size={12} /> Improving (+{tr.delta})</>
                                              : tr.status === 'strength'
                                              ? <><IconStar size={12} /> Strength</>
                                              : tr.status === 'weakness'
                                              ? <><IconAlertTriangle size={12} /> Focus Area</>
                                              : 'Solid'}
                                          </strong>{' '}
                                          ({tr.recentAvg}/100)
                                        </span>
                                      </div>
                                      <div
                                        style={{
                                          height: 5,
                                          background: '#161512',
                                          borderRadius: 2,
                                          overflow: 'hidden',
                                        }}
                                      >
                                        <div
                                          style={{
                                            width: `${tr.recentAvg}%`,
                                            height: '100%',
                                            background: badgeColor,
                                          }}
                                        />
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="coach-text">
                                No {GAMEMODE_LABEL[profileModeFilter]} games analyzed yet. Click{' '}
                                <strong>Train on {trainBatchCount}</strong> above to build your{' '}
                                {GAMEMODE_LABEL[profileModeFilter]} strengths & weaknesses!
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Audit Chess / Chess X-Ray Style Opening Win-Rate Breakdown */}
                    {openingWinRates.length > 0 && (
                      <div
                        style={{
                          background: 'var(--li-inset)',
                          border: '1px solid var(--li-border)',
                          borderRadius: 4,
                          padding: '10px 12px',
                          marginBottom: 12,
                        }}
                      >
                        <div
                          style={{
                            fontSize: 12.5,
                            fontWeight: 700,
                            color: 'var(--li-text-bright)',
                            marginBottom: 8,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <IconBook size={14} /> Opening Win-Rate Breakdown ({GAMEMODE_LABEL[profileModeFilter]})
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {openingWinRates.map((op) => {
                            const barColor =
                              op.winPct >= 55 ? '#629924' : op.winPct <= 40 ? '#ca3431' : '#3692e7';
                            return (
                              <div key={op.openingName} style={{ fontSize: 12 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                                  <span style={{ color: 'var(--li-text-bright)', fontWeight: 600 }}>
                                    {op.openingName}
                                  </span>
                                  <span>
                                    <strong style={{ color: barColor }}>{op.winPct}%</strong>{' '}
                                    <span style={{ color: 'var(--li-muted)' }}>
                                      ({op.wins}W-{op.draws}D-{op.losses}L · {op.games})
                                    </span>
                                  </span>
                                </div>
                                <div
                                  style={{
                                    height: 4,
                                    background: '#161512',
                                    borderRadius: 2,
                                    overflow: 'hidden',
                                  }}
                                >
                                  <div
                                    style={{
                                      width: `${op.winPct}%`,
                                      height: '100%',
                                      background: barColor,
                                    }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Per-Username Saved Games Database (Filtered by Gamemode!) */}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 8,
                      }}
                    >
                      <strong style={{ color: 'var(--li-text-bright)', fontSize: 13 }}>
                        {GAMEMODE_LABEL[profileModeFilter]} Games ({filteredUserGames.length})
                      </strong>
                    </div>

                    <div className="li-movelist" style={{ maxHeight: 240 }}>
                      {filteredUserGames.length === 0 ? (
                        <div style={{ padding: 12, fontSize: 12, color: 'var(--li-muted)' }}>
                          No {GAMEMODE_LABEL[profileModeFilter]} games saved yet for{' '}
                          {profileUser || 'this username'}. Click <strong>⬇ Grab All Games</strong>{' '}
                          above to download your Lichess library.
                        </div>
                      ) : (
                        filteredUserGames.slice(0, 100).map((g) => {
                          const isRev = reviewedIds.has(g.id);
                          return (
                            <div
                              key={g.id}
                              onClick={() => {
                                setGameIdInput(g.id);
                                runReview(g.id);
                              }}
                              style={{
                                padding: '7px 10px',
                                borderBottom: '1px solid #262421',
                                cursor: 'pointer',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                fontSize: 12.5,
                              }}
                            >
                              <span>
                                <strong style={{ color: 'var(--li-text-bright)' }}>
                                  {g.white.name} vs {g.black.name}
                                </strong>{' '}
                                <span style={{ color: 'var(--li-muted)' }}>
                                  ({g.speed ?? 'game'} · {g.status})
                                </span>
                              </span>
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  color: isRev ? '#a4d96c' : '#3692e7',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                }}
                              >
                                {isRev ? <><IconCheck size={12} /> Reviewed</> : 'Review →'}
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : activeTab === 'overview' ? (
                  <>
                    {/* Coach Game Summary */}
                    {(() => {
                      const coachSummary = generateCoachGameReviewSummary(
                        report,
                        profile,
                        savedUsername || profileUser
                      );
                      return (
                        <div className="coach-card">
                          <CoachAvatar />
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div className="coach-title-row">
                              <h3 className="coach-title">Coach Summary</h3>
                            </div>
                            <p className="coach-text" style={{ margin: 0, color: 'var(--li-text-bright)', fontWeight: 600 }}>
                              {coachSummary.resultLine}
                            </p>
                            {coachSummary.didWell.map((line, idx) => (
                              <p
                                key={idx}
                                className="coach-text"
                                style={{ margin: 0, display: 'flex', alignItems: 'flex-start', gap: 6 }}
                              >
                                <span style={{ color: '#81b64c', marginTop: 2 }}>
                                  <IconCheck size={13} />
                                </span>
                                <span>{line}</span>
                              </p>
                            ))}
                            <p
                              className="coach-text"
                              style={{ margin: 0, display: 'flex', alignItems: 'flex-start', gap: 6 }}
                            >
                              <span style={{ color: '#e58f2a', marginTop: 2 }}>
                                <IconAlertTriangle size={13} />
                              </span>
                              <span>{coachSummary.workOn}</span>
                            </p>
                            <div style={{ marginTop: 2 }}>
                              <button
                                type="button"
                                className="mode-btn"
                                onClick={() => setActiveTab('profile')}
                                style={{ fontSize: 11, color: '#8cc4f7', borderColor: '#2d455c' }}
                              >
                                <IconBarChart size={11} />{' '}
                                {coachSummary.baselineGamesCount >= 2 && coachSummary.baselineModeLabel
                                  ? `Personalized from ${coachSummary.baselineGamesCount} ${coachSummary.baselineModeLabel} games · View Profile →`
                                  : 'Train on past games in My Profile to personalize Coach →'}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {report.opening?.name && (
                      <div
                        style={{
                          fontSize: 12,
                          color: '#a4d96c',
                          background: 'var(--li-inset)',
                          border: '1px solid var(--li-border)',
                          borderRadius: 3,
                          padding: '6px 10px',
                          marginBottom: 8,
                          display: 'flex',
                          flexWrap: 'wrap',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <IconBook size={13} /> Opening: <strong>{report.opening.eco ? `${report.opening.eco} · ` : ''}{report.opening.name}</strong>
                        </span>
                        {gameStory?.openingDeviation && (
                          <button
                            className="mode-btn"
                            onClick={() => jumpToPly(gameStory.openingDeviation!.moveIdx, true)}
                            title="Jump to first move out of opening book theory"
                            style={{
                              borderColor:
                                gameStory.openingDeviation.verdict === 'error'
                                  ? '#e06c75'
                                  : gameStory.openingDeviation.verdict === 'dubious'
                                  ? '#f7c631'
                                  : '#629924',
                            }}
                          >
                            First Deviation: {gameStory.openingDeviation.moveNumber}
                            {gameStory.openingDeviation.color === 'w' ? '.' : '...'}{' '}
                            {gameStory.openingDeviation.san} ({gameStory.openingDeviation.moverName}) →
                          </button>
                        )}
                      </div>
                    )}

                    {/* Game Storyline & Biggest Turning Point */}
                    {gameStory && (
                      <div
                        style={{
                          fontSize: 12,
                          background: 'var(--li-inset)',
                          border: '1px solid var(--li-border)',
                          borderRadius: 3,
                          padding: '7px 10px',
                          marginBottom: 10,
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <span>
                          <strong style={{ color: 'var(--li-text-bright)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <GameArcIcon arc={gameStory.arc} size={13} /> {gameStory.arcLabel}:
                          </strong>{' '}
                          <span>{gameStory.summary}</span>
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {gameStory.turningPoint && (
                            <button
                              className="mode-btn"
                              onClick={() => jumpToPly(gameStory.turningPoint!.moveIdx, true)}
                            >
                              <IconBolt size={11} /> Turning Point (Move {gameStory.turningPoint.moveNumber}:{' '}
                              {gameStory.turningPoint.san})
                            </button>
                          )}
                          <button
                            className="mode-btn"
                            onClick={() => {
                              const pgn = exportAnnotatedPgn(report);
                              navigator.clipboard?.writeText(pgn).then(() => {
                                setPgnCopied(true);
                                setTimeout(() => setPgnCopied(false), 2000);
                              });
                            }}
                            title="Copy full Stockfish + Coach annotated PGN for Lichess Studies"
                          >
                            {pgnCopied ? <><IconCheck size={11} /> PGN Copied</> : <><IconCopy size={11} /> Copy Coach PGN</>}
                          </button>
                        </div>
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                      <button
                        className="li-btn green"
                        style={{ flex: 1, justifyContent: 'center', padding: '10px 12px', fontSize: 13.5 }}
                        onClick={() => {
                          const firstMoment =
                            report.keyMoments.length > 0 ? report.keyMoments[0] - 1 : 0;
                          jumpToPly(firstMoment, true);
                        }}
                      >
                        <IconPlay size={13} /> Start Coach Review
                      </button>
                      <button
                        className="li-btn blue"
                        style={{ flex: 1, justifyContent: 'center', padding: '10px 12px', fontSize: 13.5 }}
                        onClick={startPracticeAllMistakes}
                      >
                        <IconTarget size={14} /> Practice All Mistakes
                      </button>
                    </div>

                    {/* Side-by-side Accuracy & Rating Cards */}
                    <div className="acc-grid">
                      <div className="acc-box">
                        <div style={{ fontSize: 12, color: 'var(--li-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, background: '#ececec', border: '1px solid #666' }} />
                          {report.white.name}
                        </div>
                        <div className="acc-big">{report.summaryWhite.accuracy}%</div>
                        <div style={{ fontSize: 12 }}>
                          Est. Rating: <strong>{report.summaryWhite.estimatedRating}</strong>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--li-muted)', marginTop: 4 }}>
                          {report.summaryWhite.phases.map((p) => (
                            <span key={p.phase} style={{ marginRight: 6 }}>
                              {p.phase[0].toUpperCase()}: <strong>{p.grade}</strong>
                            </span>
                          ))}
                        </div>
                        {report.summaryWhite.avgTimePerMoveSec !== undefined && (
                          <div style={{ fontSize: 11, color: 'var(--li-muted)', marginTop: 3 }}>
                            <IconClock size={11} /> {report.summaryWhite.avgTimePerMoveSec}s/mv · Slow:{' '}
                            {report.summaryWhite.overthoughtMoves} · Rushed:{' '}
                            {report.summaryWhite.rushedErrors}
                            {(report.summaryWhite.premoveCount ?? 0) > 0 && (
                              <>
                                {' '}· <IconBolt size={11} /> Premoves: {report.summaryWhite.premoveCount}
                                {(report.summaryWhite.premoveErrors ?? 0) > 0
                                  ? ` (${report.summaryWhite.premoveErrors} slipped)`
                                  : ''}
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="acc-box">
                        <div style={{ fontSize: 12, color: 'var(--li-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, background: '#1c1a18', border: '1px solid #666' }} />
                          {report.black.name}
                        </div>
                        <div className="acc-big">{report.summaryBlack.accuracy}%</div>
                        <div style={{ fontSize: 12 }}>
                          Est. Rating: <strong>{report.summaryBlack.estimatedRating}</strong>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--li-muted)', marginTop: 4 }}>
                          {report.summaryBlack.phases.map((p) => (
                            <span key={p.phase} style={{ marginRight: 6 }}>
                              {p.phase[0].toUpperCase()}: <strong>{p.grade}</strong>
                            </span>
                          ))}
                        </div>
                        {report.summaryBlack.avgTimePerMoveSec !== undefined && (
                          <div style={{ fontSize: 11, color: 'var(--li-muted)', marginTop: 3 }}>
                            <IconClock size={11} /> {report.summaryBlack.avgTimePerMoveSec}s/mv · Slow:{' '}
                            {report.summaryBlack.overthoughtMoves} · Rushed:{' '}
                            {report.summaryBlack.rushedErrors}
                            {(report.summaryBlack.premoveCount ?? 0) > 0 && (
                              <>
                                {' '}· <IconBolt size={11} /> Premoves: {report.summaryBlack.premoveCount}
                                {(report.summaryBlack.premoveErrors ?? 0) > 0
                                  ? ` (${report.summaryBlack.premoveErrors} slipped)`
                                  : ''}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Interactive Eval / Move-Time Graph Switcher */}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 5,
                      }}
                    >
                      <span style={{ fontSize: 11, color: 'var(--li-muted)', fontWeight: 600 }}>
                        {graphMode === 'eval'
                          ? 'Evaluation Graph (Click to Jump)'
                          : 'Time Spent Per Move — Green=Good · Amber=Mistake · Red=Blunder · Cyan=Premove'}
                      </span>
                      {hasClockData && (
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            className={`mode-btn ${graphMode === 'eval' ? 'active' : ''}`}
                            onClick={() => setGraphMode('eval')}
                          >
                            <IconTrendingUp size={11} /> Eval
                          </button>
                          <button
                            className={`mode-btn ${graphMode === 'time' ? 'active' : ''}`}
                            onClick={() => setGraphMode('time')}
                          >
                            <IconClock size={11} /> Move Times
                          </button>
                        </div>
                      )}
                    </div>

                    {graphMode === 'eval' || !hasClockData ? (
                      <svg
                        viewBox="0 0 400 70"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                          jumpToPly(Math.round(frac * (report.moves.length - 1)), true);
                        }}
                        style={{
                          width: '100%',
                          height: 68,
                          background: '#1a1815',
                          borderRadius: 3,
                          border: '1px solid var(--li-border)',
                          cursor: 'pointer',
                        }}
                      >
                        <polygon points={evalGraphArea.fill} fill="rgba(236,236,236,0.18)" />
                        <line x1="0" y1="35" x2="400" y2="35" stroke="#44413c" strokeDasharray="3 3" />
                        <polyline fill="none" stroke="#ececec" strokeWidth="1.8" points={evalGraphArea.line} />
                        <line x1={currentMarkerX} y1="0" x2={currentMarkerX} y2="70" stroke="#3692e7" strokeWidth="2" />
                      </svg>
                    ) : (
                      <svg
                        viewBox="0 0 400 70"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                          jumpToPly(Math.round(frac * (report.moves.length - 1)), true);
                        }}
                        style={{
                          width: '100%',
                          height: 68,
                          background: '#1a1815',
                          borderRadius: 3,
                          border: '1px solid var(--li-border)',
                          cursor: 'pointer',
                        }}
                      >
                        {report.moves.map((m, i) => {
                          const barW = Math.max(2, 400 / Math.max(1, report.moves.length) - 1);
                          const x = (i / Math.max(1, report.moves.length)) * 400;
                          const spent = m.clockInfo?.timeSpentSec ?? 0;
                          const isPrem = Boolean(m.clockInfo?.isPremove);
                          const h = isPrem ? 5 : Math.max(3, (spent / maxMoveTimeSec) * 62);
                          const fill = isPrem
                            ? '#1baca6'
                            : m.classificationEffective === 'blunder'
                            ? '#ca3431'
                            : m.classificationEffective === 'mistake' ||
                              m.classificationEffective === 'miss'
                            ? '#e58f2a'
                            : m.classificationEffective === 'inaccuracy'
                            ? '#f7c631'
                            : '#629924';
                          return (
                            <rect
                              key={m.ply}
                              x={x}
                              y={70 - h}
                              width={barW}
                              height={h}
                              fill={fill}
                              opacity={i === plyIdx ? 1 : 0.8}
                            >
                              <title>
                                Move {m.moveNumber}
                                {m.color === 'w' ? '.' : '...'} {m.san}:{' '}
                                {isPrem ? 'Premove (0.0s)' : formatTimeSpent(spent)}
                              </title>
                            </rect>
                          );
                        })}
                        <line x1={currentMarkerX} y1="0" x2={currentMarkerX} y2="70" stroke="#3692e7" strokeWidth="2" />
                      </svg>
                    )}

                    {/* Chess.com-style Move Types Tally Table */}
                    <table className="tally-table">
                      <thead>
                        <tr>
                          <th>{report.white.name}</th>
                          <th>Move Type (Click to Jump)</th>
                          <th>{report.black.name}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {TALLY_ORDER.map((cls) => {
                          const wCount = report.summaryWhite.counts[cls] ?? 0;
                          const bCount = report.summaryBlack.counts[cls] ?? 0;
                          if (cls === 'solid_missed_line' && wCount + bCount === 0) return null;
                          const meta = CLASS_META[cls];
                          const hasAny = wCount + bCount > 0;
                          return (
                            <tr
                              key={cls}
                              className={`tally-row ${hasAny ? 'clickable' : ''}`}
                              onClick={() => hasAny && jumpToClassification(cls)}
                            >
                              <td className={`tally-count ${wCount === 0 ? 'zero' : ''}`}>{wCount}</td>
                              <td>
                                <div className="tally-label-cell">
                                  <span
                                    className="class-dot"
                                    style={{
                                      background: meta.color,
                                      color: meta.textColor ?? '#fff',
                                    }}
                                  >
                                    <ClassSymbolIcon cls={cls} size={11} />
                                  </span>
                                  <span>{meta.label}</span>
                                </div>
                              </td>
                              <td className={`tally-count ${bCount === 0 ? 'zero' : ''}`}>{bCount}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </>
                ) : (
                  <>
                    {/* Interactive Coach Card (switches to Step-by-Step Line Explainer when active) */}
                    {explainLine && currentExplainStep ? (
                      <div
                        className="coach-card"
                        style={{
                          borderLeftColor: explainLine.kind === 'best' ? '#629924' : '#e06c75',
                        }}
                      >
                        <CoachAvatar />
                        <div>
                          <div className="coach-title-row">
                            <h3 className="coach-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              {explainLine.kind === 'best' ? (
                                <><IconCompass size={15} /> Explaining Best Line</>
                              ) : (
                                <><IconBolt size={15} /> Explaining Threat</>
                              )}{' '}
                              (Step {explainStepIdx + 1}/{explainLine.steps.length})
                            </h3>
                            <button
                              className="li-btn"
                              style={{ borderColor: '#ca3431', color: '#ff8a80', padding: '4px 10px' }}
                              onClick={stopExplaining}
                            >
                              <IconX size={13} /> Stop Explaining
                            </button>
                          </div>

                          {/* Overall multi-move plan / threat summary */}
                          <div
                            style={{
                              fontSize: 12,
                              color: explainLine.kind === 'best' ? '#a4d96c' : '#ff9ea5',
                              background: explainLine.kind === 'best' ? '#23271e' : '#2b1e1f',
                              border: `1px solid ${explainLine.kind === 'best' ? '#3c4a2b' : '#6b3438'}`,
                              borderRadius: 3,
                              padding: '6px 8px',
                              marginBottom: 8,
                            }}
                          >
                            <strong>
                              {explainLine.kind === 'best' ? 'Overall Plan:' : 'What This Allows:'}
                            </strong>{' '}
                            {explainLine.summary}
                          </div>

                          {/* Clickable multi-move step pills */}
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 10 }}>
                            {explainLine.steps.map((st, idx) => (
                              <button
                                key={st.stepIndex}
                                className={`mode-btn ${idx === explainStepIdx ? 'active' : ''}`}
                                onClick={() => setExplainStepIdx(idx)}
                              >
                                {idx + 1}. {st.san}
                              </button>
                            ))}
                          </div>

                          {/* In-depth explanation for this exact step */}
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 700,
                              color: 'var(--li-text-bright)',
                              marginBottom: 4,
                            }}
                          >
                            {currentExplainStep.title}
                          </div>
                          <p className="coach-text">{currentExplainStep.explanation}</p>

                          {/* Move-by-move stepping controls */}
                          <div className="coach-actions">
                            <button
                              className="li-btn"
                              disabled={explainStepIdx === 0}
                              onClick={() => setExplainStepIdx((i) => Math.max(0, i - 1))}
                            >
                              ◀ Prev Step
                            </button>
                            {explainStepIdx < explainLine.steps.length - 1 ? (
                              <button
                                className="li-btn green"
                                onClick={() =>
                                  setExplainStepIdx((i) =>
                                    Math.min(explainLine.steps.length - 1, i + 1)
                                  )
                                }
                              >
                                Next Step ({explainLine.steps[explainStepIdx + 1].san}) ▶
                              </button>
                            ) : (
                              <button className="li-btn blue" onClick={stopExplaining}>
                                <IconCheck size={13} /> Done — Back to Game
                              </button>
                            )}
                            {explainLine.kind === 'threat' && currentMove.bestLineUci?.length > 0 && (
                              <button
                                className="li-btn green"
                                onClick={() => startExplaining('best')}
                              >
                                <IconCompass size={13} /> Explain Best Move ({currentMove.bestMoveSan})
                              </button>
                            )}
                            <button className="li-btn" onClick={stopExplaining}>
                              <IconX size={13} /> Stop Explaining
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div
                        className="coach-card"
                        style={{ borderLeftColor: currentMeta.color }}
                      >
                        <CoachAvatar />
                        <div>
                          <div className="coach-title-row">
                            <h3 className="coach-title">
                              <span
                                className="class-dot"
                                style={{
                                  background: currentMeta.color,
                                  color: currentMeta.textColor ?? '#fff',
                                  marginRight: 6,
                                  verticalAlign: 'middle',
                                }}
                              >
                                <ClassSymbolIcon cls={currentMove.classificationEffective} size={11} />
                              </span>
                              {currentMove.moveNumber}
                              {currentMove.color === 'w' ? '.' : '...'} {currentMove.san} —{' '}
                              {currentMove.coachHeadline}
                            </h3>
                            {currentMove.clockInfo?.timeSpentSec !== undefined && (
                              <span
                                className="clock-tag"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  background:
                                    currentMove.clockInfo.usageTag === 'overthought' ||
                                    currentMove.clockInfo.usageTag === 'rushed_error' ||
                                    currentMove.clockInfo.usageTag === 'premove_error'
                                      ? '#e58f2a'
                                      : currentMove.clockInfo.usageTag === 'smart_premove'
                                      ? '#2e4621'
                                      : '#2e2c29',
                                  color:
                                    currentMove.clockInfo.usageTag === 'overthought' ||
                                    currentMove.clockInfo.usageTag === 'rushed_error' ||
                                    currentMove.clockInfo.usageTag === 'premove_error'
                                      ? '#111'
                                      : currentMove.clockInfo.usageTag === 'smart_premove'
                                      ? '#c7f09b'
                                      : '#ececec',
                                }}
                              >
                                {currentMove.clockInfo.isPremove
                                  ? <><IconBolt size={11} /> Premove</>
                                  : <><IconClock size={11} /> {formatTimeSpent(currentMove.clockInfo.timeSpentSec)}</>}{' '}
                                · {formatClockSec(currentMove.clockInfo.clockAfterSec)}
                              </span>
                            )}
                          </div>

                          <p className="coach-text">{currentMove.coachExplanation}</p>

                          {isImprovableMove && currentMove.refutationLineSan?.[0] && (
                            <p
                              style={{
                                margin: '6px 0 0 0',
                                fontSize: 12.5,
                                color: '#e06c75',
                                fontWeight: 600,
                              }}
                            >
                              Opponent threat: {currentMove.refutationLineSan.slice(0, 3).join(' ')}
                            </p>
                          )}

                          {retryActive && retryFeedback && (
                            <p
                              style={{
                                margin: '8px 0 0 0',
                                fontSize: 13,
                                color: '#a4d96c',
                                fontWeight: 700,
                              }}
                            >
                              {retryFeedback}
                            </p>
                          )}

                          {/* Primary Coach Actions */}
                          <div className="coach-actions">
                            <button
                              className="li-btn green"
                              onClick={() => startExplaining('best')}
                            >
                              <IconCompass size={13} /> Explain Best Move ({currentMove.bestMoveSan})
                            </button>

                            {isImprovableMove && currentMove.refutationLineUci?.length > 0 && (
                              <button
                                className="li-btn red"
                                onClick={() => startExplaining('threat')}
                                title="Step through what this move allows your opponent to do"
                              >
                                <IconBolt size={13} /> Explain Threat
                                {currentMove.refutationLineSan?.[0]
                                  ? ` (${currentMove.refutationLineSan[0]})`
                                  : ''}
                              </button>
                            )}

                            {isImprovableMove && (
                              <button
                                className={`li-btn ${retryActive ? 'blue' : ''}`}
                                onClick={() => {
                                  const next = !retryActive;
                                  setRetryActive(next);
                                  setRetryHintSquare(null);
                                  setRetryFeedback(
                                    next ? 'Your turn! Find a better move on the board.' : ''
                                  );
                                }}
                              >
                                {retryActive ? <><IconX size={13} /> Exit Retry</> : <><IconRefresh size={13} /> Retry Move</>}
                              </button>
                            )}

                            <button
                              className={`li-btn ${exploreFen ? 'blue' : ''}`}
                              onClick={() => {
                                if (exploreFen) {
                                  setExploreFen(null);
                                  setExploreEval(null);
                                } else {
                                  startExploreMode(currentMove.fenAfter);
                                }
                              }}
                            >
                              {exploreFen ? <><IconX size={13} /> Back to Game</> : <><IconSearch size={13} /> Explore</>}
                            </button>

                            {practiceQueue.length > 0 && (
                              <button
                                className="li-btn green"
                                onClick={advancePracticeMistake}
                              >
                                {practiceIdx + 1 < practiceQueue.length
                                  ? `Next Mistake (${practiceIdx + 2}/${practiceQueue.length}) ▶`
                                  : <><IconCheck size={13} /> Finish Practice ({practiceSolved}/${practiceQueue.length})</>}
                              </button>
                            )}
                          </div>

                          {/* Compact optional / niche Coach tools */}
                          <div className="niche-tray inline">
                            <button
                              className={`niche-btn ${showDecode360 ? 'active' : autoShowDecode360 ? 'auto-active' : ''}`}
                              onClick={() => setShowDecode360((v) => !v)}
                              title={
                                showDecode360
                                  ? '360° Decode pinned ON (click to unpin)'
                                  : autoShowDecode360
                                  ? 'Auto-shown for this key moment (click to pin ON for all moves)'
                                  : 'DecodeChess-style 360° Position Breakdown'
                              }
                            >
                              <IconGrid size={12} /> 360° Decode
                            </button>
                            {retryActive && currentMove.bestMoveUci.length >= 2 && (
                              <button
                                className="niche-btn"
                                onClick={() =>
                                  setRetryHintSquare(currentMove.bestMoveUci.slice(0, 2))
                                }
                                title="Highlight the piece to move"
                              >
                                <IconLightbulb size={12} /> Hint
                              </button>
                            )}
                          </div>

                          {/* DecodeChess-style 360° Position Breakdown (hidden until toggled) */}
                          {decode360 && (
                            <div
                              style={{
                                marginTop: 8,
                                padding: '8px 10px',
                                background: '#171512',
                                border: '1px solid #302d29',
                                borderRadius: 4,
                                fontSize: 12,
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                              }}
                            >
                              <div style={{ color: '#8cc4f7', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                <IconGrid size={13} /> 360° Position Decode · {decode360.turnLabel}
                              </div>
                              {decode360.candidates.length > 0 && (
                                <div>
                                  <strong>Top Candidates:</strong>{' '}
                                  {decode360.candidates
                                    .map((c) => `${c.moveSan} (${c.evalText})`)
                                    .join(' · ')}
                                </div>
                              )}
                              <div>
                                <strong>Threat:</strong> {decode360.threatText}
                              </div>
                              <div>
                                <strong>Activity:</strong> {decode360.pieceActivity}
                              </div>
                              <div>
                                <strong>King Safety:</strong> {decode360.kingSafety}
                              </div>
                              <div>
                                <strong>Pawns:</strong> {decode360.pawnStructure}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* End-of-Game Personalized Coach Wrap-Up (shown when reaching the final move) */}
                    {plyIdx === report.moves.length - 1 && !explainLine && (
                      <div
                        className="coach-card"
                        style={{ borderLeftColor: '#3692e7', background: '#1c2329' }}
                      >
                        <CoachAvatar />
                        <div>
                          <h3 className="coach-title" style={{ marginBottom: 4, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <IconTrophy size={15} /> {generatePersonalizedWrapUp(report, profile, profileUser).headline}
                          </h3>
                          <p className="coach-text">
                            {generatePersonalizedWrapUp(report, profile, profileUser).message}
                          </p>
                          <div className="coach-actions">
                            <button
                              className="li-btn blue"
                              onClick={() => setActiveTab('profile')}
                            >
                              <IconBarChart size={13} /> View My Strengths & Weaknesses
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Guided Next / Key Moment Bar */}
                    <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                      {nextKeyMomentIdx !== -1 && (
                        <button
                          className="li-btn blue"
                          style={{ flex: 1, justifyContent: 'center' }}
                          onClick={() => jumpToPly(nextKeyMomentIdx)}
                        >
                          <IconStar size={13} /> Next Key Moment
                        </button>
                      )}
                      <button
                        className="li-btn green"
                        style={{ flex: 1, justifyContent: 'center' }}
                        disabled={plyIdx >= report.moves.length - 1}
                        onClick={() => jumpToPly(Math.min(report.moves.length - 1, plyIdx + 1))}
                      >
                        Next Move ▶
                      </button>
                    </div>

                    {/* Lichess Two-Column Move Table */}
                    <div className="li-movelist">
                      {moveRows.map((row) => (
                        <div key={row.num} className="li-move-row">
                          <div className="li-move-num">{row.num}</div>
                          {row.white ? (
                            <button
                              className={`li-move-cell ${row.white.idx === plyIdx ? 'active' : ''}`}
                              onClick={() => jumpToPly(row.white!.idx)}
                            >
                              <span>{row.white.m.san}</span>
                              <span
                                style={{
                                  color: CLASS_META[row.white.m.classificationEffective].color,
                                  fontWeight: 800,
                                  fontSize: 12,
                                }}
                              >
                                <ClassSymbolIcon cls={row.white.m.classificationEffective} size={11} />
                              </span>
                            </button>
                          ) : (
                            <div />
                          )}
                          {row.black ? (
                            <button
                              className={`li-move-cell ${row.black.idx === plyIdx ? 'active' : ''}`}
                              onClick={() => jumpToPly(row.black!.idx)}
                            >
                              <span>{row.black.m.san}</span>
                              <span
                                style={{
                                  color: CLASS_META[row.black.m.classificationEffective].color,
                                  fontWeight: 800,
                                  fontSize: 12,
                                }}
                              >
                                <ClassSymbolIcon cls={row.black.m.classificationEffective} size={11} />
                              </span>
                            </button>
                          ) : (
                            <div />
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
        </>
        )}
      </main>
    </div>
  );
};
