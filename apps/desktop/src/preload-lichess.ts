import { contextBridge, ipcRenderer } from 'electron';
import { initVoiceOverlay } from './voiceOverlay';
import { initSpotifyWidget } from './spotifyWidget';
import { initLichessBgReporter } from './lichessBgReporter';

initLichessBgReporter();

/**
 * Outpost.net / .data / .messages / ... for plugin scripts (lichess.org, Game Review) and plugin
 * pages. The main process checks every call (pluginHostService.ts); this is only the transport.
 */
function exposePluginHost(): void {
  const listeners = new Set<(event: unknown) => void>();
  ipcRenderer.on('plugin-host:event', (_e, event: unknown) => {
    for (const fn of Array.from(listeners)) {
      try {
        fn(event);
      } catch {
        /* a plugin's listener threw */
      }
    }
  });
  contextBridge.exposeInMainWorld('__outpostPluginHost', {
    platform: 'desktop',
    capabilities: ['net', 'socket', 'data', 'messages', 'notify', 'assets', 'background'],
    call: (pluginId: string, method: string, args: unknown) =>
      ipcRenderer.invoke('plugin-host:call', String(pluginId), String(method), args).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(msg.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
      }),
    subscribe: (fn: (event: unknown) => void) => {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    assetBase: (pluginId: string) => `lichessclient://plugin/${encodeURIComponent(String(pluginId))}/`,
  });
}

if (
  window.location.origin === 'https://lichess.org' ||
  (window.location.origin === 'lichessclient://app' && window.location.pathname === '/review.html') ||
  (window.location.protocol === 'lichessclient:' && window.location.hostname === 'plugin')
) {
  exposePluginHost();
}

if (window.location.origin === 'https://lichess.org') {
  // Other players' Outpost avatars and badges: looked up by the app (the page may not call the service).
  contextBridge.exposeInMainWorld('__outpostAvatarBatch', (users: unknown) =>
    ipcRenderer.invoke('avatars:batch', Array.isArray(users) ? users.slice(0, 50).map(String) : [])
  );
}

