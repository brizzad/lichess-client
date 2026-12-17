import type React from 'react';
import { Chess } from 'chess.js';
import {
  formatClockSec,
  formatTimeSpent,
  type buildVisualCoachArrows,
  type decodePosition360,
  type MoveReview,
  type PositionEval,
} from '@lichessreview/review-core';
import {
  ClassSymbolIcon,
  IconArrowLeft,
  IconBolt,
  IconCheck,
  IconChevronDown,
  IconClock,
  IconCompass,
  IconGrid,
  IconKnight,
  IconLightbulb,
  IconRefresh,
  IconSearch,
  IconStar,
  IconVolume,
  IconVolumeOff,
  IconX,
} from '../../components/Icons';
import { ChevronRight, PopMenu, PopMenuDivider, PopMenuItem } from '../PopMenu';
import type { PlayCoachInitialPosition } from '../PlayVsCoachPanel';
import { isTtsSupported } from '../ttsEngine';
import { CoachAvatar } from './CoachAvatar';
import { formatEvalBarText } from './reviewFormat';
import { onPage, type ClassMeta } from './reviewMeta';
import type { PluginPanelSection } from './reviewPluginHooks';
import type { SetState } from './reviewTypes';

export interface MoveCoachCardProps {
  currentMove: MoveReview;
  currentMeta: ClassMeta;
  effectiveCoachHeadline: string;
  effectiveCoachExplanation: string;
  activeVisualArrows: ReturnType<typeof buildVisualCoachArrows>;
  pluginPanelSections: PluginPanelSection[];
  isImprovableMove: boolean | undefined;
  ttsEnabled: boolean;
  ttsSpeaking: boolean;
  toggleTts: (next: boolean) => void;
  startExplaining: (kind: 'best' | 'threat') => void;
  retryActive: boolean;
  setRetryActive: SetState<boolean>;
  retryFeedback: string;
  setRetryFeedback: SetState<string>;
  setRetryHintSquare: SetState<string | null>;
  exploreFen: string | null;
  setExploreFen: SetState<string | null>;
  exploreEval: PositionEval | null;
  setExploreEval: SetState<PositionEval | null>;
  startExploreMode: (fen: string) => Promise<void>;
  practiceQueue: number[];
  practiceIdx: number;
  practiceSolved: number;
  advancePracticeMistake: () => void;
  playBotActive: boolean;
  playBotDepth: number;
  setPlayBotDepth: SetState<number>;
  playBotStatus: string;
  playBotHistory: string[];
  playBotThinking: boolean;
  playBotStartFen: string;
  startPlayVsBot: (fen: string) => void;
  exitPlayVsBot: () => void;
  undoPlayBotMove: () => void;
  openCoachWithPosition: (pos: PlayCoachInitialPosition | null) => void;
  showDecode360: boolean;
  setShowDecode360: SetState<boolean>;
  autoShowDecode360: boolean;
  decode360: ReturnType<typeof decodePosition360> | null;
  showEngineLines: boolean;
}

/**
 * Coach tab card for the current move: Coach note, arrows legend, plugin sections, retry/practice and the coach tools (bot, engine lines, 360° decode).
 *
 * A plain render function (called as `renderMoveCoachCard(props)`, not mounted as `<Component />`) so the
 * returned elements sit in ReviewApp's tree exactly where the inline JSX used to be, keeping React's
 * reconciliation (DOM node reuse) between the Overview and Coach tabs unchanged. It must not use hooks.
 */
export function renderMoveCoachCard(p: MoveCoachCardProps): React.ReactElement {
  const {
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
  } = p;
  return (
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
  );
}
