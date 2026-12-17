import React from 'react';
import {
  formatClockSec,
  type computeSquareControlHeatmap,
  type ExplainedLine,
  type GameReviewReport,
  type MoveReview,
} from '@lichessreview/review-core';
import { ClassSymbolIcon } from '../../components/Icons';
import type { ClassMeta } from './reviewMeta';

export interface BoardStageProps {
  report: GameReviewReport;
  currentMove: MoveReview;
  currentMeta: ClassMeta;
  orientation: 'white' | 'black';
  topPlayer: GameReviewReport['white'] | undefined;
  bottomPlayer: GameReviewReport['white'] | undefined;
  topCaptured: string[];
  bottomCaptured: string[];
  topMatAdv: number;
  bottomMatAdv: number;
  topClock: number | undefined;
  bottomClock: number | undefined;
  hideEvalBar: boolean;
  retryActive: boolean;
  evalBarText: string;
  whiteBarPct: number;
  playBotActive: boolean;
  explainLine: ExplainedLine | null;
  wheelLockRef: React.MutableRefObject<number>;
  stepReview: (dir: 1 | -1) => void;
  boardRef: React.MutableRefObject<HTMLDivElement | null>;
  effectiveShowHeatmap: boolean;
  heatmapCells: ReturnType<typeof computeSquareControlHeatmap>;
  badgePos: { left: number; top: number } | null;
  showMoveBadges: boolean;
}

/** Player bars (name, captured pieces, clock), the vertical eval bar and the board with its heatmap and move badge overlays. */
export const BoardStage: React.FC<BoardStageProps> = (p) => {
  const {
    report,
    currentMove,
    currentMeta,
    orientation,
    topPlayer,
    bottomPlayer,
    topCaptured,
    bottomCaptured,
    topMatAdv,
    bottomMatAdv,
    topClock,
    bottomClock,
    hideEvalBar,
    retryActive,
    evalBarText,
    whiteBarPct,
    playBotActive,
    explainLine,
    wheelLockRef,
    stepReview,
    boardRef,
    effectiveShowHeatmap,
    heatmapCells,
    badgePos,
    showMoveBadges,
  } = p;
  return (
    <>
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
    </>
  );
};