const BUTTON_ID = 'lichessreview-desktop-btn';
const DASHER_CLIENT_BTN_ID = 'lichessclient-dasher-btn';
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
    openPlugins: (tab?: 'installed' | 'directory' | 'submit' | 'themes' | 'settings') =>
      ipcRenderer.send('open-plugins', tab),
    openPluginPage: (pluginId: string) => ipcRenderer.send('open-plugin-page', pluginId),
  });

  // Privileged plugin/auth/theme management bridges are ONLY exposed on plugins.html,
  // never on review.html (where third-party review-hook plugin scripts execute).
  if (window.location.pathname.endsWith('/plugins.html')) {
    contextBridge.exposeInMainWorld('lichessClientThemes', {
      syncActiveTheme: (payload: {
        themeId: string;
        mode: 'dark' | 'light';
        lichessCss: string;
        clientGuiCss: string;
      }) => ipcRenderer.invoke('themes:sync-active', payload),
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
      setLccAvatar: (dataUrl: string) => ipcRenderer.invoke('lcc:set-avatar', dataUrl),
      removeLccAvatar: () => ipcRenderer.invoke('lcc:remove-avatar'),
      getAvatarSettings: () => ipcRenderer.invoke('lcc:get-avatar-settings'),
      setAvatarSettings: (settings: { enabled?: boolean; showBadges?: boolean; serviceUrl?: string }) =>
        ipcRenderer.invoke('lcc:set-avatar-settings', settings),
      installFromRegistry: (entry: unknown) => ipcRenderer.invoke('plugins:install-registry', entry),
      scaffoldPlugin: (input: unknown) => ipcRenderer.invoke('plugins:scaffold', input),
      uninstall: (id: string) => ipcRenderer.invoke('plugins:uninstall', id),
      openFolder: (id: string) => ipcRenderer.invoke('plugins:open-folder', id),
      getRegistry: (includeRemote = true) => ipcRenderer.invoke('plugins:get-registry', includeRemote),
      openExternal: (url: string) => ipcRenderer.invoke('plugins:open-external', url),
      openPluginPage: (pluginId: string) => ipcRenderer.send('open-plugin-page', pluginId),
      inspectBackground: (pluginId: string) => ipcRenderer.invoke('plugins:inspect-background', pluginId),
      onPluginsChanged: (cb: (plugins: unknown[]) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, plugins: unknown[]) => cb(plugins);
        ipcRenderer.on('plugins:state-changed', listener);
        return () => ipcRenderer.removeListener('plugins:state-changed', listener);
      },
    });

    contextBridge.exposeInMainWorld('outpostCommunity', {
      getMyLikes: () => ipcRenderer.invoke('community:my-likes'),
      setLike: (id: string, liked: boolean) => ipcRenderer.invoke('community:set-like', id, liked),
    });

    contextBridge.exposeInMainWorld('outpostSpotify', {
      get: () => ipcRenderer.invoke('spotify:get'),
      setClientId: (id: string) => ipcRenderer.invoke('spotify:set-client-id', id),
      setCompactDuringGames: (on: boolean) => ipcRenderer.invoke('spotify:set-compact', on),
      connect: () => ipcRenderer.invoke('spotify:connect'),
      disconnect: () => ipcRenderer.invoke('spotify:disconnect'),
    });

    contextBridge.exposeInMainWorld('outpostVoice', {
      getSettings: () => ipcRenderer.invoke('voice:get-settings'),
      setMode: (mode: 'off' | 'following' | 'everyone') => ipcRenderer.invoke('voice:set-mode', mode),
      check: () => ipcRenderer.invoke('voice:check'),
      unblock: (id: string) => ipcRenderer.invoke('voice:unblock', id),
    });

    contextBridge.exposeInMainWorld('lichessClientStaff', {
      getProfile: () => ipcRenderer.invoke('staff:me'),
      toggleTag: (tag: 'MOD' | 'HELPER', visible: boolean) => ipcRenderer.invoke('staff:toggle-tag', tag, visible),
      submitReport: (payload: { category: string; target: string; reason: string; queue?: 'user' | 'helper' }) =>
        ipcRenderer.invoke('reports:submit', payload),
      listReports: (queue = 'all', status = 'all') => ipcRenderer.invoke('reports:list', queue, status),
      updateReport: (id: string, status: string, resolutionNote?: string) =>
        ipcRenderer.invoke('reports:update', id, status, resolutionNote),
      lookupUser: (username: string) => ipcRenderer.invoke('staff:lookup-user', username),
      setUserAvatar: (username: string, dataUrl: string) =>
        ipcRenderer.invoke('staff:set-avatar', username, dataUrl),
      removeUserAvatar: (username: string) => ipcRenderer.invoke('staff:remove-avatar', username),
      banUser: (username: string, reason: string) => ipcRenderer.invoke('staff:ban-user', username, reason),
      unbanUser: (username: string) => ipcRenderer.invoke('staff:unban-user', username),
      setUserBadges: (username: string, badges: string[]) =>
        ipcRenderer.invoke('staff:set-badges', username, badges),
      listRevokedPlugins: () => ipcRenderer.invoke('staff:list-revoked-plugins'),
      revokePlugin: (id: string, reason: string) => ipcRenderer.invoke('staff:revoke-plugin', id, reason),
      unrevokePlugin: (id: string) => ipcRenderer.invoke('staff:unrevoke-plugin', id),
      listRoles: () => ipcRenderer.invoke('staff:list-roles'),
      setRole: (username: string, role: 'moderator' | 'helper' | 'user') =>
        ipcRenderer.invoke('staff:set-role', username, role),
      getAuditLog: () => ipcRenderer.invoke('staff:audit'),
    });
  }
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
    if (segments.length === 0) return null;
    const first = segments[0];
    if (first.startsWith('@')) return null;
    // Allow /game/export/<id>
    if (first.toLowerCase() === 'game' && segments[1]?.toLowerCase() === 'export' && segments[2]) {
      return /^[a-zA-Z0-9]{8,12}$/.test(segments[2]) ? segments[2].slice(0, 8) : null;
    }
    // Reject non-game routes like /study/<id>, /tournament/<id>, /broadcast/..., etc.
    if (NON_GAME_SEGMENTS.has(first.toLowerCase())) return null;
    if (/^[a-zA-Z0-9]{8,12}$/.test(first)) {
      return first.slice(0, 8);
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
  if (document.querySelector('.follow-up a[href*="/analysis"], .round__underboard a[href*="/analysis"], a.fbt.analysis')) {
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

  const followUp = document.querySelector<HTMLElement>('.follow-up');
  const existing = document.getElementById(BUTTON_ID);
  if (existing) {
    // If Lichess just rendered .follow-up while our fallback button was mounted, move it inline into .follow-up
    if (followUp && existing.parentElement !== followUp) {
      existing.remove();
    } else {
      return;
    }
  }

  const btn = document.createElement('button');
  btn.id = BUTTON_ID;
  btn.type = 'button';
  btn.title = 'Open built-in Game Review plugin for this finished game';
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    ipcRenderer.send('open-review', gameId);
  });

  if (followUp) {
    btn.className = 'fbt';
    btn.textContent = 'Game Review';
    followUp.appendChild(btn);
  } else {
    btn.className = 'button';
    btn.textContent = 'Game Review';
    btn.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:8px 14px;' +
      'border:1px solid var(--c-border, #404040);border-radius:3px;' +
      'background:var(--c-bg-popup, #2a2825);color:var(--c-font-clear, #cccccc);' +
      'font-weight:600;cursor:pointer;font-size:12.5px;letter-spacing:0.03em;' +
      'text-transform:uppercase;box-shadow:0 14px 28px rgba(0,0,0,.25),0 10px 10px rgba(0,0,0,.22);' +
      'font-family:"Noto Sans",system-ui,-apple-system,sans-serif;transition:background 120ms,color 120ms;';
    btn.addEventListener('mouseenter', () => {
      btn.style.background = 'var(--c-primary, #3692e7)';
      btn.style.color = '#fff';
      btn.style.borderColor = 'var(--c-primary, #3692e7)';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.background = 'var(--c-bg-popup, #2a2825)';
      btn.style.color = 'var(--c-font-clear, #cccccc)';
      btn.style.borderColor = 'var(--c-border, #404040)';
    });
    document.body.appendChild(btn);
  }
}

