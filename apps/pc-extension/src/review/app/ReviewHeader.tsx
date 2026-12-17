import React from 'react';
import { looksLikePgn, type GameReviewReport } from '@lichessreview/review-core';
import type { EngineStatus } from '../../engine/hybridEvaluator';
import type { TFunction } from '../../i18n/useI18n';
import {
  IconArrowLeft,
  IconChevronDown,
  IconGrid,
  IconKnight,
  IconRefresh,
  IconTarget,
  IconTrophy,
  IconUpload,
} from '../../components/Icons';
import { PopMenu, PopMenuItem } from '../PopMenu';
import type { PlayCoachInitialPosition } from '../PlayVsCoachPanel';
import type { TrainingHubTab } from '../TrainingHubPanel';
import type { PgnDialogState, ReviewTab, SetState } from './reviewTypes';

export interface ReviewHeaderProps {
  t: TFunction;
  report: GameReviewReport | null;
  savedUsername: string;
  engineStatus: EngineStatus | null;
  setActiveTab: SetState<ReviewTab>;
  playCoachOpen: boolean;
  trainingHubOpen: boolean;
  tacticsMissedOpen: boolean;
  setPlayCoachOpen: SetState<boolean>;
  setCoachInitialPosition: SetState<PlayCoachInitialPosition | null>;
  setTrainingHubOpen: SetState<boolean>;
  setTacticsMissedOpen: SetState<boolean>;
  openCoachWithPosition: (pos: PlayCoachInitialPosition | null) => void;
  openTrainingHub: (tab?: TrainingHubTab) => void;
  openTacticsMissed: () => void;
  gameIdInput: string;
  setGameIdInput: SetState<string>;
  setPgnDialog: SetState<PgnDialogState>;
  runReview: (rawId: string, forceReanalyze?: boolean, usernameOverride?: string) => Promise<void>;
}

/** Lichess-style top header: brand, desktop shortcuts, the Train menu and the game import form. */
export const ReviewHeader: React.FC<ReviewHeaderProps> = (p) => {
  const {
    t,
    report,
    savedUsername,
    engineStatus,
    setActiveTab,
    playCoachOpen,
    trainingHubOpen,
    tacticsMissedOpen,
    setPlayCoachOpen,
    setCoachInitialPosition,
    setTrainingHubOpen,
    setTacticsMissedOpen,
    openCoachWithPosition,
    openTrainingHub,
    openTacticsMissed,
    gameIdInput,
    setGameIdInput,
    setPgnDialog,
    runReview,
  } = p;
  return (
    <header
      className={`li-header${
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('embed') === 'android' &&
        report
          ? ' android-embed-hidden'
          : ''
      }`}
    >
      <div className="li-brand">
        {typeof window !== 'undefined' &&
          (
            window as unknown as {
              lichessReviewDesktop?: {
                backToLichess?: () => void;
                openPlugins?: (tab?: 'installed' | 'directory' | 'submit') => void;
              };
            }
          ).lichessReviewDesktop?.backToLichess && (
            <>
              <button
                type="button"
                className="icon-btn"
                onClick={() =>
                  (
                    window as unknown as { lichessReviewDesktop?: { backToLichess?: () => void } }
                  ).lichessReviewDesktop?.backToLichess?.()
                }
                title="Return to Lichess (Alt+B)"
              >
                <IconArrowLeft size={14} /> Lichess
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() =>
                  (
                    window as unknown as {
                      lichessReviewDesktop?: {
                        openPlugins?: (tab?: 'installed' | 'directory' | 'submit') => void;
                      };
                    }
                  ).lichessReviewDesktop?.openPlugins?.('installed')
                }
                title="Manage or submit plugins (Ctrl+Shift+P)"
              >
                <IconGrid size={14} /> Plugins
              </button>
            </>
          )}
        <span className="li-brand-wordmark">
          <IconKnight size={22} />
          <span>
            outpost<span className="li-brand-tld">.review</span>
          </span>
        </span>
        {(savedUsername || report?.speed || engineStatus) && (
          <span className="li-header-meta" title={engineStatus ? `Engine: ${engineStatus.label}` : undefined}>
            {savedUsername && (
              <button
                type="button"
                onClick={() => setActiveTab('profile')}
                title="Your Lichess username (used to place you on the bottom of the board). Click to change."
              >
                @{savedUsername}
              </button>
            )}
            {report?.speed && <>{savedUsername ? ' · ' : ''}{report.speed}</>}
            {engineStatus && <>{savedUsername || report?.speed ? ' · ' : ''}{engineStatus.label}</>}
          </span>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {(playCoachOpen || trainingHubOpen || tacticsMissedOpen) && (
          <button
            type="button"
            className="li-btn"
            onClick={() => {
              setPlayCoachOpen(false);
              setCoachInitialPosition(null);
              setTrainingHubOpen(false);
              setTacticsMissedOpen(false);
            }}
            title="Close the trainer and return to the game review"
          >
            <IconArrowLeft size={13} /> Back to Review
          </button>
        )}
        <PopMenu
          title="Training: Play vs. Coach, Training Hub, Tactics I Missed"
          buttonClassName="li-btn"
          label={
            <>
              <IconTarget size={13} /> Train <IconChevronDown size={12} />
            </>
          }
        >
          {(close) => (
            <>
              <PopMenuItem
                icon={<IconKnight size={14} />}
                label="Play vs. Coach"
                checked={playCoachOpen || undefined}
                title="Play an offline guided training game against Personality Bots with live Coach feedback"
                onClick={() => {
                  close();
                  openCoachWithPosition(null);
                }}
              />
              <PopMenuItem
                icon={<IconTrophy size={14} />}
                label="Training Hub"
                checked={trainingHubOpen || undefined}
                title="Personal Training Plan, My Mistakes spaced-repetition puzzles, Endgame Drills & Vision Trainer"
                onClick={() => {
                  close();
                  openTrainingHub('plan');
                }}
              />
              <PopMenuItem
                icon={<IconTarget size={14} />}
                label="Tactics I Missed"
                checked={tacticsMissedOpen || undefined}
                title="Drill every tactic you missed across reviewed & coach-trained games with spot-rate overview"
                onClick={() => {
                  close();
                  openTacticsMissed();
                }}
              />
            </>
          )}
        </PopMenu>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runReview(gameIdInput);
          }}
          style={{ display: 'flex', gap: 6 }}
        >
          <input
            className="li-header-input"
            value={gameIdInput}
            onChange={(e) => setGameIdInput(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text');
              if (looksLikePgn(pasted)) {
                e.preventDefault();
                setPgnDialog({ text: pasted });
              }
            }}
            placeholder={t('import.placeholder')}
          />
          <button type="submit" className="li-btn green" disabled={!savedUsername}>
            {t('import.review')}
          </button>
          <PopMenu title="More import options" label={<IconChevronDown size={14} />}>
            {(close) => (
              <>
                <PopMenuItem
                  icon={<IconUpload size={14} />}
                  label={t('import.pgnButton')}
                  disabled={!savedUsername}
                  onClick={() => {
                    close();
                    setPgnDialog({ text: '' });
                  }}
                />
                {report && (
                  <PopMenuItem
                    icon={<IconRefresh size={14} />}
                    label={t('import.reanalyze')}
                    title="Force fresh Stockfish 19 re-analysis"
                    onClick={() => {
                      close();
                      runReview(report.gameId, true);
                    }}
                  />
                )}
              </>
            )}
          </PopMenu>
        </form>
      </div>
    </header>
  );
};
