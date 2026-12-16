import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api as CgApi } from 'chessground/api';
import { Chess } from 'chess.js';
import {
  ALL_SKILL_KEYS,
  analyzeGame,
  analyzeGameStory,
  analyzePlayerHabits,
  buildEasyPluginApiRuntimeScript,
  buildVisualCoachArrows,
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
  isImportedGameId,
  looksLikePgn,
  parsePgnGame,
  type MessageKey,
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
import { isTtsSupported, speakCoachText, stopCoachSpeech } from './ttsEngine';
import { AdvancedInsightsPanel } from './AdvancedInsightsPanel';
import { PlayVsCoachPanel, type PlayCoachInitialPosition } from './PlayVsCoachPanel';
import { TrainingHubPanel, type TrainingHubTab } from './TrainingHubPanel';
import { TacticsMissedPanel } from './TacticsMissedPanel';
import { GifExportDialog } from './GifExportDialog';
import { PgnImportDialog, type PgnSide } from './PgnImportDialog';
import { FIRST_RUN_GAME_COUNT, OnboardingFlow } from './OnboardingFlow';
import { loadReviewSettings } from './reviewSettingsStore';
import { useI18n } from '../i18n/useI18n';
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
  IconActivity,
  IconAlertTriangle,
  IconArrowLeft,
  IconBarChart,
  IconBolt,
  IconBook,
  IconCheck,
  IconChevronDown,
  IconClock,
  IconCompass,
  IconCopy,
  IconEye,
  IconEyeOff,
  IconFilm,
  IconFlame,
  IconGrid,
  IconKeyboard,
  IconKnight,
  IconLightbulb,
  IconMessage,
  IconPause,
  IconPlay,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSkipBack,
  IconSkipForward,
  IconSliders,
  IconStar,
  IconTarget,
  IconTrendingUp,
  IconTrophy,
  IconUpload,
  IconDownload,
  IconVolume,
  IconVolumeOff,
  IconX,
} from '../components/Icons';
import { ChevronLeft, ChevronRight, PopMenu, PopMenuDivider, PopMenuItem } from './PopMenu';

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

/** Make a semantic (classification/status) colour readable as text on the page in light and dark themes. */
const onPage = (c: string) => `color-mix(in oklab, ${c} 75%, var(--c-font-clearer))`;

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

const CoachAvatar: React.FC<{ accentColor?: string; speaking?: boolean }> = ({
  accentColor,
  speaking,
}) => (
  <div
    className={`coach-avatar${speaking ? ' speaking' : ''}`}
    style={accentColor ? { borderColor: accentColor } : undefined}
    title={speaking ? 'Coach speaking...' : 'Game Review Coach'}
  >
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
      <path
        d="M12 3L9 7H7l1 4-2 2v3h12v-3l-2-2 1-4h-2l-3-4z"
        style={{ fill: 'var(--c-font-clear)' }}
      />
      <rect x="6" y="18" width="12" height="3" rx="1" fill={accentColor || 'var(--c-good)'} />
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

/** Games reviewed from pasted PGN, kept so they can be re-analyzed and shown from the right side. */
const IMPORTED_GAMES_KEY = 'outpost.importedGames.v1';
const MAX_IMPORTED_GAMES = 50;

interface ImportedGameRecord {
  game: LichessGame;
  side: PgnSide;
}

function loadImportedGames(): Record<string, ImportedGameRecord> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(IMPORTED_GAMES_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveImportedGame(record: ImportedGameRecord): void {
  const all = loadImportedGames();
  delete all[record.game.id];
  all[record.game.id] = record;
  const ids = Object.keys(all);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_IMPORTED_GAMES))) delete all[id];
  try {
    window.localStorage.setItem(IMPORTED_GAMES_KEY, JSON.stringify(all));
  } catch {
    // storage full: the review itself is still saved
  }
}

function resolveUserOrientation(
  report: Pick<GameReviewReport, 'white' | 'black'> & { gameId?: string },
  username: string
): 'white' | 'black' {
  if (report.gameId && isImportedGameId(report.gameId)) {
    const side = loadImportedGames()[report.gameId]?.side;
    if (side === 'white' || side === 'black') return side;
  }
  const clean = normalizeUsername(username).toLowerCase();
  if (!clean) return 'white';
  if (report.black.name.trim().toLowerCase() === clean) return 'black';
  return 'white';
}