function injectDasherClientButton(): void {
  if (window.location.hostname !== 'lichess.org') return;
  const linksContainer = document.querySelector('#dasher_app .links');
  if (!linksContainer) return;

  const prefsLink =
    linksContainer.querySelector<HTMLAnchorElement>('a[href="/account/profile"]') ??
    linksContainer.querySelector<HTMLAnchorElement>('a[href^="/account/preferences"]');
  if (!prefsLink) return;

  const existing = document.getElementById(DASHER_CLIENT_BTN_ID);
  if (existing) {
    if (existing.previousElementSibling !== prefsLink) {
      prefsLink.insertAdjacentElement('afterend', existing);
    }
    return;
  }

  const btn = document.createElement('button');
  btn.id = DASHER_CLIENT_BTN_ID;
  btn.type = 'button';
  btn.className = 'text';
  btn.setAttribute('data-icon', '\ue05b');
  btn.textContent = 'Outpost';
  btn.title = 'Open Outpost (Plugin Manager & Settings)';
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    ipcRenderer.send('open-plugins', 'installed');
  });

  prefsLink.insertAdjacentElement('afterend', btn);
}

let timer: number | null = null;
function scheduleCheck(): void {
  if (timer !== null) return;
  timer = window.setTimeout(() => {
    timer = null;
    injectButtonIfReady();
    injectDasherClientButton();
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

  initVoiceOverlay();
  initSpotifyWidget();

  window.addEventListener('DOMContentLoaded', () => {
    const observer = new MutationObserver(() => scheduleCheck());
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('popstate', () => {
      injectButtonIfReady();
      injectDasherClientButton();
    });
    injectButtonIfReady();
    injectDasherClientButton();
  });
}
