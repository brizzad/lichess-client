import type React from 'react';
import {
  exportAnnotatedPgn,
  formatTimeSpent,
  generateCoachGameReviewSummary,
  isImportedGameId,
  type analyzeGameStory,
  type GameReviewReport,
  type MessageKey,
  type MoveClassification,
  type PlayerProfile,
} from '@lichessreview/review-core';
import type { TFunction } from '../../i18n/useI18n';
import {
  ClassSymbolIcon,
  GameArcIcon,
  IconAlertTriangle,
  IconBarChart,
  IconBolt,
  IconBook,
  IconCheck,
  IconChevronDown,
  IconClock,
  IconCopy,
  IconDownload,
  IconFilm,
  IconMessage,
  IconPlay,
  IconTarget,
  IconTrendingUp,
} from '../../components/Icons';
import { PopMenu, PopMenuItem } from '../PopMenu';
import { CoachAvatar } from './CoachAvatar';
import { CLASS_META, onPage, TALLY_ORDER } from './reviewMeta';
import type { ReviewTab, SetState } from './reviewTypes';

export interface OverviewTabProps {
  t: TFunction;
  report: GameReviewReport;
  profile: PlayerProfile | null;
  savedUsername: string;
  profileUser: string;
  plyIdx: number;
  setActiveTab: SetState<ReviewTab>;
  gameStory: ReturnType<typeof analyzeGameStory> | null;
  jumpToPly: (idx: number, openReviewTab?: boolean) => void;
  jumpToClassification: (cls: MoveClassification) => void;
  startPracticeAllMistakes: () => void;
  pgnCopied: boolean;
  setPgnCopied: SetState<boolean>;
  summaryCopied: boolean;
  setSummaryCopied: SetState<boolean>;
  setGifOpen: SetState<boolean>;
  graphMode: 'eval' | 'time';
  setGraphMode: SetState<'eval' | 'time'>;
  hasClockData: boolean;
  evalGraphArea: { line: string; fill: string };
  currentMarkerX: number;
  maxMoveTimeSec: number;
}

/**
 * Overview tab: Coach summary, opening/storyline, share & export, accuracy cards, eval/time graph and the move tally.
 *
 * A plain render function (called as `renderOverviewTab(props)`, not mounted as `<Component />`) so the
 * returned elements sit in ReviewApp's tree exactly where the inline JSX used to be, keeping React's
 * reconciliation (DOM node reuse) between the Overview and Coach tabs unchanged. It must not use hooks.
 */
