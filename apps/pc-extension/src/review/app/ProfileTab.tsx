import React from 'react';
import {
  ALL_SKILL_KEYS,
  analyzePlayerHabits,
  GAMEMODE_LABEL,
  generateProfileScoutingReport,
  normalizeGameModeBucket,
  SKILL_META,
  type computeOpeningWinRates,
  type LichessGame,
  type PlayerProfile,
  type ProfileFilterMode,
} from '@lichessreview/review-core';
import {
  IconActivity,
  IconAlertTriangle,
  IconBolt,
  IconBook,
  IconCheck,
  IconChevronDown,
  IconDownload,
  IconKnight,
  IconStar,
  IconTarget,
  IconTrendingUp,
  IconX,
} from '../../components/Icons';
import { AdvancedInsightsPanel } from '../AdvancedInsightsPanel';
import { ChevronRight } from '../PopMenu';
import type { PlayCoachInitialPosition } from '../PlayVsCoachPanel';
import { CoachAvatar } from './CoachAvatar';
import { onPage } from './reviewMeta';
import type { SetState } from './reviewTypes';
import { StatsLogCard } from './StatsLogCard';

export interface ProfileTabProps {
  profile: PlayerProfile | null;
  profileUser: string;
  setProfileUser: SetState<string>;
  savedUsername: string;
  persistUsername: (raw: string) => string | null;
  syncingMsg: string;
  setSyncingMsg: SetState<string>;
  syncAllGamesForUser: () => Promise<void>;
  savedUserGames: LichessGame[];
  filteredUserGames: LichessGame[];
  profileModeFilter: ProfileFilterMode;
  setProfileModeFilter: SetState<ProfileFilterMode>;
  trainBatchCount: number;
  setTrainBatchCount: SetState<number>;
  isTraining: boolean;
  trainCancelRef: React.MutableRefObject<boolean>;
  batchAnalyzeRecentGames: (count?: number, usernameOverride?: string) => Promise<void>;
  openTacticsMissed: () => void;
  openCoachWithPosition: (pos: PlayCoachInitialPosition | null) => void;
  openingWinRates: ReturnType<typeof computeOpeningWinRates>;
  reviewedIds: Set<string>;
  setGameIdInput: SetState<string>;
  runReview: (rawId: string, forceReanalyze?: boolean, usernameOverride?: string) => Promise<void>;
}

