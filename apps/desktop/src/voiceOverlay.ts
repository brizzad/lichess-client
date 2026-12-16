/**
 * Voice chat controls on the Lichess game page (desktop). Audio itself runs in a hidden Outpost
 * window; this only shows the request/accept card and passes the player's clicks to the main
 * process.
 *
 * Safety: the card lives in a closed shadow root and every button ignores synthetic clicks
 * (event.isTrusted), so neither Lichess page scripts nor plugins can accept a call for you.
 */

import { ipcRenderer } from 'electron';

interface VoiceUiState {
  visible: boolean;
  opponent: string;
  peer: 'absent' | 'present';
  phase: 'idle' | 'outgoing' | 'incoming' | 'live';
  canRequest: boolean;
  blockedReason?: 'declined' | 'limit';
  connection: 'none' | 'connecting' | 'connected';
  muted: boolean;
  notice?: string;
}

const HOST_ID = 'outpost-voice-host';

const STYLE = `
:host { all: initial; }
.card {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483000;
  max-width: 300px; box-sizing: border-box; padding: 10px 12px;
  background: var(--c-bg-popup, #2a2825); color: var(--c-font, #bababa); border: 1px solid var(--c-border, #404040); border-radius: 6px;
  box-shadow: 0 14px 28px rgba(0,0,0,.25), 0 10px 10px rgba(0,0,0,.22);
  font: 13px/1.4 "Noto Sans", system-ui, sans-serif;
}
.title { font-weight: 600; display: flex; align-items: center; gap: 6px; }
.sub { color: var(--c-font-dim, #949494); font-size: 12px; margin-top: 4px; }
.row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
button {
  font: inherit; font-size: 12px; cursor: pointer; border-radius: 4px; padding: 5px 10px;
  border: 1px solid var(--c-border, #404040); color: var(--c-font, #bababa);
  background: linear-gradient(to bottom, var(--c-metal-top, #34312d), var(--c-metal-bottom, #2b2927));
}
button:hover { background: linear-gradient(to bottom, var(--c-metal-top-hover, #3b3833), var(--c-metal-bottom-hover, #322f2c)); }
button:focus-visible { outline: 2px solid var(--c-primary, #3692e7); outline-offset: 1px; }
button.primary { background: var(--c-secondary, #629924); border-color: var(--c-secondary, #629924); color: #fff; }
button.primary:hover { background: color-mix(in srgb, var(--c-secondary, #629924) 88%, white); }
button.danger { color: color-mix(in srgb, var(--c-bad, #cc3333) 75%, var(--c-font, #bababa)); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--c-secondary, #629924); flex: none; }
.dot.wait { background: var(--c-brag, #bf811d); }
.ring { animation: ring 1.2s ease-in-out infinite; }
@keyframes ring { 50% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--c-primary, #3692e7) 35%, transparent); } }
@media (prefers-reduced-motion: reduce) { .ring { animation: none; } }
`;

let shadow: ShadowRoot | null = null;
let state: VoiceUiState | null = null;
let confirmingReport = false;

function ensureHost(): ShadowRoot | null {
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

function act(action: string): void {
  ipcRenderer.send('voice:action', action);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', (ev) => {
    // Only real clicks by the player count.
    if (!ev.isTrusted) return;
    onClick();
  });
  return b;
}

