import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Api as CgApi } from 'chessground/api';
import {
  analyzeGameStory,
  computeOpeningWinRates,
  computeSquareControlHeatmap,
  decodePosition360,
  getCapturedPieces,
  lineToWhiteWinPct,
  materialBalance,
  normalizeGameModeBucket,
  regradeReport,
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
} from '@lichessreview/review-core';
import { getEngineStatus, StandaloneEvaluator, type EngineStatus } from '../engine/hybridEvaluator';
import { playMoveSound, preloadSounds } from './soundEngine';
import { isTtsSupported, speakCoachText, stopCoachSpeech } from './ttsEngine';
import { PlayVsCoachPanel, type PlayCoachInitialPosition } from './PlayVsCoachPanel';
import { TrainingHubPanel, type TrainingHubTab } from './TrainingHubPanel';
import { TacticsMissedPanel } from './TacticsMissedPanel';
import { GifExportDialog } from './GifExportDialog';
import { PgnImportDialog } from './PgnImportDialog';
import { FIRST_RUN_GAME_COUNT, OnboardingFlow } from './OnboardingFlow';
import { useI18n } from '../i18n/useI18n';
import {
  getPlayerProfile,
  listReviewedGameIds,
  listUserGames,
  saveReviewReport,
} from '../storage/reviewDb';
import { CLASS_META } from './app/reviewMeta';
import { formatEvalBarText, normalizeUsername, squareToPercent } from './app/reviewFormat';
import { resolveUserOrientation } from './app/importedGames';
import {
  bootstrapReviewPluginRuntime,
  computeCoachOverrides,
  dispatchMoveListeners,
  dispatchReviewLoaded,
} from './app/reviewPluginHooks';
import { syncReviewBoard } from './app/reviewBoardSync';
import { createReviewRunners, getSavedToken } from './app/reviewRunners';
import { syncStatsForUser } from './app/statsSync';
import { createBoardModeActions } from './app/reviewBoardModes';
import { ReviewHeader } from './app/ReviewHeader';
import { MobileCoachStrip } from './app/MobileCoachStrip';
import { BoardStage } from './app/BoardStage';
import { BoardToolbar } from './app/BoardToolbar';
import { CoachPanelTabs } from './app/CoachPanelTabs';
import { ProfileTab } from './app/ProfileTab';
import { renderOverviewTab } from './app/OverviewTab';
import { renderReviewTab } from './app/ReviewTab';
import { ShortcutsOverlay } from './app/ShortcutsOverlay';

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
    bootstrapReviewPluginRuntime(() => setPluginHookTick((t) => t + 1));
  }, []);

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

  // Keep the local stats log (games played, won and lost; reviewed-game stats) current.
  useEffect(() => {
    if (!savedUsername.trim()) return;
    void syncStatsForUser(savedUsername, getSavedToken);
  }, [savedUsername]);

  const filteredUserGames = useMemo(() => {
    if (profileModeFilter === 'overall_non_bullet') {
      return savedUserGames.filter((g) => normalizeGameModeBucket(g.speed) !== 'bullet');
    }
    return savedUserGames.filter((g) => normalizeGameModeBucket(g.speed) === profileModeFilter);
  }, [savedUserGames, profileModeFilter]);

  const {
    persistUsername,
    syncAllGamesForUser,
    batchAnalyzeRecentGames,
    runTrainingGameReview,
    runPgnReview,
    runReview,
  } = createReviewRunners({
    t,
    report,
    savedUsername,
    profileUser,
    profileModeFilter,
    trainBatchCount,
    reviewedIds,
    filteredUserGames,
    evaluatorRef,
    trainCancelRef,
    setUsernameError,
    setSavedUsername,
    setProfileUser,
    setUsernameDraft,
    setOrientation,
    setReport,
    setSyncingMsg,
    setSavedUserGames,
    setIsTraining,
    setProfile,
    setReviewedIds,
    setTacticsRefreshKey,
    setPlayCoachOpen,
    setError,
    setProgressPct,
    setLoadingMsg,
    setPlyIdx,
    setActiveTab,
    setPgnDialog,
    setGameIdInput,
  });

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

  const {
    stopExplaining,
    startExplaining,
    jumpToPly,
    exitPlayVsBot,
    startPlayVsBot,
    handlePlayBotUserMove,
    undoPlayBotMove,
    startExploreMode,
    startPracticeAllMistakes,
    advancePracticeMistake,
  } = createBoardModeActions({
    report,
    currentMove,
    profileUser,
    voiceEnabled,
    practiceQueue,
    practiceIdx,
    playBotActive,
    playBotThinking,
    playBotFen,
    playBotDepth,
    evaluatorRef,
    exploreReqIdRef,
    playBotReqIdRef,
    setPlyIdx,
    setActiveTab,
    setAutoPlay,
    setExplainLine,
    setExplainStepIdx,
    setExplainAutoPlay,
    setExploreFen,
    setExploreEval,
    setRetryActive,
    setRetryHintSquare,
    setRetryFeedback,
    setPracticeQueue,
    setPracticeIdx,
    setPracticeSolved,
    setPracticeStepDone,
    setPlayBotActive,
    setPlayBotStartFen,
    setPlayBotFen,
    setPlayBotHistory,
    setPlayBotLastMove,
    setPlayBotThinking,
    setPlayBotStatus,
  });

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
    syncReviewBoard({
      boardRef,
      cgRef,
      cgElRef,
      orientation,
      currentMove,
      currentExplainStep,
      playBotActive,
      playBotFen,
      playBotThinking,
      playBotLastMove,
      handlePlayBotUserMove,
      exploreFen,
      exploreEval,
      startExploreMode,
      voiceEnabled,
      retryActive,
      retryHintSquare,
      showBestArrow,
      effectiveShowThreatArrows,
      isImprovableMove,
      practiceQueue,
      practiceIdx,
      practiceSolved,
      practiceStepDone,
      setPracticeSolved,
      setPracticeStepDone,
      setRetryFeedback,
      setRetryHintSquare,
      setRetryResetTick,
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
    dispatchReviewLoaded(report);
  }, [report?.gameId, pluginHookTick]);

  // Compute active visual coach arrows & plugin Coach overrides + custom panel sections for current move
  const {
    effectiveCoachHeadline,
    effectiveCoachExplanation,
    pluginPanelSections,
    activeVisualArrows,
  } = useMemo(
    () => computeCoachOverrides(currentMove, showBestArrow, effectiveShowThreatArrows),
    [currentMove, showBestArrow, effectiveShowThreatArrows, pluginHookTick]
  );

  // Dispatch plugin move listeners in an effect (never inside useMemo) to avoid
  // StrictMode double-fire and render-phase state updates.
  useEffect(() => {
    if (!currentMove) return;
    dispatchMoveListeners(currentMove, effectiveCoachHeadline, effectiveCoachExplanation);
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
      <ReviewHeader
        t={t}
        report={report}
        savedUsername={savedUsername}
        engineStatus={engineStatus}
        setActiveTab={setActiveTab}
        playCoachOpen={playCoachOpen}
        trainingHubOpen={trainingHubOpen}
        tacticsMissedOpen={tacticsMissedOpen}
        setPlayCoachOpen={setPlayCoachOpen}
        setCoachInitialPosition={setCoachInitialPosition}
        setTrainingHubOpen={setTrainingHubOpen}
        setTacticsMissedOpen={setTacticsMissedOpen}
        openCoachWithPosition={openCoachWithPosition}
        openTrainingHub={openTrainingHub}
        openTacticsMissed={openTacticsMissed}
        gameIdInput={gameIdInput}
        setGameIdInput={setGameIdInput}
        setPgnDialog={setPgnDialog}
        runReview={runReview}
      />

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
        <GifExportDialog username={savedUsername || profileUser} report={report} orientation={orientation} classColors={CLASS_META} t={t} onClose={() => setGifOpen(false)} />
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
              <MobileCoachStrip
                currentMove={currentMove}
                currentMeta={currentMeta}
                explainLine={explainLine}
                currentExplainStep={currentExplainStep}
                explainStepIdx={explainStepIdx}
                setExplainStepIdx={setExplainStepIdx}
                explainAutoPlay={explainAutoPlay}
                setExplainAutoPlay={setExplainAutoPlay}
                stopExplaining={stopExplaining}
                startExplaining={startExplaining}
                effectiveCoachHeadline={effectiveCoachHeadline}
                effectiveCoachExplanation={effectiveCoachExplanation}
                ttsEnabled={ttsEnabled}
                ttsSpeaking={ttsSpeaking}
                toggleTts={toggleTts}
                isImprovableMove={isImprovableMove}
                retryActive={retryActive}
                setRetryActive={setRetryActive}
                retryFeedback={retryFeedback}
                setRetryFeedback={setRetryFeedback}
                setRetryHintSquare={setRetryHintSquare}
              />

              <BoardStage
                report={report}
                currentMove={currentMove}
                currentMeta={currentMeta}
                orientation={orientation}
                topPlayer={topPlayer}
                bottomPlayer={bottomPlayer}
                topCaptured={topCaptured}
                bottomCaptured={bottomCaptured}
                topMatAdv={topMatAdv}
                bottomMatAdv={bottomMatAdv}
                topClock={topClock}
                bottomClock={bottomClock}
                hideEvalBar={hideEvalBar}
                retryActive={retryActive}
                evalBarText={evalBarText}
                whiteBarPct={whiteBarPct}
                playBotActive={playBotActive}
                explainLine={explainLine}
                wheelLockRef={wheelLockRef}
                stepReview={stepReview}
                boardRef={boardRef}
                effectiveShowHeatmap={effectiveShowHeatmap}
                heatmapCells={heatmapCells}
                badgePos={badgePos}
                showMoveBadges={showMoveBadges}
              />

              <BoardToolbar
                report={report}
                plyIdx={plyIdx}
                jumpToPly={jumpToPly}
                autoPlay={autoPlay}
                setAutoPlay={setAutoPlay}
                setOrientation={setOrientation}
                showBestArrow={showBestArrow}
                setShowBestArrow={setShowBestArrow}
                showEngineLines={showEngineLines}
                setShowEngineLines={setShowEngineLines}
                hideEvalBar={hideEvalBar}
                setHideEvalBar={setHideEvalBar}
                retryActive={retryActive}
                showHeatmap={showHeatmap}
                setShowHeatmap={setShowHeatmap}
                autoShowHeatmap={autoShowHeatmap}
                showThreatArrows={showThreatArrows}
                setShowThreatArrows={setShowThreatArrows}
                autoShowThreatArrow={autoShowThreatArrow}
                showMoveBadges={showMoveBadges}
                setShowMoveBadges={setShowMoveBadges}
                voiceEnabled={voiceEnabled}
                setVoiceEnabled={setVoiceEnabled}
                ttsEnabled={ttsEnabled}
                toggleTts={toggleTts}
                fenCopied={fenCopied}
                setFenCopied={setFenCopied}
                currentFenForMaterial={currentFenForMaterial}
                setShowShortcuts={setShowShortcuts}
              />
            </div>

            {/* RIGHT COLUMN: Lichess-Styled Interactive Coach Panel */}
            <div className="li-panel">
              <CoachPanelTabs
                report={report}
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                plyIdx={plyIdx}
                switchMode={switchMode}
                switchExplanationStyle={switchExplanationStyle}
                ttsEnabled={ttsEnabled}
                toggleTts={toggleTts}
                styleBeforeTtsRef={styleBeforeTtsRef}
              />

              <div className="li-panel-body">
                {activeTab === 'profile' ? (
                  <ProfileTab
                    profile={profile}
                    profileUser={profileUser}
                    setProfileUser={setProfileUser}
                    savedUsername={savedUsername}
                    persistUsername={persistUsername}
                    syncingMsg={syncingMsg}
                    setSyncingMsg={setSyncingMsg}
                    syncAllGamesForUser={syncAllGamesForUser}
                    savedUserGames={savedUserGames}
                    filteredUserGames={filteredUserGames}
                    profileModeFilter={profileModeFilter}
                    setProfileModeFilter={setProfileModeFilter}
                    trainBatchCount={trainBatchCount}
                    setTrainBatchCount={setTrainBatchCount}
                    isTraining={isTraining}
                    trainCancelRef={trainCancelRef}
                    batchAnalyzeRecentGames={batchAnalyzeRecentGames}
                    openTacticsMissed={openTacticsMissed}
                    openCoachWithPosition={openCoachWithPosition}
                    openingWinRates={openingWinRates}
                    reviewedIds={reviewedIds}
                    setGameIdInput={setGameIdInput}
                    runReview={runReview}
                  />
                ) : activeTab === 'overview' ? (
                  renderOverviewTab({
                    t,
                    report,
                    profile,
                    savedUsername,
                    profileUser,
                    plyIdx,
                    setActiveTab,
                    gameStory,
                    jumpToPly,
                    jumpToClassification,
                    startPracticeAllMistakes,
                    pgnCopied,
                    setPgnCopied,
                    summaryCopied,
                    setSummaryCopied,
                    setGifOpen,
                    graphMode,
                    setGraphMode,
                    hasClockData,
                    evalGraphArea,
                    currentMarkerX,
                    maxMoveTimeSec,
                  })
                ) : (
                  renderReviewTab({
                    report,
                    plyIdx,
                    profile,
                    profileUser,
                    setActiveTab,
                    explainLine,
                    currentExplainStep,
                    explainStepIdx,
                    setExplainStepIdx,
                    explainAutoPlay,
                    setExplainAutoPlay,
                    stopExplaining,
                    keyMomentsOnly,
                    setKeyMomentsOnly,
                    jumpToPly,
                    stepReview,
                    moveRows,
                    currentMove,
                    currentMeta,
                    effectiveCoachHeadline,
                    effectiveCoachExplanation,
                    activeVisualArrows,
                    pluginPanelSections,
                    isImprovableMove,
                    ttsEnabled,
                    ttsSpeaking,
                    toggleTts,
                    startExplaining,
                    retryActive,
                    setRetryActive,
                    retryFeedback,
                    setRetryFeedback,
                    setRetryHintSquare,
                    exploreFen,
                    setExploreFen,
                    exploreEval,
                    setExploreEval,
                    startExploreMode,
                    practiceQueue,
                    practiceIdx,
                    practiceSolved,
                    advancePracticeMistake,
                    playBotActive,
                    playBotDepth,
                    setPlayBotDepth,
                    playBotStatus,
                    playBotHistory,
                    playBotThinking,
                    playBotStartFen,
                    startPlayVsBot,
                    exitPlayVsBot,
                    undoPlayBotMove,
                    openCoachWithPosition,
                    showDecode360,
                    setShowDecode360,
                    autoShowDecode360,
                    decode360,
                    showEngineLines,
                  })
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
      {showShortcuts && <ShortcutsOverlay setShowShortcuts={setShowShortcuts} />}
    </div>
  );
};
