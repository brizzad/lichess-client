import { useEffect, useState } from 'react';
import { SPOTIFY_DASHBOARD_URL, SPOTIFY_REGISTERED_REDIRECT_URI } from '@lichessreview/review-core';

interface SpotifyInfo {
  connected: boolean;
  clientId: string;
  usingDefaultClient: boolean;
  displayName: string | null;
  compactDuringGames: boolean;
  enabled: boolean;
  message: string | null;
}

interface SpotifyBridge {
  get: () => Promise<SpotifyInfo>;
  setClientId: (id: string) => Promise<{ ok: boolean; error?: string }>;
  setCompactDuringGames: (on: boolean) => Promise<{ ok: boolean }>;
  connect: () => Promise<{ ok: boolean; error?: string }>;
  disconnect: () => Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    outpostSpotify?: SpotifyBridge;
  }
}

/** Spotify launch mod settings (desktop app only). */
export default function SpotifySettings() {
  const bridge = typeof window !== 'undefined' ? window.outpostSpotify : undefined;
  const [info, setInfo] = useState<SpotifyInfo | null>(null);
  const [clientId, setClientId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const reload = async () => {
    if (!bridge) return;
    const next = await bridge.get();
    setInfo(next);
    setClientId(next.clientId);
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  if (!bridge) {
    return (
      <div className="pl-setting-row" id="spotify-settings">
        <div className="pl-setting-info">
          <div className="pl-setting-title">Spotify</div>
          <div className="pl-setting-desc">The Spotify mini player is available in the Outpost desktop app.</div>
        </div>
      </div>
    );
  }

  const linkSpotify = async () => {
    setBusy(true);
    setError(null);
    try {
      if (clientId.trim() !== (info?.clientId ?? '')) {
        const saved = await bridge.setClientId(clientId.trim());
        if (!saved.ok) {
          setError(saved.error ?? 'That Client ID isn’t valid.');
          return;
        }
      }
      const res = await bridge.connect();
      if (!res.ok) setError(res.error ?? 'Spotify sign-in failed.');
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const copyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(SPOTIFY_REGISTERED_REDIRECT_URI);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked */
    }
  };

  return (
    <div className="pl-setting-row" id="spotify-settings" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <div className="pl-setting-info">
        <div className="pl-setting-title">Spotify</div>
        <div className="pl-setting-desc">
          A mini player on Lichess for the music in your own Spotify app: see what’s playing, play/pause and skip
          (controls need Spotify Premium). Outpost doesn’t play music itself. Turn the player on or off with the{' '}
          <strong>Spotify</strong> built-in plugin.
        </div>
      </div>

      {info?.connected ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div className="pl-setting-desc">
            Linked{info.displayName ? ` as ${info.displayName}` : ''}.{' '}
            {info.enabled ? 'The player shows on Lichess while something is playing.' : 'Turn on the Spotify plugin to show the player.'}
          </div>
          <button
            type="button"
            className="pl-btn pl-btn-subtle"
            onClick={() => void bridge.disconnect().then(reload)}
          >
            Unlink Spotify
          </button>
        </div>
      ) : (
        <>
          {!info?.usingDefaultClient && (
            <ol className="pl-setting-desc" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
              <li>
                Open the{' '}
                <a href={SPOTIFY_DASHBOARD_URL} target="_blank" rel="noreferrer noopener">
                  Spotify Developer Dashboard
                </a>{' '}
                and create an app (any name). Tick <strong>Web API</strong>.
              </li>
              <li>
                Add this Redirect URI: <code>{SPOTIFY_REGISTERED_REDIRECT_URI}</code>{' '}
                <button type="button" className="pl-btn pl-btn-subtle" onClick={() => void copyRedirect()}>
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </li>
              <li>Paste the app’s Client ID below and link Spotify. No client secret is needed.</li>
            </ol>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!info?.usingDefaultClient && (
              <input
                className="pl-input"
                style={{ flex: '1 1 260px', fontFamily: 'monospace' }}
                placeholder="Client ID (32 characters)"
                value={clientId}
                spellCheck={false}
                onChange={(e) => setClientId(e.target.value)}
                aria-label="Spotify Client ID"
              />
            )}
            <button type="button" className="pl-btn pl-btn-primary" disabled={busy} onClick={() => void linkSpotify()}>
              {busy ? 'Waiting for Spotify…' : 'Link Spotify'}
            </button>
          </div>
          {busy && <div className="pl-setting-desc">Finish signing in in your browser, then come back here.</div>}
        </>
      )}

      {(error || info?.message) && (
        <div className="pl-setting-desc" role="alert" style={{ color: 'var(--c-brag-text)' }}>
          {error ?? info?.message}
        </div>
      )}

      <label style={{ display: 'flex', alignItems: 'center', gap: 8 }} className="pl-setting-desc">
        <input
          type="checkbox"
          checked={info?.compactDuringGames !== false}
          onChange={(e) => void bridge.setCompactDuringGames(e.target.checked).then(reload)}
        />
        Shrink the player to a small button while I’m playing a game
      </label>

      <div className="pl-setting-desc">
        Spotify limits new apps to their owner plus five people you add in the dashboard, so each player links their
        own app. Your Spotify sign-in is stored encrypted on this computer and only used to talk to Spotify.
      </div>
    </div>
  );
}
