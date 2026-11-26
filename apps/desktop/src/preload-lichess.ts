import { contextBridge, ipcRenderer } from 'electron';

const BUTTON_ID = 'lichessreview-desktop-btn';
const GAME_REVIEW_PLUGIN_ID = 'game-review';

const NON_GAME_SEGMENTS = new Set([
  'game',
  'export',
  'analysis',
  'white',
  'black',
  'login',
  'signup',
  'inbox',
  'learn',
  'practice',
  'study',
  'training',
  'tv',
  'watch',
  'tournament',
  'swiss',
  'simul',
  'broadcast',
  'player',
  'team',
  'forum',
  'blog',
  'editor',
  'paste',
  'account',
  'preferences',
  'api',
]);

if (window.location.origin === 'lichessclient://app') {
  contextBridge.exposeInMainWorld('lichessReviewDesktop', {
    backToLichess: () => ipcRenderer.send('back-to-lichess'),
    openReview: (gameId?: string) => ipcRenderer.send('open-review', gameId),
    openPlugins: (tab?: 'installed' | 'directory' | 'submit') => ipcRenderer.send('open-plugins', tab),
    openPluginPage: (pluginId: string) => ipcRenderer.send('open-plugin-page', pluginId),
  });

  contextBridge.exposeInMainWorld('lichessClientPlugins', {
    list: () => ipcRenderer.invoke('plugins:list'),
    isEnabled: (id: string) => ipcRenderer.invoke('plugins:is-enabled', id),
    toggle: (id: string, enabled: boolean) => ipcRenderer.invoke('plugins:toggle', id, enabled),
    installFromFolder: () => ipcRenderer.invoke('plugins:install-folder'),
    importLcc: () => ipcRenderer.invoke('plugins:import-lcc'),
    exportLcc: (id: string) => ipcRenderer.invoke('plugins:export-lcc', id),
    getLccAccount: () => ipcRenderer.invoke('lcc:get-account'),
    signInWithLichess: () => ipcRenderer.invoke('lcc:sign-in'),
    signOutLcc: () => ipcRenderer.invoke('lcc:sign-out'),
    installFromRegistry: (entry: unknown) => ipcRenderer.invoke('plugins:install-registry', entry),
    scaffoldPlugin: (input: unknown) => ipcRenderer.invoke('plugins:scaffold', input),
    uninstall: (id: string) => ipcRenderer.invoke('plugins:uninstall', id),
    openFolder: (id: string) => ipcRenderer.invoke('plugins:open-folder', id),
    getRegistry: (includeRemote = true) => ipcRenderer.invoke('plugins:get-registry', includeRemote),
    openExternal: (url: string) => ipcRenderer.invoke('plugins:open-external', url),
    openPluginPage: (pluginId: string) => ipcRenderer.send('open-plugin-page', pluginId),
    onPluginsChanged: (cb: (plugins: unknown[]) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, plugins: unknown[]) => cb(plugins);
      ipcRenderer.on('plugins:state-changed', listener);
      return () => ipcRenderer.removeListener('plugins:state-changed', listener);
    },
  });
} else if (window.location.protocol === 'lichessclient:' && window.location.hostname === 'plugin') {
  // Third-party plugin pages only receive a safe navigation return hook — never privileged plugin/auth IPC.
  contextBridge.exposeInMainWorld('lichessReviewDesktop', {
    backToLichess: () => ipcRenderer.send('back-to-lichess'),
  });
}

