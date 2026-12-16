import React, { useEffect, useState } from 'react';
import {
  extractLichessGameId,
  fetchRecentUserGames,
  type ExplanationStyle,
  type GameReviewReport,
  type ReviewMode,
} from '@lichessreview/review-core';
import { getEngineStatus, type EngineStatus } from '../engine/hybridEvaluator';
import { listRecentReports } from '../storage/reviewDb';
import { IconCheck, IconKnight, IconStar } from '../components/Icons';

function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '');
}

export const PopupApp: React.FC = () => {
  const [username, setUsername] = useState('');
  const [savedUsername, setSavedUsername] = useState('');
  const [storageLoaded, setStorageLoaded] = useState(false);
  const [token, setToken] = useState('');
  const [mode, setMode] = useState<ReviewMode>('classic');
  const [explanationStyle, setExplanationStyle] = useState<ExplanationStyle>('detailed');
  const [manualElo, setManualElo] = useState(800);
  const [autoOpen, setAutoOpen] = useState(false);
  const [gameReviewEnabled, setGameReviewEnabled] = useState(true);
  const [gameUrl, setGameUrl] = useState('');
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [recent, setRecent] = useState<GameReviewReport[]>([]);
  const [savedNotice, setSavedNotice] = useState(false);
  const [busyLatest, setBusyLatest] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [updateInfo, setUpdateInfo] = useState<{ version: string; downloadUrl: string } | null>(null);

  useEffect(() => {
    getEngineStatus().then(setStatus);
    listRecentReports(5).then(setRecent).catch(() => {});
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get(['availableUpdate', 'lichessToken'], (res) => {
        if (
          res.availableUpdate &&
          typeof res.availableUpdate.downloadUrl === 'string' &&
          res.availableUpdate.downloadUrl.startsWith('https://')
        ) {
          setUpdateInfo(res.availableUpdate);
        }
        if (typeof res.lichessToken === 'string' && res.lichessToken) {
          setToken(res.lichessToken);
        }
      });
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      chrome.storage.sync.get(
        [
          'lichessUsername',
          'lichessToken',
          'mode',
          'manualElo',
          'autoOpen',
          'gameReviewEnabled',
          'explanationStyle',
        ],
        (res) => {
          if (res.lichessUsername) {
            const clean = normalizeUsername(String(res.lichessUsername));
            setUsername(clean);
            setSavedUsername(clean);
          }
          if (typeof res.lichessToken === 'string' && res.lichessToken) {
            // Migrate legacy token out of sync storage into local-only storage
            const migrated = res.lichessToken.trim();
            setToken((prev) => prev || migrated);
            chrome.storage.local?.set({ lichessToken: migrated });
            chrome.storage.sync.remove('lichessToken');
          }
          if (res.mode) setMode(res.mode);
          if (res.manualElo) setManualElo(res.manualElo);
          if (res.autoOpen) setAutoOpen(Boolean(res.autoOpen));
          setGameReviewEnabled(res.gameReviewEnabled !== false);
          if (res.explanationStyle) setExplanationStyle(res.explanationStyle);
          setStorageLoaded(true);
        }
      );
    } else {
      setStorageLoaded(true);
    }
  }, []);

  const saveSettings = (overrideUser?: string): boolean => {
    const cleanUser = normalizeUsername(overrideUser ?? username);
    if (!cleanUser) {
      setErrorMsg('Your Lichess username is required so the board places you on the bottom.');
      return false;
    }
    setErrorMsg('');
    setUsername(cleanUser);
    setSavedUsername(cleanUser);
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const trimmedToken = token.trim();
      if (trimmedToken) {
        chrome.storage.local.set({ lichessToken: trimmedToken });
      } else {
        chrome.storage.local.remove('lichessToken');
      }
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      chrome.storage.sync.remove('lichessToken');
      chrome.storage.sync.set(
        {
          lichessUsername: cleanUser,
          mode,
          manualElo,
          autoOpen,
          gameReviewEnabled,
          explanationStyle,
        },
        () => {
          setSavedNotice(true);
          setTimeout(() => setSavedNotice(false), 1500);
        }
      );
    }
    return true;
  };

  const openGameReview = (idOrUrl: string) => {
    const cleanUser = normalizeUsername(username || savedUsername);
    if (!cleanUser) {
      setErrorMsg('Enter and save your Lichess username first.');
      return;
    }
    if (cleanUser !== savedUsername) {
      saveSettings(cleanUser);
    }
    const clean = extractLichessGameId(idOrUrl);
    if (!clean) {
      setErrorMsg('Could not find a valid Lichess game ID in that URL.');
      return;
    }
    setErrorMsg('');
    const url = chrome.runtime.getURL(`review.html?gameId=${encodeURIComponent(clean)}`);
    chrome.tabs.create({ url });
  };

  const reviewLatestGame = async () => {
    const user = normalizeUsername(username);
    if (!user) {
      setErrorMsg('Enter your Lichess username first.');
      return;
    }
    setErrorMsg('');
    setBusyLatest(true);
    try {
      saveSettings(user);
      const games = await fetchRecentUserGames(user, {
        max: 1,
        token: token.trim() || undefined,
      });
      if (!games[0]) {
        setErrorMsg(`No finished games found for "${user}".`);
      } else {
        openGameReview(games[0].id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not fetch latest game.');
    } finally {
      setBusyLatest(false);
    }
  };

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '7px 9px',
    borderRadius: 3,
    border: '1px solid var(--c-border)',
    background: 'var(--c-bg-input)',
    color: 'var(--c-font-clear)',
    marginTop: 4,
    marginBottom: 10,
    boxSizing: 'border-box',
    fontSize: 13,
  };

  const primaryBtnStyle: React.CSSProperties = {
    width: '100%',
    padding: '9px 12px',
    borderRadius: 3,
    border: 'none',
    background: 'var(--c-primary)',
    color: '#fff',
    fontFamily: "'Roboto', 'Noto Sans', sans-serif",
    fontWeight: 500,
    fontSize: 13,
    textTransform: 'uppercase',
    letterSpacing: '0.3px',
    textShadow: 'var(--text-shadow-brand)',
    boxShadow: 'var(--box-shadow)',
    cursor: 'pointer',
  };

  const metalBtnStyle: React.CSSProperties = {
    width: '100%',
    padding: '8px 10px',
    borderRadius: 3,
    border: '1px solid var(--c-border)',
    background: 'linear-gradient(to bottom, var(--c-metal-top), var(--c-metal-bottom))',
    color: 'var(--c-font)',
    boxShadow: 'var(--box-shadow)',
    fontFamily: "'Roboto', 'Noto Sans', sans-serif",
    fontWeight: 500,
    fontSize: 12.5,
    textTransform: 'uppercase',
    letterSpacing: '0.3px',
    cursor: 'pointer',
  };

  const shellStyle: React.CSSProperties = {
    padding: 14,
    background: 'var(--c-bg-page) linear-gradient(to bottom, var(--c-body-gradient), var(--c-bg-page) 84px) no-repeat',
    color: 'var(--c-font)',
  };

  if (storageLoaded && !savedUsername) {
    return (
      <div style={shellStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0, color: 'var(--c-font-clearer)', fontWeight: 400, fontSize: 17, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <IconKnight size={18} />
            <span>
              outpost
            </span>
          </h3>
          <span
            style={{
              fontSize: 10.5,
              padding: '2px 7px',
              borderRadius: 3,
              background: 'var(--c-bg-box)',
              border: '1px solid var(--c-border)',
              color: 'var(--c-brag-text)',
              fontWeight: 600,
            }}
          >
            Setup Required
          </span>
        </div>

        <p style={{ fontSize: 12.5, lineHeight: 1.45, color: 'var(--c-font)', margin: '0 0 12px 0' }}>
          Enter your <strong style={{ color: 'var(--c-font-clear)' }}>Lichess username</strong> to continue. This ensures you are always placed on the{' '}
          <strong style={{ color: 'var(--c-font-clear)' }}>bottom of the board</strong> and personalizes your Coach review.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveSettings();
          }}
        >
          <label style={{ fontSize: 12, color: 'var(--c-font-clear)', fontWeight: 600 }}>
            Lichess Username <span style={{ color: 'var(--c-bad)' }}>*</span>
          </label>
          <input
            style={inputStyle}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="your_lichess_username"
            autoFocus
            required
          />
          {errorMsg && (
            <div style={{ fontSize: 12, color: 'var(--c-bad-text)', marginBottom: 8 }}>{errorMsg}</div>
          )}
          <button type="submit" style={primaryBtnStyle}>
            Save Username &amp; Continue
          </button>
        </form>
      </div>
    );
  }

  return (
    <div style={shellStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h3 style={{ margin: 0, color: 'var(--c-font-clearer)', fontWeight: 400, fontSize: 17, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
          <IconKnight size={18} />
          <span>
            outpost
          </span>
        </h3>
        <span
          style={{
            fontSize: 10.5,
            padding: '2px 7px',
            borderRadius: 3,
            background: 'var(--c-bg-box)',
            border: '1px solid var(--c-border)',
            color: 'var(--c-good-text)',
            fontWeight: 500,
          }}
        >
          {status?.label ?? 'Stockfish 19 Ready'}
        </span>
      </div>

      {updateInfo && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: 3,
            background: 'var(--c-good-tint)',
            borderLeft: '3px solid var(--c-good)',
            marginBottom: 10,
            fontSize: 12,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>Update v{updateInfo.version} available</span>
          <a
            href={updateInfo.downloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--c-good-text)', fontWeight: 600, textDecoration: 'none' }}
          >
            Install →
          </a>
        </div>
      )}

      {/* One-click Review Latest Game */}
      <button
        onClick={reviewLatestGame}
        disabled={busyLatest}
        style={{
          ...primaryBtnStyle,
          background: 'var(--c-secondary)',
          marginBottom: 10,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
        }}
      >
        {!busyLatest && <IconStar size={14} />}
        {busyLatest ? 'Finding Latest Game...' : 'Review My Latest Game'}
      </button>

      {errorMsg && (
        <div style={{ fontSize: 12, color: 'var(--c-bad-text)', marginBottom: 8 }}>{errorMsg}</div>
      )}

      <label style={{ fontSize: 12, color: 'var(--c-font-clear)' }}>Or Paste Any Finished Lichess Game URL / ID</label>
      <div style={{ display: 'flex', gap: 6, marginTop: 4, marginBottom: 12 }}>
        <input
          style={{ ...inputStyle, marginTop: 0, marginBottom: 0 }}
          value={gameUrl}
          onChange={(e) => setGameUrl(e.target.value)}
          placeholder="https://lichess.org/xxxxxxxx"
        />
        <button
          onClick={() => openGameReview(gameUrl)}
          style={{
            ...metalBtnStyle,
            width: 'auto',
            padding: '6px 12px',
          }}
        >
          Go
        </button>
      </div>

      <label style={{ fontSize: 12, color: 'var(--c-font-clear)' }}>
        Lichess Username <span style={{ color: 'var(--c-bad)' }}>*</span>
      </label>
      <input
        style={inputStyle}
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        placeholder="your_lichess_username"
        required
      />

      <label style={{ fontSize: 12, color: 'var(--c-font-clear)' }}>Coach &amp; Grading Mode</label>
      <select
        style={inputStyle}
        value={mode}
        onChange={(e) => setMode(e.target.value as ReviewMode)}
      >
        <option value="classic">Classic (strict engine grading)</option>
        <option value="elo-auto">Reasonable for Elo — Auto-Adapt</option>
        <option value="elo-manual">Reasonable for Elo — Manual Elo</option>
      </select>

      {mode === 'elo-manual' && (
        <>
          <label style={{ fontSize: 12, color: 'var(--c-font-clear)' }}>Target Elo: {manualElo}</label>
          <input
            type="range"
            min={100}
            max={2000}
            step={100}
            value={manualElo}
            onChange={(e) => setManualElo(Number(e.target.value))}
            style={{ width: '100%', marginBottom: 10 }}
          />
        </>
      )}

      <label style={{ fontSize: 12, color: 'var(--c-font-clear)' }}>Coach Explanation Style</label>
      <select
        style={inputStyle}
        value={explanationStyle}
        onChange={(e) => setExplanationStyle(e.target.value as ExplanationStyle)}
      >
        <option value="detailed">Detailed (In-Depth Coach)</option>
        <option value="simple">Simple (Short Beginner-Friendly)</option>
      </select>

      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 8 }}>
        <input
          type="checkbox"
          checked={gameReviewEnabled}
          onChange={(e) => {
            const next = e.target.checked;
            setGameReviewEnabled(next);
            if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
              chrome.storage.sync.set({ gameReviewEnabled: next });
            }
          }}
        />
        Enable Game Review plugin (built-in)
      </label>

      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 10 }}>
        <input
          type="checkbox"
          checked={autoOpen}
          onChange={(e) => setAutoOpen(e.target.checked)}
        />
        Auto-open Game Review when a game finishes
      </label>

      <button
        type="button"
        onClick={() => {
          const url = chrome.runtime.getURL('plugins.html');
          chrome.tabs.create({ url });
        }}
        style={{
          ...primaryBtnStyle,
          marginBottom: 8,
        }}
      >
        Open Outpost Manager
      </button>

      <details style={{ marginBottom: 10, fontSize: 12, color: 'var(--c-font-dim)' }}>
        <summary style={{ cursor: 'pointer' }}>Optional: Lichess API Token</summary>
        <input
          style={{ ...inputStyle, marginTop: 6, marginBottom: 0 }}
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="lip_... (optional, for private games)"
        />
      </details>

      <button onClick={() => saveSettings()} style={metalBtnStyle}>
        {savedNotice ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <IconCheck size={14} /> Settings Saved
          </span>
        ) : (
          'Save Settings'
        )}
      </button>

      {recent.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 11.5, color: 'var(--c-font-dim)', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 6 }}>
            Recent Reviews
          </div>
          <div style={{ background: 'var(--c-bg-box)', borderRadius: 3, border: '1px solid var(--c-border)', boxShadow: 'var(--box-shadow)', overflow: 'hidden' }}>
            {recent.map((r, idx) => (
              <div
                key={r.gameId}
                onClick={() => openGameReview(r.gameId)}
                style={{
                  padding: '7px 9px',
                  borderTop: idx > 0 ? '1px solid var(--c-border)' : undefined,
                  fontSize: 12,
                  color: 'var(--c-font-clear)',
                  cursor: 'pointer',
                }}
              >
                {r.white.name} vs {r.black.name}{' '}
                <span style={{ color: 'var(--c-font-dim)' }}>
                  ({r.summaryWhite.accuracy}% / {r.summaryBlack.accuracy}%)
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
