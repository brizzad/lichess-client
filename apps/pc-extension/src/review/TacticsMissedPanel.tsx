import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api as CgApi } from 'chessground/api';
import type { Key } from 'chessground/types';
import { Chess } from 'chess.js';
import {
  ALL_CHESS_TACTICS,
  CHESS_TACTIC_META,
  buildMissedTacticsAnalysis,
  type ChessTacticCategory,
  type MissedTacticItem,
  type MissedTacticsAnalysis,
  type TacticGroup,
} from '@lichessreview/review-core';
import { listRecentReports, recordActivity } from '../storage/reviewDb';
import { playMoveSound } from './soundEngine';
import {
  IconBarChart,
  IconBolt,
  IconCheck,
  IconChevronDown,
  IconGrid,
  IconLightbulb,
  IconStar,
  IconX,
} from '../components/Icons';
import { ChevronLeft, ChevronRight, PopMenu, PopMenuItem } from './PopMenu';
import type { PlayCoachInitialPosition } from './PlayVsCoachPanel';

interface Props {
  username: string;
  /** Incremented whenever a new game is reviewed or Coach Training finishes a batch */
  refreshKey?: number;
  isTrainingCoach?: boolean;
  onTrainCoach?: () => void;
  onStartCoachSession: (pos: PlayCoachInitialPosition) => void;
  onOpenGameReview?: (gameId: string) => void;
  onClose?: () => void;
}

type SortOrder = 'recent' | 'severity' | 'tactic' | 'mate';

const TACTIC_GROUP_LABELS: Record<TacticGroup, string> = {
  double_attacks: 'Double Attacks & Line Tactics',
  checkmates: 'Checkmate Patterns',
  sacrifices: 'Sacrifices & Disruption',
  material_endgame: 'Material, Saves & Endgame',
};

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

function pctColor(pct: number | null): string {
  if (pct === null) return 'var(--c-font-dim)';
  if (pct >= 70) return 'var(--c-good)';
  if (pct >= 45) return '#e58f2a';
  return 'var(--c-bad)';
}

/** pctColor, adjusted to stay readable as text on the page in light and dark themes. */
function pctText(pct: number | null): string {
  if (pct === null) return 'var(--c-font-dim)';
  return `color-mix(in oklab, ${pctColor(pct)} 75%, var(--c-font-clearer))`;
}

function pctBg(pct: number | null): string {
  if (pct === null) return 'color-mix(in srgb, var(--c-font-dim) 14%, transparent)';
  if (pct >= 70) return 'var(--c-good-tint)';
  if (pct >= 45) return 'color-mix(in srgb, #e58f2a 18%, transparent)';
  return 'var(--c-bad-tint)';
}

