import type React from 'react';
import type { ExplainedLine, MoveReview } from '@lichessreview/review-core';
import { IconBolt, IconCheck, IconCompass, IconPause, IconPlay, IconX } from '../../components/Icons';
import { ChevronLeft, ChevronRight } from '../PopMenu';
import { CoachAvatar } from './CoachAvatar';
import type { ExplainStep, SetState } from './reviewTypes';

export interface ExplainLineCardProps {
  explainLine: ExplainedLine;
  currentExplainStep: ExplainStep;
  explainStepIdx: number;
  setExplainStepIdx: SetState<number>;
  explainAutoPlay: boolean;
  setExplainAutoPlay: SetState<boolean>;
  stopExplaining: () => void;
  startExplaining: (kind: 'best' | 'threat') => void;
  currentMove: MoveReview;
}

/**
 * Coach tab card for the Step-by-Step Line Explainer (best line or threat).
 *
 * A plain render function (called as `renderExplainLineCard(props)`, not mounted as `<Component />`) so the
 * returned elements sit in ReviewApp's tree exactly where the inline JSX used to be, keeping React's
 * reconciliation (DOM node reuse) between the Overview and Coach tabs unchanged. It must not use hooks.
 */
export function renderExplainLineCard(p: ExplainLineCardProps): React.ReactElement {
  const {
    explainLine,
    currentExplainStep,
    explainStepIdx,
    setExplainStepIdx,
    explainAutoPlay,
    setExplainAutoPlay,
    stopExplaining,
    startExplaining,
    currentMove,
  } = p;
  return (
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
  );
}
