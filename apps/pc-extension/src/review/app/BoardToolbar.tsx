import React from 'react';
import type { GameReviewReport } from '@lichessreview/review-core';
import {
  IconBarChart,
  IconCheck,
  IconCompass,
  IconCopy,
  IconEye,
  IconEyeOff,
  IconFlame,
  IconKeyboard,
  IconMessage,
  IconPause,
  IconPlay,
  IconRefresh,
  IconSettings,
  IconSkipBack,
  IconSkipForward,
  IconStar,
  IconTarget,
  IconVolume,
  IconVolumeOff,
} from '../../components/Icons';
import { ChevronLeft, ChevronRight, PopMenu, PopMenuDivider, PopMenuItem } from '../PopMenu';
import { unlockSoundEngine } from '../soundEngine';
import { isTtsSupported } from '../ttsEngine';
import type { SetState } from './reviewTypes';

export interface BoardToolbarProps {
  report: GameReviewReport;
  plyIdx: number;
  jumpToPly: (idx: number, openReviewTab?: boolean) => void;
  autoPlay: boolean;
  setAutoPlay: SetState<boolean>;
  setOrientation: SetState<'white' | 'black'>;
  showBestArrow: boolean;
  setShowBestArrow: SetState<boolean>;
  showEngineLines: boolean;
  setShowEngineLines: SetState<boolean>;
  hideEvalBar: boolean;
  setHideEvalBar: SetState<boolean>;
  retryActive: boolean;
  showHeatmap: boolean;
  setShowHeatmap: SetState<boolean>;
  autoShowHeatmap: boolean;
  showThreatArrows: boolean;
  setShowThreatArrows: SetState<boolean>;
  autoShowThreatArrow: boolean;
  showMoveBadges: boolean;
  setShowMoveBadges: SetState<boolean>;
  voiceEnabled: boolean;
  setVoiceEnabled: SetState<boolean>;
  ttsEnabled: boolean;
  toggleTts: (next: boolean) => void;
  fenCopied: boolean;
  setFenCopied: SetState<boolean>;
  currentFenForMaterial: string | undefined;
  setShowShortcuts: SetState<boolean>;
}

