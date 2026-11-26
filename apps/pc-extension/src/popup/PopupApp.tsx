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
    border: '1px solid #3a3733',
    background: '#1d1b18',
    color: '#ececec',
    marginTop: 4,
    marginBottom: 10,
    boxSizing: 'border-box',
  };

  if (storageLoaded && !savedUsername) {
    return (
      <div style={{ padding: 14, background: '#161512', color: '#bababa' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <h3 style={{ margin: 0, color: '#ececec', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconKnight size={16} /> LichessReview
          </h3>
          <span
            style={{
              fontSize: 10,
              padding: '2px 7px',
              borderRadius: 3,
              background: 'rgba(98, 153, 36, 0.2)',
              border: '1px solid rgba(98, 153, 36, 0.4)',
              color: '#a4d96c',
              fontWeight: 700,
            }}
          >
            Setup Required
          </span>
        </div>

        <p style={{ fontSize: 12.5, lineHeight: 1.45, color: '#d8d4ce', margin: '0 0 12px 0' }}>
          Enter your <strong>Lichess username</strong> to continue. This ensures you are always placed on the{' '}
          <strong>bottom of the board</strong> (just like when you played the game) and personalizes your Coach
          review.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveSettings();
          }}
        >
          <label style={{ fontSize: 12, color: '#ececec', fontWeight: 600 }}>
            Lichess Username <span style={{ color: '#ff8a80' }}>*</span>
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
            <div style={{ fontSize: 12, color: '#ff8a80', marginBottom: 8 }}>{errorMsg}</div>
          )}
          <button
            type="submit"
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: 8,
              border: 'none',
              background: '#629924',
              color: '#fff',
              fontWeight: 700,
              fontSize: 14,
              cursor: 'pointer',
            }}
          >
            Save Username & Continue
          </button>
        </form>
      </div>
    );
  }

  return (
    <div style={{ padding: 14, background: '#161512', color: '#bababa' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <h3 style={{ margin: 0, color: '#ececec' }}>♞ LichessReview</h3>
        <span
          style={{
            fontSize: 10,
            padding: '2px 7px',
            borderRadius: 3,
            background: 'rgba(98, 153, 36, 0.2)',
            border: '1px solid rgba(98, 153, 36, 0.4)',
            color: '#a4d96c',
            fontWeight: 700,
          }}
        >
          {status?.label ?? 'Stockfish 19 Ready'}
        </span>
      </div>

      {updateInfo && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: 8,
            background: '#2c3d22',
            border: '1px solid #81b64c',
            marginBottom: 10,
            fontSize: 12,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>Update v{updateInfo.version} available!</span>
          <a
            href={updateInfo.downloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: '#c7f09b', fontWeight: 800, textDecoration: 'none' }}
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
          width: '100%',
          padding: '10px 12px',
          borderRadius: 8,
          border: 'none',
          background: '#629924',
          color: '#fff',
          fontWeight: 700,
          fontSize: 14,
          cursor: 'pointer',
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
        <div style={{ fontSize: 12, color: '#ff8a80', marginBottom: 8 }}>{errorMsg}</div>
      )}

      <label style={{ fontSize: 12 }}>Or Paste Any Finished Lichess Game URL / ID</label>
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
            padding: '6px 12px',
            borderRadius: 6,
            border: 'none',
            background: '#3d3a36',
            color: '#f0ece6',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          Go
        </button>
      </div>

      <label style={{ fontSize: 12 }}>
        Lichess Username <span style={{ color: '#ff8a80' }}>*</span> (Required — puts you on bottom)
      </label>
      <input
        style={inputStyle}
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        placeholder="your_lichess_username"
        required
      />

      <label style={{ fontSize: 12 }}>Coach & Grading Mode</label>
      <select
        style={inputStyle}
        value={mode}
        onChange={(e) => setMode(e.target.value as ReviewMode)}
      >
        <option value="classic">Classic (Chess.com Default)</option>
        <option value="elo-auto">Reasonable for Elo — Auto-Adapt</option>
        <option value="elo-manual">Reasonable for Elo — Manual Elo</option>
      </select>

      {mode === 'elo-manual' && (
        <>
          <label style={{ fontSize: 12 }}>Target Elo: {manualElo}</label>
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

      <label style={{ fontSize: 12 }}>Coach Explanation Style</label>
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
          width: '100%',
          padding: 7,
          borderRadius: 6,
          border: '1px solid #3d3a36',
          background: '#262421',
          color: '#c7f09b',
          fontWeight: 700,
          cursor: 'pointer',
          marginBottom: 10,
          fontSize: 12.5,
        }}
      >
        Manage & Submit Plugins...
      </button>

      <details style={{ marginBottom: 10, fontSize: 12, color: '#a6a19a' }}>
        <summary style={{ cursor: 'pointer' }}>Optional: Lichess API Token</summary>
        <input
          style={{ ...inputStyle, marginTop: 6, marginBottom: 0 }}
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="lip_... (optional, for private games)"
        />
      </details>

      <button
        onClick={() => saveSettings()}
        style={{
          width: '100%',
          padding: 8,
          borderRadius: 6,
          border: '1px solid #3d3a36',
          background: '#302e2b',
          color: '#f0ece6',
          fontWeight: 700,
          cursor: 'pointer',
        }}
      >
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
          <div style={{ fontSize: 12, color: '#a6a19a', marginBottom: 6 }}>Recent Reviews</div>
          {recent.map((r) => (
            <div
              key={r.gameId}
              onClick={() => openGameReview(r.gameId)}
              style={{
                padding: '6px 8px',
                background: '#262421',
                borderRadius: 6,
                marginBottom: 4,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {r.white.name} vs {r.black.name} ({r.summaryWhite.accuracy}% / {r.summaryBlack.accuracy}%)
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