/** "My Profile & Games" tab: username, game sync, Coach training, per-mode skills and habits, insights and saved games. */
export const ProfileTab: React.FC<ProfileTabProps> = (p) => {
  const {
    profile,
    profileUser,
    setProfileUser,
    savedUsername,
    persistUsername,
    syncingMsg,
    setSyncingMsg,
    syncAllGamesForUser,
    savedUserGames,
    filteredUserGames,
    profileModeFilter,
    setProfileModeFilter,
    trainBatchCount,
    setTrainBatchCount,
    isTraining,
    trainCancelRef,
    batchAnalyzeRecentGames,
    openTacticsMissed,
    openCoachWithPosition,
    openingWinRates,
    reviewedIds,
    setGameIdInput,
    runReview,
  } = p;
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        <input
          value={profileUser}
          onChange={(e) => setProfileUser(e.target.value)}
          placeholder="Lichess username"
          style={{
            flex: 1,
            padding: '7px 10px',
            borderRadius: 3,
            border: '1px solid var(--li-border)',
            background: 'var(--li-inset)',
            color: 'var(--li-text-bright)',
          }}
        />
        <button
          className="li-btn"
          onClick={() => {
            const saved = persistUsername(profileUser);
            if (saved) {
              setSyncingMsg(`Saved username @${saved}. Board oriented to your side.`);
              setTimeout(() => setSyncingMsg(''), 3000);
            }
          }}
        >
          Save User
        </button>
        <button className="li-btn green" onClick={syncAllGamesForUser}>
          <IconDownload size={13} /> Grab All Games
        </button>
      </div>

      {/* Gamemode Filter / Sort Pills (Bullet isolated from Overall!) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 10 }}>
        {(['overall_non_bullet', 'bullet', 'blitz', 'rapid', 'classical'] as ProfileFilterMode[]).map(
          (m) => {
            const modeCount =
              m === 'overall_non_bullet'
                ? savedUserGames.filter((g) => normalizeGameModeBucket(g.speed) !== 'bullet').length
                : savedUserGames.filter((g) => normalizeGameModeBucket(g.speed) === m).length;
            return (
              <button
                key={m}
                className={`mode-btn ${profileModeFilter === m ? 'active' : ''}`}
                onClick={() => setProfileModeFilter(m)}
              >
                {GAMEMODE_LABEL[m]}
                {modeCount > 0 ? ` (${modeCount})` : ''}
              </button>
            );
          }
        )}
      </div>

      {/* Train Coach on N Games (5 / 10 / 20 / 50) */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 6,
          marginBottom: 10,
          padding: '8px 10px',
          background: 'var(--li-inset)',
          border: '1px solid var(--li-border)',
          borderRadius: 4,
        }}
      >
        <span style={{ fontSize: 12, color: 'var(--li-text-bright)', fontWeight: 600 }}>
          Train Coach on:
        </span>
        {[5, 10, 20, 50].map((n) => (
          <button
            key={n}
            className={`mode-btn ${trainBatchCount === n ? 'active' : ''}`}
            onClick={() => setTrainBatchCount(n)}
            disabled={isTraining}
          >
            {n}
          </button>
        ))}
        {isTraining ? (
          <button
            className="li-btn"
            style={{ marginLeft: 'auto', borderColor: 'var(--c-bad)', color: 'var(--c-bad-text)' }}
            onClick={() => {
              trainCancelRef.current = true;
            }}
          >
            <IconX size={13} /> Stop Training
          </button>
        ) : (
          <div style={{ display: 'flex', gap: 6, marginLeft: 'auto', flexWrap: 'wrap' }}>
            <button
              className="li-btn blue"
              onClick={() => batchAnalyzeRecentGames(trainBatchCount)}
            >
              <IconBolt size={13} /> Train on {trainBatchCount} {GAMEMODE_LABEL[profileModeFilter]}
            </button>
            <button
              className="li-btn"
              onClick={openTacticsMissed}
              title="View your tactical spot-rate overview and drill tactics you missed across all reviewed & trained games"
            >
              <IconTarget size={13} /> Tactics I Missed
            </button>
          </div>
        )}
      </div>

      {syncingMsg && (
        <div
          style={{
            fontSize: 12,
            color: 'var(--c-good-text)',
            marginBottom: 10,
            padding: '6px 8px',
            background: 'var(--c-good-tint)',
            borderRadius: 3,
          }}
        >
          {syncingMsg}
        </div>
      )}

      {/* Persistent Strengths, Weaknesses & Improving Areas (Per-Gamemode!) */}
      {(() => {
        const activeSummary = profile?.byMode?.[profileModeFilter];
        return (
          <div className="coach-card" style={{ borderLeftColor: 'var(--c-primary)' }}>
            <CoachAvatar />
            <div>
              <h3 className="coach-title" style={{ marginBottom: 4 }}>
                {GAMEMODE_LABEL[profileModeFilter]} Profile (
                {activeSummary?.gamesAnalyzed ?? 0} games analyzed)
              </h3>
              <div style={{ fontSize: 11, color: 'var(--li-muted)', marginBottom: 8 }}>
                {profileModeFilter === 'bullet'
                  ? 'Tracked separately from your other speeds.'
                  : 'Bullet games are left out of Overall.'}
              </div>
              {activeSummary && activeSummary.gamesAnalyzed > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {(() => {
                    const scouting = generateProfileScoutingReport(profile, profileModeFilter);
                    return scouting ? (
                      <p
                        className="coach-text"
                        style={{
                          margin: '0 0 6px 0',
                          padding: '6px 8px',
                          background: 'var(--c-bg-zebra)',
                          border: '1px solid var(--c-border-page)',
                          borderRadius: 3,
                          color: 'var(--li-text-bright)',
                        }}
                      >
                        {scouting}
                      </p>
                    ) : null;
                  })()}
                  {ALL_SKILL_KEYS.map((k) => {
                    const tr = activeSummary.skills[k];
                    const meta = SKILL_META[k];
                    const badgeColor =
                      tr.status === 'improving'
                        ? 'var(--c-primary)'
                        : tr.status === 'strength'
                        ? 'var(--c-good)'
                        : tr.status === 'weakness'
                        ? '#e58f2a'
                        : 'var(--c-font-dimmer)';
                    return (
                      <div key={k}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: 12,
                            marginBottom: 2,
                          }}
                        >
                          <span style={{ color: 'var(--li-text-bright)', fontWeight: 600 }}>
                            {meta.label}
                          </span>
                          <span>
                            <strong style={{ color: onPage(badgeColor), display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              {tr.status === 'improving'
                                ? <><IconTrendingUp size={12} /> Improving (+{tr.delta})</>
                                : tr.status === 'strength'
                                ? <><IconStar size={12} /> Strength</>
                                : tr.status === 'weakness'
                                ? <><IconAlertTriangle size={12} /> Focus Area</>
                                : 'Solid'}
                            </strong>{' '}
                            ({tr.recentAvg}/100)
                          </span>
                        </div>
                        <div
                          style={{
                            height: 5,
                            background: 'var(--c-bg-low)',
                            borderRadius: 2,
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              width: `${tr.recentAvg}%`,
                              height: '100%',
                              background: badgeColor,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="coach-text">
                  No {GAMEMODE_LABEL[profileModeFilter]} games analyzed yet. Click{' '}
                  <strong>Train on {trainBatchCount}</strong> above to build your{' '}
                  {GAMEMODE_LABEL[profileModeFilter]} strengths & weaknesses!
                </p>
              )}
            </div>
          </div>
        );
      })()}

      {/* Coach Behavioral Habits & Patterns Built on You */}
      {(() => {
        const habits = analyzePlayerHabits(profile, profileModeFilter);
        const activeSummary = profile?.byMode?.[profileModeFilter];
        if (!activeSummary || activeSummary.gamesAnalyzed === 0) return null;
        return (
          <div className="coach-card" style={{ borderLeftColor: '#e58f2a', marginBottom: 10 }}>
            <CoachAvatar />
            <div style={{ width: '100%' }}>
              <h3 className="coach-title" style={{ marginBottom: 4 }}>
                Coach Notes &amp; Habits ({GAMEMODE_LABEL[profileModeFilter]})
              </h3>
              {habits.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  {habits.map((h) => {
                    const isStrength = h.kind === 'strength';
                    const accent = isStrength
                      ? '#81b64c'
                      : h.severity === 'high'
                      ? '#e06c75'
                      : h.severity === 'medium'
                      ? '#e58f2a'
                      : '#d4b24c';
                    return (
                      <div
                        key={h.id}
                        style={{
                          padding: '7px 9px',
                          background: 'var(--c-bg-zebra)',
                          border: `1px solid ${isStrength ? 'var(--c-good-tint-border)' : 'color-mix(in srgb, #e58f2a 35%, transparent)'}`,
                          borderLeft: `3px solid ${accent}`,
                          borderRadius: 3,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            flexWrap: 'wrap',
                            marginBottom: 2,
                          }}
                        >
                          <strong style={{ fontSize: 12.5, color: 'var(--li-text-bright)' }}>
                            {h.title}
                          </strong>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              textTransform: 'uppercase',
                              padding: '1px 6px',
                              borderRadius: 999,
                              background: isStrength
                                ? 'var(--c-good-tint)'
                                : 'color-mix(in srgb, #e58f2a 16%, transparent)',
                              color: onPage(accent),
                            }}
                          >
                            {isStrength
                              ? 'Strength'
                              : h.severity === 'high'
                              ? 'High Priority'
                              : 'Habit to Fix'}
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--c-font-dim)', marginBottom: 3 }}>
                          {h.statLine}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--c-font-clear)', lineHeight: 1.4 }}>
                          {h.coachingTip}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="coach-text" style={{ margin: 0 }}>
                  No major recurring habit leaks detected yet in {GAMEMODE_LABEL[profileModeFilter]}.
                  Review a few more games so the Coach can build a deeper pattern profile on your
                  premoves, clock discipline, conversion, and tactics.
                </p>
              )}
            </div>
          </div>
        );
      })()}

      {/* Diamond+ Multi-Game Advanced Insights Dashboard */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <button
          type="button"
          className="li-btn"
          onClick={() => openCoachWithPosition(null)}
          title="Live guided training game against Personality Bots with Coach feedback"
        >
          <IconKnight size={13} /> Play vs. Coach
        </button>
      </div>
      <details className="calm-section">
        <summary>
          <span className="chev"><IconChevronDown size={13} /></span>
          <IconActivity size={13} /> Deep insights
        </summary>
        <AdvancedInsightsPanel
          username={savedUsername || profileUser}
          snapshots={profile?.snapshots ?? []}
          syncedGames={savedUserGames}
          modeFilter={profileModeFilter}
        />
      </details>

      {/* Audit Chess / Chess X-Ray Style Opening Win-Rate Breakdown */}
      {openingWinRates.length > 0 && (
        <div
          style={{
            background: 'var(--li-inset)',
            border: '1px solid var(--li-border)',
            borderRadius: 4,
            padding: '10px 12px',
            marginBottom: 12,
          }}
        >
          <div
            style={{
              fontSize: 12.5,
              fontWeight: 700,
              color: 'var(--li-text-bright)',
              marginBottom: 8,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <IconBook size={14} /> Opening Win-Rate Breakdown ({GAMEMODE_LABEL[profileModeFilter]})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {openingWinRates.map((op) => {
              const barColor =
                op.winPct >= 55 ? 'var(--c-good)' : op.winPct <= 40 ? 'var(--c-bad)' : 'var(--c-primary)';
              return (
                <div key={op.openingName} style={{ fontSize: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                    <span style={{ color: 'var(--li-text-bright)', fontWeight: 600 }}>
                      {op.openingName}
                    </span>
                    <span>
                      <strong style={{ color: onPage(barColor) }}>{op.winPct}%</strong>{' '}
                      <span style={{ color: 'var(--li-muted)' }}>
                        ({op.wins}W-{op.draws}D-{op.losses}L · {op.games})
                      </span>
                    </span>
                  </div>
                  <div
                    style={{
                      height: 4,
                      background: 'var(--c-bg-low)',
                      borderRadius: 2,
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${op.winPct}%`,
                        height: '100%',
                        background: barColor,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Per-Username Saved Games Database (Filtered by Gamemode!) */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 8,
        }}
      >
        <strong style={{ color: 'var(--li-text-bright)', fontSize: 13 }}>
          {GAMEMODE_LABEL[profileModeFilter]} Games ({filteredUserGames.length})
        </strong>
      </div>

      <div className="li-movelist" style={{ maxHeight: 240 }}>
        {filteredUserGames.length === 0 ? (
          <div style={{ padding: 12, fontSize: 12, color: 'var(--li-muted)' }}>
            No {GAMEMODE_LABEL[profileModeFilter]} games saved yet for{' '}
            {profileUser || 'this username'}. Click <strong>Grab All Games</strong>{' '}
            above to download your Lichess library.
          </div>
        ) : (
          filteredUserGames.slice(0, 100).map((g) => {
            const isRev = reviewedIds.has(g.id);
            return (
              <div
                key={g.id}
                onClick={() => {
                  setGameIdInput(g.id);
                  runReview(g.id);
                }}
                style={{
                  padding: '7px 10px',
                  borderBottom: '1px solid var(--c-border-page)',
                  cursor: 'pointer',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 12.5,
                }}
              >
                <span>
                  <strong style={{ color: 'var(--li-text-bright)' }}>
                    {g.white.name} vs {g.black.name}
                  </strong>{' '}
                  <span style={{ color: 'var(--li-muted)' }}>
                    ({g.speed ?? 'game'} · {g.status})
                  </span>
                </span>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: isRev ? 'var(--c-good-text)' : 'var(--c-primary-text)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  {isRev ? <><IconCheck size={12} /> Reviewed</> : <>Review <ChevronRight size={12} /></>}
                </span>
              </div>
            );
          })
        )}
      </div>

      <StatsLogCard username={profileUser} />
    </div>
  );
};
