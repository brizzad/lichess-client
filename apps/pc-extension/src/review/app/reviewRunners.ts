import type React from 'react';
import {
  analyzeGame,
  extractLichessGameId,
  fetchAllUserGames,
  fetchLichessGame,
  GAMEMODE_LABEL,
  isImportedGameId,
  looksLikePgn,
  normalizeGameModeBucket,
  parsePgnGame,
  regradeReport,
  type GameReviewReport,
  type LichessGame,
  type PlayerProfile,
  type ProfileFilterMode,
  type ReviewSettings,
} from '@lichessreview/review-core';
import { StandaloneEvaluator } from '../../engine/hybridEvaluator';
import type { TFunction } from '../../i18n/useI18n';
import {
  allowStatsHistory,
  backfillGameStats,
  getReviewReport,
  listUserGames,
  recordActivity,
  recordGameStats,
  recordReviewedGameInProfile,
  saveReviewReport,
  saveUserGames,
} from '../../storage/reviewDb';
import type { PgnSide } from '../PgnImportDialog';
import { loadReviewSettings } from '../reviewSettingsStore';
import { loadImportedGames, resolveUserOrientation, saveImportedGame, type ImportedGameRecord } from './importedGames';
import { normalizeUsername } from './reviewFormat';
import type { PgnDialogState, ReviewTab, SetState } from './reviewTypes';

export const getSavedToken = (): Promise<string | undefined> =>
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

/** Render-time values and state setters the review loaders need (taken from the current ReviewApp render). */
export interface ReviewRunnersContext {
  t: TFunction;
  report: GameReviewReport | null;
  savedUsername: string;
  profileUser: string;
  profileModeFilter: ProfileFilterMode;
  trainBatchCount: number;
  reviewedIds: Set<string>;
  filteredUserGames: LichessGame[];
  evaluatorRef: React.MutableRefObject<StandaloneEvaluator | null>;
  trainCancelRef: React.MutableRefObject<boolean>;
  setUsernameError: SetState<string>;
  setSavedUsername: SetState<string>;
  setProfileUser: SetState<string>;
  setUsernameDraft: SetState<string>;
  setOrientation: SetState<'white' | 'black'>;
  setReport: SetState<GameReviewReport | null>;
  setSyncingMsg: SetState<string>;
  setSavedUserGames: SetState<LichessGame[]>;
  setIsTraining: SetState<boolean>;
  setProfile: SetState<PlayerProfile | null>;
  setReviewedIds: SetState<Set<string>>;
  setTacticsRefreshKey: SetState<number>;
  setPlayCoachOpen: SetState<boolean>;
  setError: SetState<string>;
  setProgressPct: SetState<number>;
  setLoadingMsg: SetState<string>;
  setPlyIdx: SetState<number>;
  setActiveTab: SetState<ReviewTab>;
  setPgnDialog: SetState<PgnDialogState>;
  setGameIdInput: SetState<string>;
}

/**
 * Username saving, game syncing, batch Coach training and the game review loaders (Lichess game,
 * pasted PGN, Play vs. Coach training game). Recreated on every ReviewApp render, exactly like the
 * inline functions they used to be.
 */
export function createReviewRunners(ctx: ReviewRunnersContext) {
  const {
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
  } = ctx;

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
      // Asking for the full history also undoes an earlier "Delete log" for this player.
      allowStatsHistory(u);
      await saveUserGames(u, games);
      await backfillGameStats(u);
      const stored = await listUserGames(u);
      setSavedUserGames(stored);
      setSyncingMsg(`Saved ${stored.length} games for ${u} in local database.`);
      setTimeout(() => setSyncingMsg(''), 3500);
    } catch (err) {
      setSyncingMsg(err instanceof Error ? err.message : 'Failed to sync games.');
    }
  };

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
      recordActivity('pgn-import', { gameId: reviewed.gameId, plies: reviewed.moves.length }, activeUser);
      if (activeUser) recordGameStats(reviewed, activeUser).catch(() => {});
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

  return {
    persistUsername,
    syncAllGamesForUser,
    batchAnalyzeRecentGames,
    runTrainingGameReview,
    runImportedGameReview,
    runPgnReview,
    runReview,
  };
}
