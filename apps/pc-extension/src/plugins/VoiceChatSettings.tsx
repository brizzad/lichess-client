import { useEffect, useState } from 'react';

type VoiceMode = 'off' | 'following' | 'everyone';

interface VoiceBridge {
  getSettings: () => Promise<{
    mode: VoiceMode;
    blocked: Array<{ id: string; name: string }>;
    signedIn: boolean;
    lastError: { code?: string; error?: string } | null;
  }>;
  setMode: (mode: VoiceMode) => Promise<{ ok: boolean; code?: string; error?: string }>;
  check: () => Promise<{ ok: boolean; code?: string; error?: string }>;
  unblock: (id: string) => Promise<{ ok: boolean; blocked?: Array<{ id: string; name: string }> }>;
}

declare global {
  interface Window {
    outpostVoice?: VoiceBridge;
  }
}

const MODE_HELP: Record<VoiceMode, string> = {
  off: 'Nobody can ask you to voice chat, and you can’t ask anyone.',
  following: 'Only players you follow on Lichess can ask you. You can still ask anyone who allows it.',
  everyone: 'Any opponent with Outpost voice chat can ask you. You always choose whether to accept.',
};

/** Voice chat settings (desktop app only). */
export default function VoiceChatSettings() {
  const bridge = typeof window !== 'undefined' ? window.outpostVoice : undefined;
  const [mode, setMode] = useState<VoiceMode>('off');
  const [blocked, setBlocked] = useState<Array<{ id: string; name: string }>>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!bridge) return;
    void bridge.getSettings().then((s) => {
      setMode(s.mode);
      setBlocked(s.blocked);
      if (s.mode !== 'off') {
        if (!s.signedIn) setProblem('Sign in with Lichess (Account) to use voice chat.');
        else if (s.lastError?.error) setProblem(s.lastError.error);
      }
    });
  }, [bridge]);

  if (!bridge) {
    return (
      <div className="pl-setting-row">
        <div className="pl-setting-info">
          <div className="pl-setting-title">Voice chat</div>
          <div className="pl-setting-desc">Voice chat with your opponent is available in the Outpost desktop app.</div>
        </div>
      </div>
    );
  }

  const change = async (next: VoiceMode) => {
    setBusy(true);
    setMode(next);
    setProblem(null);
    try {
      const res = await bridge.setMode(next);
      if (!res.ok && next !== 'off') setProblem(res.error ?? 'Voice chat is not available right now.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pl-setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center' }}>
        <div className="pl-setting-info">
          <div className="pl-setting-title">Voice chat requests</div>
          <div className="pl-setting-desc">
            Talk to your opponent during a game when you both have Outpost. Nothing connects until one of you asks and the
            other accepts. {MODE_HELP[mode]}
          </div>
        </div>
        <select
          className="pl-select"
          style={{ maxWidth: 220 }}
          value={mode}
          disabled={busy}
          onChange={(e) => void change(e.target.value as VoiceMode)}
          aria-label="Who can ask you to voice chat"
        >
          <option value="off">Off</option>
          <option value="following">People I follow</option>
          <option value="everyone">Everyone</option>
        </select>
      </div>

      {problem && (
        <div className="pl-setting-desc" role="alert" style={{ color: 'var(--c-brag-text)' }}>
          {problem}
        </div>
      )}

      {mode !== 'off' && (
        <div className="pl-setting-desc">
          Your audio goes through a relay server, so your opponent never sees your IP address, and it is never recorded.
          Voice chat is turned off for Lichess kid-mode accounts and needs an account at least 7 days old with 10 rated
          games.
        </div>
      )}

      {blocked.length > 0 && (
        <div>
          <div className="pl-setting-title" style={{ fontSize: 13 }}>
            Blocked from voice chat
          </div>
          <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'grid', gap: 4 }}>
            {blocked.map((b) => (
              <li key={b.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span>{b.name}</span>
                <button
                  type="button"
                  className="pl-btn pl-btn-subtle"
                  onClick={() =>
                    void bridge.unblock(b.id).then((r) => r.blocked && setBlocked(r.blocked))
                  }
                >
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
