import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api as CgApi } from 'chessground/api';
import type { Key } from 'chessground/types';
import { Chess } from 'chess.js';
import {
  COACH_BOT_PERSONALITIES,
  DRILL_CATEGORY_LABELS,
  STRUCTURED_DRILLS,
  applySpacedRepetitionReview,
  buildPersonalTrainingPlan,
  extractMistakePuzzlesFromReports,
  isPuzzleDue,
  type ChessDrill,
  type DrillCategory,
  type MistakeProgressMap,
  type MistakePuzzle,
  type PlayerProfile,
  type ProfileFilterMode,
} from '@lichessreview/review-core';
import { listRecentReports, recordActivity } from '../storage/reviewDb';
import { playMoveSound } from './soundEngine';
import {
  IconBarChart,
  IconCheck,
  IconChevronDown,
  IconLightbulb,
  IconPlay,
  IconRefresh,
  IconStar,
  IconX,
} from '../components/Icons';
import { ChevronRight, PopMenu, PopMenuItem } from './PopMenu';
import type { PlayCoachInitialPosition } from './PlayVsCoachPanel';

export type TrainingHubTab = 'plan' | 'mistakes' | 'drills' | 'vision';

interface Props {
  username: string;
  profile: PlayerProfile | null;
  modeFilter: ProfileFilterMode;
  initialTab?: TrainingHubTab;
  completedDrillIds: string[];
  onStartCoachSession: (pos: PlayCoachInitialPosition) => void;
  onOpenGameReview?: (gameId: string) => void;
  onClose?: () => void;
}

const MISTAKE_PROGRESS_KEY = 'lichessclient.mistakeProgress.v1';
const VISION_BEST_KEY = 'lichessclient.visionBest.v1';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;

function loadMistakeProgress(): MistakeProgressMap {
  try {
    const raw = window.localStorage.getItem(MISTAKE_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as MistakeProgressMap) : {};
  } catch {
    return {};
  }
}