/** Move navigation bar plus the board toolbar (auto-play, arrows, engine lines, blind mode and the settings menu). */
export const BoardToolbar: React.FC<BoardToolbarProps> = (p) => {
  const {
    report,
    plyIdx,
    jumpToPly,
    autoPlay,
    setAutoPlay,
    setOrientation,
    showBestArrow,
    setShowBestArrow,
    showEngineLines,
    setShowEngineLines,
    hideEvalBar,
    setHideEvalBar,
    retryActive,
    showHeatmap,
    setShowHeatmap,
    autoShowHeatmap,
    showThreatArrows,
    setShowThreatArrows,
    autoShowThreatArrow,
    showMoveBadges,
    setShowMoveBadges,
    voiceEnabled,
    setVoiceEnabled,
    ttsEnabled,
    toggleTts,
    fenCopied,
    setFenCopied,
    currentFenForMaterial,
    setShowShortcuts,
  } = p;
  return (
    <>
      {/* Primary navigation bar */}
      <div className="board-nav">
        <button className="li-btn" onClick={() => { setAutoPlay(false); jumpToPly(0); }} title="First move">
          <IconSkipBack size={14} />
        </button>
        <button
          className="li-btn"
          onClick={() => { setAutoPlay(false); jumpToPly(Math.max(0, plyIdx - 1)); }}
          title="Previous move (←)"
        >
          <ChevronLeft size={15} />
        </button>
        <button
          className="li-btn"
          onClick={() => { setAutoPlay(false); jumpToPly(Math.min(report.moves.length - 1, plyIdx + 1)); }}
          title="Next move (→)"
        >
          <ChevronRight size={15} />
        </button>
        <button
          className="li-btn"
          onClick={() => { setAutoPlay(false); jumpToPly(report.moves.length - 1); }}
          title="Last move"
        >
          <IconSkipForward size={14} />
        </button>
        <button
          className="li-btn"
          onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
          title="Flip board (F)"
        >
          <IconRefresh size={13} />
        </button>
      </div>

      {/* Board toolbar: the few most-used toggles + one settings menu (like Lichess's analysis menu) */}
      <div className="board-tools">
        <button
          type="button"
          className={`icon-btn ${autoPlay ? 'active' : ''}`}
          onClick={() => setAutoPlay((v) => !v)}
          title={autoPlay ? 'Pause auto-play (Space)' : 'Auto-play moves like a replay (Space)'}
        >
          {autoPlay ? <IconPause size={15} /> : <IconPlay size={15} />}
        </button>
        <button
          type="button"
          className={`icon-btn ${showBestArrow ? 'active' : ''}`}
          onClick={() => setShowBestArrow((v) => !v)}
          title="Toggle green Best Move arrow on board (Shortcut: B)"
        >
          <IconCompass size={15} />
        </button>
        <button
          type="button"
          className={`icon-btn ${showEngineLines ? 'active' : ''}`}
          onClick={() => setShowEngineLines((v) => !v)}
          title="Show Stockfish top engine lines (MultiPV)"
        >
          <IconBarChart size={15} />
        </button>
        <button
          type="button"
          className={`icon-btn ${hideEvalBar ? 'active' : retryActive ? 'auto-active' : ''}`}
          onClick={() => setHideEvalBar((v) => !v)}
          title={
            hideEvalBar
              ? 'Eval Bar pinned hidden (click to show)'
              : retryActive
              ? 'Auto-hidden during Retry/Practice Mode'
              : 'Hide Eval Bar (Blind Mode)'
          }
        >
          {hideEvalBar || retryActive ? <IconEyeOff size={15} /> : <IconEye size={15} />}
        </button>
        <span className="spacer" />
        <PopMenu title="Board settings & tools" label={<IconSettings size={15} />} up>
          {(close) => (
            <>
              <PopMenuDivider label="Board" />
              <PopMenuItem
                icon={<IconFlame size={14} />}
                label="Square control heatmap"
                checked={showHeatmap}
                auto={autoShowHeatmap}
                title={
                  showHeatmap
                    ? 'Square Control Heatmap pinned ON (click to unpin)'
                    : autoShowHeatmap
                    ? 'Auto-shown for this positional move (click to pin ON for all moves)'
                    : 'Square Control Heatmap (Green=You, Red=Opponent, Yellow=Contested)'
                }
                onClick={() => setShowHeatmap((v) => !v)}
              />
              <PopMenuItem
                icon={<IconTarget size={14} />}
                label="Threat arrows"
                checked={showThreatArrows}
                auto={autoShowThreatArrow}
                title={
                  showThreatArrows
                    ? 'Threat Arrows pinned ON (click to unpin)'
                    : autoShowThreatArrow
                    ? 'Auto-shown for this move’s threat (click to pin ON for all moves)'
                    : "Show red arrow for opponent's top threat"
                }
                onClick={() => setShowThreatArrows((v) => !v)}
              />
              <PopMenuItem
                icon={<IconStar size={14} />}
                label="Move badges"
                checked={showMoveBadges}
                title="Toggle move classification badges on the board"
                onClick={() => setShowMoveBadges((v) => !v)}
              />
              <PopMenuDivider label="Sound" />
              <PopMenuItem
                icon={voiceEnabled ? <IconVolume size={14} /> : <IconVolumeOff size={14} />}
                label="Move sounds"
                checked={voiceEnabled}
                title="Toggle Lichess Classic Chess Sound FX"
                onClick={() => {
                  const next = !voiceEnabled;
                  setVoiceEnabled(next);
                  try {
                    window.localStorage.setItem('lichessreview_sound', String(next));
                  } catch {
                    // ignore
                  }
                  if (next) {
                    unlockSoundEngine();
                  }
                }}
              />
              {isTtsSupported() && (
                <PopMenuItem
                  icon={<IconMessage size={14} />}
                  label="Coach voice"
                  hint="V"
                  checked={ttsEnabled}
                  title="Optional Coach Text-to-Speech (automatically uses short responses so Coach never rambles)"
                  onClick={() => toggleTts(!ttsEnabled)}
                />
              )}
              <PopMenuDivider />
              <PopMenuItem
                icon={fenCopied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                label={fenCopied ? 'FEN copied' : 'Copy FEN'}
                title="Copy current position FEN"
                onClick={() => {
                  if (currentFenForMaterial) {
                    navigator.clipboard?.writeText(currentFenForMaterial).then(() => {
                      setFenCopied(true);
                      setTimeout(() => setFenCopied(false), 1500);
                    });
                  }
                }}
              />
              <PopMenuItem
                icon={<IconKeyboard size={14} />}
                label="Keyboard shortcuts"
                hint="?"
                onClick={() => {
                  close();
                  setShowShortcuts(true);
                }}
              />
            </>
          )}
        </PopMenu>
      </div>
    </>
  );
};
