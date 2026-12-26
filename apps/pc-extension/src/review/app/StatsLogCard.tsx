import React, { useEffect, useState } from 'react';
import { summarizePlayedGames } from '@lichessreview/review-core';
import { clearPlayerStats, exportPlayerStats, listGameStats, listPlayedGames } from '../../storage/reviewDb';
import { deliverFile } from '../gameGifRenderer';

/**
 * Shows that the local stats log is collecting data, and lets the user export or delete it.
 * The log feeds future features (e.g. a yearly "Wrapped"); nothing in it leaves the device.
 */
export const StatsLogCard: React.FC<{ username: string }> = ({ username }) => {
  const user = username.trim();
  const [count, setCount] = useState<number | null>(null);
  const [played, setPlayed] = useState<{ games: number; wins: number; draws: number; losses: number } | null>(null);
  const [since, setSince] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    setCount(null);
    setMessage('');
    if (!user) return;
    Promise.all([listGameStats(user), listPlayedGames(user)])
      .then(([rows, playedRows]) => {
        if (cancelled) return;
        setCount(rows.length);
        const s = summarizePlayedGames(playedRows);
        setPlayed({ games: s.games, wins: s.wins, draws: s.draws, losses: s.losses });
        setSince(playedRows[0]?.playedAt ?? rows[0]?.playedAt ?? null);
      })
      .catch(() => {
        if (!cancelled) setCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!user) return null;

  const handleExport = async () => {
    setBusy(true);
    setMessage('');
    try {
      const data = await exportPlayerStats(user);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      await deliverFile(blob, `outpost-stats-${user.toLowerCase()}.json`, 'download');
    } catch (err) {
      setMessage(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    if (!window.confirm('Delete the stats log for every player on this device? Your saved reviews and profile stay. New games are still logged from now on.')) return;
    setBusy(true);
    try {
      await clearPlayerStats();
      setCount(0);
      setPlayed(null);
      setSince(null);
      setMessage('Stats log deleted. Only games from now on are logged, unless you use Grab All Games.');
    } catch (err) {
      setMessage(`Couldn't delete: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        marginTop: 14,
        padding: '10px 12px',
        border: '1px solid var(--li-border)',
        borderRadius: 4,
        background: 'var(--li-inset)',
        fontSize: 12,
      }}
    >
      <div style={{ fontWeight: 600, color: 'var(--li-text-bright)', marginBottom: 4 }}>Stats log</div>
      <div style={{ color: 'var(--li-muted)', marginBottom: 8 }}>
        {count === null ? (
          'Loading…'
        ) : !played?.games && !count ? (
          `No games logged for @${user} yet. New games are added automatically when you open Game Review.`
        ) : (
          <>
            {played?.games ? (
              <>
                <strong style={{ color: 'var(--li-text-bright)' }}>{played.games}</strong> games played (
                {played.wins} won, {played.draws} drawn, {played.losses} lost)
              </>
            ) : (
              'No games played logged yet'
            )}
            {`, ${count} reviewed`}
            {since ? `, since ${new Date(since).toLocaleDateString()}` : ''}. Use Grab All Games to add your full
            history.
          </>
        )}{' '}
        Kept on this device only.
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="li-btn" disabled={busy || (!count && !played?.games)} onClick={() => void handleExport()}>
          Export JSON
        </button>
        <button type="button" className="li-btn" disabled={busy} onClick={() => void handleClear()}>
          Delete log
        </button>
      </div>
      {message && <div style={{ marginTop: 6, color: 'var(--li-muted)' }}>{message}</div>}
    </div>
  );
};
