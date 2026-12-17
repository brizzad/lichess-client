import React from 'react';
import type { ExplainedLine, MoveReview } from '@lichessreview/review-core';
import { ClassSymbolIcon, IconLightbulb, IconVolume, IconVolumeOff, IconX } from '../../components/Icons';
import { ChevronLeft, ChevronRight } from '../PopMenu';
import { isTtsSupported } from '../ttsEngine';
import { CoachAvatar } from './CoachAvatar';
import type { ClassMeta } from './reviewMeta';
import { formatEvalBarText } from './reviewFormat';
import type { ExplainStep, SetState } from './reviewTypes';

export interface MobileCoachStripProps {
  currentMove: MoveReview;
  currentMeta: ClassMeta;
  explainLine: ExplainedLine | null;
  currentExplainStep: ExplainStep | null;
  explainStepIdx: number;
  setExplainStepIdx: SetState<number>;
  explainAutoPlay: boolean;
  setExplainAutoPlay: SetState<boolean>;
  stopExplaining: () => void;
  startExplaining: (kind: 'best' | 'threat') => void;
  effectiveCoachHeadline: string;
  effectiveCoachExplanation: string;
  ttsEnabled: boolean;
  ttsSpeaking: boolean;
  toggleTts: (next: boolean) => void;
  isImprovableMove: boolean | undefined;
  retryActive: boolean;
  setRetryActive: SetState<boolean>;
  retryFeedback: string;
  setRetryFeedback: SetState<string>;
  setRetryHintSquare: SetState<string | null>;
}

/** Chess.com-style compact Coach Strip shown directly above the board on mobile. */
export const MobileCoachStrip: React.FC<MobileCoachStripProps> = (p) => {
  const {
    currentMove,
    currentMeta,
    explainLine,
    currentExplainStep,
    explainStepIdx,
    setExplainStepIdx,
    explainAutoPlay,
    setExplainAutoPlay,
    stopExplaining,
    startExplaining,
    effectiveCoachHeadline,
    effectiveCoachExplanation,
    ttsEnabled,
    ttsSpeaking,
    toggleTts,
    isImprovableMove,
    retryActive,
    setRetryActive,
    retryFeedback,
    setRetryFeedback,
    setRetryHintSquare,
  } = p;
  return (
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
  );
};