function saveMistakeProgress(map: MistakeProgressMap): void {
  try {
    window.localStorage.setItem(MISTAKE_PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function loadVisionBest(): number {
  try {
    return Math.max(0, Number(window.localStorage.getItem(VISION_BEST_KEY)) || 0);
  } catch {
    return 0;
  }
}

function saveVisionBest(score: number): void {
  try {
    window.localStorage.setItem(VISION_BEST_KEY, String(score));
  } catch {
    // ignore storage errors
  }
}

function randomSquare(exclude?: string): string {
  let sq = 'e4';
  for (let i = 0; i < 10; i++) {
    const f = FILES[Math.floor(Math.random() * 8)];
    const r = RANKS[Math.floor(Math.random() * 8)];
    sq = `${f}${r}`;
    if (sq !== exclude) break;
  }
  return sq;
}

function getLegalDests(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const m of chess.moves({ verbose: true })) {
    const from = m.from as Key;
    const list = dests.get(from) ?? [];
    list.push(m.to as Key);
    dests.set(from, list);
  }
  return dests;
}

function findBotForElo(elo: number): string {
  let best = COACH_BOT_PERSONALITIES[0];
  let bestDiff = Math.abs(best.elo - elo);
  for (const b of COACH_BOT_PERSONALITIES) {
    const d = Math.abs(b.elo - elo);
    if (d < bestDiff) {
      best = b;
      bestDiff = d;
    }
  }
  return best.id;
}

export const TrainingHubPanel: React.FC<Props> = ({
  username,
  profile,
  modeFilter,
  initialTab = 'plan',
  completedDrillIds,
  onStartCoachSession,
  onOpenGameReview,
  onClose,
}) => {
  const [tab, setTab] = useState<TrainingHubTab>(initialTab);

  // --- My Mistakes state ---
  const [allPuzzles, setAllPuzzles] = useState<MistakePuzzle[]>([]);
  const [loadingPuzzles, setLoadingPuzzles] = useState(true);
  const [progress, setProgress] = useState<MistakeProgressMap>(() => loadMistakeProgress());
  const [showAllPuzzles, setShowAllPuzzles] = useState(false);
  const [puzzleIdx, setPuzzleIdx] = useState(0);
  const [puzzleStatus, setPuzzleStatus] = useState<'playing' | 'solved' | 'wrong'>('playing');
  const [puzzleHint, setPuzzleHint] = useState<'none' | 'piece' | 'answer'>('none');
  const [puzzleMessage, setPuzzleMessage] = useState('');
  const [puzzleFen, setPuzzleFen] = useState<string | null>(null);
  const mistakeBoardRef = useRef<HTMLDivElement | null>(null);
  const mistakeCgRef = useRef<CgApi | null>(null);

  // --- Drills state ---
  const [drillCat, setDrillCat] = useState<DrillCategory | 'all'>('all');
  const completedDrillSet = useMemo(() => new Set(completedDrillIds), [completedDrillIds]);

  // --- Vision Trainer state ---
  const [visionRunning, setVisionRunning] = useState(false);
  const [visionTimeLeft, setVisionTimeLeft] = useState(30);
  const [visionTarget, setVisionTarget] = useState<string>('e4');
  const [visionScore, setVisionScore] = useState(0);
  const [visionMisses, setVisionMisses] = useState(0);
  const [visionBest, setVisionBest] = useState<number>(() => loadVisionBest());
  const [visionOrientPref, setVisionOrientPref] = useState<'white' | 'black' | 'random'>('white');
  const [visionOrient, setVisionOrient] = useState<'white' | 'black'>('white');
  const [visionHideCoords, setVisionHideCoords] = useState(true);
  const [visionFlash, setVisionFlash] = useState<{ sq: string; ok: boolean } | null>(null);
  const visionBoardRef = useRef<HTMLDivElement | null>(null);
  const visionCgRef = useRef<CgApi | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingPuzzles(true);
    listRecentReports(100)
      .then((reports) => {
        if (!active) return;
        const extracted = extractMistakePuzzlesFromReports(reports, username);
        setAllPuzzles(extracted);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingPuzzles(false);
      });
    return () => {
      active = false;
    };
  }, [username]);

  const duePuzzles = useMemo(
    () => allPuzzles.filter((p) => isPuzzleDue(progress[p.id])),
    [allPuzzles, progress]
  );

  const masteredCount = useMemo(
    () => allPuzzles.filter((p) => (progress[p.id]?.box ?? 0) >= 2).length,
    [allPuzzles, progress]
  );

  const [pinnedSolvedPuzzle, setPinnedSolvedPuzzle] = useState<MistakePuzzle | null>(null);
  const [puzzleResetTick, setPuzzleResetTick] = useState(0);

  const activeQueue = showAllPuzzles ? allPuzzles : duePuzzles;
  const currentPuzzle: MistakePuzzle | null =
    pinnedSolvedPuzzle ??
    (activeQueue.length > 0 ? activeQueue[Math.min(puzzleIdx, activeQueue.length - 1)] : null);

  useEffect(() => {
    setPinnedSolvedPuzzle(null);
  }, [puzzleIdx, showAllPuzzles, tab]);

  useEffect(() => {
    if (currentPuzzle) {
      setPuzzleFen(currentPuzzle.fen);
      setPuzzleStatus('playing');
      setPuzzleHint('none');
      setPuzzleMessage('');
    }
  }, [currentPuzzle?.id]);

  // Mount/sync Mistake Puzzle Chessground
  useEffect(() => {
    if (tab !== 'mistakes' || !currentPuzzle || !mistakeBoardRef.current) {
      mistakeCgRef.current?.destroy();
      mistakeCgRef.current = null;
      return;
    }
    const displayFen = puzzleFen ?? currentPuzzle.fen;
    const ch = new Chess(displayFen);
    const shapes: Array<{ orig: Key; dest?: Key; brush: string }> = [];
    if (puzzleHint === 'piece') {
      shapes.push({ orig: currentPuzzle.bestMoveUci.slice(0, 2) as Key, brush: 'yellow' });
    } else if (puzzleHint === 'answer' || puzzleStatus === 'solved') {
      shapes.push({
        orig: currentPuzzle.bestMoveUci.slice(0, 2) as Key,
        dest: currentPuzzle.bestMoveUci.slice(2, 4) as Key,
        brush: 'green',
      });
    }
    const canMove = puzzleStatus !== 'solved';
    const config = {
      fen: displayFen,
      orientation: (currentPuzzle.color === 'w' ? 'white' : 'black') as 'white' | 'black',
      turnColor: (ch.turn() === 'w' ? 'white' : 'black') as 'white' | 'black',
      movable: {
        free: false,
        color: canMove ? ((currentPuzzle.color === 'w' ? 'white' : 'black') as 'white' | 'black') : undefined,
        dests: canMove ? getLegalDests(ch) : new Map(),
        events: {
          after: (orig: Key, dest: Key) => {
            const attempt = new Chess(currentPuzzle.fen);
            const mv = attempt.move({ from: orig, to: dest, promotion: 'q' });
            if (!mv) return;
            const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
            const bestBase = currentPuzzle.bestMoveUci.slice(0, 4);
            if (uci.slice(0, 4) === bestBase) {
              playMoveSound(mv.san, 'brilliant');
              setPinnedSolvedPuzzle(currentPuzzle);
              setPuzzleFen(attempt.fen());
              setPuzzleStatus('solved');
              recordActivity('puzzle', {
                puzzleId: currentPuzzle.id,
                solved: true,
                classification: currentPuzzle.classification,
                hint: puzzleHint,
              }, username);
              setPuzzleMessage(`Correct! ${currentPuzzle.bestMoveSan} was the best move. ${currentPuzzle.coachHint}`);
              setProgress((prev) => {
                const next = applySpacedRepetitionReview(prev, currentPuzzle.id, true);
                saveMistakeProgress(next);
                return next;
              });
            } else {
              playMoveSound(mv.san, 'blunder');
              setPuzzleStatus('wrong');
              recordActivity('puzzle', {
                puzzleId: currentPuzzle.id,
                solved: false,
                classification: currentPuzzle.classification,
                played: mv.san,
              }, username);
              setPuzzleMessage(
                `${mv.san} isn't the strongest move (in the game you played ${currentPuzzle.playedSan}). Try again or click Hint!`
              );
              setProgress((prev) => {
                const next = applySpacedRepetitionReview(prev, currentPuzzle.id, false);
                saveMistakeProgress(next);
                return next;
              });
              // Reset board back to puzzle position (increment tick so consecutive wrong moves re-sync)
              setPuzzleFen(currentPuzzle.fen);
              setPuzzleResetTick((t) => t + 1);
            }
          },
        },
      },
      drawable: {
        enabled: true,
        autoShapes: shapes,
      },
    };
    if (!mistakeCgRef.current) {
      mistakeCgRef.current = Chessground(mistakeBoardRef.current, config);
    } else {
      mistakeCgRef.current.set(config);
    }
  }, [tab, currentPuzzle, puzzleFen, puzzleStatus, puzzleHint, puzzleResetTick, username]);

  const visionScoreRef = useRef(visionScore);
  const visionBestRef = useRef(visionBest);
  visionScoreRef.current = visionScore;
  visionBestRef.current = visionBest;

  // Vision Trainer countdown timer (decoupled from score clicks so fast clicking never resets the second)
  useEffect(() => {
    if (!visionRunning) return;
    if (visionTimeLeft <= 0) {
      setVisionRunning(false);
      if (visionScoreRef.current > visionBestRef.current) {
        setVisionBest(visionScoreRef.current);
        saveVisionBest(visionScoreRef.current);
      }
      return;
    }
    const tid = window.setTimeout(() => setVisionTimeLeft((t) => t - 1), 1000);
    return () => window.clearTimeout(tid);
  }, [visionRunning, visionTimeLeft]);

  // Clean up Chessground instances on unmount to avoid leaking global window/document listeners
  useEffect(() => {
    return () => {
      mistakeCgRef.current?.destroy();
      mistakeCgRef.current = null;
      visionCgRef.current?.destroy();
      visionCgRef.current = null;
    };
  }, []);

  // Mount/sync Vision Trainer Chessground
  useEffect(() => {
    if (tab !== 'vision' || !visionBoardRef.current) {
      visionCgRef.current?.destroy();
      visionCgRef.current = null;
      return;
    }
    const shapes = visionFlash
      ? [{ orig: visionFlash.sq as Key, brush: visionFlash.ok ? 'green' : 'red' }]
      : [];
    const config = {
      fen: '8/8/8/8/8/8/8/8 w - - 0 1',
      orientation: visionOrient,
      coordinates: !visionHideCoords,
      viewOnly: true,
      drawable: { enabled: false, autoShapes: shapes },
    };
    if (!visionCgRef.current) {
      visionCgRef.current = Chessground(visionBoardRef.current, config);
    } else {
      visionCgRef.current.set(config);
    }
  }, [tab, visionOrient, visionHideCoords, visionFlash]);

  const startVisionRound = () => {
    const orient: 'white' | 'black' =
      visionOrientPref === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : visionOrientPref;
    setVisionOrient(orient);
    setVisionScore(0);
    setVisionMisses(0);
    setVisionTimeLeft(30);
    setVisionTarget(randomSquare());
    setVisionFlash(null);
    setVisionRunning(true);
  };

  const handleVisionBoardClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!visionRunning || !visionBoardRef.current) return;
    const rect = visionBoardRef.current.getBoundingClientRect();
    const relX = (ev.clientX - rect.left) / rect.width;
    const relY = (ev.clientY - rect.top) / rect.height;
    if (relX < 0 || relX >= 1 || relY < 0 || relY >= 1) return;
    const col = Math.floor(relX * 8);
    const row = Math.floor(relY * 8);
    const fileIdx = visionOrient === 'white' ? col : 7 - col;
    const rankIdx = visionOrient === 'white' ? 7 - row : row;
    const clickedSq = `${FILES[fileIdx]}${RANKS[rankIdx]}`;
    const ok = clickedSq === visionTarget;
    setVisionFlash({ sq: clickedSq, ok });
    if (ok) {
      playMoveSound('e4', 'best');
      const nextScore = visionScore + 1;
      setVisionScore(nextScore);
      if (nextScore > visionBest) {
        setVisionBest(nextScore);
        saveVisionBest(nextScore);
      }
      setVisionTarget(randomSquare(visionTarget));
    } else {
      playMoveSound('e4', 'blunder');
      setVisionMisses((m) => m + 1);
    }
  };

  const startDrill = (drill: ChessDrill) => {
    onStartCoachSession({
      fen: drill.fen,
      userColor: drill.userColor,
      title: `Drill: ${drill.title}`,
      subtitle: `${drill.description} Coach Tip: ${drill.coachTip}`,
      mode: 'practice',
      botId: findBotForElo(drill.botElo),
      drillId: drill.id,
      drillGoal: drill.goal,
    });
  };

  const trainingPlan = useMemo(
    () =>
      buildPersonalTrainingPlan({
        profile,
        modeFilter,
        dueMistakesCount: duePuzzles.length,
        completedDrillIds,
      }),
    [profile, modeFilter, duePuzzles.length, completedDrillIds]
  );

  const filteredDrills = useMemo(
    () => (drillCat === 'all' ? STRUCTURED_DRILLS : STRUCTURED_DRILLS.filter((d) => d.category === drillCat)),
    [drillCat]
  );

  return (
    <div className="play-coach-shell" style={{ maxWidth: 1080 }}>
      <div className="play-coach-topbar">
        <div className="play-coach-title">
          <strong>Training Hub</strong>
        </div>
        <div className="play-coach-setup">
          <button
            type="button"
            className={`mode-btn ${tab === 'plan' ? 'active' : ''}`}
            onClick={() => setTab('plan')}
          >
            Training Plan
          </button>
          <button
            type="button"
            className={`mode-btn ${tab === 'mistakes' ? 'active' : ''}`}
            onClick={() => setTab('mistakes')}
          >
            My Mistakes ({duePuzzles.length})
          </button>
          <button
            type="button"
            className={`mode-btn ${tab === 'drills' ? 'active' : ''}`}
            onClick={() => setTab('drills')}
          >
            Endgame &amp; Drills ({completedDrillSet.size}/{STRUCTURED_DRILLS.length})
          </button>
          <button
            type="button"
            className={`mode-btn ${tab === 'vision' ? 'active' : ''}`}
            onClick={() => setTab('vision')}
          >
            Vision Trainer
          </button>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} title="Close and return to the review">
              <IconX size={15} />
            </button>
          )}
        </div>
      </div>

      {/* ===== 1. PERSONAL TRAINING PLAN ===== */}
      {tab === 'plan' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="play-coach-banner" style={{ borderLeftColor: 'var(--c-good)' }}>
            <div className="play-coach-banner-head">
              <strong>{trainingPlan.focusHeadline}</strong>
              <span style={{ fontSize: 12, color: 'var(--li-muted)' }}>
                Mastered Blunders: {masteredCount}/{allPuzzles.length} · Drills: {completedDrillSet.size}/
                {STRUCTURED_DRILLS.length} · Vision Best: {visionBest}
              </span>
            </div>
            <p className="play-coach-banner-text">{trainingPlan.focusSummary}</p>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: 12,
            }}
          >
            {trainingPlan.actions.map((act, idx) => (
              <div
                key={act.id}
                className="li-panel"
                style={{
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <div>
                  <div style={{ fontSize: 11, color: 'var(--li-muted)', textTransform: 'uppercase', marginBottom: 4 }}>
                    Step {idx + 1}
                  </div>
                  <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--li-text-bright)', marginBottom: 6 }}>
                    {act.title}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--li-text)', lineHeight: 1.45 }}>
                    {act.reason}
                  </div>
                </div>
                <div>
                  <button
                    type="button"
                    className={`li-btn ${idx === 0 ? 'green' : ''}`}
                    onClick={() => {
                      if (act.target.kind === 'mistakes') setTab('mistakes');
                      else if (act.target.kind === 'vision') setTab('vision');
                      else if (act.target.kind === 'drill') {
                        const targetDrillId = act.target.drillId;
                        const d = STRUCTURED_DRILLS.find((x) => x.id === targetDrillId);
                        if (d) startDrill(d);
                        else setTab('drills');
                      } else if (act.target.kind === 'coach-bot') {
                        onStartCoachSession({
                          fen: new Chess().fen(),
                          userColor: 'w',
                          botId: act.target.botId,
                          mode: 'game',
                        });
                      } else if (act.target.kind === 'external') {
                        window.open(act.target.url, '_blank', 'noopener,noreferrer');
                      }
                    }}
                  >
                    {act.ctaLabel}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ===== 2. MY MISTAKES (SPACED-REPETITION BLUNDER BANK) ===== */}
      {tab === 'mistakes' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontSize: 13, color: 'var(--li-text)' }}>
              <strong>{duePuzzles.length}</strong> due for review · <strong>{masteredCount}</strong> mastered out of{' '}
              <strong>{allPuzzles.length}</strong> mistakes from your reviewed games.
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className={`mode-btn ${!showAllPuzzles ? 'active' : ''}`}
                onClick={() => {
                  setShowAllPuzzles(false);
                  setPuzzleIdx(0);
                }}
              >
                Due ({duePuzzles.length})
              </button>
              <button
                type="button"
                className={`mode-btn ${showAllPuzzles ? 'active' : ''}`}
                onClick={() => {
                  setShowAllPuzzles(true);
                  setPuzzleIdx(0);
                }}
              >
                All ({allPuzzles.length})
              </button>
            </div>
          </div>

          {loadingPuzzles ? (
            <div className="li-panel" style={{ padding: 24, textAlign: 'center', color: 'var(--li-muted)' }}>
              Scanning your reviewed games for mistakes...
            </div>
          ) : !currentPuzzle ? (
            <div className="li-panel" style={{ padding: 24, textAlign: 'center' }}>
              <strong style={{ color: 'var(--li-text-bright)', display: 'block', marginBottom: 6 }}>
                {allPuzzles.length === 0
                  ? 'No reviewed mistakes yet!'
                  : 'All due mistakes cleared for today!'}
              </strong>
              <p style={{ margin: '0 0 12px 0', fontSize: 13, color: 'var(--li-muted)' }}>
                {allPuzzles.length === 0
                  ? 'Review a few games and your mistakes will show up here.'
                  : 'Switch to "All" above to keep drilling, or try an Endgame Drill.'}
              </p>
              {allPuzzles.length > 0 && (
                <button type="button" className="li-btn blue" onClick={() => setShowAllPuzzles(true)}>
                  Practice All {allPuzzles.length} Mistakes
                </button>
              )}
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(280px, 480px) minmax(260px, 1fr)',
                gap: 16,
                alignItems: 'start',
              }}
            >
              <div className="board-outer" style={{ maxWidth: 480, width: '100%' }}>
                <div className="board-mount" ref={mistakeBoardRef} />
              </div>

              <div className="li-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--li-muted)' }}>
                    Puzzle {Math.min(puzzleIdx + 1, activeQueue.length)} / {activeQueue.length} · vs.{' '}
                    {currentPuzzle.opponentName}
                  </span>
                  <span
                    className="play-coach-cls-pill"
                    style={{
                      background:
                        currentPuzzle.classification === 'blunder'
                          ? '#ca3431'
                          : currentPuzzle.classification === 'miss'
                          ? '#e06c75'
                          : '#e58f2a',
                      color: currentPuzzle.classification === 'mistake' ? '#111' : '#fff',
                    }}
                  >
                    {currentPuzzle.classification.toUpperCase()}
                  </span>
                </div>

                <div>
                  <strong style={{ fontSize: 15, color: 'var(--li-text-bright)' }}>
                    {currentPuzzle.color === 'w' ? 'White' : 'Black'} to move (Move {currentPuzzle.moveNumber})
                  </strong>
                  <div style={{ fontSize: 12.5, color: 'var(--li-muted)', marginTop: 4 }}>
                    In your game, you played <code>{currentPuzzle.playedSan}</code>. Find the better move on the board!
                  </div>
                </div>

                {puzzleMessage && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 4,
                      background: puzzleStatus === 'solved' ? 'var(--c-good-tint)' : 'var(--c-bad-tint)',
                      borderLeft: `3px solid ${puzzleStatus === 'solved' ? 'var(--c-good)' : 'var(--c-bad)'}`,
                      fontSize: 13,
                      lineHeight: 1.45,
                      color: 'var(--li-text-bright)',
                    }}
                  >
                    {puzzleMessage}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {puzzleStatus !== 'solved' && (
                    <>
                      <button
                        type="button"
                        className="li-btn"
                        onClick={() => setPuzzleHint(puzzleHint === 'none' ? 'piece' : 'answer')}
                        title={puzzleHint === 'none' ? 'Highlight the piece to move' : 'Reveal the best move'}
                      >
                        <IconLightbulb size={13} /> {puzzleHint === 'none' ? 'Hint' : `Show Best (${currentPuzzle.bestMoveSan})`}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="li-btn green"
                    onClick={() =>
                      setPuzzleIdx((idx) => (activeQueue.length > 0 ? (idx + 1) % activeQueue.length : 0))
                    }
                  >
                    Next Mistake <ChevronRight size={13} />
                  </button>
                  <PopMenu
                    title="More options"
                    buttonClassName="li-btn"
                    align="left"
                    up
                    label={
                      <>
                        More <IconChevronDown size={12} />
                      </>
                    }
                  >
                    {(close) => (
                      <>
                        <PopMenuItem
                          icon={<IconStar size={14} />}
                          label="Practice from here vs. Coach"
                          onClick={() => {
                            close();
                            onStartCoachSession({
                              fen: currentPuzzle.fen,
                              userColor: currentPuzzle.color,
                              title: `Practice vs. Coach (Move ${currentPuzzle.moveNumber} vs. ${currentPuzzle.opponentName})`,
                              subtitle: `In your game you played ${currentPuzzle.playedSan}. Play out this position against the Coach!`,
                              mode: 'practice',
                            });
                          }}
                        />
                        {onOpenGameReview && (
                          <PopMenuItem
                            icon={<IconBarChart size={14} />}
                            label="Open original game"
                            onClick={() => {
                              close();
                              onOpenGameReview(currentPuzzle.gameId);
                            }}
                          />
                        )}
                      </>
                    )}
                  </PopMenu>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===== 3. ENDGAME & CONVERSION DRILLS ===== */}
      {tab === 'drills' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`mode-btn ${drillCat === 'all' ? 'active' : ''}`}
              onClick={() => setDrillCat('all')}
            >
              All ({STRUCTURED_DRILLS.length})
            </button>
            {(Object.keys(DRILL_CATEGORY_LABELS) as DrillCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                className={`mode-btn ${drillCat === cat ? 'active' : ''}`}
                onClick={() => setDrillCat(cat)}
              >
                {DRILL_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))',
              gap: 12,
            }}
          >
            {filteredDrills.map((drill) => {
              const done = completedDrillSet.has(drill.id);
              return (
                <div
                  key={drill.id}
                  className="li-panel"
                  style={{
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 10,
                    borderLeft: `3px solid ${done ? 'var(--c-good)' : 'var(--c-primary)'}`,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <strong style={{ fontSize: 14, color: 'var(--li-text-bright)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        {done && (
                          <span style={{ color: 'var(--c-good-text)', display: 'inline-flex' }} title="Completed">
                            <IconCheck size={13} />
                          </span>
                        )}
                        {drill.title}
                      </strong>
                      <span
                        style={{
                          fontSize: 10.5,
                          padding: '2px 7px',
                          borderRadius: 999,
                          background: 'var(--li-inset)',
                          color: 'var(--li-muted)',
                        }}
                      >
                        {drill.difficulty}
                      </span>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--li-text)', marginTop: 6, lineHeight: 1.4 }}>
                      {drill.description}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--li-muted)', marginTop: 6 }}>
                      Goal: <strong>{drill.goal === 'win' ? 'Checkmate / Win' : 'Hold the Draw'}</strong> · Play as{' '}
                      <strong>{drill.userColor === 'w' ? 'White' : 'Black'}</strong>
                    </div>
                  </div>
                  <div>
                    <button
                      type="button"
                      className={`li-btn ${done ? '' : 'green'}`}
                      onClick={() => startDrill(drill)}
                    >
                      {done ? <><IconRefresh size={13} /> Replay Drill</> : <><IconPlay size={13} /> Start Drill</>}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===== 4. BOARD VISION / COORDINATE TRAINER ===== */}
      {tab === 'vision' && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(280px, 480px) minmax(260px, 1fr)',
            gap: 16,
            alignItems: 'start',
          }}
        >
          <div
            className="board-outer"
            style={{ maxWidth: 480, width: '100%', cursor: visionRunning ? 'crosshair' : 'default' }}
            onClick={handleVisionBoardClick}
          >
            <div className="board-mount" ref={visionBoardRef} />
          </div>

          <div className="li-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <strong style={{ fontSize: 16, color: 'var(--li-text-bright)' }}>Board Vision Trainer</strong>
              <div style={{ fontSize: 12.5, color: 'var(--li-muted)', marginTop: 4 }}>
                Click the named square as fast as you can for 30 seconds.
              </div>
            </div>

            <div
              style={{
                padding: '18px 12px',
                borderRadius: 6,
                background: 'var(--li-inset)',
                textAlign: 'center',
                border: '1px solid var(--li-border)',
              }}
            >
              <div style={{ fontSize: 11, textTransform: 'uppercase', color: 'var(--li-muted)' }}>
                {visionRunning ? 'Click Square' : visionTimeLeft === 0 ? 'Round Complete!' : 'Ready'}
              </div>
              <div
                style={{
                  fontSize: 44,
                  fontWeight: 800,
                  letterSpacing: 1,
                  color: visionRunning ? 'var(--c-good-text)' : 'var(--li-text-bright)',
                  margin: '4px 0',
                }}
              >
                {visionRunning ? visionTarget : visionTimeLeft === 0 ? `${visionScore} pts` : 'e4'}
              </div>
              <div style={{ fontSize: 13, color: 'var(--li-text)' }}>
                Time: <strong>{visionTimeLeft}s</strong> · Score: <strong>{visionScore}</strong> · Misses:{' '}
                <strong>{visionMisses}</strong> · Best: <strong>{visionBest}</strong>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="play-coach-select"
                value={visionOrientPref}
                disabled={visionRunning}
                onChange={(e) => {
                  const v = e.target.value as 'white' | 'black' | 'random';
                  setVisionOrientPref(v);
                  if (v !== 'random') setVisionOrient(v);
                }}
              >
                <option value="white">Perspective: White</option>
                <option value="black">Perspective: Black</option>
                <option value="random">Perspective: Random</option>
              </select>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                <input
                  type="checkbox"
                  checked={visionHideCoords}
                  onChange={(e) => setVisionHideCoords(e.target.checked)}
                />
                Hide board coordinates
              </label>
            </div>

            <button type="button" className="li-btn green" onClick={startVisionRound}>
              {visionRunning ? <><IconRefresh size={13} /> Restart 30s Round</> : <><IconPlay size={13} /> Start 30s Vision Drill</>}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
