import type React from 'react';
import {
  generatePersonalizedWrapUp,
  type ExplainedLine,
  type GameReviewReport,
  type PlayerProfile,
} from '@lichessreview/review-core';
import { ClassSymbolIcon, IconBarChart, IconStar, IconTrophy } from '../../components/Icons';
import { ChevronLeft, ChevronRight } from '../PopMenu';
import { CoachAvatar } from './CoachAvatar';
import { renderExplainLineCard } from './ExplainLineCard';
import { renderMoveCoachCard, type MoveCoachCardProps } from './MoveCoachCard';
import { CLASS_META, onPage } from './reviewMeta';
import type { ExplainStep, MoveRow, ReviewTab, SetState } from './reviewTypes';

export interface ReviewTabProps extends MoveCoachCardProps {
  report: GameReviewReport;
  plyIdx: number;
  profile: PlayerProfile | null;
  profileUser: string;
  setActiveTab: SetState<ReviewTab>;
  explainLine: ExplainedLine | null;
  currentExplainStep: ExplainStep | null;
  explainStepIdx: number;
  setExplainStepIdx: SetState<number>;
  explainAutoPlay: boolean;
  setExplainAutoPlay: SetState<boolean>;
  stopExplaining: () => void;
  keyMomentsOnly: boolean;
  setKeyMomentsOnly: SetState<boolean>;
  jumpToPly: (idx: number, openReviewTab?: boolean) => void;
  stepReview: (dir: 1 | -1) => void;
  moveRows: MoveRow[];
}

/**
 * Coach tab: the move / line-explainer Coach card, end-of-game wrap-up, guided Next bar and the two-column move list.
 *
 * A plain render function (called as `renderReviewTab(props)`, not mounted as `<Component />`) so the
 * returned elements sit in ReviewApp's tree exactly where the inline JSX used to be, keeping React's
 * reconciliation (DOM node reuse) between the Overview and Coach tabs unchanged. It must not use hooks.
 */
export function renderReviewTab(p: ReviewTabProps): React.ReactElement {
  const {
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
  } = p;
  return (
    <>
      {/* Interactive Coach Card (switches to Step-by-Step Line Explainer when active) */}
      {explainLine && currentExplainStep
        ? renderExplainLineCard({
            explainLine,
            currentExplainStep,
            explainStepIdx,
            setExplainStepIdx,
            explainAutoPlay,
            setExplainAutoPlay,
            stopExplaining,
            startExplaining: p.startExplaining,
            currentMove: p.currentMove,
          })
        : renderMoveCoachCard(p)}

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
  );
}