export function renderOverviewTab(p: OverviewTabProps): React.ReactElement {
  const {
    t,
    report,
    profile,
    savedUsername,
    profileUser,
    plyIdx,
    setActiveTab,
    gameStory,
    jumpToPly,
    jumpToClassification,
    startPracticeAllMistakes,
    pgnCopied,
    setPgnCopied,
    summaryCopied,
    setSummaryCopied,
    setGifOpen,
    graphMode,
    setGraphMode,
    hasClockData,
    evalGraphArea,
    currentMarkerX,
    maxMoveTimeSec,
  } = p;
  return (
    <>
      {/* Coach Game Summary */}
      {(() => {
        const coachSummary = generateCoachGameReviewSummary(
          report,
          profile,
          savedUsername || profileUser
        );
        return (
          <div className="coach-card">
            <CoachAvatar />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="coach-title-row">
                <h3 className="coach-title">Coach Summary</h3>
              </div>
              <p className="coach-text" style={{ margin: 0, color: 'var(--li-text-bright)', fontWeight: 600 }}>
                {coachSummary.resultLine}
              </p>
              {coachSummary.didWell.map((line, idx) => (
                <p
                  key={idx}
                  className="coach-text"
                  style={{ margin: 0, display: 'flex', alignItems: 'flex-start', gap: 6 }}
                >
                  <span style={{ color: 'var(--c-good-text)', marginTop: 2 }}>
                    <IconCheck size={13} />
                  </span>
                  <span>{line}</span>
                </p>
              ))}
              <p
                className="coach-text"
                style={{ margin: 0, display: 'flex', alignItems: 'flex-start', gap: 6 }}
              >
                <span style={{ color: onPage('#e58f2a'), marginTop: 2 }}>
                  <IconAlertTriangle size={13} />
                </span>
                <span>{coachSummary.workOn}</span>
              </p>
              <div className="overview-meta-line" style={{ margin: '2px 0 0', fontSize: 11 }}>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setActiveTab('profile')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  <IconBarChart size={11} />
                  {coachSummary.baselineGamesCount >= 2 && coachSummary.baselineModeLabel
                    ? `Personalized from ${coachSummary.baselineGamesCount} ${coachSummary.baselineModeLabel} games`
                    : 'Personalize the Coach in My Profile'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Opening + storyline as two quiet one-liners (links jump to the move) */}
      {(report.opening?.name || gameStory) && (
        <div className="overview-meta-line" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
          {report.opening?.name && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
              <IconBook size={13} />
              <strong style={{ color: 'var(--c-font-clear)' }}>
                {report.opening.eco ? `${report.opening.eco} · ` : ''}
                {report.opening.name}
              </strong>
              {gameStory?.openingDeviation && (
                <>
                  {' · '}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => jumpToPly(gameStory.openingDeviation!.moveIdx, true)}
                    title={`Jump to the first move out of opening book theory (${gameStory.openingDeviation.verdict})`}
                    style={{
                      color:
                        gameStory.openingDeviation.verdict === 'error'
                          ? 'var(--c-bad-text)'
                          : gameStory.openingDeviation.verdict === 'dubious'
                          ? onPage('#f7c631')
                          : undefined,
                    }}
                  >
                    left book at {gameStory.openingDeviation.moveNumber}
                    {gameStory.openingDeviation.color === 'w' ? '.' : '...'}
                    {gameStory.openingDeviation.san} ({gameStory.openingDeviation.moverName})
                  </button>
                </>
              )}
            </span>
          )}
          {gameStory && (
            <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 5, flexWrap: 'wrap' }}>
              <GameArcIcon arc={gameStory.arc} size={13} />
              <strong style={{ color: 'var(--c-font-clear)' }}>{gameStory.arcLabel}:</strong>
              <span>{gameStory.summary}</span>
              {gameStory.turningPoint && (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => jumpToPly(gameStory.turningPoint!.moveIdx, true)}
                  title="Jump to the biggest turning point"
                >
                  Turning point: {gameStory.turningPoint.moveNumber}. {gameStory.turningPoint.san}
                </button>
              )}
            </span>
          )}
        </div>
      )}

      {/* One primary action, secondary actions stay small */}
      <div className="overview-actions">
        <button
          className="chesscom-next-btn"
          onClick={() => {
            const firstMoment =
              report.keyMoments.length > 0 ? report.keyMoments[0] - 1 : 0;
            jumpToPly(firstMoment, true);
          }}
        >
          <IconPlay size={14} /> Start Review
        </button>
        <button
          className="li-btn"
          style={{ alignSelf: 'stretch' }}
          onClick={startPracticeAllMistakes}
          title="Replay each of your mistakes and find the better move"
        >
          <IconTarget size={14} /> Practice Mistakes
        </button>
        <PopMenu
          title="Share & export"
          buttonClassName="li-btn"
          label={
            <>
              <IconDownload size={14} />
              <IconChevronDown size={12} />
            </>
          }
        >
          {(close) => (
            <>
              <PopMenuItem
                icon={pgnCopied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                label={pgnCopied ? 'PGN copied' : 'Copy Coach PGN'}
                title="Copy full Stockfish + Coach annotated PGN for Lichess Studies"
                onClick={() => {
                  const pgn = exportAnnotatedPgn(report);
                  navigator.clipboard?.writeText(pgn).then(() => {
                    setPgnCopied(true);
                    setTimeout(() => setPgnCopied(false), 2000);
                  });
                }}
              />
              <PopMenuItem
                icon={summaryCopied ? <IconCheck size={14} /> : <IconMessage size={14} />}
                label={summaryCopied ? 'Summary copied' : 'Copy share summary'}
                title="Copy a shareable Game Review summary"
                onClick={() => {
                  const w = report.summaryWhite;
                  const b = report.summaryBlack;
                  const text = [
                    `Lichess Game Review — ${report.white.name} vs ${report.black.name}`,
                    `Accuracy: White ${w.accuracy.toFixed(1)}% (Est. ${w.estimatedRating}) | Black ${b.accuracy.toFixed(1)}% (Est. ${b.estimatedRating})`,
                    `Brilliant: ${w.counts.brilliant ?? 0}/${b.counts.brilliant ?? 0} · Great: ${w.counts.great ?? 0}/${b.counts.great ?? 0} · Best: ${w.counts.best ?? 0}/${b.counts.best ?? 0} · Blunders: ${w.counts.blunder ?? 0}/${b.counts.blunder ?? 0}`,
                    isImportedGameId(report.gameId) ? report.url : `https://lichess.org/${report.gameId}`,
                  ]
                    .filter(Boolean)
                    .join('\n');
                  navigator.clipboard?.writeText(text).then(() => {
                    setSummaryCopied(true);
                    setTimeout(() => setSummaryCopied(false), 2000);
                  });
                }}
              />
              <PopMenuItem
                icon={<IconFilm size={14} />}
                label={t('gif.button')}
                title={t('gif.help')}
                onClick={() => {
                  close();
                  setGifOpen(true);
                }}
              />
            </>
          )}
        </PopMenu>
      </div>

      {/* Side-by-side Chess.com-style Accuracy & Rating Cards */}
      <div className="acc-grid">
        <div className="acc-box">
          <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--li-text-bright)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#ececec', border: '1px solid var(--c-font-dimmer)' }} />
            {report.white.name}
          </div>
          <div>
            <span className="acc-pill-white">{report.summaryWhite.accuracy.toFixed(1)}</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--li-muted)' }}>
            Game Rating <strong style={{ color: 'var(--li-text-bright)' }}>{report.summaryWhite.estimatedRating}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
            {report.summaryWhite.phases.map((p) => (
              <span key={p.phase} className="phase-pill">
                {p.phase.slice(0, 3).toUpperCase()} <strong>{p.grade}</strong>
              </span>
            ))}
          </div>
          {report.summaryWhite.avgTimePerMoveSec !== undefined && (
            <div style={{ fontSize: 11, color: 'var(--li-muted)', marginTop: 5 }}>
              <IconClock size={11} /> {report.summaryWhite.avgTimePerMoveSec}s/mv · Slow:{' '}
              {report.summaryWhite.overthoughtMoves} · Rushed:{' '}
              {report.summaryWhite.rushedErrors}
              {(report.summaryWhite.premoveCount ?? 0) > 0 && (
                <>
                  {' '}· <IconBolt size={11} /> Premoves: {report.summaryWhite.premoveCount}
                  {(report.summaryWhite.premoveErrors ?? 0) > 0
                    ? ` (${report.summaryWhite.premoveErrors} slipped)`
                    : ''}
                </>
              )}
            </div>
          )}
        </div>

        <div className="acc-box">
          <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--li-text-bright)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#1c1a18', border: '1px solid var(--c-font-dimmer)' }} />
            {report.black.name}
          </div>
          <div>
            <span className="acc-pill-black">{report.summaryBlack.accuracy.toFixed(1)}</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--li-muted)' }}>
            Game Rating <strong style={{ color: 'var(--li-text-bright)' }}>{report.summaryBlack.estimatedRating}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
            {report.summaryBlack.phases.map((p) => (
              <span key={p.phase} className="phase-pill">
                {p.phase.slice(0, 3).toUpperCase()} <strong>{p.grade}</strong>
              </span>
            ))}
          </div>
          {report.summaryBlack.avgTimePerMoveSec !== undefined && (
            <div style={{ fontSize: 11, color: 'var(--li-muted)', marginTop: 5 }}>
              <IconClock size={11} /> {report.summaryBlack.avgTimePerMoveSec}s/mv · Slow:{' '}
              {report.summaryBlack.overthoughtMoves} · Rushed:{' '}
              {report.summaryBlack.rushedErrors}
              {(report.summaryBlack.premoveCount ?? 0) > 0 && (
                <>
                  {' '}· <IconBolt size={11} /> Premoves: {report.summaryBlack.premoveCount}
                  {(report.summaryBlack.premoveErrors ?? 0) > 0
                    ? ` (${report.summaryBlack.premoveErrors} slipped)`
                    : ''}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Interactive Eval / Move-Time Graph Switcher */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 5,
        }}
      >
        <span
          style={{ fontSize: 11, color: 'var(--li-muted)', fontWeight: 600 }}
          title={
            graphMode === 'eval'
              ? 'Click the graph to jump to a move'
              : 'Green = good · Amber = mistake · Red = blunder · Cyan = premove. Click to jump.'
          }
        >
          {graphMode === 'eval' || !hasClockData ? 'Evaluation' : 'Time per move'}
        </span>
        {hasClockData && (
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className={`mode-btn ${graphMode === 'eval' ? 'active' : ''}`}
              onClick={() => setGraphMode('eval')}
            >
              <IconTrendingUp size={11} /> Eval
            </button>
            <button
              className={`mode-btn ${graphMode === 'time' ? 'active' : ''}`}
              onClick={() => setGraphMode('time')}
            >
              <IconClock size={11} /> Move Times
            </button>
          </div>
        )}
      </div>

      {graphMode === 'eval' || !hasClockData ? (
        <svg
          viewBox="0 0 400 70"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            jumpToPly(Math.round(frac * (report.moves.length - 1)), true);
          }}
          style={{
            width: '100%',
            height: 68,
            background: 'var(--c-bg-input)',
            borderRadius: 3,
            border: '1px solid var(--li-border)',
            cursor: 'pointer',
          }}
        >
          <polygon points={evalGraphArea.fill} style={{ fill: 'color-mix(in srgb, var(--c-font-clearer) 16%, transparent)' }} />
          <line x1="0" y1="35" x2="400" y2="35" style={{ stroke: 'var(--c-border-light)' }} strokeDasharray="3 3" />
          <polyline fill="none" style={{ stroke: 'var(--c-font-clear)' }} strokeWidth="1.8" points={evalGraphArea.line} />
          <line x1={currentMarkerX} y1="0" x2={currentMarkerX} y2="70" style={{ stroke: 'var(--c-primary)' }} strokeWidth="2" />
        </svg>
      ) : (
        <svg
          viewBox="0 0 400 70"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            jumpToPly(Math.round(frac * (report.moves.length - 1)), true);
          }}
          style={{
            width: '100%',
            height: 68,
            background: 'var(--c-bg-input)',
            borderRadius: 3,
            border: '1px solid var(--li-border)',
            cursor: 'pointer',
          }}
        >
          {report.moves.map((m, i) => {
            const barW = Math.max(2, 400 / Math.max(1, report.moves.length) - 1);
            const x = (i / Math.max(1, report.moves.length)) * 400;
            const spent = m.clockInfo?.timeSpentSec ?? 0;
            const isPrem = Boolean(m.clockInfo?.isPremove);
            const h = isPrem ? 5 : Math.max(3, (spent / maxMoveTimeSec) * 62);
            const fill = isPrem
              ? '#1baca6'
              : m.classificationEffective === 'blunder'
              ? '#ca3431'
              : m.classificationEffective === 'mistake' ||
                m.classificationEffective === 'miss'
              ? '#e58f2a'
              : m.classificationEffective === 'inaccuracy'
              ? '#f7c631'
              : '#629924';
            return (
              <rect
                key={m.ply}
                x={x}
                y={70 - h}
                width={barW}
                height={h}
                fill={fill}
                opacity={i === plyIdx ? 1 : 0.8}
              >
                <title>
                  Move {m.moveNumber}
                  {m.color === 'w' ? '.' : '...'} {m.san}:{' '}
                  {isPrem ? 'Premove (0.0s)' : formatTimeSpent(spent)}
                </title>
              </rect>
            );
          })}
          <line x1={currentMarkerX} y1="0" x2={currentMarkerX} y2="70" style={{ stroke: 'var(--c-primary)' }} strokeWidth="2" />
        </svg>
      )}

      {/* Chess.com-style Move Types Tally Table */}
      <table className="tally-table">
        <thead>
          <tr>
            <th>{report.white.name}</th>
            <th title="Click a row to jump to that kind of move">Moves</th>
            <th>{report.black.name}</th>
          </tr>
        </thead>
        <tbody>
          {TALLY_ORDER.map((cls) => {
            const wCount = report.summaryWhite.counts[cls] ?? 0;
            const bCount = report.summaryBlack.counts[cls] ?? 0;
            if (cls === 'solid_missed_line' && wCount + bCount === 0) return null;
            const meta = CLASS_META[cls];
            const hasAny = wCount + bCount > 0;
            return (
              <tr
                key={cls}
                className={`tally-row ${hasAny ? 'clickable' : ''}`}
                onClick={() => hasAny && jumpToClassification(cls)}
              >
                <td className={`tally-count ${wCount === 0 ? 'zero' : ''}`}>{wCount}</td>
                <td>
                  <div className="tally-label-cell">
                    <span
                      className="class-dot"
                      style={{
                        background: meta.color,
                        color: meta.textColor ?? '#fff',
                      }}
                    >
                      <ClassSymbolIcon cls={cls} size={11} />
                    </span>
                    <span>{t(`class.${cls}` as MessageKey)}</span>
                  </div>
                </td>
                <td className={`tally-count ${bCount === 0 ? 'zero' : ''}`}>{bCount}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
