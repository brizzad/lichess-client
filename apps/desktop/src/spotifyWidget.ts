/**
 * Spotify mini player on lichess.org (desktop). State comes from spotifyController.ts.
 *
 * Lichess's page policy only allows its own images, so album art arrives as bytes and is drawn on
 * a canvas (createImageBitmap isn't subject to the page's image policy). The player lives in a
 * closed shadow root so Lichess styles and plugins can't restyle or click it.
 */

import { ipcRenderer } from 'electron';

interface NowPlaying {
  hasItem: boolean;
  isPlaying: boolean;
  kind: string;
  title: string;
  subtitle: string;
  url: string | null;
  progressMs: number;
  durationMs: number;
  deviceName: string | null;
  deviceRestricted: boolean;
  disallows: string[];
}

interface WidgetState {
  enabled: boolean;
  connected: boolean;
  nowPlaying: NowPlaying;
  message?: string;
  compactDuringGames: boolean;
}

const HOST_ID = 'outpost-spotify-host';
const COLLAPSE_KEY = 'outpost.spotify.collapsed';

const STYLE = `
:host { all: initial; }
.wrap { position: fixed; left: 16px; bottom: 16px; z-index: 2147482999; font: 12px/1.35 "Noto Sans", system-ui, sans-serif; color: var(--c-font, #bababa); }
.card { display: flex; align-items: center; gap: 10px; width: 290px; box-sizing: border-box; padding: 8px;
  background: var(--c-bg-popup, #2a2825); border: 1px solid var(--c-border, #404040); border-radius: 6px; box-shadow: 0 14px 28px rgba(0,0,0,.25), 0 10px 10px rgba(0,0,0,.22); }
.art { width: 48px; height: 48px; border-radius: 4px; background: #1db95422; flex: none; }
.meta { flex: 1; min-width: 0; }
.title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.title:hover { text-decoration: underline; }
.sub { color: var(--c-font-dim, #949494); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bar { height: 3px; background: var(--c-border, #404040); border-radius: 2px; margin-top: 5px; overflow: hidden; }
.bar > i { display: block; height: 100%; background: #1db954; width: 0; }
.msg { color: var(--c-brag, #bf811d); margin-top: 3px; }
.ctrls { display: flex; align-items: center; gap: 2px; }
button { all: unset; cursor: pointer; width: 26px; height: 26px; display: grid; place-items: center; border-radius: 50%; color: var(--c-font, #bababa); }
button:hover { background: color-mix(in srgb, var(--c-font, #bababa) 12%, transparent); }
button:focus-visible { outline: 2px solid var(--c-primary, #3692e7); }
button[disabled] { opacity: .35; cursor: default; }
button.main { background: #1db954; color: #111; }
button.main:hover { background: #22d160; }
.pill { display: flex; align-items: center; gap: 6px; padding: 4px 6px 4px 4px; background: var(--c-bg-popup, #2a2825); border: 1px solid var(--c-border, #404040);
  border-radius: 999px; box-shadow: 0 6px 14px rgba(0,0,0,.2), 0 4px 6px rgba(0,0,0,.18); }
.pill .art { width: 24px; height: 24px; border-radius: 50%; }
svg { width: 14px; height: 14px; fill: currentColor; }
svg.line { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
`;

const ICONS: Record<string, string> = {
  play: '<svg viewBox="0 0 16 16"><path d="M4 2.5v11l9-5.5z"/></svg>',
  pause: '<svg viewBox="0 0 16 16"><path d="M4 2h3v12H4zM9 2h3v12H9z"/></svg>',
  next: '<svg viewBox="0 0 16 16"><path d="M3 2.5v11l7-5.5zM11 2h2v12h-2z"/></svg>',
  previous: '<svg viewBox="0 0 16 16"><path d="M13 2.5v11L6 8zM3 2h2v12H3z"/></svg>',
  collapse: '<svg class="line" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  expand: '<svg class="line" viewBox="0 0 24 24"><path d="M18 15l-6-6-6 6"/></svg>',
};

let shadow: ShadowRoot | null = null;
let state: WidgetState | null = null;
let artBitmap: ImageBitmap | null = null;
let progressBase = { ms: 0, at: 0 };
let progressTimer: ReturnType<typeof setInterval> | null = null;

function collapsedPref(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function setCollapsedPref(v: boolean): void {
  try {
    localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0');
  } catch {
    /* storage disabled */
  }
}

function playingGame(): boolean {
  return Boolean(document.querySelector('.ricons .resign, .ricons .abort, .ricons .draw-yes'));
}

function root(): ShadowRoot | null {
  if (!document.body) return null;
  let host = document.getElementById(HOST_ID);
  if (!host || !shadow) {
    host?.remove();
    host = document.createElement('div');
    host.id = HOST_ID;
    shadow = host.attachShadow({ mode: 'closed' });
    document.body.appendChild(host);
  } else if (!host.isConnected) {
    document.body.appendChild(host);
  }
  return shadow;
}

function iconButton(name: string, label: string, onClick: () => void, cls = '', disabled = false): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.disabled = disabled;
  // Static, trusted SVG strings only.
  b.innerHTML = ICONS[name];
  b.addEventListener('click', (ev) => {
    if (!ev.isTrusted) return;
    onClick();
  });
  return b;
}

function artCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.className = 'art';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = canvas.height = Math.round(size * dpr);
  const ctx = canvas.getContext('2d');
  if (ctx && artBitmap) ctx.drawImage(artBitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function send(cmd: string): void {
  ipcRenderer.send('spotify:cmd', cmd);
}

function render(): void {
  const r = root();
  if (!r) return;
  r.replaceChildren();
  const s = state;
  if (!s || !s.enabled || !s.connected || (!s.nowPlaying.hasItem && !s.message)) return;
  const np = s.nowPlaying;
  const style = document.createElement('style');
  style.textContent = STYLE;
  const wrap = document.createElement('div');
  wrap.className = 'wrap';
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', 'Spotify');
  r.append(style, wrap);

  const can = (action: string) => !np.deviceRestricted && !np.disallows.includes(action);
  const playPause = np.isPlaying
    ? iconButton('pause', 'Pause', () => send('pause'), 'main', !can('pausing'))
    : iconButton('play', 'Play', () => send('play'), 'main', !can('resuming'));

  const collapsed = collapsedPref() || (s.compactDuringGames && playingGame());
  if (collapsed) {
    const pill = document.createElement('div');
    pill.className = 'pill';
    pill.append(
      artCanvas(24),
      playPause,
      iconButton('expand', 'Show Spotify player', () => {
        setCollapsedPref(false);
        render();
      })
    );
    pill.title = np.title ? `${np.title} — ${np.subtitle}` : 'Spotify';
    wrap.appendChild(pill);
    return;
  }

  const card = document.createElement('div');
  card.className = 'card';
  const meta = document.createElement('div');
  meta.className = 'meta';
  const title = document.createElement('div');
  title.className = 'title';
  title.textContent = np.title || 'Nothing playing';
  title.title = np.url ? 'Open in Spotify' : '';
  title.addEventListener('click', (ev) => {
    if (ev.isTrusted && np.url) send('open-track');
  });
  const sub = document.createElement('div');
  sub.className = 'sub';
  sub.textContent = np.subtitle || (np.deviceName ? `on ${np.deviceName}` : '');
  const bar = document.createElement('div');
  bar.className = 'bar';
  const fill = document.createElement('i');
  bar.appendChild(fill);
  meta.append(title, sub, bar);
  if (s.message) {
    const msg = document.createElement('div');
    msg.className = 'msg';
    msg.textContent = s.message;
    meta.appendChild(msg);
  }
  const ctrls = document.createElement('div');
  ctrls.className = 'ctrls';
  ctrls.append(
    iconButton('previous', 'Previous', () => send('previous'), '', !can('skipping_prev')),
    playPause,
    iconButton('next', 'Next', () => send('next'), '', !can('skipping_next')),
    iconButton('collapse', 'Minimize', () => {
      setCollapsedPref(true);
      render();
    })
  );
  card.append(artCanvas(48), meta, ctrls);
  wrap.appendChild(card);
  updateProgress(fill);
}

function updateProgress(fill?: HTMLElement): void {
  const s = state;
  const target = fill ?? (shadow?.querySelector('.bar > i') as HTMLElement | null);
  if (!s || !target || !s.nowPlaying.durationMs) return;
  const elapsed = s.nowPlaying.isPlaying ? Date.now() - progressBase.at : 0;
  const pct = Math.min(100, ((progressBase.ms + elapsed) / s.nowPlaying.durationMs) * 100);
  target.style.width = `${pct}%`;
}

let lastCollapsedForGame = false;

export function initSpotifyWidget(): void {
  if (window.location.origin !== 'https://lichess.org') return;
  ipcRenderer.on('spotify:state', async (_e, next: WidgetState, art?: Uint8Array | null) => {
    if (!next || typeof next !== 'object') return;
    if (art !== undefined) {
      artBitmap?.close();
      artBitmap = null;
      if (art && art.byteLength) {
        try {
          artBitmap = await createImageBitmap(new Blob([new Uint8Array(art)]));
        } catch {
          artBitmap = null;
        }
      }
    }
    state = next;
    progressBase = { ms: next.nowPlaying.progressMs, at: Date.now() };
    render();
  });
  ipcRenderer.send('spotify:cmd', 'hello');
  if (!progressTimer) {
    progressTimer = setInterval(() => {
      updateProgress();
      // Collapse/expand when a game starts or ends (when that preference is on).
      const inGame = Boolean(state?.compactDuringGames) && playingGame();
      if (inGame !== lastCollapsedForGame) {
        lastCollapsedForGame = inGame;
        render();
      } else if (state?.enabled && state.connected && !document.getElementById(HOST_ID)) {
        render();
      }
    }, 1_000);
  }
}