export const ReviewApp: React.FC = () => {
  const { t, language, setLanguage } = useI18n();
  const [pgnDialog, setPgnDialog] = useState<{ text: string; error?: string } | null>(null);
  const [gifOpen, setGifOpen] = useState(false);
  /** Stays on until the welcome steps are finished, even after the username is saved in step 1. */
  const [onboardingActive, setOnboardingActive] = useState(false);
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
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('lichessreview_tts') === 'true';
    } catch {
      return false;
    }
  });
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const styleBeforeTtsRef = useRef<ExplanationStyle>('detailed');
  const lastTtsKeyRef = useRef<string>('');
  const lastSoundKeyRef = useRef<string>('');
  const [hideEvalBar, setHideEvalBar] = useState(false);
  const [graphMode, setGraphMode] = useState<'eval' | 'time'>('eval');
  const [pgnCopied, setPgnCopied] = useState(false);
  const [fenCopied, setFenCopied] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [showThreatArrows, setShowThreatArrows] = useState(false);
  const [showDecode360, setShowDecode360] = useState(false);
  const [autoPlay, setAutoPlay] = useState(false);
  const [explainAutoPlay, setExplainAutoPlay] = useState(false);
  const [showBestArrow, setShowBestArrow] = useState(true);
  const [showMoveBadges, setShowMoveBadges] = useState(true);
  const [showEngineLines, setShowEngineLines] = useState(false);
  const [keyMomentsOnly, setKeyMomentsOnly] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);
  // Play From Here (vs Stockfish Bot)
  const [playBotActive, setPlayBotActive] = useState(false);
  const [playCoachOpen, setPlayCoachOpen] = useState(false);
  const [coachInitialPosition, setCoachInitialPosition] = useState<PlayCoachInitialPosition | null>(null);
  const [trainingHubOpen, setTrainingHubOpen] = useState(false);
  const [trainingHubTab, setTrainingHubTab] = useState<TrainingHubTab>('plan');
  const [tacticsMissedOpen, setTacticsMissedOpen] = useState(false);
  const [tacticsRefreshKey, setTacticsRefreshKey] = useState(0);
  const [completedDrillIds, setCompletedDrillIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('lichessclient.completedDrills.v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const markDrillCompleted = (drillId: string) => {
    setCompletedDrillIds((prev) => {
      if (prev.includes(drillId)) return prev;
      const next = [...prev, drillId];
      try {
        window.localStorage.setItem('lichessclient.completedDrills.v1', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const openCoachWithPosition = (pos: PlayCoachInitialPosition | null) => {
    setTrainingHubOpen(false);
    setTacticsMissedOpen(false);
    setCoachInitialPosition(pos);
    setPlayCoachOpen(true);
  };
  const openTrainingHub = (tab: TrainingHubTab = 'plan') => {
    setPlayCoachOpen(false);
    setTacticsMissedOpen(false);
    setTrainingHubTab(tab);
    setTrainingHubOpen(true);
  };
  const openTacticsMissed = () => {
    setPlayCoachOpen(false);
    setTrainingHubOpen(false);
    setTacticsRefreshKey((k) => k + 1);
    setTacticsMissedOpen(true);
  };
  const [pluginHookTick, setPluginHookTick] = useState(0);
  const [playBotStartFen, setPlayBotStartFen] = useState<string>('');
  const [playBotFen, setPlayBotFen] = useState<string>('');
  const [playBotHistory, setPlayBotHistory] = useState<string[]>([]);
  const [playBotLastMove, setPlayBotLastMove] = useState<[string, string] | undefined>(undefined);
  const [playBotDepth, setPlayBotDepth] = useState<number>(8);
  const [playBotThinking, setPlayBotThinking] = useState(false);
  const [playBotStatus, setPlayBotStatus] = useState<string>('');
  const playBotReqIdRef = useRef(0);
  const wheelLockRef = useRef(0);

  const boardRef = useRef<HTMLDivElement | null>(null);
  const cgRef = useRef<CgApi | null>(null);
  /** The element the current Chessground instance draws into (it changes when the board remounts). */
  const cgElRef = useRef<HTMLElement | null>(null);
  const evaluatorRef = useRef<StandaloneEvaluator | null>(null);

  // Bootstrap Easy Scripting API + OutpostSDK runtime inside Game Review
  // so plugins can modify built-in Game Review on Linux, Windows, Extension, AND Android mobile!
  useEffect(() => {
    try {
      const w = window as unknown as {
        __lichessClientEasyApiReady?: boolean;
        __lichessClientReviewHooks?: {
          modifiers: Map<string, Record<string, (...args: unknown[]) => unknown>>;
          moveListeners: Map<string, Array<(ctx: unknown) => void>>;
          loadListeners: Map<string, Array<(ctx: unknown) => void>>;
          customArrows: Map<string, Array<{ orig: string; dest?: string; brush?: string }>>;
          notifyChanged: (() => void) | null;
        };
      };
      if (!w.__lichessClientEasyApiReady) {
        // Initialize runtime once for ReviewApp context
        new Function(buildEasyPluginApiRuntimeScript())();
      }
      w.__lichessClientReviewHooks = w.__lichessClientReviewHooks || {
        modifiers: new Map(),
        moveListeners: new Map(),
        loadListeners: new Map(),
        customArrows: new Map(),
        notifyChanged: null,
      };
      w.__lichessClientReviewHooks.notifyChanged = () => setPluginHookTick((t) => t + 1);
    } catch {
      // ignore runtime bootstrap errors
    }
  }, []);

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
      if (!clean) setOnboardingActive(true);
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

  const batchAnalyzeRecentGames = async (count = trainBatchCount, usernameOverride?: string) => {
    const u = (usernameOverride ?? profileUser).trim();
    if (!u) return;

    const token = await getSavedToken();
    const { lichessUsername: _ignored, ...savedSettings } = await loadReviewSettings();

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
        setTacticsRefreshKey((k) => k + 1);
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

  const runTrainingGameReview = async (trainingGame: LichessGame) => {
    setPlayCoachOpen(false);
    setError('');
    setProgressPct(10);
    setLoadingMsg('Analyzing your Play vs. Coach training game with Stockfish 19...');
    try {
      if (!evaluatorRef.current) {
        evaluatorRef.current = new StandaloneEvaluator();
      }
      const result = await analyzeGame(
        trainingGame,
        evaluatorRef.current,
        {
          mode: 'elo-auto',
          manualElo: trainingGame.white.rating ?? 1400,
          depth: 13,
          useCloudEval: false,
          explanationStyle: 'detailed',
          username: savedUsername || profileUser || 'You',
        },
        (p) => {
          setProgressPct(10 + Math.round((p.completed / Math.max(1, p.total)) * 88));
        }
      );
      setReport(result);
      setPlyIdx(0);
      setActiveTab('overview');
      setLoadingMsg('');
      setProgressPct(100);
    } catch (err) {
      setLoadingMsg('');
      setError(err instanceof Error ? err.message : 'Failed to analyze training game.');
    }
  };

  /** Reviews a game that came from pasted PGN rather than from Lichess. */
  const runImportedGameReview = async (record: ImportedGameRecord, forceReanalyze = false, usernameOverride?: string) => {
    const { game, side } = record;
    setError('');
    setPgnDialog(null);
    setProgressPct(5);
    setLoadingMsg('Checking local cache...');
    try {
      const activeUser = normalizeUsername(usernameOverride || savedUsername || profileUser || '');
      const cached = forceReanalyze ? null : await getReviewReport(game.id);
      if (cached && cached.moves[0]?.refutationLineSan !== undefined) {
        setReport(cached);
        setOrientation(resolveUserOrientation(cached, activeUser));
        setPlyIdx(0);
        setActiveTab('overview');
        setLoadingMsg('');
        setProgressPct(0);
        return;
      }
      const { lichessUsername: _ignored, ...savedSettings } = await loadReviewSettings();
      if (!evaluatorRef.current) {
        evaluatorRef.current = new StandaloneEvaluator();
      }
      // With "find me by name", the username decides the side; otherwise the chosen side does.
      const username =
        side === 'auto' ? activeUser : side === 'white' ? game.white.name : game.black.name;
      const reviewed = await analyzeGame(
        game,
        evaluatorRef.current,
        { ...savedSettings, username, perspective: side === 'auto' ? 'auto' : side, depth: 14, useCloudEval: true },
        (p) => {
          if (p.stage === 'engine' || p.stage === 'cloud') {
            setProgressPct(5 + Math.round((p.completed / Math.max(1, p.total)) * 90));
            setLoadingMsg(t('import.analyzing', { done: p.completed, total: p.total }));
          } else if (p.stage === 'classifying') {
            setProgressPct(98);
            setLoadingMsg('Building Coach Report...');
          }
        }
      );
      await saveReviewReport(reviewed);
      setReviewedIds((prev) => new Set([...prev, reviewed.gameId]));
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

  const runPgnReview = async (pgnText: string, side: PgnSide) => {
    const parsed = parsePgnGame(pgnText);
    if (!parsed.ok) {
      setPgnDialog({ text: pgnText, error: parsed.error });
      return;
    }
    if ('lichessGameId' in parsed) {
      setPgnDialog(null);
      setGameIdInput(parsed.lichessGameId);
      await runReview(parsed.lichessGameId);
      return;
    }
    const record: ImportedGameRecord = { game: parsed.game, side };
    saveImportedGame(record);
    setGameIdInput('');
    await runImportedGameReview(record, true);
  };

  const runReview = async (rawId: string, forceReanalyze = false, usernameOverride?: string) => {
    if (looksLikePgn(rawId)) {
      setPgnDialog({ text: rawId });
      return;
    }
    if (isImportedGameId(rawId.trim())) {
      const record = loadImportedGames()[rawId.trim()];
      if (record) {
        await runImportedGameReview(record, forceReanalyze, usernameOverride);
        return;
      }
    }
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
      const savedSettings: Partial<ReviewSettings> & { lichessUsername?: string } = await loadReviewSettings();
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
    playBotReqIdRef.current++;
    setExplainLine(null);
    setExplainStepIdx(0);
    setExplainAutoPlay(false);
    setExploreFen(null);
    setExploreEval(null);
    setPlayBotActive(false);
    setPlayBotThinking(false);
    setPlayBotStatus('');
    setRetryActive(false);
    setRetryHintSquare(null);
    setRetryFeedback('');
    setPracticeQueue([]);
    setPracticeIdx(0);
    setPracticeStepDone(false);
    setPlyIdx(idx);
    if (openReviewTab) setActiveTab('review');
  };

  const exitPlayVsBot = () => {
    playBotReqIdRef.current++;
    setPlayBotActive(false);
    setPlayBotThinking(false);
    setPlayBotStatus('');
  };

  const startPlayVsBot = (fen: string) => {
    playBotReqIdRef.current++;
    setExplainLine(null);
    setExplainAutoPlay(false);
    setRetryActive(false);
    setExploreFen(null);
    setExploreEval(null);
    setAutoPlay(false);
    setPlayBotActive(true);
    setPlayBotStartFen(fen);
    setPlayBotFen(fen);
    setPlayBotHistory([fen]);
    setPlayBotLastMove(undefined);
    setPlayBotThinking(false);
    const ch = new Chess(fen);
    setPlayBotStatus(
      ch.isGameOver()
        ? 'Position is already game over.'
        : `Your turn (${ch.turn() === 'w' ? 'White' : 'Black'}) — play any move against Stockfish!`
    );
  };

  const handlePlayBotUserMove = async (orig: string, dest: string) => {
    if (!playBotActive || playBotThinking || !playBotFen) return;
    const ch = new Chess(playBotFen);
    let mv = null;
    try {
      mv = ch.move({ from: orig, to: dest, promotion: 'q' });
    } catch {
      mv = null;
    }
    if (!mv) return;
    if (voiceEnabled) playMoveSound(mv.san, 'good');

    const afterUserFen = ch.fen();
    setPlayBotFen(afterUserFen);
    setPlayBotLastMove([orig, dest]);
    setPlayBotHistory((h) => [...h, afterUserFen]);

    if (ch.isCheckmate()) {
      setPlayBotStatus('Checkmate! You beat the Coach bot from this position!');
      return;
    }
    if (ch.isDraw()) {
      setPlayBotStatus('Game drawn!');
      return;
    }

    const reqId = ++playBotReqIdRef.current;
    setPlayBotThinking(true);
    setPlayBotStatus('Coach bot is thinking...');
    if (!evaluatorRef.current) {
      evaluatorRef.current = new StandaloneEvaluator();
    }
    try {
      const [res] = await evaluatorRef.current.evaluatePositions([afterUserFen], {
        depth: playBotDepth,
        multiPv: 1,
      });
      if (playBotReqIdRef.current !== reqId) return;
      const botUci = res?.lines?.[0]?.pv?.[0];
      if (!botUci || botUci.length < 4) {
        setPlayBotThinking(false);
        setPlayBotStatus('Bot has no legal moves.');
        return;
      }
      await new Promise((r) => window.setTimeout(r, 260));
      if (playBotReqIdRef.current !== reqId) return;

      const botChess = new Chess(afterUserFen);
      const botMv = botChess.move({
        from: botUci.slice(0, 2),
        to: botUci.slice(2, 4),
        promotion: botUci.length >= 5 ? (botUci[4] as 'q' | 'r' | 'b' | 'n') : 'q',
      });
      if (botMv) {
        if (voiceEnabled) playMoveSound(botMv.san, 'good');
        const nextFen = botChess.fen();
        setPlayBotFen(nextFen);
        setPlayBotLastMove([botMv.from, botMv.to]);
        setPlayBotHistory((h) => [...h, nextFen]);
        if (botChess.isCheckmate()) {
          setPlayBotStatus(`Checkmate (${botMv.san}) — click Reset or Undo to try again!`);
        } else if (botChess.isDraw()) {
          setPlayBotStatus(`Drawn after ${botMv.san}.`);
        } else {
          setPlayBotStatus(`Bot played ${botMv.san}. Your turn!`);
        }
      }
    } catch {
      setPlayBotStatus('Engine busy — try again.');
    } finally {
      if (playBotReqIdRef.current === reqId) {
        setPlayBotThinking(false);
      }
    }
  };

  const undoPlayBotMove = () => {
    if (playBotThinking) return;
    setPlayBotHistory((h) => {
      if (h.length <= 1) return h;
      const drop = h.length >= 3 ? 2 : 1;
      const nextHist = h.slice(0, h.length - drop);
      const targetFen = nextHist[nextHist.length - 1];
      setPlayBotFen(targetFen);
      setPlayBotLastMove(undefined);
      setPlayBotStatus('Undid last turn. Your move!');
      return nextHist;
    });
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

  // When TTS is enabled, enforce concise 'simple' explanation mode so the coach never rambles
  useEffect(() => {
    if (!ttsEnabled || !report) return;
    if ((report.settingsUsed.explanationStyle ?? 'detailed') !== 'simple') {
      const updated = regradeReport(report, { explanationStyle: 'simple' });
      setReport(updated);
      saveReviewReport(updated).catch(() => {});
    }
  }, [ttsEnabled, report?.gameId, report?.settingsUsed.explanationStyle]);

  // Optional Coach Text-to-Speech narration on the Review tab (always concise)
  useEffect(() => {
    if (!ttsEnabled || activeTab !== 'review') {
      stopCoachSpeech();
      setTtsSpeaking(false);
      return;
    }

    let key = '';
    let spokenText = '';

    if (currentExplainStep) {
      key = `explain:${explainLine?.kind}:${explainStepIdx}:${currentExplainStep.uci}`;
      spokenText = currentExplainStep.explanation;
    } else if (retryActive && retryFeedback) {
      key = `retry:${currentMove?.ply}:${retryFeedback}`;
      spokenText = retryFeedback;
    } else if (currentMove && report) {
      key = `move:${report.gameId}:${currentMove.ply}:${report.settingsUsed.explanationStyle ?? 'simple'}`;
      spokenText = `${currentMove.san}. ${currentMove.coachHeadline}. ${currentMove.coachExplanation}`;
    }

    if (!spokenText || lastTtsKeyRef.current === key) return;
    lastTtsKeyRef.current = key;
    speakCoachText(spokenText, setTtsSpeaking);
  }, [
    ttsEnabled,
    activeTab,
    report?.gameId,
    report?.settingsUsed.explanationStyle,
    currentMove?.ply,
    currentMove?.coachExplanation,
    currentExplainStep,
    explainLine?.kind,
    explainStepIdx,
    retryActive,
    retryFeedback,
  ]);

  // Auto-play follow-up line ("Show Moves" Chess.com style)
  useEffect(() => {
    if (!explainAutoPlay || !explainLine) return;
    if (explainStepIdx >= explainLine.steps.length - 1) {
      setExplainAutoPlay(false);
      return;
    }
    const t = window.setTimeout(() => {
      setExplainStepIdx((i) => Math.min(explainLine.steps.length - 1, i + 1));
    }, 1050);
    return () => window.clearTimeout(t);
  }, [explainAutoPlay, explainLine, explainStepIdx]);

  // Step forward/backward respecting Key Moments Only mode
  const stepReview = (dir: 1 | -1) => {
    if (!report) return;
    setAutoPlay(false);
    if (keyMomentsOnly && report.keyMoments.length > 0) {
      const kmIndices = report.keyMoments.map((p) => p - 1).sort((a, b) => a - b);
      if (dir === 1) {
        const next = kmIndices.find((i) => i > plyIdx);
        if (next !== undefined) jumpToPly(next);
      } else {
        const prev = [...kmIndices].reverse().find((i) => i < plyIdx);
        if (prev !== undefined) jumpToPly(prev);
      }
      return;
    }
    if (dir === 1) {
      jumpToPly(Math.min(report.moves.length - 1, plyIdx + 1));
    } else {
      jumpToPly(Math.max(0, plyIdx - 1));
    }
  };

  // Full Chess.com-style Keyboard Shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!report) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (showShortcuts) { setShowShortcuts(false); return; }
        if (playBotActive) { exitPlayVsBot(); return; }
        if (explainLine) { setExplainAutoPlay(false); stopExplaining(); return; }
        if (exploreFen) { setExploreFen(null); setExploreEval(null); return; }
        return;
      }
      if (explainLine) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setExplainAutoPlay(false);
          setExplainStepIdx((i) => Math.min(explainLine.steps.length - 1, i + 1));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setExplainAutoPlay(false);
          setExplainStepIdx((i) => Math.max(0, i - 1));
        } else if (e.key === ' ') {
          e.preventDefault();
          setExplainAutoPlay((v) => !v);
        }
        return;
      }
      if (playBotActive) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepReview(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepReview(-1);
      } else if (e.key === 'Home' || e.key === 'ArrowUp') {
        e.preventDefault();
        setAutoPlay(false);
        jumpToPly(0);
      } else if (e.key === 'End' || e.key === 'ArrowDown') {
        e.preventDefault();
        setAutoPlay(false);
        jumpToPly(report.moves.length - 1);
      } else if (e.key === ' ') {
        e.preventDefault();
        setAutoPlay((v) => !v);
      } else if (e.key.toLowerCase() === 'f') {
        setOrientation((o) => (o === 'white' ? 'black' : 'white'));
      } else if (e.key.toLowerCase() === 'b') {
        setShowBestArrow((v) => !v);
      } else if (e.key.toLowerCase() === 'k') {
        if (report.keyMoments.length > 0) {
          const nextPly = report.keyMoments.find((p) => p - 1 > plyIdx);
          jumpToPly(nextPly ? nextPly - 1 : report.keyMoments[0] - 1, true);
        }
      } else if (e.key.toLowerCase() === 'v' && isTtsSupported()) {
        toggleTts(!ttsEnabled);
      } else if (e.key.toLowerCase() === 'e' && currentMove) {
        startExplaining('best');
      } else if (e.key.toLowerCase() === 'r' && currentMove) {
        setActiveTab('review');
        setRetryActive((v) => {
          const next = !v;
          setRetryHintSquare(null);
          setRetryFeedback(next ? 'Your turn! Find a better move on the board.' : '');
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, plyIdx, explainLine, playBotActive, exploreFen, showShortcuts, keyMomentsOnly, ttsEnabled, currentMove]);

  // Update Chessground board
  useEffect(() => {
    if (!boardRef.current) return;
    // The board element is unmounted while Play vs. Coach is open; when it comes back, the old
    // Chessground instance still points at the detached element, so draw into the new one.
    if (!cgRef.current || cgElRef.current !== boardRef.current) {
      cgRef.current?.destroy();
      cgRef.current = Chessground(boardRef.current, {
        orientation,
        animation: { enabled: true, duration: 220 },
      });
      cgElRef.current = boardRef.current;
    }
    if (!currentMove) return;

    // Play From Here (vs Stockfish Coach Bot) takes over the board cleanly
    if (playBotActive && playBotFen) {
      const botChess = new Chess(playBotFen);
      const dests = new Map<string, string[]>();
      if (!playBotThinking && !botChess.isGameOver()) {
        for (const m of botChess.moves({ verbose: true })) {
          const list = dests.get(m.from) ?? [];
          list.push(m.to);
          dests.set(m.from, list);
        }
      }
      cgRef.current.set({
        fen: playBotFen,
        orientation,
        lastMove: playBotLastMove as [never, never] | undefined,
        drawable: { autoShapes: [] },
        movable: {
          free: false,
          color:
            !playBotThinking && !botChess.isGameOver()
              ? botChess.turn() === 'w'
                ? 'white'
                : 'black'
              : undefined,
          dests: dests as never,
          events: {
            after: (orig, dest) => {
              void handlePlayBotUserMove(orig, dest);
            },
          },
        },
      });
      return;
    }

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

    if (!retryActive) {
      // Smart visual coaching arrows:
      // Green = better / more precise move ("what piece goes where")
      // Blue = "why" follow-up / tactical target arrow
      // Red = opponent refutation / hanging piece danger
      // Yellow = missed free piece highlight
      const smartArrows = buildVisualCoachArrows(currentMove, {
        showBest: showBestArrow,
        showWhy: showBestArrow,
        showThreats: effectiveShowThreatArrows || isImprovableMove,
      });
      for (const a of smartArrows) {
        shapes.push({
          orig: a.orig as never,
          ...(a.dest ? { dest: a.dest as never } : {}),
          brush: a.brush,
        });
      }

      // Append any custom arrows registered by plugins modifying Game Review
      const reg = (
        window as unknown as {
          __lichessClientReviewHooks?: {
            modifiers: Map<string, { addBoardArrows?: (ctx: unknown) => Array<{ orig: string; dest?: string; brush?: string }> }>;
            customArrows: Map<string, Array<{ orig: string; dest?: string; brush?: string }>>;
          };
        }
      ).__lichessClientReviewHooks;
      if (reg) {
        const hookCtx = {
          ply: currentMove.ply,
          moveNumber: currentMove.moveNumber,
          color: currentMove.color,
          san: currentMove.san,
          uci: currentMove.uci,
          classification: currentMove.classificationEffective,
          bestMoveSan: currentMove.bestMoveSan,
          bestMoveUci: currentMove.bestMoveUci,
          headline: currentMove.coachHeadline,
          explanation: currentMove.coachExplanation,
          evalText: formatEvalBarText(currentMove),
          fenBefore: currentMove.fenBefore,
          fenAfter: currentMove.fenAfter,
        };
        for (const mod of reg.modifiers.values()) {
          if (typeof mod?.addBoardArrows === 'function') {
            try {
              const extra = mod.addBoardArrows(hookCtx);
              if (Array.isArray(extra)) {
                for (const a of extra) {
                  if (a?.orig) {
                    shapes.push({
                      orig: a.orig as never,
                      ...(a.dest ? { dest: a.dest as never } : {}),
                      brush: a.brush || 'blue',
                    });
                  }
                }
              }
            } catch {
              // ignore plugin hook error
            }
          }
        }
        for (const list of reg.customArrows.values()) {
          for (const a of list) {
            if (a?.orig) {
              shapes.push({
                orig: a.orig as never,
                ...(a.dest ? { dest: a.dest as never } : {}),
                brush: a.brush || 'blue',
              });
            }
          }
        }
      }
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
    showBestArrow,
    playBotActive,
    playBotFen,
    playBotThinking,
    playBotLastMove,
    pluginHookTick,
    playCoachOpen,
    trainingHubOpen,
    tacticsMissedOpen,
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

  const toggleTts = (next: boolean) => {
    setTtsEnabled(next);
    lastTtsKeyRef.current = '';
    try {
      window.localStorage.setItem('lichessreview_tts', String(next));
    } catch {
      // ignore storage restrictions
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      chrome.storage.sync.set({ ttsEnabled: next });
    }

    if (next) {
      const currentStyle = report?.settingsUsed.explanationStyle ?? 'detailed';
      styleBeforeTtsRef.current = currentStyle;
      if (currentStyle !== 'simple') {
        switchExplanationStyle('simple');
      }
    } else {
      stopCoachSpeech();
      setTtsSpeaking(false);
      if (styleBeforeTtsRef.current === 'detailed') {
        switchExplanationStyle('detailed');
      }
    }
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

  // Fire plugin onReviewLoaded listeners when a report loads
  useEffect(() => {
    if (!report) return;
    const reg = (
      window as unknown as {
        __lichessClientReviewHooks?: {
          loadListeners: Map<string, Array<(ctx: unknown) => void>>;
        };
      }
    ).__lichessClientReviewHooks;
    if (!reg) return;
    const payload = {
      gameId: report.gameId,
      white: report.white.name,
      black: report.black.name,
      accuracyWhite: report.summaryWhite.accuracy,
      accuracyBlack: report.summaryBlack.accuracy,
      moveCount: report.moves.length,
      speed: report.speed,
    };
    for (const listeners of reg.loadListeners.values()) {
      for (const fn of listeners) {
        try {
          fn(payload);
        } catch {
          // ignore plugin listener error
        }
      }
    }
  }, [report?.gameId, pluginHookTick]);

  // Compute active visual coach arrows & plugin Coach overrides + custom panel sections for current move
  const {
    effectiveCoachHeadline,
    effectiveCoachExplanation,
    pluginPanelSections,
    activeVisualArrows,
  } = useMemo(() => {
    if (!currentMove) {
      return {
        effectiveCoachHeadline: '',
        effectiveCoachExplanation: '',
        pluginPanelSections: [] as Array<{ id: string; title: string; lines: string[]; accentColor?: string }>,
        activeVisualArrows: [] as ReturnType<typeof buildVisualCoachArrows>,
      };
    }

    const moveIsImprovable =
      currentMove.classificationEffective === 'inaccuracy' ||
      currentMove.classificationEffective === 'mistake' ||
      currentMove.classificationEffective === 'miss' ||
      currentMove.classificationEffective === 'blunder';

    const arrows = buildVisualCoachArrows(currentMove, {
      showBest: showBestArrow,
      showWhy: showBestArrow,
      showThreats: effectiveShowThreatArrows || moveIsImprovable,
    });

    let headline = currentMove.coachHeadline;
    let explanation = currentMove.coachExplanation;
    const sections: Array<{ id: string; title: string; lines: string[]; accentColor?: string }> = [];

    const reg = (
      window as unknown as {
        __lichessClientReviewHooks?: {
          modifiers: Map<
            string,
            {
              modifyCoachNote?: (ctx: unknown) => { headline?: string; explanation?: string } | void;
              addPanelSection?: (ctx: unknown) => { title: string; lines: string[]; accentColor?: string } | null | void;
            }
          >;
          moveListeners: Map<string, Array<(ctx: unknown) => void>>;
        };
      }
    ).__lichessClientReviewHooks;

    if (reg) {
      const hookCtx = {
        ply: currentMove.ply,
        moveNumber: currentMove.moveNumber,
        color: currentMove.color,
        san: currentMove.san,
        uci: currentMove.uci,
        classification: currentMove.classificationEffective,
        bestMoveSan: currentMove.bestMoveSan,
        bestMoveUci: currentMove.bestMoveUci,
        headline,
        explanation,
        evalText: formatEvalBarText(currentMove),
        fenBefore: currentMove.fenBefore,
        fenAfter: currentMove.fenAfter,
      };
      for (const [pluginId, mod] of reg.modifiers.entries()) {
        if (typeof mod?.modifyCoachNote === 'function') {
          try {
            const res = mod.modifyCoachNote({ ...hookCtx, headline, explanation });
            if (res && typeof res.headline === 'string') headline = res.headline;
            if (res && typeof res.explanation === 'string') explanation = res.explanation;
          } catch {
            // ignore plugin error
          }
        }
        if (typeof mod?.addPanelSection === 'function') {
          try {
            const sec = mod.addPanelSection({ ...hookCtx, headline, explanation });
            if (sec && typeof sec.title === 'string' && Array.isArray(sec.lines)) {
              sections.push({
                id: pluginId,
                title: sec.title,
                lines: sec.lines.map((l) => String(l)),
                accentColor: sec.accentColor,
              });
            }
          } catch {
            // ignore plugin error
          }
        }
      }
    }

    return {
      effectiveCoachHeadline: headline,
      effectiveCoachExplanation: explanation,
      pluginPanelSections: sections,
      activeVisualArrows: arrows,
    };
  }, [currentMove, showBestArrow, effectiveShowThreatArrows, pluginHookTick]);

  // Dispatch plugin move listeners in an effect (never inside useMemo) to avoid
  // StrictMode double-fire and render-phase state updates.
  useEffect(() => {
    if (!currentMove) return;
    const reg = (
      window as unknown as {
        __lichessClientReviewHooks?: {
          moveListeners: Map<string, Array<(ctx: unknown) => void>>;
        };
      }
    ).__lichessClientReviewHooks;
    if (!reg) return;
    const hookCtx = {
      ply: currentMove.ply,
      moveNumber: currentMove.moveNumber,
      color: currentMove.color,
      san: currentMove.san,
      uci: currentMove.uci,
      fenBefore: currentMove.fenBefore,
      fenAfter: currentMove.fenAfter,
      bestMoveSan: currentMove.bestMoveSan,
      bestMoveUci: currentMove.bestMoveUci,
      classification: currentMove.classificationEffective,
      epLoss: currentMove.epLoss,
      motifs: currentMove.motifs,
      headline: effectiveCoachHeadline,
      explanation: effectiveCoachExplanation,
    };
    for (const listeners of reg.moveListeners.values()) {
      for (const fn of listeners) {
        try {
          fn(hookCtx);
        } catch {
          // ignore plugin listener error
        }
      }
    }
  }, [currentMove, effectiveCoachHeadline, effectiveCoachExplanation]);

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
      <header
        className={`li-header${
          typeof window !== 'undefined' &&
          new URLSearchParams(window.location.search).get('embed') === 'android' &&
          report
            ? ' android-embed-hidden'
            : ''
        }`}
      >
        <div className="li-brand">
          {typeof window !== 'undefined' &&
            (
              window as unknown as {
                lichessReviewDesktop?: {
                  backToLichess?: () => void;
                  openPlugins?: (tab?: 'installed' | 'directory' | 'submit') => void;
                };
              }
            ).lichessReviewDesktop?.backToLichess && (
              <>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() =>
                    (
                      window as unknown as { lichessReviewDesktop?: { backToLichess?: () => void } }
                    ).lichessReviewDesktop?.backToLichess?.()
                  }
                  title="Return to Lichess (Alt+B)"
                >
                  <IconArrowLeft size={14} /> Lichess
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() =>
                    (
                      window as unknown as {
                        lichessReviewDesktop?: {
                          openPlugins?: (tab?: 'installed' | 'directory' | 'submit') => void;
                        };
                      }
                    ).lichessReviewDesktop?.openPlugins?.('installed')
                  }
                  title="Manage or submit plugins (Ctrl+Shift+P)"
                >
                  <IconGrid size={14} /> Plugins
                </button>
              </>
            )}
          <span className="li-brand-wordmark">
            <IconKnight size={22} />
            <span>
              outpost<span className="li-brand-tld">.review</span>
            </span>
          </span>
          {(savedUsername || report?.speed || engineStatus) && (
            <span className="li-header-meta" title={engineStatus ? `Engine: ${engineStatus.label}` : undefined}>
              {savedUsername && (
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  title="Your Lichess username (used to place you on the bottom of the board). Click to change."
                >
                  @{savedUsername}
                </button>
              )}
              {report?.speed && <>{savedUsername ? ' · ' : ''}{report.speed}</>}
              {engineStatus && <>{savedUsername || report?.speed ? ' · ' : ''}{engineStatus.label}</>}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {(playCoachOpen || trainingHubOpen || tacticsMissedOpen) && (
            <button
              type="button"
              className="li-btn"
              onClick={() => {
                setPlayCoachOpen(false);
                setCoachInitialPosition(null);
                setTrainingHubOpen(false);
                setTacticsMissedOpen(false);
              }}
              title="Close the trainer and return to the game review"
            >
              <IconArrowLeft size={13} /> Back to Review
            </button>
          )}
          <PopMenu
            title="Training: Play vs. Coach, Training Hub, Tactics I Missed"
            buttonClassName="li-btn"
            label={
              <>
                <IconTarget size={13} /> Train <IconChevronDown size={12} />
              </>
            }
          >
            {(close) => (
              <>
                <PopMenuItem
                  icon={<IconKnight size={14} />}
                  label="Play vs. Coach"
                  checked={playCoachOpen || undefined}
                  title="Play an offline guided training game against Personality Bots with live Coach feedback"
                  onClick={() => {
                    close();
                    openCoachWithPosition(null);
                  }}
                />
                <PopMenuItem
                  icon={<IconTrophy size={14} />}
                  label="Training Hub"
                  checked={trainingHubOpen || undefined}
                  title="Personal Training Plan, My Mistakes spaced-repetition puzzles, Endgame Drills & Vision Trainer"
                  onClick={() => {
                    close();
                    openTrainingHub('plan');
                  }}
                />
                <PopMenuItem
                  icon={<IconTarget size={14} />}
                  label="Tactics I Missed"
                  checked={tacticsMissedOpen || undefined}
                  title="Drill every tactic you missed across reviewed & coach-trained games with spot-rate overview"
                  onClick={() => {
                    close();
                    openTacticsMissed();
                  }}
                />
              </>
            )}
          </PopMenu>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              runReview(gameIdInput);
            }}
            style={{ display: 'flex', gap: 6 }}
          >
            <input
              className="li-header-input"
              value={gameIdInput}
              onChange={(e) => setGameIdInput(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text');
                if (looksLikePgn(pasted)) {
                  e.preventDefault();
                  setPgnDialog({ text: pasted });
                }
              }}
              placeholder={t('import.placeholder')}
            />
            <button type="submit" className="li-btn green" disabled={!savedUsername}>
              {t('import.review')}
            </button>
            <PopMenu title="More import options" label={<IconChevronDown size={14} />}>
              {(close) => (
                <>
                  <PopMenuItem
                    icon={<IconUpload size={14} />}
                    label={t('import.pgnButton')}
                    disabled={!savedUsername}
                    onClick={() => {
                      close();
                      setPgnDialog({ text: '' });
                    }}
                  />
                  {report && (
                    <PopMenuItem
                      icon={<IconRefresh size={14} />}
                      label={t('import.reanalyze')}
                      title="Force fresh Stockfish 19 re-analysis"
                      onClick={() => {
                        close();
                        runReview(report.gameId, true);
                      }}
                    />
                  )}
                </>
              )}
            </PopMenu>
          </form>
        </div>
      </header>

      {pgnDialog && (
        <PgnImportDialog
          initialText={pgnDialog.text}
          error={pgnDialog.error}
          t={t}
          onClose={() => setPgnDialog(null)}
          onSubmit={(text, side) => void runPgnReview(text, side)}
        />
      )}
      {gifOpen && report && (
        <GifExportDialog report={report} orientation={orientation} classColors={CLASS_META} t={t} onClose={() => setGifOpen(false)} />
      )}

      <main className="li-shell">
        {playCoachOpen ? (
          <PlayVsCoachPanel
            key={`${coachInitialPosition?.fen ?? 'standard'}:${coachInitialPosition?.botId ?? 'default'}`}
            username={savedUsername || profileUser || undefined}
            initialPosition={coachInitialPosition}
            onDrillCompleted={markDrillCompleted}
            onClose={() => {
              setPlayCoachOpen(false);
              setCoachInitialPosition(null);
            }}
            onAnalyzeTrainingGame={(g) => void runTrainingGameReview(g)}
          />
        ) : tacticsMissedOpen ? (
          <TacticsMissedPanel
            username={savedUsername || profileUser || ''}
            refreshKey={tacticsRefreshKey}
            isTrainingCoach={isTraining}
            onTrainCoach={() => void batchAnalyzeRecentGames(trainBatchCount)}
            onStartCoachSession={(pos) => openCoachWithPosition(pos)}
            onOpenGameReview={(gid) => {
              setTacticsMissedOpen(false);
              void runReview(gid);
            }}
            onClose={() => setTacticsMissedOpen(false)}
          />
        ) : trainingHubOpen ? (
          <TrainingHubPanel
            username={savedUsername || profileUser || ''}
            profile={profile}
            modeFilter={profileModeFilter}
            initialTab={trainingHubTab}
            completedDrillIds={completedDrillIds}
            onStartCoachSession={(pos) => openCoachWithPosition(pos)}
            onOpenGameReview={(gid) => {
              setTrainingHubOpen(false);
              void runReview(gid);
            }}
            onClose={() => setTrainingHubOpen(false)}
          />
        ) : (
          <>
        {onboardingActive || (usernameLoaded && !savedUsername) ? (
          <OnboardingFlow
            t={t}
            language={language}
            setLanguage={setLanguage}
            initialUsername={usernameDraft}
            pendingGame={Boolean(gameIdInput)}
            saveUsername={(raw) => persistUsername(raw)}
            usernameError={usernameError}
            onFinish={({ username, reviewRecent }) => {
              setOnboardingActive(false);
              if (gameIdInput) {
                void runReview(gameIdInput, false, username);
              } else if (reviewRecent) {
                setActiveTab('profile');
                void batchAnalyzeRecentGames(FIRST_RUN_GAME_COUNT, username);
              }
            }}
          />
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
            style={{ padding: 14, marginBottom: 16, borderColor: 'var(--c-bad)', color: 'var(--c-bad-text)' }}
          >
            {error}
          </div>
        )}

        {!report && syncingMsg && (
          <div className="li-panel" style={{ padding: 14, marginBottom: 16, display: 'flex', gap: 10, alignItems: 'center' }}>
            <span style={{ flex: 1, color: 'var(--c-good-text)' }}>{syncingMsg}</span>
            {isTraining && (
              <button type="button" className="li-btn" onClick={() => (trainCancelRef.current = true)}>
                Stop
              </button>
            )}
          </div>
        )}

        {report && currentMove && currentMeta && (
          <div className="li-grid">
            {/* LEFT COLUMN: (Mobile Coach Strip) + Board + Vertical Eval Bar + Player Clocks */}
            <div className="board-column">
              {/* Chess.com-style compact Coach Strip directly above the board on mobile so users never have to scroll to read Coach commentary */}
              <div
                className="mobile-coach-strip"
                style={{
                  borderLeftColor:
                    explainLine && currentExplainStep
                      ? explainLine.kind === 'best'
                        ? 'var(--c-good)'
                        : '#e06c75'
                      : currentMeta.color,
                }}
              >
                {explainLine && currentExplainStep ? (
                  <div className="mobile-coach-body">
                    <div className="mobile-coach-head">
                      <span className="mobile-coach-title">
                        {explainLine.kind === 'best' ? 'Best Line' : 'Threat'} ({explainStepIdx + 1}/
                        {explainLine.steps.length}): {currentExplainStep.san}
                      </span>
                      <div className="mobile-coach-meta">
                        <button
                          type="button"
                          className="mobile-coach-chip green"
                          onClick={() => {
                            if (explainStepIdx >= explainLine.steps.length - 1) {
                              setExplainStepIdx(0);
                              setExplainAutoPlay(true);
                            } else {
                              setExplainAutoPlay((v) => !v);
                            }
                          }}
                        >
                          {explainAutoPlay ? 'Pause' : 'Play'}
                        </button>
                        <button
                          type="button"
                          className="mobile-coach-chip"
                          disabled={explainStepIdx === 0}
                          onClick={() => {
                            setExplainAutoPlay(false);
                            setExplainStepIdx((i) => Math.max(0, i - 1));
                          }}
                          title="Previous step"
                        >
                          <ChevronLeft size={12} />
                        </button>
                        <button
                          type="button"
                          className="mobile-coach-chip"
                          disabled={explainStepIdx >= explainLine.steps.length - 1}
                          onClick={() => {
                            setExplainAutoPlay(false);
                            setExplainStepIdx((i) => Math.min(explainLine.steps.length - 1, i + 1));
                          }}
                          title="Next step"
                        >
                          <ChevronRight size={12} />
                        </button>
                        <button
                          type="button"
                          className="mobile-coach-chip red"
                          onClick={stopExplaining}
                          title="Stop explaining"
                        >
                          <IconX size={12} />
                        </button>
                      </div>
                    </div>
                    <p className="mobile-coach-text">{currentExplainStep.explanation}</p>
                  </div>
                ) : (
                  <>
                    <div className="mobile-coach-avatar">
                      <CoachAvatar accentColor={currentMeta.color} speaking={ttsSpeaking} />
                    </div>
                    <div className="mobile-coach-body">
                      <div className="mobile-coach-head">
                        <span className="mobile-coach-title">
                          <span
                            className="class-dot"
                            style={{
                              background: currentMeta.color,
                              color: currentMeta.textColor ?? '#fff',
                            }}
                          >
                            <ClassSymbolIcon cls={currentMove.classificationEffective} size={10} />
                          </span>
                          <strong>
                            {currentMove.moveNumber}
                            {currentMove.color === 'w' ? '.' : '...'} {currentMove.san}
                          </strong>
                          <span className="mobile-coach-headline">{effectiveCoachHeadline}</span>
                        </span>
                        <div className="mobile-coach-meta">
                          <span className="coach-eval-pill">{formatEvalBarText(currentMove)}</span>
                          {isTtsSupported() && (
                            <button
                              type="button"
                              className={`coach-tts-chip ${ttsEnabled ? 'active' : ''}`}
                              onClick={() => toggleTts(!ttsEnabled)}
                              title="Toggle Coach Voice"
                            >
                              {ttsEnabled ? <IconVolume size={11} /> : <IconVolumeOff size={11} />}
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="mobile-coach-text">
                        {retryActive && retryFeedback ? retryFeedback : effectiveCoachExplanation}
                      </p>
                      <div className="mobile-coach-actions">
                        <button
                          type="button"
                          className="mobile-coach-chip green"
                          onClick={() => startExplaining('best')}
                        >
                          Best: {currentMove.bestMoveSan}
                        </button>
                        {isImprovableMove && currentMove.refutationLineUci?.length > 0 && (
                          <button
                            type="button"
                            className="mobile-coach-chip red"
                            onClick={() => startExplaining('threat')}
                          >
                            Threat{currentMove.refutationLineSan?.[0] ? `: ${currentMove.refutationLineSan[0]}` : ''}
                          </button>
                        )}
                        {isImprovableMove && (
                          <button
                            type="button"
                            className={`mobile-coach-chip ${retryActive ? 'blue' : ''}`}
                            onClick={() => {
                              const next = !retryActive;
                              setRetryActive(next);
                              setRetryHintSquare(null);
                              setRetryFeedback(next ? 'Your turn! Find a better move on the board.' : '');
                            }}
                          >
                            {retryActive ? 'Exit Retry' : 'Retry'}
                          </button>
                        )}
                        {retryActive && currentMove.bestMoveUci?.length >= 4 && (
                          <button
                            type="button"
                            className="mobile-coach-chip green"
                            onClick={() => {
                              const sq = currentMove.bestMoveUci.slice(0, 2);
                              setRetryHintSquare(sq);
                              setRetryFeedback(`Hint: look closely at your piece on ${sq}!`);
                            }}
                          >
                            <IconLightbulb size={11} /> Hint
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {topPlayer && (
                <div className="player-bar top">
                  <span>
                    <strong>{topPlayer.name}</strong>{' '}
                    <span style={{ color: 'var(--li-muted)' }}>({topPlayer.rating ?? '?'})</span>
                    {topCaptured.length > 0 && (
                      <span style={{ marginLeft: 8, letterSpacing: 1, fontSize: 13, color: 'var(--c-font-clear)' }}>
                        {topCaptured.join('')}
                      </span>
                    )}
                    {topMatAdv > 0 && (
                      <span style={{ marginLeft: 6, color: 'var(--c-good-text)', fontWeight: 700, fontSize: 12 }}>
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

                <div
                  className="board-outer"
                  onWheel={(e) => {
                    if (!report || playBotActive || explainLine) return;
                    const now = Date.now();
                    if (now - wheelLockRef.current < 90) return;
                    wheelLockRef.current = now;
                    if (e.deltaY > 0) stepReview(1);
                    else if (e.deltaY < 0) stepReview(-1);
                  }}
                >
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
                  {badgePos && showMoveBadges && !playBotActive && (
                    <div
                      key={`${currentMove.ply}-${currentMove.classificationEffective}`}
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
                      <span style={{ marginLeft: 8, letterSpacing: 1, fontSize: 13, color: 'var(--c-font-clear)' }}>
                        {bottomCaptured.join('')}
                      </span>
                    )}
                    {bottomMatAdv > 0 && (
                      <span style={{ marginLeft: 6, color: 'var(--c-good-text)', fontWeight: 700, fontSize: 12 }}>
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
                  <ChevronLeft size={15} />
                </button>
                <button
                  className="li-btn"
                  onClick={() => { setAutoPlay(false); jumpToPly(Math.min(report.moves.length - 1, plyIdx + 1)); }}
                  title="Next move (→)"
                >
                  <ChevronRight size={15} />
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
                  title="Flip board (F)"
                >
                  <IconRefresh size={13} />
                </button>
              </div>

              {/* Board toolbar: the few most-used toggles + one settings menu (like Lichess's analysis menu) */}
              <div className="board-tools">
                <button
                  type="button"
                  className={`icon-btn ${autoPlay ? 'active' : ''}`}
                  onClick={() => setAutoPlay((v) => !v)}
                  title={autoPlay ? 'Pause auto-play (Space)' : 'Auto-play moves like a replay (Space)'}
                >
                  {autoPlay ? <IconPause size={15} /> : <IconPlay size={15} />}
                </button>
                <button
                  type="button"
                  className={`icon-btn ${showBestArrow ? 'active' : ''}`}
                  onClick={() => setShowBestArrow((v) => !v)}
                  title="Toggle green Best Move arrow on board (Shortcut: B)"
                >
                  <IconCompass size={15} />
                </button>
                <button
                  type="button"
                  className={`icon-btn ${showEngineLines ? 'active' : ''}`}
                  onClick={() => setShowEngineLines((v) => !v)}
                  title="Show Stockfish top engine lines (MultiPV)"
                >
                  <IconBarChart size={15} />
                </button>
                <button
                  type="button"
                  className={`icon-btn ${hideEvalBar ? 'active' : retryActive ? 'auto-active' : ''}`}
                  onClick={() => setHideEvalBar((v) => !v)}
                  title={
                    hideEvalBar
                      ? 'Eval Bar pinned hidden (click to show)'
                      : retryActive
                      ? 'Auto-hidden during Retry/Practice Mode'
                      : 'Hide Eval Bar (Blind Mode)'
                  }
                >
                  {hideEvalBar || retryActive ? <IconEyeOff size={15} /> : <IconEye size={15} />}
                </button>
                <span className="spacer" />
                <PopMenu title="Board settings & tools" label={<IconSettings size={15} />} up>
                  {(close) => (
                    <>
                      <PopMenuDivider label="Board" />
                      <PopMenuItem
                        icon={<IconFlame size={14} />}
                        label="Square control heatmap"
                        checked={showHeatmap}
                        auto={autoShowHeatmap}
                        title={
                          showHeatmap
                            ? 'Square Control Heatmap pinned ON (click to unpin)'
                            : autoShowHeatmap
                            ? 'Auto-shown for this positional move (click to pin ON for all moves)'
                            : 'Square Control Heatmap (Green=You, Red=Opponent, Yellow=Contested)'
                        }
                        onClick={() => setShowHeatmap((v) => !v)}
                      />
                      <PopMenuItem
                        icon={<IconTarget size={14} />}
                        label="Threat arrows"
                        checked={showThreatArrows}
                        auto={autoShowThreatArrow}
                        title={
                          showThreatArrows
                            ? 'Threat Arrows pinned ON (click to unpin)'
                            : autoShowThreatArrow
                            ? 'Auto-shown for this move’s threat (click to pin ON for all moves)'
                            : "Show red arrow for opponent's top threat"
                        }
                        onClick={() => setShowThreatArrows((v) => !v)}
                      />
                      <PopMenuItem
                        icon={<IconStar size={14} />}
                        label="Move badges"
                        checked={showMoveBadges}
                        title="Toggle move classification badges on the board"
                        onClick={() => setShowMoveBadges((v) => !v)}
                      />
                      <PopMenuDivider label="Sound" />
                      <PopMenuItem
                        icon={voiceEnabled ? <IconVolume size={14} /> : <IconVolumeOff size={14} />}
                        label="Move sounds"
                        checked={voiceEnabled}
                        title="Toggle Lichess Classic Chess Sound FX"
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
                      />
                      {isTtsSupported() && (
                        <PopMenuItem
                          icon={<IconMessage size={14} />}
                          label="Coach voice"
                          hint="V"
                          checked={ttsEnabled}
                          title="Optional Coach Text-to-Speech (automatically uses short responses so Coach never rambles)"
                          onClick={() => toggleTts(!ttsEnabled)}
                        />
                      )}
                      <PopMenuDivider />
                      <PopMenuItem
                        icon={fenCopied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                        label={fenCopied ? 'FEN copied' : 'Copy FEN'}
                        title="Copy current position FEN"
                        onClick={() => {
                          if (currentFenForMaterial) {
                            navigator.clipboard?.writeText(currentFenForMaterial).then(() => {
                              setFenCopied(true);
                              setTimeout(() => setFenCopied(false), 1500);
                            });
                          }
                        }}
                      />
                      <PopMenuItem
                        icon={<IconKeyboard size={14} />}
                        label="Keyboard shortcuts"
                        hint="?"
                        onClick={() => {
                          close();
                          setShowShortcuts(true);
                        }}
                      />
                    </>
                  )}
                </PopMenu>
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
                <span style={{ fontSize: 11, color: 'var(--li-muted)' }}>Coach</span>
                <select
                  className="mode-btn"
                  value={report.settingsUsed.mode}
                  title="How strictly the Coach grades moves"
                  onChange={(e) => {
                    const m = e.target.value as ReviewMode;
                    if (m === 'elo-manual') switchMode('elo-manual', report.settingsUsed.manualElo || 800);
                    else switchMode(m);
                  }}
                >
                  <option value="classic">Classic</option>
                  <option value="elo-auto">Reasonable for Elo (Auto)</option>
                  <option value="elo-manual">Manual Elo</option>
                </select>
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
                  onClick={() => {
                    const nextStyle =
                      (report.settingsUsed.explanationStyle ?? 'detailed') === 'simple'
                        ? 'detailed'
                        : 'simple';
                    if (nextStyle === 'detailed' && ttsEnabled) {
                      // Turning back to detailed automatically turns off TTS so it never rambles
                      styleBeforeTtsRef.current = 'detailed';
                      toggleTts(false);
                      return;
                    }
                    switchExplanationStyle(nextStyle);
                  }}
                  title={
                    ttsEnabled
                      ? 'Short responses active while Coach Voice (TTS) is on. Click to switch to Detailed (turns Voice off).'
                      : 'Toggle Simple beginner-friendly one-line explanations vs Detailed in-depth coaching'
                  }
                >
                  {(report.settingsUsed.explanationStyle ?? 'detailed') === 'simple'
                    ? <><IconSliders size={11} /> {ttsEnabled ? 'Simple (TTS)' : 'Simple'}</>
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
                        <IconDownload size={13} /> Grab All Games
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
                          style={{ marginLeft: 'auto', borderColor: 'var(--c-bad)', color: 'var(--c-bad-text)' }}
                          onClick={() => {
                            trainCancelRef.current = true;
                          }}
                        >
                          <IconX size={13} /> Stop Training
                        </button>
                      ) : (
                        <div style={{ display: 'flex', gap: 6, marginLeft: 'auto', flexWrap: 'wrap' }}>
                          <button
                            className="li-btn blue"
                            onClick={() => batchAnalyzeRecentGames(trainBatchCount)}
                          >
                            <IconBolt size={13} /> Train on {trainBatchCount} {GAMEMODE_LABEL[profileModeFilter]}
                          </button>
                          <button
                            className="li-btn"
                            onClick={openTacticsMissed}
                            title="View your tactical spot-rate overview and drill tactics you missed across all reviewed & trained games"
                          >
                            <IconTarget size={13} /> Tactics I Missed
                          </button>
                        </div>
                      )}
                    </div>

                    {syncingMsg && (
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--c-good-text)',
                          marginBottom: 10,
                          padding: '6px 8px',
                          background: 'var(--c-good-tint)',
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
                        <div className="coach-card" style={{ borderLeftColor: 'var(--c-primary)' }}>
                          <CoachAvatar />
                          <div>
                            <h3 className="coach-title" style={{ marginBottom: 4 }}>
                              {GAMEMODE_LABEL[profileModeFilter]} Profile (
                              {activeSummary?.gamesAnalyzed ?? 0} games analyzed)
                            </h3>
                            <div style={{ fontSize: 11, color: 'var(--li-muted)', marginBottom: 8 }}>
                              {profileModeFilter === 'bullet'
                                ? 'Tracked separately from your other speeds.'
                                : 'Bullet games are left out of Overall.'}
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
                                        background: 'var(--c-bg-zebra)',
                                        border: '1px solid var(--c-border-page)',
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
                                      ? 'var(--c-primary)'
                                      : tr.status === 'strength'
                                      ? 'var(--c-good)'
                                      : tr.status === 'weakness'
                                      ? '#e58f2a'
                                      : 'var(--c-font-dimmer)';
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
                                          <strong style={{ color: onPage(badgeColor), display: 'inline-flex', alignItems: 'center', gap: 3 }}>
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
                                          background: 'var(--c-bg-low)',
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

                    {/* Coach Behavioral Habits & Patterns Built on You */}
                    {(() => {
                      const habits = analyzePlayerHabits(profile, profileModeFilter);
                      const activeSummary = profile?.byMode?.[profileModeFilter];
                      if (!activeSummary || activeSummary.gamesAnalyzed === 0) return null;
                      return (
                        <div className="coach-card" style={{ borderLeftColor: '#e58f2a', marginBottom: 10 }}>
                          <CoachAvatar />
                          <div style={{ width: '100%' }}>
                            <h3 className="coach-title" style={{ marginBottom: 4 }}>
                              Coach Notes &amp; Habits ({GAMEMODE_LABEL[profileModeFilter]})
                            </h3>
                            {habits.length > 0 ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                                {habits.map((h) => {
                                  const isStrength = h.kind === 'strength';
                                  const accent = isStrength
                                    ? '#81b64c'
                                    : h.severity === 'high'
                                    ? '#e06c75'
                                    : h.severity === 'medium'
                                    ? '#e58f2a'
                                    : '#d4b24c';
                                  return (
                                    <div
                                      key={h.id}
                                      style={{
                                        padding: '7px 9px',
                                        background: 'var(--c-bg-zebra)',
                                        border: `1px solid ${isStrength ? 'var(--c-good-tint-border)' : 'color-mix(in srgb, #e58f2a 35%, transparent)'}`,
                                        borderLeft: `3px solid ${accent}`,
                                        borderRadius: 3,
                                      }}
                                    >
                                      <div
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'space-between',
                                          gap: 8,
                                          flexWrap: 'wrap',
                                          marginBottom: 2,
                                        }}
                                      >
                                        <strong style={{ fontSize: 12.5, color: 'var(--li-text-bright)' }}>
                                          {h.title}
                                        </strong>
                                        <span
                                          style={{
                                            fontSize: 10,
                                            fontWeight: 700,
                                            textTransform: 'uppercase',
                                            padding: '1px 6px',
                                            borderRadius: 999,
                                            background: isStrength
                                              ? 'var(--c-good-tint)'
                                              : 'color-mix(in srgb, #e58f2a 16%, transparent)',
                                            color: onPage(accent),
                                          }}
                                        >
                                          {isStrength
                                            ? 'Strength'
                                            : h.severity === 'high'
                                            ? 'High Priority'
                                            : 'Habit to Fix'}
                                        </span>
                                      </div>
                                      <div style={{ fontSize: 11, color: 'var(--c-font-dim)', marginBottom: 3 }}>
                                        {h.statLine}
                                      </div>
                                      <div style={{ fontSize: 12, color: 'var(--c-font-clear)', lineHeight: 1.4 }}>
                                        {h.coachingTip}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="coach-text" style={{ margin: 0 }}>
                                No major recurring habit leaks detected yet in {GAMEMODE_LABEL[profileModeFilter]}.
                                Review a few more games so the Coach can build a deeper pattern profile on your
                                premoves, clock discipline, conversion, and tactics.
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Diamond+ Multi-Game Advanced Insights Dashboard */}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
                      <button
                        type="button"
                        className="li-btn"
                        onClick={() => openCoachWithPosition(null)}
                        title="Live guided training game against Personality Bots with Coach feedback"
                      >
                        <IconKnight size={13} /> Play vs. Coach
                      </button>
                    </div>
                    <details className="calm-section">
                      <summary>
                        <span className="chev"><IconChevronDown size={13} /></span>
                        <IconActivity size={13} /> Deep insights
                      </summary>
                      <AdvancedInsightsPanel
                        username={savedUsername || profileUser}
                        snapshots={profile?.snapshots ?? []}
                        syncedGames={savedUserGames}
                        modeFilter={profileModeFilter}
                      />
                    </details>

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
                              op.winPct >= 55 ? 'var(--c-good)' : op.winPct <= 40 ? 'var(--c-bad)' : 'var(--c-primary)';
                            return (
                              <div key={op.openingName} style={{ fontSize: 12 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                                  <span style={{ color: 'var(--li-text-bright)', fontWeight: 600 }}>
                                    {op.openingName}
                                  </span>
                                  <span>
                                    <strong style={{ color: onPage(barColor) }}>{op.winPct}%</strong>{' '}
                                    <span style={{ color: 'var(--li-muted)' }}>
                                      ({op.wins}W-{op.draws}D-{op.losses}L · {op.games})
                                    </span>
                                  </span>
                                </div>
                                <div
                                  style={{
                                    height: 4,
                                    background: 'var(--c-bg-low)',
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
                          {profileUser || 'this username'}. Click <strong>Grab All Games</strong>{' '}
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
                                borderBottom: '1px solid var(--c-border-page)',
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
                                  color: isRev ? 'var(--c-good-text)' : 'var(--c-primary-text)',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                }}
                              >
                                {isRev ? <><IconCheck size={12} /> Reviewed</> : <>Review <ChevronRight size={12} /></>}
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
                                <span style={{ color: 'var(--c-good-text)', marginTop: 2 }}>
                                  <IconCheck size={13} />
                                </span>
                                <span>{line}</span>
                              </p>
                            ))}
                            <p
                              className="coach-text"
                              style={{ margin: 0, display: 'flex', alignItems: 'flex-start', gap: 6 }}
                            >
                              <span style={{ color: onPage('#e58f2a'), marginTop: 2 }}>
                                <IconAlertTriangle size={13} />
                              </span>
                              <span>{coachSummary.workOn}</span>
                            </p>
                            <div className="overview-meta-line" style={{ margin: '2px 0 0', fontSize: 11 }}>
                              <button
                                type="button"
                                className="link-btn"
                                onClick={() => setActiveTab('profile')}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                <IconBarChart size={11} />
                                {coachSummary.baselineGamesCount >= 2 && coachSummary.baselineModeLabel
                                  ? `Personalized from ${coachSummary.baselineGamesCount} ${coachSummary.baselineModeLabel} games`
                                  : 'Personalize the Coach in My Profile'}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Opening + storyline as two quiet one-liners (links jump to the move) */}
                    {(report.opening?.name || gameStory) && (
                      <div className="overview-meta-line" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                        {report.opening?.name && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            <IconBook size={13} />
                            <strong style={{ color: 'var(--c-font-clear)' }}>
                              {report.opening.eco ? `${report.opening.eco} · ` : ''}
                              {report.opening.name}
                            </strong>
                            {gameStory?.openingDeviation && (
                              <>
                                {' · '}
                                <button
                                  type="button"
                                  className="link-btn"
                                  onClick={() => jumpToPly(gameStory.openingDeviation!.moveIdx, true)}
                                  title={`Jump to the first move out of opening book theory (${gameStory.openingDeviation.verdict})`}
                                  style={{
                                    color:
                                      gameStory.openingDeviation.verdict === 'error'
                                        ? 'var(--c-bad-text)'
                                        : gameStory.openingDeviation.verdict === 'dubious'
                                        ? onPage('#f7c631')
                                        : undefined,
                                  }}
                                >
                                  left book at {gameStory.openingDeviation.moveNumber}
                                  {gameStory.openingDeviation.color === 'w' ? '.' : '...'}
                                  {gameStory.openingDeviation.san} ({gameStory.openingDeviation.moverName})
                                </button>
                              </>
                            )}
                          </span>
                        )}
                        {gameStory && (
                          <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 5, flexWrap: 'wrap' }}>
                            <GameArcIcon arc={gameStory.arc} size={13} />
                            <strong style={{ color: 'var(--c-font-clear)' }}>{gameStory.arcLabel}:</strong>
                            <span>{gameStory.summary}</span>
                            {gameStory.turningPoint && (
                              <button
                                type="button"
                                className="link-btn"
                                onClick={() => jumpToPly(gameStory.turningPoint!.moveIdx, true)}
                                title="Jump to the biggest turning point"
                              >
                                Turning point: {gameStory.turningPoint.moveNumber}. {gameStory.turningPoint.san}
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                    )}

                    {/* One primary action, secondary actions stay small */}
                    <div className="overview-actions">
                      <button
                        className="chesscom-next-btn"
                        onClick={() => {
                          const firstMoment =
                            report.keyMoments.length > 0 ? report.keyMoments[0] - 1 : 0;
                          jumpToPly(firstMoment, true);
                        }}
                      >
                        <IconPlay size={14} /> Start Review
                      </button>
                      <button
                        className="li-btn"
                        style={{ alignSelf: 'stretch' }}
                        onClick={startPracticeAllMistakes}
                        title="Replay each of your mistakes and find the better move"
                      >
                        <IconTarget size={14} /> Practice Mistakes
                      </button>
                      <PopMenu
                        title="Share & export"
                        buttonClassName="li-btn"
                        label={
                          <>
                            <IconDownload size={14} />
                            <IconChevronDown size={12} />
                          </>
                        }
                      >
                        {(close) => (
                          <>
                            <PopMenuItem
                              icon={pgnCopied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                              label={pgnCopied ? 'PGN copied' : 'Copy Coach PGN'}
                              title="Copy full Stockfish + Coach annotated PGN for Lichess Studies"
                              onClick={() => {
                                const pgn = exportAnnotatedPgn(report);
                                navigator.clipboard?.writeText(pgn).then(() => {
                                  setPgnCopied(true);
                                  setTimeout(() => setPgnCopied(false), 2000);
                                });
                              }}
                            />
                            <PopMenuItem
                              icon={summaryCopied ? <IconCheck size={14} /> : <IconMessage size={14} />}
                              label={summaryCopied ? 'Summary copied' : 'Copy share summary'}
                              title="Copy a shareable Game Review summary"
                              onClick={() => {
                                const w = report.summaryWhite;
                                const b = report.summaryBlack;
                                const text = [
                                  `Lichess Game Review — ${report.white.name} vs ${report.black.name}`,
                                  `Accuracy: White ${w.accuracy.toFixed(1)}% (Est. ${w.estimatedRating}) | Black ${b.accuracy.toFixed(1)}% (Est. ${b.estimatedRating})`,
                                  `Brilliant: ${w.counts.brilliant ?? 0}/${b.counts.brilliant ?? 0} · Great: ${w.counts.great ?? 0}/${b.counts.great ?? 0} · Best: ${w.counts.best ?? 0}/${b.counts.best ?? 0} · Blunders: ${w.counts.blunder ?? 0}/${b.counts.blunder ?? 0}`,
                                  isImportedGameId(report.gameId) ? report.url : `https://lichess.org/${report.gameId}`,
                                ]
                                  .filter(Boolean)
                                  .join('\n');
                                navigator.clipboard?.writeText(text).then(() => {
                                  setSummaryCopied(true);
                                  setTimeout(() => setSummaryCopied(false), 2000);
                                });
                              }}
                            />
                            <PopMenuItem
                              icon={<IconFilm size={14} />}
                              label={t('gif.button')}
                              title={t('gif.help')}
                              onClick={() => {
                                close();
                                setGifOpen(true);
                              }}
                            />
                          </>
                        )}
                      </PopMenu>
                    </div>

                    {/* Side-by-side Chess.com-style Accuracy & Rating Cards */}
                    <div className="acc-grid">
                      <div className="acc-box">
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--li-text-bright)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#ececec', border: '1px solid var(--c-font-dimmer)' }} />
                          {report.white.name}
                        </div>
                        <div>
                          <span className="acc-pill-white">{report.summaryWhite.accuracy.toFixed(1)}</span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--li-muted)' }}>
                          Game Rating <strong style={{ color: 'var(--li-text-bright)' }}>{report.summaryWhite.estimatedRating}</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'center', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                          {report.summaryWhite.phases.map((p) => (
                            <span key={p.phase} className="phase-pill">
                              {p.phase.slice(0, 3).toUpperCase()} <strong>{p.grade}</strong>
                            </span>
                          ))}
                        </div>
                        {report.summaryWhite.avgTimePerMoveSec !== undefined && (
                          <div style={{ fontSize: 11, color: 'var(--li-muted)', marginTop: 5 }}>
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
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--li-text-bright)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#1c1a18', border: '1px solid var(--c-font-dimmer)' }} />
                          {report.black.name}
                        </div>
                        <div>
                          <span className="acc-pill-black">{report.summaryBlack.accuracy.toFixed(1)}</span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--li-muted)' }}>
                          Game Rating <strong style={{ color: 'var(--li-text-bright)' }}>{report.summaryBlack.estimatedRating}</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'center', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                          {report.summaryBlack.phases.map((p) => (
                            <span key={p.phase} className="phase-pill">
                              {p.phase.slice(0, 3).toUpperCase()} <strong>{p.grade}</strong>
                            </span>
                          ))}
                        </div>
                        {report.summaryBlack.avgTimePerMoveSec !== undefined && (
                          <div style={{ fontSize: 11, color: 'var(--li-muted)', marginTop: 5 }}>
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
                      <span
                        style={{ fontSize: 11, color: 'var(--li-muted)', fontWeight: 600 }}
                        title={
                          graphMode === 'eval'
                            ? 'Click the graph to jump to a move'
                            : 'Green = good · Amber = mistake · Red = blunder · Cyan = premove. Click to jump.'
                        }
                      >
                        {graphMode === 'eval' || !hasClockData ? 'Evaluation' : 'Time per move'}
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
                          background: 'var(--c-bg-input)',
                          borderRadius: 3,
                          border: '1px solid var(--li-border)',
                          cursor: 'pointer',
                        }}
                      >
                        <polygon points={evalGraphArea.fill} style={{ fill: 'color-mix(in srgb, var(--c-font-clearer) 16%, transparent)' }} />
                        <line x1="0" y1="35" x2="400" y2="35" style={{ stroke: 'var(--c-border-light)' }} strokeDasharray="3 3" />
                        <polyline fill="none" style={{ stroke: 'var(--c-font-clear)' }} strokeWidth="1.8" points={evalGraphArea.line} />
                        <line x1={currentMarkerX} y1="0" x2={currentMarkerX} y2="70" style={{ stroke: 'var(--c-primary)' }} strokeWidth="2" />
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
                          background: 'var(--c-bg-input)',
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
                        <line x1={currentMarkerX} y1="0" x2={currentMarkerX} y2="70" style={{ stroke: 'var(--c-primary)' }} strokeWidth="2" />
                      </svg>
                    )}

                    {/* Chess.com-style Move Types Tally Table */}
                    <table className="tally-table">
                      <thead>
                        <tr>
                          <th>{report.white.name}</th>
                          <th title="Click a row to jump to that kind of move">Moves</th>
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
                                  <span>{t(`class.${cls}` as MessageKey)}</span>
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
                          borderLeftColor: explainLine.kind === 'best' ? 'var(--c-good)' : '#e06c75',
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
                              type="button"
                              className="icon-btn"
                              onClick={() => {
                                setExplainAutoPlay(false);
                                stopExplaining();
                              }}
                              title="Stop explaining (Esc)"
                            >
                              <IconX size={15} />
                            </button>
                          </div>

                          {/* Overall multi-move plan / threat summary */}
                          <div
                            style={{
                              fontSize: 12,
                              color: explainLine.kind === 'best' ? 'var(--c-good-text)' : 'var(--c-bad-text)',
                              background: explainLine.kind === 'best' ? 'var(--c-good-tint)' : 'var(--c-bad-tint)',
                              border: `1px solid ${explainLine.kind === 'best' ? 'var(--c-good-tint-border)' : 'var(--c-bad-tint-border)'}`,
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

                          {/* Move-by-move stepping controls + Chess.com "Show Moves" Auto-Play */}
                          <div className="coach-actions">
                            <button
                              className={`li-btn ${explainAutoPlay ? 'blue' : 'green'}`}
                              onClick={() => {
                                if (explainStepIdx >= explainLine.steps.length - 1) {
                                  setExplainStepIdx(0);
                                  setExplainAutoPlay(true);
                                } else {
                                  setExplainAutoPlay((v) => !v);
                                }
                              }}
                              title="Auto-play the continuation line on the board (Space)"
                            >
                              {explainAutoPlay ? <><IconPause size={13} /> Pause Line</> : <><IconPlay size={13} /> Show Moves</>}
                            </button>
                            <button
                              className="li-btn"
                              disabled={explainStepIdx === 0}
                              onClick={() => {
                                setExplainAutoPlay(false);
                                setExplainStepIdx((i) => Math.max(0, i - 1));
                              }}
                              title="Previous step"
                            >
                              <ChevronLeft size={13} />
                            </button>
                            {explainStepIdx < explainLine.steps.length - 1 ? (
                              <button
                                className="li-btn"
                                onClick={() => {
                                  setExplainAutoPlay(false);
                                  setExplainStepIdx((i) =>
                                    Math.min(explainLine.steps.length - 1, i + 1)
                                  );
                                }}
                              >
                                Next ({explainLine.steps[explainStepIdx + 1].san}) <ChevronRight size={13} />
                              </button>
                            ) : (
                              <button
                                className="li-btn blue"
                                onClick={() => {
                                  setExplainAutoPlay(false);
                                  stopExplaining();
                                }}
                              >
                                <IconCheck size={13} /> Done
                              </button>
                            )}
                            {explainLine.kind === 'threat' && currentMove.bestLineUci?.length > 0 && (
                              <button
                                className="li-btn green"
                                onClick={() => {
                                  setExplainAutoPlay(false);
                                  startExplaining('best');
                                }}
                              >
                                <IconCompass size={13} /> Best ({currentMove.bestMoveSan})
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div
                        className="coach-card"
                        style={{ borderLeftColor: currentMeta.color }}
                      >
                        <CoachAvatar accentColor={currentMeta.color} speaking={ttsSpeaking} />
                        <div className="coach-bubble">
                          <div className="coach-title-row">
                            <h3 className="coach-title" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
                              <span className="coach-move-pill">
                                <span
                                  className="class-dot"
                                  style={{
                                    background: currentMeta.color,
                                    color: currentMeta.textColor ?? '#fff',
                                  }}
                                >
                                  <ClassSymbolIcon cls={currentMove.classificationEffective} size={11} />
                                </span>
                                {currentMove.moveNumber}
                                {currentMove.color === 'w' ? '.' : '...'} {currentMove.san}
                              </span>
                              <span>{effectiveCoachHeadline}</span>
                            </h3>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span className="coach-eval-pill" title="Position evaluation after this move">
                                {formatEvalBarText(currentMove)}
                              </span>
                              {isTtsSupported() && (
                                <button
                                  type="button"
                                  className={`coach-tts-chip ${ttsEnabled ? 'active' : ''}`}
                                  onClick={() => toggleTts(!ttsEnabled)}
                                  title={
                                    ttsEnabled
                                      ? 'Coach Voice (TTS) is ON using short responses. Click to mute.'
                                      : 'Turn ON Coach Voice (TTS) — automatically uses short responses'
                                  }
                                >
                                  {ttsEnabled ? <IconVolume size={11} /> : <IconVolumeOff size={11} />}
                                  {ttsEnabled ? (ttsSpeaking ? 'Speaking' : 'Voice On') : 'Voice'}
                                </button>
                              )}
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
                                        ? 'var(--c-good-tint)'
                                        : 'var(--c-bg-zebra2)',
                                    color:
                                      currentMove.clockInfo.usageTag === 'overthought' ||
                                      currentMove.clockInfo.usageTag === 'rushed_error' ||
                                      currentMove.clockInfo.usageTag === 'premove_error'
                                        ? '#111'
                                        : currentMove.clockInfo.usageTag === 'smart_premove'
                                        ? 'var(--c-good-text)'
                                        : 'var(--c-font-clearer)',
                                  }}
                                >
                                  {currentMove.clockInfo.isPremove
                                    ? <><IconBolt size={11} /> Premove</>
                                    : <><IconClock size={11} /> {formatTimeSpent(currentMove.clockInfo.timeSpentSec)}</>}{' '}
                                  · {formatClockSec(currentMove.clockInfo.clockAfterSec)}
                                </span>
                              )}
                            </div>
                          </div>

                          <p className="coach-text">{effectiveCoachExplanation}</p>

                          {!retryActive && activeVisualArrows.length > 0 && (
                            <div
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                gap: 8,
                                marginTop: 6,
                                fontSize: 11,
                                color: 'var(--li-muted)',
                              }}
                            >
                              {activeVisualArrows.some((a) => a.brush === 'green') && (
                                <span style={{ color: 'var(--c-good-text)' }}><span className="swatch" style={{ background: 'currentColor', borderRadius: '50%', border: 0, width: 8, height: 8 }} /> Better move</span>
                              )}
                              {activeVisualArrows.some((a) => a.brush === 'blue') && (
                                <span style={{ color: 'var(--c-primary-text)' }}><span className="swatch" style={{ background: 'currentColor', borderRadius: '50%', border: 0, width: 8, height: 8 }} /> Why / target</span>
                              )}
                              {activeVisualArrows.some((a) => a.brush === 'red') && (
                                <span style={{ color: 'var(--c-bad-text)' }}><span className="swatch" style={{ background: 'currentColor', borderRadius: '50%', border: 0, width: 8, height: 8 }} /> Opponent threat</span>
                              )}
                              {activeVisualArrows.some((a) => a.brush === 'yellow') && (
                                <span style={{ color: onPage('#f7c631') }}><span className="swatch" style={{ background: 'currentColor', borderRadius: '50%', border: 0, width: 8, height: 8 }} /> Free target</span>
                              )}
                            </div>
                          )}

                          {pluginPanelSections.map((sec) => (
                            <div
                              key={sec.id}
                              style={{
                                marginTop: 8,
                                padding: '7px 9px',
                                borderRadius: 4,
                                background: 'var(--li-inset)',
                                border: `1px solid ${sec.accentColor || 'var(--li-border)'}`,
                                borderLeft: `3px solid ${sec.accentColor || 'var(--c-good)'}`,
                                fontSize: 12,
                              }}
                            >
                              <div style={{ fontWeight: 700, color: 'var(--li-text-bright)', marginBottom: 3 }}>
                                {sec.title}
                              </div>
                              {sec.lines.map((line, i) => (
                                <div key={i} style={{ color: 'var(--li-text)', lineHeight: 1.35 }}>
                                  {line}
                                </div>
                              ))}
                            </div>
                          ))}

                          {isImprovableMove && currentMove.refutationLineSan?.[0] && (
                            <p
                              style={{
                                margin: '6px 0 0 0',
                                fontSize: 12.5,
                                color: 'var(--c-bad-text)',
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
                                color: 'var(--c-good-text)',
                                fontWeight: 700,
                              }}
                            >
                              {retryFeedback}
                            </p>
                          )}

                          {/* Coach actions: 1–2 primary buttons, the rest in a "More" menu */}
                          <div className="coach-actions" style={{ alignItems: 'center' }}>
                            <button
                              className="li-btn green"
                              onClick={() => startExplaining('best')}
                              title="Step through the best line (E)"
                            >
                              <IconCompass size={13} /> Explain Best Move ({currentMove.bestMoveSan})
                            </button>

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
                                title="Find a better move on the board (R)"
                              >
                                {retryActive ? <><IconX size={13} /> Exit Retry</> : <><IconRefresh size={13} /> Retry Move</>}
                              </button>
                            )}

                            {retryActive && currentMove.bestMoveUci?.length >= 4 && (
                              <button
                                className="li-btn"
                                onClick={() => {
                                  const sq = currentMove.bestMoveUci.slice(0, 2);
                                  setRetryHintSquare(sq);
                                  setRetryFeedback(`Hint: check your piece on ${sq}!`);
                                }}
                                title="Highlight the piece to move"
                              >
                                <IconLightbulb size={13} /> Hint
                              </button>
                            )}

                            {exploreFen && (
                              <button
                                className="li-btn blue"
                                onClick={() => {
                                  setExploreFen(null);
                                  setExploreEval(null);
                                }}
                              >
                                <IconX size={13} /> Back to Game
                              </button>
                            )}

                            {practiceQueue.length > 0 && (
                              <button
                                className="li-btn green"
                                onClick={advancePracticeMistake}
                              >
                                {practiceIdx + 1 < practiceQueue.length
                                  ? <>Next Mistake ({practiceIdx + 2}/{practiceQueue.length}) <ChevronRight size={13} /></>
                                  : <><IconCheck size={13} /> Finish Practice ({practiceSolved}/{practiceQueue.length})</>}
                              </button>
                            )}

                            <PopMenu
                              title="More coach tools"
                              buttonClassName="li-btn"
                              align="left"
                              label={
                                <>
                                  More <IconChevronDown size={12} />
                                </>
                              }
                            >
                              {(close) => (
                                <>
                                  {isImprovableMove && currentMove.refutationLineUci?.length > 0 && (
                                    <PopMenuItem
                                      icon={<IconBolt size={14} />}
                                      label={`Explain threat${currentMove.refutationLineSan?.[0] ? ` (${currentMove.refutationLineSan[0]})` : ''}`}
                                      title="Step through what this move allows your opponent to do"
                                      onClick={() => {
                                        close();
                                        startExplaining('threat');
                                      }}
                                    />
                                  )}
                                  <PopMenuItem
                                    icon={exploreFen ? <IconX size={14} /> : <IconSearch size={14} />}
                                    label={exploreFen ? 'Back to game' : 'Explore this position'}
                                    title="Try your own moves from here with live Stockfish eval"
                                    onClick={() => {
                                      close();
                                      if (exploreFen) {
                                        setExploreFen(null);
                                        setExploreEval(null);
                                      } else {
                                        startExploreMode(currentMove.fenAfter);
                                      }
                                    }}
                                  />
                                  <PopMenuItem
                                    icon={playBotActive ? <IconX size={14} /> : <IconKnight size={14} />}
                                    label={playBotActive ? 'Exit bot' : 'Play vs Stockfish from here'}
                                    title="Play out this position inline against Stockfish"
                                    onClick={() => {
                                      close();
                                      if (playBotActive) {
                                        exitPlayVsBot();
                                      } else {
                                        startPlayVsBot(currentMove.fenBefore);
                                      }
                                    }}
                                  />
                                  <PopMenuItem
                                    icon={<IconStar size={14} />}
                                    label="Practice vs. Coach"
                                    title="Open full Play vs. Coach at this exact position with live coaching, takebacks & hints"
                                    onClick={() => {
                                      close();
                                      openCoachWithPosition({
                                        fen: currentMove.fenBefore,
                                        userColor: currentMove.color,
                                        title: `Practice Move ${currentMove.moveNumber}${currentMove.color === 'w' ? '.' : '...'} vs. Coach`,
                                        subtitle: `In the game ${currentMove.san} was played (best: ${currentMove.bestMoveSan}). Play out this position with live Coach feedback, hints & takebacks!`,
                                        mode: 'practice',
                                      });
                                    }}
                                  />
                                  <PopMenuDivider />
                                  <PopMenuItem
                                    icon={<IconGrid size={14} />}
                                    label="360° position decode"
                                    checked={showDecode360}
                                    auto={autoShowDecode360}
                                    title={
                                      showDecode360
                                        ? '360° Decode pinned ON (click to unpin)'
                                        : autoShowDecode360
                                        ? 'Auto-shown for this key moment (click to pin ON for all moves)'
                                        : 'DecodeChess-style 360° Position Breakdown'
                                    }
                                    onClick={() => setShowDecode360((v) => !v)}
                                  />
                                </>
                              )}
                            </PopMenu>
                          </div>

                          {/* Play From Here (vs Stockfish Bot) Controls */}
                          {playBotActive && (
                            <div className="bot-card">
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <strong style={{ color: 'var(--c-good-text)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                  <IconKnight size={13} /> Play From Here (vs Stockfish)
                                </strong>
                                <select
                                  value={playBotDepth}
                                  onChange={(e) => setPlayBotDepth(Number(e.target.value))}
                                  className="mode-btn"
                                  title="Choose Coach bot strength"
                                >
                                  <option value={4}>Casual (Depth 4)</option>
                                  <option value={8}>Club (Depth 8)</option>
                                  <option value={12}>Master (Depth 12)</option>
                                </select>
                              </div>
                              <div style={{ fontSize: 12.5, color: 'var(--c-font-clearer)' }}>{playBotStatus}</div>
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  className="li-btn"
                                  disabled={playBotHistory.length <= 1 || playBotThinking}
                                  onClick={undoPlayBotMove}
                                >
                                  <IconArrowLeft size={12} /> Undo
                                </button>
                                <button
                                  type="button"
                                  className="li-btn"
                                  disabled={playBotThinking}
                                  onClick={() => startPlayVsBot(playBotStartFen)}
                                >
                                  <IconRefresh size={12} /> Reset Position
                                </button>
                                <button
                                  type="button"
                                  className="li-btn"
                                  onClick={exitPlayVsBot}
                                >
                                  <IconX size={12} /> Back to Review
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Stockfish MultiPV Top Engine Lines Panel */}
                          {showEngineLines && (() => {
                            const srcLines = exploreFen
                              ? exploreEval?.lines ?? []
                              : currentMove.evalBefore.lines;
                            const srcFen = exploreFen ?? currentMove.fenBefore;
                            if (!srcLines.length) return null;
                            const formatLineSan = (pv: string[]): string => {
                              try {
                                const ch = new Chess(srcFen);
                                const out: string[] = [];
                                for (const u of pv.slice(0, 6)) {
                                  if (u.length < 4) break;
                                  const m = ch.move({
                                    from: u.slice(0, 2),
                                    to: u.slice(2, 4),
                                    promotion: u.length >= 5 ? (u[4] as 'q' | 'r' | 'b' | 'n') : 'q',
                                  });
                                  if (!m) break;
                                  out.push(m.san);
                                }
                                return out.join(' ');
                              } catch {
                                return pv.slice(0, 6).join(' ');
                              }
                            };
                            return (
                              <div className="engine-lines-box">
                                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--li-muted)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
                                  Stockfish Top Lines (Depth {srcLines[0]?.depth ?? '?'})
                                </div>
                                {srcLines.slice(0, 3).map((ln, idx) => {
                                  const evalLabel =
                                    typeof ln.mate === 'number'
                                      ? `${ln.mate > 0 ? '+' : '-'}M${Math.abs(ln.mate)}`
                                      : `${(ln.scoreCp ?? 0) >= 0 ? '+' : ''}${((ln.scoreCp ?? 0) / 100).toFixed(1)}`;
                                  return (
                                    <div key={idx} className="engine-line-row">
                                      <span className="coach-eval-pill">{evalLabel}</span>
                                      <span className="engine-line-pv">{formatLineSan(ln.pv)}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}

                          {/* DecodeChess-style 360° Position Breakdown (hidden until toggled) */}
                          {decode360 && (
                            <div
                              style={{
                                marginTop: 8,
                                padding: '8px 10px',
                                background: 'var(--c-bg-zebra)',
                                border: '1px solid var(--c-border-page)',
                                borderRadius: 4,
                                fontSize: 12,
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                              }}
                            >
                              <div style={{ color: 'var(--c-primary-text)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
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
                        style={{ borderLeftColor: 'var(--c-primary)', background: 'color-mix(in srgb, var(--c-primary) 8%, var(--c-bg-input))' }}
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

                    {/* Chess.com-style Guided Next / Key Moments Only Bar */}
                    <div style={{ display: 'flex', gap: 6, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                      {report.keyMoments.length > 0 && (
                        <button
                          className={`li-btn ${keyMomentsOnly ? 'blue' : ''}`}
                          style={{ borderRadius: 8, padding: '10px 11px' }}
                          onClick={() => {
                            const next = !keyMomentsOnly;
                            setKeyMomentsOnly(next);
                            if (next && report.keyMoments.length > 0) {
                              const kmIndices = report.keyMoments.map((p) => p - 1);
                              if (!kmIndices.includes(plyIdx)) {
                                const upcoming = kmIndices.find((i) => i > plyIdx) ?? kmIndices[0];
                                jumpToPly(upcoming);
                              }
                            }
                          }}
                          title="Step only through critical Key Moments when pressing Next or arrow keys"
                        >
                          <IconStar size={13} />{' '}
                          {keyMomentsOnly
                            ? `Key Moments (${Math.max(1, report.keyMoments.findIndex((p) => p - 1 === plyIdx) + 1)}/${report.keyMoments.length})`
                            : `Key Moments (${report.keyMoments.length})`}
                        </button>
                      )}
                      <button
                        className="li-btn"
                        style={{ borderRadius: 8, padding: '10px 12px' }}
                        disabled={plyIdx <= 0}
                        onClick={() => stepReview(-1)}
                        title="Previous move (←)"
                      >
                        <ChevronLeft size={15} />
                      </button>
                      <button
                        className="chesscom-next-btn"
                        style={{ flex: 1.4 }}
                        disabled={plyIdx >= report.moves.length - 1}
                        onClick={() => stepReview(1)}
                        title="Next move (→)"
                      >
                        {keyMomentsOnly ? 'Next Key Moment' : 'Next'} <ChevronRight size={15} />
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
                                  color: onPage(CLASS_META[row.white.m.classificationEffective].color),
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
                                  color: onPage(CLASS_META[row.black.m.classificationEffective].color),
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
          </>
        )}
      </main>
      {showShortcuts && (
        <div className="shortcuts-backdrop" onClick={() => setShowShortcuts(false)}>
          <div className="shortcuts-popover" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <strong style={{ fontSize: 15, color: 'var(--c-font-clearer)' }}>Keyboard & Mouse Shortcuts</strong>
              <button type="button" className="li-btn" style={{ padding: '3px 8px' }} onClick={() => setShowShortcuts(false)}>
                <IconX size={12} />
              </button>
            </div>
            <div className="shortcuts-grid">
              <span><kbd>←</kbd> / <kbd>→</kbd> or Mouse Wheel</span><span>Previous / Next Move</span>
              <span><kbd>Home</kbd> / <kbd>End</kbd></span><span>First / Last Move</span>
              <span><kbd>Space</kbd></span><span>Auto-Play / Pause</span>
              <span><kbd>K</kbd></span><span>Next Key Moment</span>
              <span><kbd>R</kbd></span><span>Retry Current Move</span>
              <span><kbd>E</kbd></span><span>Explain Best Move</span>
              <span><kbd>B</kbd></span><span>Toggle Best-Move Arrow</span>
              <span><kbd>F</kbd></span><span>Flip Board</span>
              <span><kbd>V</kbd></span><span>Toggle Coach Voice (TTS)</span>
              <span><kbd>Esc</kbd></span><span>Exit Bot / Explain / Explore</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
