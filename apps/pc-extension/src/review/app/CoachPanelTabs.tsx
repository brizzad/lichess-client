import React from 'react';
import type { ExplanationStyle, GameReviewReport, ReviewMode } from '@lichessreview/review-core';
import { IconMessage, IconSliders } from '../../components/Icons';
import { ELO_PRESETS } from './reviewMeta';
import type { ReviewTab, SetState } from './reviewTypes';

export interface CoachPanelTabsProps {
  report: GameReviewReport;
  activeTab: ReviewTab;
  setActiveTab: SetState<ReviewTab>;
  plyIdx: number;
  switchMode: (mode: ReviewMode, manualElo?: number) => void;
  switchExplanationStyle: (explanationStyle: ExplanationStyle) => void;
  ttsEnabled: boolean;
  toggleTts: (next: boolean) => void;
  styleBeforeTtsRef: React.MutableRefObject<ExplanationStyle>;
}

/** Tabs of the right-hand Coach panel plus the grading mode / explanation style bar. */
export const CoachPanelTabs: React.FC<CoachPanelTabsProps> = (p) => {
  const {
    report,
    activeTab,
    setActiveTab,
    plyIdx,
    switchMode,
    switchExplanationStyle,
    ttsEnabled,
    toggleTts,
    styleBeforeTtsRef,
  } = p;
  return (
    <>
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
    </>
  );
};