export const TacticsMissedPanel: React.FC<Props> = ({
  username,
  refreshKey = 0,
  isTrainingCoach = false,
  onTrainCoach,
  onStartCoachSession,
  onOpenGameReview,
  onClose,
}) => {
  const [analysis, setAnalysis] = useState<MissedTacticsAnalysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTactic, setSelectedTactic] = useState<ChessTacticCategory | 'all'>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('recent');
  const [showOverviewGrid, setShowOverviewGrid] = useState(true);
  const [showZeroTactics, setShowZeroTactics] = useState(false);

  // Interactive puzzle state
  const [idx, setIdx] = useState(0);
  const [status, setStatus] = useState<'playing' | 'solved' | 'wrong'>('playing');
  const [hintLevel, setHintLevel] = useState<'none' | 'piece' | 'answer'>('none');
  const [message, setMessage] = useState('');
  const [boardFen, setBoardFen] = useState<string | null>(null);
  const [resetTick, setResetTick] = useState(0);
  const [solvedIds, setSolvedIds] = useState<Set<string>>(() => new Set());
  const boardRef = useRef<HTMLDivElement | null>(null);
  const cgRef = useRef<CgApi | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    listRecentReports(250)
      .then((reports) => {
        if (!active) return;
        setAnalysis(buildMissedTacticsAnalysis(reports, username));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username, refreshKey]);

  const filteredItems = useMemo(() => {
    if (!analysis) return [];
    const base =
      selectedTactic === 'all'
        ? analysis.items
        : analysis.items.filter((it) => it.tactics.includes(selectedTactic));
    const list = [...base];
    if (sortOrder === 'severity') {
      list.sort((a, b) => b.epLoss - a.epLoss || b.reviewedAt - a.reviewedAt);
    } else if (sortOrder === 'tactic') {
      list.sort((a, b) =>
        CHESS_TACTIC_META[a.primaryTactic].label.localeCompare(CHESS_TACTIC_META[b.primaryTactic].label)
      );
    } else if (sortOrder === 'mate') {
      list.sort((a, b) => {
        const mA = a.mateIn ?? 999;
        const mB = b.mateIn ?? 999;
        if (mA !== mB) return mA - mB;
        return b.epLoss - a.epLoss;
      });
    } else {
      list.sort((a, b) => b.reviewedAt - a.reviewedAt || b.epLoss - a.epLoss);
    }
    return list;
  }, [analysis, selectedTactic, sortOrder]);

  const currentItem: MissedTacticItem | null =
    filteredItems.length > 0 ? filteredItems[Math.min(idx, filteredItems.length - 1)] : null;

  useEffect(() => {
    setIdx(0);
  }, [selectedTactic, sortOrder]);

  useEffect(() => {
    if (currentItem) {
      setBoardFen(currentItem.fen);
      setStatus('playing');
      setHintLevel('none');
      setMessage('');
    }
  }, [currentItem?.id]);

  // Mount / sync Chessground board
  useEffect(() => {
    if (!currentItem || !boardRef.current) {
      cgRef.current?.destroy();
      cgRef.current = null;
      return;
    }
    const displayFen = boardFen ?? currentItem.fen;
    const ch = new Chess(displayFen);
    const shapes: Array<{ orig: Key; dest?: Key; brush: string }> = [];
    if (hintLevel === 'piece') {
      shapes.push({ orig: currentItem.bestMoveUci.slice(0, 2) as Key, brush: 'yellow' });
    } else if (hintLevel === 'answer' || status === 'solved') {
      shapes.push({
        orig: currentItem.bestMoveUci.slice(0, 2) as Key,
        dest: currentItem.bestMoveUci.slice(2, 4) as Key,
        brush: 'green',
      });
    }
    const canMove = status !== 'solved';
    const config = {
      fen: displayFen,
      orientation: (currentItem.color === 'w' ? 'white' : 'black') as 'white' | 'black',
      turnColor: (ch.turn() === 'w' ? 'white' : 'black') as 'white' | 'black',
      movable: {
        free: false,
        color: canMove ? ((currentItem.color === 'w' ? 'white' : 'black') as 'white' | 'black') : undefined,
        dests: canMove ? getLegalDests(ch) : new Map(),
        events: {
          after: (orig: Key, dest: Key) => {
            const attempt = new Chess(currentItem.fen);
            const mv = attempt.move({ from: orig, to: dest, promotion: 'q' });
            if (!mv) return;
            const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
            const bestBase = currentItem.bestMoveUci.slice(0, 4);
            if (uci.slice(0, 4) === bestBase) {
              playMoveSound(mv.san, 'brilliant');
              setBoardFen(attempt.fen());
              setStatus('solved');
              recordActivity('tactic', {
                puzzleId: currentItem.id,
                solved: true,
                tactic: currentItem.primaryTactic,
                hint: hintLevel,
              }, username);
              setSolvedIds((prev) => new Set([...prev, currentItem.id]));
              const lineStr =
                currentItem.bestLineSan.length > 1
                  ? ` Winning line: ${currentItem.bestLineSan.slice(0, 5).join(' ')}`
                  : '';
              setMessage(`Spot on! ${currentItem.bestMoveSan}!${lineStr}`);
            } else {
              playMoveSound(mv.san, 'blunder');
              setStatus('wrong');
              recordActivity('tactic', {
                puzzleId: currentItem.id,
                solved: false,
                tactic: currentItem.primaryTactic,
                played: mv.san,
              }, username);
              setMessage(
                `${mv.san} isn't the winning tactic (in your game you played ${currentItem.playedSan}). Try again or click Hint!`
              );
              setBoardFen(currentItem.fen);
              setResetTick((t) => t + 1);
            }
          },
        },
      },
      drawable: {
        enabled: true,
        autoShapes: shapes,
      },
    };
    if (!cgRef.current) {
      cgRef.current = Chessground(boardRef.current, config);
    } else {
      cgRef.current.set(config);
    }
  }, [currentItem, boardFen, status, hintLevel, resetTick, username]);

  useEffect(() => {
    return () => {
      cgRef.current?.destroy();
      cgRef.current = null;
    };
  }, []);

  const tacticRows = useMemo(() => {
    if (!analysis) return [];
    const all = ALL_CHESS_TACTICS.map((t) => analysis.statsByTactic[t]);
    const filtered = showZeroTactics ? all : all.filter((s) => s.total > 0);
    return filtered.sort((a, b) => {
      if (a.total === 0 && b.total > 0) return 1;
      if (b.total === 0 && a.total > 0) return -1;
      // Show lowest spot rate (biggest weaknesses) first so the player sees what to train!
      const rA = a.spotRatePct ?? 101;
      const rB = b.spotRatePct ?? 101;
      if (rA !== rB) return rA - rB;
      return b.missed - a.missed;
    });
  }, [analysis, showZeroTactics]);

  return (
    <div className="play-coach-shell" style={{ maxWidth: 1140 }}>
      <div className="play-coach-topbar">
        <div className="play-coach-title">
          <strong>Tactics I Missed</strong>
          <span className="play-coach-badge">
            {analysis ? `${analysis.gamesScanned} Reviewed Games · ${analysis.items.length} Missed Tactics` : 'Scanning...'}
          </span>
        </div>
        <div className="play-coach-setup">
          {onTrainCoach && (
            <button
              type="button"
              className="li-btn"
              disabled={isTrainingCoach}
              onClick={onTrainCoach}
              title="Analyze more of your previous Lichess games to populate Tactics I Missed"
            >
              <IconBolt size={13} /> {isTrainingCoach ? 'Training Coach...' : 'Train on more games'}
            </button>
          )}
          <button
            type="button"
            className={`icon-btn ${showOverviewGrid ? 'active' : ''}`}
            onClick={() => setShowOverviewGrid((v) => !v)}
            title={showOverviewGrid ? 'Hide tactical overview grid' : 'Show tactical overview grid'}
          >
            <IconGrid size={15} />
          </button>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} title="Close and return to the review">
              <IconX size={15} />
            </button>
          )}
        </div>
      </div>

      {/* ===== TACTICAL OVERVIEW CARD (Best & Worst + Percent Indicators) ===== */}
      {analysis && (
        <div
          className="play-coach-banner"
          style={{
            borderLeftColor: pctColor(analysis.overallSpotRatePct),
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div className="play-coach-banner-head" style={{ flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 14.5 }}>Tactical Spot-Rate Overview</strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
              {analysis.overallSpotRatePct !== null && (
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: 999,
                    fontWeight: 700,
                    background: pctBg(analysis.overallSpotRatePct),
                    color: pctText(analysis.overallSpotRatePct),
                  }}
                >
                  Overall: {analysis.overallSpotRatePct}% spotted ({analysis.overallSpotted}/{analysis.overallSpotted + analysis.overallMissed})
                </span>
              )}
              {analysis.bestAt && (
                <button
                  type="button"
                  className="li-btn"
                  style={{ padding: '2px 8px', fontSize: 11.5 }}
                  onClick={() => setSelectedTactic(analysis.bestAt!.tactic)}
                >
                  Best: {CHESS_TACTIC_META[analysis.bestAt.tactic].label}{' '}
                  <strong style={{ color: pctText(analysis.bestAt.spotRatePct) }}>
                    ({analysis.bestAt.spotRatePct}%)
                  </strong>
                </button>
              )}
              {analysis.worstAt && (
                <button
                  type="button"
                  className="li-btn"
                  style={{ padding: '2px 8px', fontSize: 11.5 }}
                  onClick={() => setSelectedTactic(analysis.worstAt!.tactic)}
                >
                  Needs Work: {CHESS_TACTIC_META[analysis.worstAt.tactic].label}{' '}
                  <strong style={{ color: pctText(analysis.worstAt.spotRatePct) }}>
                    ({analysis.worstAt.spotRatePct}%)
                  </strong>
                </button>
              )}
            </div>
          </div>

          <p className="play-coach-banner-text" style={{ fontSize: 13.5 }}>
            {analysis.overviewSentence}
          </p>

          {showOverviewGrid && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <span style={{ fontSize: 11.5, color: 'var(--li-muted)' }}>
                  Click a tactic to drill it. Weakest first.
                </span>
                <label style={{ fontSize: 11.5, color: 'var(--li-muted)', display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={showZeroTactics}
                    onChange={(e) => setShowZeroTactics(e.target.checked)}
                  />
                  Show all {ALL_CHESS_TACTICS.length}
                </label>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(185px, 1fr))',
                  gap: 7,
                  maxHeight: 220,
                  overflowY: 'auto',
                  paddingRight: 2,
                }}
              >
                {tacticRows.map((stat) => {
                  const meta = CHESS_TACTIC_META[stat.tactic];
                  const isSel = selectedTactic === stat.tactic;
                  return (
                    <button
                      key={stat.tactic}
                      type="button"
                      onClick={() => setSelectedTactic(isSel ? 'all' : stat.tactic)}
                      title={meta.description}
                      style={{
                        textAlign: 'left',
                        padding: '7px 9px',
                        borderRadius: 4,
                        border: `1px solid ${isSel ? 'var(--li-blue)' : 'var(--li-border-subtle)'}`,
                        background: isSel ? 'var(--c-primary-tint)' : 'var(--li-inset)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--li-text-bright)' }}>
                          {meta.label}
                        </span>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '1px 6px',
                            borderRadius: 999,
                            background: pctBg(stat.spotRatePct),
                            color: pctText(stat.spotRatePct),
                            flexShrink: 0,
                          }}
                        >
                          {stat.spotRatePct !== null ? `${stat.spotRatePct}%` : '—'}
                        </span>
                      </div>
                      <div
                        style={{
                          height: 4,
                          borderRadius: 2,
                          background: 'var(--c-bg-low)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${stat.spotRatePct ?? 0}%`,
                            height: '100%',
                            background: pctColor(stat.spotRatePct),
                          }}
                        />
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--li-muted)', display: 'flex', justifyContent: 'space-between' }}>
                        <span>Spotted: {stat.spotted}</span>
                        <span>Missed: {stat.missed}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===== FILTER & SORT BAR (All + All 29 Chess Tactics) ===== */}
      <div
        className="li-panel"
        style={{
          padding: '10px 12px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <select
            className="li-btn"
            style={{ textTransform: 'none', padding: '5px 8px', fontSize: 12.5 }}
            value={selectedTactic}
            onChange={(e) => setSelectedTactic(e.target.value as ChessTacticCategory | 'all')}
            aria-label="Filter by chess tactic"
          >
            <option value="all">All Chess Tactics ({analysis?.items.length ?? 0})</option>
            {(Object.keys(TACTIC_GROUP_LABELS) as TacticGroup[]).map((grp) => (
              <optgroup key={grp} label={TACTIC_GROUP_LABELS[grp]}>
                {ALL_CHESS_TACTICS.filter((t) => CHESS_TACTIC_META[t].group === grp).map((t) => {
                  const st = analysis?.statsByTactic[t];
                  const missedCount = st?.missed ?? 0;
                  const pctStr = st && st.spotRatePct !== null ? ` · ${st.spotRatePct}% spotted` : '';
                  return (
                    <option key={t} value={t}>
                      {CHESS_TACTIC_META[t].label} ({missedCount} missed{pctStr})
                    </option>
                  );
                })}
              </optgroup>
            ))}
          </select>

          {/* Quick-access pills for top missed tactics */}
          {analysis &&
            ALL_CHESS_TACTICS.filter((t) => analysis.statsByTactic[t].missed > 0)
              .sort((a, b) => analysis.statsByTactic[b].missed - analysis.statsByTactic[a].missed)
              .slice(0, 4)
              .map((t) => {
                const st = analysis.statsByTactic[t];
                return (
                  <button
                    key={t}
                    type="button"
                    className={`mode-btn ${selectedTactic === t ? 'active' : ''}`}
                    onClick={() => setSelectedTactic(t)}
                  >
                    {CHESS_TACTIC_META[t].label} ({st.missed})
                  </button>
                );
              })}
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--li-muted)' }}>
          <span>Sort:</span>
          <select
            className="li-btn"
            style={{ textTransform: 'none', padding: '4px 8px', fontSize: 12 }}
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as SortOrder)}
          >
            <option value="recent">Most Recent</option>
            <option value="severity">Biggest Eval Swing</option>
            <option value="mate">Mate in X First</option>
            <option value="tactic">By Tactic Name</option>
          </select>
        </label>
      </div>

      {/* ===== INTERACTIVE PUZZLE RUNNER ===== */}
      {loading ? (
        <div className="li-panel" style={{ padding: 28, textAlign: 'center', color: 'var(--li-muted)' }}>
          Scanning your reviewed games for missed tactics...
        </div>
      ) : !currentItem ? (
        <div className="li-panel" style={{ padding: 28, textAlign: 'center' }}>
          <strong style={{ color: 'var(--li-text-bright)', display: 'block', marginBottom: 6 }}>
            {selectedTactic === 'all'
              ? 'No missed tactics found in reviewed games yet!'
              : `No missed ${CHESS_TACTIC_META[selectedTactic].pluralLabel} found yet!`}
          </strong>
          <p style={{ margin: '0 0 14px 0', fontSize: 13, color: 'var(--li-muted)' }}>
            {selectedTactic === 'all'
              ? 'Review games or train on more games to find missed forks, pins, mates and more.'
              : 'Great job — or switch back to "All" to run through your other missed tactics.'}
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            {selectedTactic !== 'all' && (
              <button type="button" className="li-btn blue" onClick={() => setSelectedTactic('all')}>
                Show All Missed Tactics ({analysis?.items.length ?? 0})
              </button>
            )}
            {onTrainCoach && (
              <button
                type="button"
                className="li-btn green"
                disabled={isTrainingCoach}
                onClick={onTrainCoach}
              >
                <IconBolt size={13} /> Train on more games
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(280px, 480px) minmax(280px, 1fr)',
            gap: 16,
            alignItems: 'start',
          }}
        >
          <div className="board-outer" style={{ maxWidth: 480, width: '100%' }}>
            <div className="board-mount" ref={boardRef} />
          </div>

          <div className="li-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--li-muted)' }}>
                Tactic {Math.min(idx + 1, filteredItems.length)} / {filteredItems.length} · vs.{' '}
                <strong>{currentItem.opponentName}</strong>
                {solvedIds.has(currentItem.id) && (
                  <span style={{ color: 'var(--c-good-text)' }}>
                    {' · '}
                    <IconCheck size={12} /> Solved
                  </span>
                )}
              </span>
              <span
                className="play-coach-cls-pill"
                style={{
                  background:
                    currentItem.classification === 'blunder'
                      ? '#ca3431'
                      : currentItem.classification === 'miss'
                      ? '#e06c75'
                      : '#e58f2a',
                  color: currentItem.classification === 'mistake' ? '#111' : '#fff',
                }}
              >
                {currentItem.mateIn ? `MATE IN ${currentItem.mateIn}` : currentItem.classification.toUpperCase()}
              </span>
            </div>

            {/* Tactic Tags + Spot Rate Percent Indicators */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {currentItem.tactics.map((t) => {
                const st = analysis?.statsByTactic[t];
                const pct = st?.spotRatePct ?? null;
                return (
                  <span
                    key={t}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '3px 8px',
                      borderRadius: 999,
                      fontSize: 11.5,
                      fontWeight: 600,
                      background: 'var(--li-inset)',
                      border: '1px solid var(--li-border-subtle)',
                      color: 'var(--li-text-bright)',
                    }}
                  >
                    {CHESS_TACTIC_META[t].label}
                    {pct !== null && (
                      <span
                        style={{
                          padding: '0 5px',
                          borderRadius: 999,
                          fontSize: 10.5,
                          background: pctBg(pct),
                          color: pctText(pct),
                        }}
                        title={`You spot ${CHESS_TACTIC_META[t].pluralLabel} ${pct}% of the time`}
                      >
                        {pct}%
                      </span>
                    )}
                  </span>
                );
              })}
            </div>

            <div>
              <strong style={{ fontSize: 15, color: 'var(--li-text-bright)' }}>
                {currentItem.color === 'w' ? 'White' : 'Black'} to move (Move {currentItem.moveNumber})
              </strong>
              <div style={{ fontSize: 12.5, color: 'var(--li-muted)', marginTop: 4 }}>
                In your game you played <code>{currentItem.playedSan}</code> (swing: -{Math.round(currentItem.epLoss)}%). Find the winning tactic on the board!
              </div>
            </div>

            {message && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 4,
                  background: status === 'solved' ? 'var(--c-good-tint)' : 'var(--c-bad-tint)',
                  borderLeft: `3px solid ${status === 'solved' ? 'var(--c-good)' : 'var(--c-bad)'}`,
                  fontSize: 13,
                  lineHeight: 1.45,
                  color: 'var(--li-text-bright)',
                }}
              >
                {message}
              </div>
            )}

            {(status === 'solved' || hintLevel === 'answer') && currentItem.coachExplanation && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 4,
                  background: 'var(--li-inset)',
                  fontSize: 12.5,
                  lineHeight: 1.45,
                  color: 'var(--li-text)',
                }}
              >
                <strong>Coach Note:</strong> {currentItem.coachExplanation}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {status !== 'solved' && (
                <button
                  type="button"
                  className="li-btn"
                  onClick={() => setHintLevel(hintLevel === 'none' ? 'piece' : 'answer')}
                  title={hintLevel === 'none' ? 'Highlight the piece to move' : 'Reveal the best move'}
                >
                  <IconLightbulb size={13} /> {hintLevel === 'none' ? 'Hint' : `Show Best (${currentItem.bestMoveSan})`}
                </button>
              )}
              <button
                type="button"
                className="li-btn"
                disabled={filteredItems.length <= 1}
                onClick={() =>
                  setIdx((i) => (filteredItems.length > 0 ? (i - 1 + filteredItems.length) % filteredItems.length : 0))
                }
                title="Previous tactic"
              >
                <ChevronLeft size={13} />
              </button>
              <button
                type="button"
                className="li-btn green"
                disabled={filteredItems.length <= 1}
                onClick={() =>
                  setIdx((i) => (filteredItems.length > 0 ? (i + 1) % filteredItems.length : 0))
                }
              >
                Next Tactic <ChevronRight size={13} />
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
                      label="Practice vs. Coach"
                      title="Play this position out against the Coach"
                      onClick={() => {
                        close();
                        onStartCoachSession({
                          fen: currentItem.fen,
                          userColor: currentItem.color,
                          title: `Missed ${CHESS_TACTIC_META[currentItem.primaryTactic].label} (Move ${currentItem.moveNumber})`,
                          subtitle: `In your game you played ${currentItem.playedSan}. Best was ${currentItem.bestMoveSan}!`,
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
                          onOpenGameReview(currentItem.gameId);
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
  );
};
