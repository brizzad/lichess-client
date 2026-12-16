import React, { useMemo } from 'react';
import {
  computeAdvancedInsights,
  type GameSkillSnapshot,
  type LichessGame,
  type ProfileFilterMode,
} from '@lichessreview/review-core';
import { IconLightbulb } from '../components/Icons';

interface Props {
  username: string;
  snapshots: GameSkillSnapshot[];
  syncedGames: LichessGame[];
  modeFilter: ProfileFilterMode;
}

const QUALITY_BARS: Array<{ key: 'brilliant' | 'great' | 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'miss' | 'blunder'; label: string; color: string }> = [
  { key: 'brilliant', label: 'Brilliant', color: '#1baca6' },
  { key: 'great', label: 'Great', color: '#5c8bb0' },
  { key: 'best', label: 'Best', color: '#81b64c' },
  { key: 'excellent', label: 'Excellent', color: '#96bc4b' },
  { key: 'good', label: 'Good', color: '#7fa650' },
  { key: 'inaccuracy', label: 'Inaccuracy', color: '#f7c631' },
  { key: 'mistake', label: 'Mistake', color: '#e58f2a' },
  { key: 'miss', label: 'Miss', color: '#e06c75' },
  { key: 'blunder', label: 'Blunder', color: '#ca3431' },
];