function extractGameId(href: string): string | null {
  try {
    const u = new URL(href);
    const segments = u.pathname.split('/').filter(Boolean);
    for (const seg of segments) {
      if (seg.startsWith('@')) return null;
      if (NON_GAME_SEGMENTS.has(seg.toLowerCase())) continue;
      if (/^[a-zA-Z0-9]{8,12}$/.test(seg)) {
        return seg.slice(0, 8);
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isLiveOngoingGame(): boolean {
  if (document.querySelector('.rclock.running')) return true;
  if (document.querySelector('.ricons .resign, .ricons .draw-yes, .ricons .abort')) return true;
  return false;
}

function isFinishedOrPastGameInDom(): boolean {
  if (isLiveOngoingGame()) return false;

  const resultWrap = document.querySelector('.result-wrap, .rcontrols .status');
  if (resultWrap && resultWrap.textContent && resultWrap.textContent.trim().length > 0) {
    return true;
  }
  if (document.querySelector('.follow-up, .rematch, .rclock.outoftime')) {
    return true;
  }
  if (document.querySelector('.analyse__tools, .analyse__underboard, .game__meta__infos')) {
    return true;
  }
  if (document.querySelector('a.fbt.analysis, a[href*="/analysis"]')) {
    return true;
  }
  return false;
}

let lastUrl = '';
let gameReviewEnabled = true;

function injectButtonIfReady(): void {
  if (window.location.hostname !== 'lichess.org') return;
  if (!document.body) return;

  if (!gameReviewEnabled) {
    document.getElementById(BUTTON_ID)?.remove();
    return;
  }

  if (window.location.href !== lastUrl) {
    lastUrl = window.location.href;
    document.getElementById(BUTTON_ID)?.remove();
  }

  const gameId = extractGameId(window.location.href);
  if (!gameId || !isFinishedOrPastGameInDom()) {
    document.getElementById(BUTTON_ID)?.remove();
    return;
  }

  if (document.getElementById(BUTTON_ID)) return;

  const btn = document.createElement('button');
  btn.id = BUTTON_ID;
  btn.type = 'button';

  const iconSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  iconSvg.setAttribute('width', '15');
  iconSvg.setAttribute('height', '15');
  iconSvg.setAttribute('viewBox', '0 0 24 24');
  iconSvg.setAttribute('fill', 'currentColor');
  iconSvg.setAttribute('aria-hidden', 'true');
  const starPoly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  starPoly.setAttribute(
    'points',
    '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2'
  );
  iconSvg.appendChild(starPoly);
  btn.appendChild(iconSvg);
  btn.appendChild(document.createTextNode('Game Review'));
  btn.title = 'Open built-in Game Review plugin for this finished game';

  btn.addEventListener('click', () => {
    ipcRenderer.send('open-review', gameId);
  });

  btn.style.cssText =
    'position:fixed;right:18px;bottom:18px;z-index:2147483647;padding:11px 18px;border:2px solid #c7f09b;border-radius:999px;background:#81b64c;color:#111;font-weight:900;cursor:pointer;font-size:14px;box-shadow:0 6px 20px rgba(0,0,0,0.45);display:inline-flex;align-items:center;gap:6px;font-family:system-ui,-apple-system,sans-serif;';

  document.body.appendChild(btn);
}

let timer: number | null = null;
function scheduleCheck(): void {
  if (timer !== null) return;
  timer = window.setTimeout(() => {
    timer = null;
    injectButtonIfReady();
  }, 250);
}

if (window.location.hostname === 'lichess.org') {
  ipcRenderer
    .invoke('plugins:is-enabled', GAME_REVIEW_PLUGIN_ID)
    .then((enabled) => {
      gameReviewEnabled = Boolean(enabled);
      injectButtonIfReady();
    })
    .catch(() => {
      gameReviewEnabled = true;
    });

  ipcRenderer.on(
    'plugins:state-changed',
    (_event, plugins: Array<{ manifest?: { id?: string }; enabled?: boolean }>) => {
      if (Array.isArray(plugins)) {
        const gr = plugins.find((p) => p?.manifest?.id === GAME_REVIEW_PLUGIN_ID);
        if (gr && typeof gr.enabled === 'boolean') {
          gameReviewEnabled = gr.enabled;
          injectButtonIfReady();
        }
      }
    }
  );

  window.addEventListener('DOMContentLoaded', () => {
    const observer = new MutationObserver(() => scheduleCheck());
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('popstate', () => injectButtonIfReady());
    injectButtonIfReady();
  });
}