function render(): void {
  const root = ensureHost();
  if (!root) return;
  root.replaceChildren();
  const s = state;
  if (!s || !s.visible) {
    confirmingReport = false;
    return;
  }
  const style = el('style');
  style.textContent = STYLE;
  const card = el('div', 'card');
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', 'Outpost voice chat');
  const live = el('div');
  live.setAttribute('aria-live', 'polite');
  card.appendChild(live);
  root.append(style, card);
  const opp = s.opponent || 'Your opponent';

  if (s.notice && s.phase !== 'incoming' && s.phase !== 'live') {
    live.appendChild(el('div', 'title', s.notice));
    return;
  }

  if (s.phase === 'incoming') {
    card.classList.add('ring');
    live.appendChild(el('div', 'title', `🎙 ${opp} wants to voice chat`));
    live.appendChild(el('div', 'sub', 'Only accept people you trust. You can mute or leave at any time.'));
    const row = el('div', 'row');
    row.append(
      button('Accept', () => act('accept'), 'primary'),
      button('Decline', () => act('decline')),
      button('Block', () => act('block'), 'danger')
    );
    card.appendChild(row);
    return;
  }

  if (s.phase === 'outgoing') {
    const title = el('div', 'title');
    title.append(el('span', 'dot wait'), document.createTextNode(`Asking ${opp} to voice chat…`));
    live.appendChild(title);
    const row = el('div', 'row');
    row.append(button('Cancel', () => act('cancel')));
    card.appendChild(row);
    return;
  }

  if (s.phase === 'live') {
    const title = el('div', 'title');
    const connected = s.connection === 'connected';
    title.append(
      el('span', connected ? 'dot' : 'dot wait'),
      document.createTextNode(connected ? `Voice chat with ${opp}` : `Connecting to ${opp}…`)
    );
    live.appendChild(title);
    if (s.muted) live.appendChild(el('div', 'sub', 'Your microphone is muted.'));
    if (confirmingReport) {
      live.appendChild(el('div', 'sub', `Report ${opp}? This ends the call and blocks them.`));
      const row = el('div', 'row');
      row.append(
        button('Report', () => {
          confirmingReport = false;
          act('report');
        }, 'danger'),
        button('Back', () => {
          confirmingReport = false;
          render();
        })
      );
      card.appendChild(row);
      return;
    }
    const row = el('div', 'row');
    row.append(
      button(s.muted ? 'Unmute' : 'Mute', () => act(s.muted ? 'unmute' : 'mute')),
      button('Leave', () => act('end')),
      button('Report', () => {
        confirmingReport = true;
        render();
      }, 'danger')
    );
    card.appendChild(row);
    return;
  }

  // Idle, opponent present.
  if (s.canRequest) {
    live.appendChild(el('div', 'title', `🎙 ${opp} has Outpost voice chat`));
    const row = el('div', 'row');
    row.append(button('Ask to voice chat', () => act('request'), 'primary'));
    card.appendChild(row);
    return;
  }
  // Nothing to offer (declined / limit reached): stay out of the way.
  root.replaceChildren();
}

/* ------------------------- game detection ------------------------- */

const NON_GAME = new Set(['game', 'export', 'analysis', 'training', 'study', 'tv', 'tournament', 'swiss', 'simul', 'broadcast', 'editor', 'inbox', 'team', 'forum', 'blog', 'player', 'learn', 'practice', 'account', 'preferences', 'paste', 'login', 'signup', 'api', 'watch']);

function currentGameId(): string | null {
  const first = window.location.pathname.split('/').filter(Boolean)[0] ?? '';
  if (NON_GAME.has(first.toLowerCase()) || !/^[a-zA-Z0-9]{8}([a-zA-Z0-9]{4})?$/.test(first)) return null;
  // Only when you're playing: resign/draw/abort controls during the game, rematch after it.
  // Spectators never see these, so watching games doesn't contact the voice service.
  const playing = document.querySelector(
    '.ricons .resign, .ricons .abort, .ricons .draw-yes, .follow-up .rematch'
  );
  return playing ? first.slice(0, 8) : null;
}

let lastSent: string | null | undefined;
let lastPath = '';
let misses = 0;
/** When the game ends, Lichess swaps the resign buttons for the rematch button. Don't drop the call in between. */
const MISSES_BEFORE_LEAVING = 5;

function tick(): void {
  let id = currentGameId();
  const path = window.location.pathname;
  if (id === null && lastSent && path === lastPath && ++misses < MISSES_BEFORE_LEAVING) id = lastSent;
  if (id !== null) misses = 0;
  lastPath = path;
  if (id !== lastSent) {
    lastSent = id;
    ipcRenderer.send('voice:game', id);
  }
  // Lichess can rebuild the body (e.g. theme switches); keep the card mounted.
  if (state?.visible && !document.getElementById(HOST_ID)) render();
}

export function initVoiceOverlay(): void {
  if (window.location.origin !== 'https://lichess.org') return;
  ipcRenderer.on('voice:ui', (_e, next: VoiceUiState) => {
    if (!next || typeof next !== 'object') return;
    if (next.phase !== 'live') confirmingReport = false;
    state = next;
    render();
  });
  setInterval(tick, 1_000);
  window.addEventListener('pagehide', () => ipcRenderer.send('voice:game', null));
}