export const AdvancedInsightsPanel: React.FC<Props> = ({
  username,
  snapshots,
  syncedGames,
  modeFilter,
}) => {
  const insights = useMemo(
    () => computeAdvancedInsights(username, snapshots, syncedGames, modeFilter),
    [username, snapshots, syncedGames, modeFilter]
  );

  if (insights.totalGames === 0) {
    return (
      <div className="insights-empty">
        Sync your Lichess games or review a few games to unlock <strong>Deep Insights</strong>{' '}
        (Accuracy Trend, Time-of-Day Peak Performance, White vs Black, Phase Mastery, and Opening Repertoire).
      </div>
    );
  }

  const trend = insights.accuracyTrend;
  const maxTrend = 100;
  const minTrend = Math.max(0, Math.min(...trend.map((t) => t.accuracy), 50) - 5);

  const renderSvgTrend = () => {
    if (trend.length < 2) return null;
    const w = 360;
    const h = 92;
    const padX = 12;
    const padY = 10;
    const span = Math.max(10, maxTrend - minTrend);
    const pts = trend.map((pt, i) => {
      const x = padX + (i / (trend.length - 1)) * (w - padX * 2);
      const y = h - padY - ((pt.accuracy - minTrend) / span) * (h - padY * 2);
      return { x, y, pt };
    });
    const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const avgY =
      insights.overallAvgAccuracy !== null
        ? h - padY - ((insights.overallAvgAccuracy - minTrend) / span) * (h - padY * 2)
        : null;

    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="insights-svg" aria-label="Accuracy trend chart">
        {avgY !== null && (
          <line
            x1={padX}
            y1={avgY}
            x2={w - padX}
            y2={avgY}
            style={{ stroke: 'var(--c-border-light)' }}
            strokeDasharray="4 4"
            strokeWidth="1"
          />
        )}
        <path d={pathD} fill="none" stroke="#81b64c" strokeWidth="2.2" strokeLinejoin="round" />
        {pts.map((p, idx) => (
          <circle
            key={p.pt.gameId + idx}
            cx={p.x}
            cy={p.y}
            r="3"
            fill={p.pt.result === 'win' ? '#81b64c' : p.pt.result === 'draw' ? '#f7c631' : '#e06c75'}
          >
            <title>{`${p.pt.accuracy}% (${p.pt.result})`}</title>
          </circle>
        ))}
      </svg>
    );
  };

  return (
    <div className="insights-wrap">
      <div className="insights-section-title">
        Deep Insights ({insights.totalGames} games · {insights.reviewedGames} Stockfish-reviewed)
      </div>

      {/* Headline Takeaways */}
      {insights.headlineTakeaways.length > 0 && (
        <div className="insights-takeaways">
          {insights.headlineTakeaways.map((tip, i) => (
            <div key={i} className="insights-takeaway-item">
              <IconLightbulb size={12} style={{ color: 'var(--c-brag-text)', marginRight: 4 }} />
              {tip}
            </div>
          ))}
        </div>
      )}

      {/* Top KPI Row */}
      <div className="insights-kpi-grid">
        <div className="insights-kpi">
          <div className="insights-kpi-label">Win Rate</div>
          <div className="insights-kpi-val">{insights.overallWinPct}%</div>
        </div>
        <div className="insights-kpi">
          <div className="insights-kpi-label">Avg Accuracy</div>
          <div className="insights-kpi-val">
            {insights.overallAvgAccuracy !== null ? `${insights.overallAvgAccuracy}%` : '—'}
            {insights.accuracyDelta !== null && (
              <span
                className="insights-delta"
                style={{ color: insights.accuracyDelta >= 0 ? 'var(--c-good-text)' : 'var(--c-bad-text)' }}
              >
                {insights.accuracyDelta >= 0 ? `+${insights.accuracyDelta}` : insights.accuracyDelta}%
              </span>
            )}
          </div>
        </div>
        <div className="insights-kpi">
          <div className="insights-kpi-label">Timeout Losses</div>
          <div
            className="insights-kpi-val"
            style={{ color: insights.clockHabits.timeoutLossPct >= 25 ? 'color-mix(in oklab, #e58f2a 75%, var(--c-font-clearer))' : undefined }}
          >
            {insights.clockHabits.timeoutLossPct}%
          </div>
        </div>
      </div>

      {/* Accuracy Trend Chart */}
      {trend.length >= 2 && (
        <div className="insights-card">
          <div className="insights-card-head">
            <span>Accuracy Trend (Last {trend.length} Reviewed Games)</span>
            <span className="insights-muted">Green = Win · Red = Loss</span>
          </div>
          {renderSvgTrend()}
        </div>
      )}

      {/* Time of Day Performance */}
      <div className="insights-card">
        <div className="insights-card-head">
          <span>Performance by Time of Day</span>
          {insights.peakTimeOfDay && (
            <span style={{ color: 'var(--c-good-text)', fontSize: 11 }}>
              Peak: {insights.peakTimeOfDay.label} ({insights.peakTimeOfDay.winPct}%)
            </span>
          )}
        </div>
        <div className="insights-tod-grid">
          {insights.timeOfDay.map((b) => {
            const isPeak = insights.peakTimeOfDay?.key === b.key;
            return (
              <div key={b.key} className={`insights-tod-box ${isPeak ? 'peak' : ''}`}>
                <div className="insights-tod-label">{b.label}</div>
                <div className="insights-tod-hours">{b.hoursLabel}</div>
                <div className="insights-tod-val">{b.games > 0 ? `${b.winPct}%` : '—'}</div>
                <div className="insights-tod-sub">
                  {b.games}g{b.avgAccuracy !== null ? ` · ${b.avgAccuracy}% acc` : ''}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* White vs Black & Game Phase Mastery */}
      <div className="insights-two-col">
        <div className="insights-card">
          <div className="insights-card-head">White vs. Black</div>
          <div className="insights-color-row">
            <span>
              <span className="swatch white" /> White ({insights.asWhite.games})
            </span>
            <strong>
              {insights.asWhite.winPct}% W
              {insights.asWhite.avgAccuracy !== null ? ` · ${insights.asWhite.avgAccuracy}%` : ''}
            </strong>
          </div>
          <div className="insights-wdl-bar">
            {insights.asWhite.games > 0 && (
              <>
                <div
                  style={{
                    width: `${(insights.asWhite.wins / insights.asWhite.games) * 100}%`,
                    background: 'var(--c-good)',
                  }}
                />
                <div
                  style={{
                    width: `${(insights.asWhite.draws / insights.asWhite.games) * 100}%`,
                    background: 'var(--c-font-dimmer)',
                  }}
                />
                <div
                  style={{
                    width: `${(insights.asWhite.losses / insights.asWhite.games) * 100}%`,
                    background: 'var(--c-bad)',
                  }}
                />
              </>
            )}
          </div>
          <div className="insights-color-row" style={{ marginTop: 8 }}>
            <span>
              <span className="swatch black" /> Black ({insights.asBlack.games})
            </span>
            <strong>
              {insights.asBlack.winPct}% W
              {insights.asBlack.avgAccuracy !== null ? ` · ${insights.asBlack.avgAccuracy}%` : ''}
            </strong>
          </div>
          <div className="insights-wdl-bar">
            {insights.asBlack.games > 0 && (
              <>
                <div
                  style={{
                    width: `${(insights.asBlack.wins / insights.asBlack.games) * 100}%`,
                    background: 'var(--c-good)',
                  }}
                />
                <div
                  style={{
                    width: `${(insights.asBlack.draws / insights.asBlack.games) * 100}%`,
                    background: 'var(--c-font-dimmer)',
                  }}
                />
                <div
                  style={{
                    width: `${(insights.asBlack.losses / insights.asBlack.games) * 100}%`,
                    background: 'var(--c-bad)',
                  }}
                />
              </>
            )}
          </div>
        </div>

        <div className="insights-card">
          <div className="insights-card-head">Phase Mastery (Avg Acc)</div>
          {(
            [
              ['Opening', insights.phaseAccuracy.opening],
              ['Middlegame', insights.phaseAccuracy.middlegame],
              ['Endgame', insights.phaseAccuracy.endgame],
            ] as const
          ).map(([label, val]) => (
            <div key={label} className="insights-phase-row">
              <span>{label}</span>
              <div className="insights-phase-track">
                <div
                  className="insights-phase-fill"
                  style={{
                    width: `${val ?? 0}%`,
                    background: val !== null && val >= 80 ? '#81b64c' : val !== null && val >= 68 ? '#f7c631' : '#e06c75',
                  }}
                />
              </div>
              <strong>{val !== null ? `${val}%` : '—'}</strong>
            </div>
          ))}
        </div>
      </div>

      {/* How Games End */}
      <div className="insights-card">
        <div className="insights-card-head">How Your Games End</div>
        <div className="insights-term-grid">
          <div>
            <div className="insights-muted" style={{ marginBottom: 4 }}>Wins by</div>
            <div className="insights-term-pills">
              <span>Mate: <strong>{insights.winTerminations.mate}</strong></span>
              <span>Resign: <strong>{insights.winTerminations.resign}</strong></span>
              <span>Time: <strong>{insights.winTerminations.timeout}</strong></span>
            </div>
          </div>
          <div>
            <div className="insights-muted" style={{ marginBottom: 4 }}>Losses by</div>
            <div className="insights-term-pills">
              <span>Mate: <strong>{insights.lossTerminations.mate}</strong></span>
              <span>Resign: <strong>{insights.lossTerminations.resign}</strong></span>
              <span>Time: <strong>{insights.lossTerminations.timeout}</strong></span>
            </div>
          </div>
        </div>
      </div>

      {/* Move Quality Distribution */}
      {insights.moveQuality.totalMoves > 0 && (
        <div className="insights-card">
          <div className="insights-card-head">
            <span>Move Quality Across Reviewed Games</span>
            <span className="insights-muted">{insights.moveQuality.totalMoves} moves</span>
          </div>
          <div className="insights-quality-grid">
            {QUALITY_BARS.map((q) => {
              const count = insights.moveQuality.counts[q.key] ?? 0;
              const pct = Math.round((count / insights.moveQuality.totalMoves) * 100);
              return (
                <div key={q.key} className="insights-quality-chip">
                  <span className="insights-dot" style={{ background: q.color }} />
                  <span>{q.label}</span>
                  <strong>
                    {count} <span className="insights-muted">({pct}%)</span>
                  </strong>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Opening Repertoire Explorer */}
      {(insights.openingsAsWhite.length > 0 || insights.openingsAsBlack.length > 0) && (
        <div className="insights-two-col">
          <div className="insights-card">
            <div className="insights-card-head">Top Openings (White)</div>
            {insights.openingsAsWhite.slice(0, 5).map((o) => (
              <div key={o.name} className="insights-opening-row">
                <span className="insights-opening-name" title={o.name}>{o.name}</span>
                <span className="insights-opening-stat">
                  {o.games}g · <strong style={{ color: o.winPct >= 50 ? 'var(--c-good-text)' : 'var(--c-bad-text)' }}>{o.winPct}%</strong>
                </span>
              </div>
            ))}
          </div>
          <div className="insights-card">
            <div className="insights-card-head">Top Openings (Black)</div>
            {insights.openingsAsBlack.slice(0, 5).map((o) => (
              <div key={o.name} className="insights-opening-row">
                <span className="insights-opening-name" title={o.name}>{o.name}</span>
                <span className="insights-opening-stat">
                  {o.games}g · <strong style={{ color: o.winPct >= 50 ? 'var(--c-good-text)' : 'var(--c-bad-text)' }}>{o.winPct}%</strong>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
