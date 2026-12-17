import { buildPluginHostApiRuntimeSource } from '../pluginHost.js';

/**
 * Easy Plugin API runtime (part 1 of 6): IIFE start, shared state, cleanup registry, game-page detection and the fair-play gate
 * (`window.__lichessClientRunWhenSafe`), plus page-kind detection.
 * Concatenated in order by buildEasyPluginApiRuntimeScript() in ../easyPluginApi.ts.
 */
export function buildEasyRuntimePageGateSource(hideMapJson: string): string {
  return `(() => {
  if (window.__lichessClientEasyApiReady) return;
  window.__lichessClientEasyApiReady = true;

  const HIDE_MAP = ${hideMapJson};
  ${buildPluginHostApiRuntimeSource()}
  const NON_GAME_SEGMENTS = new Set([
    'game','export','analysis','white','black','login','signup','inbox',
    'learn','practice','study','training','tv','watch','tournament','swiss',
    'simul','broadcast','player','team','forum','blog','editor','paste',
    'account','preferences','api'
  ]);

  const cleanupsByPlugin = new Map();

  function registerCleanup(pluginId, fn) {
    if (!cleanupsByPlugin.has(pluginId)) cleanupsByPlugin.set(pluginId, []);
    cleanupsByPlugin.get(pluginId).push(fn);
  }

  function extractGameId(href) {
    try {
      const u = new URL(href);
      const segs = u.pathname.split('/').filter(Boolean);
      for (const s of segs) {
        if (s.startsWith('@')) return null;
        if (NON_GAME_SEGMENTS.has(s.toLowerCase())) continue;
        if (/^[a-zA-Z0-9]{8,12}$/.test(s)) return s.slice(0, 8);
      }
    } catch {}
    return null;
  }

  function isLiveOngoingGame() {
    return Boolean(
      document.querySelector('.rclock.running') ||
      document.querySelector('.ricons .resign, .ricons .draw-yes, .ricons .abort')
    );
  }

  function isFinishedOrPastGame() {
    if (isLiveOngoingGame()) return false;
    const rw = document.querySelector('.result-wrap, .rcontrols .status');
    if (rw && rw.textContent && rw.textContent.trim().length > 0) return true;
    if (document.querySelector('.follow-up, .rematch, .rclock.outoftime')) return true;
    if (document.querySelector('.analyse__tools, .analyse__underboard, .game__meta__infos')) return true;
    if (document.querySelector('a.fbt.analysis, a[href*="/analysis"]')) return true;
    return false;
  }

  // ---- Fair-play gate -------------------------------------------------------------------
  // Plugin scripts only start once the page is known to be safe: not a live game and not a
  // competitive puzzle mode. Unknown game-page states count as "not safe yet" (wait and re-check).
  function isCompetitivePuzzlePage() {
    const p = window.location.pathname;
    return ['/storm', '/racer', '/streak', '/training'].some((prefix) => p === prefix || p.startsWith(prefix + '/'));
  }

  function gameIsOverInDom() {
    if (document.querySelector('.rclock.running, .ricons .resign, .ricons .abort, .ricons .draw-yes')) return false;
    if (document.querySelector('main.round')) {
      return Boolean(document.querySelector('main.round .result-wrap, main.round .follow-up, main.round .rematch'));
    }
    if (document.querySelector('main.analyse')) return true;
    return false;
  }

  function pageIsSafeForPlugins() {
    if (isCompetitivePuzzlePage()) return false;
    if (!extractGameId(window.location.href)) return true;
    return gameIsOverInDom();
  }

  window.__lichessClientPageIsSafeForPlugins = pageIsSafeForPlugins;

  window.__lichessClientRunWhenSafe = function(pluginId, allowLive, run) {
    if (allowLive && !isCompetitivePuzzlePage()) {
      try { run(); } catch (err) { console.error('[Outpost Plugin]', pluginId, err); }
      return;
    }
    let started = false;
    const tryStart = () => {
      if (started || !pageIsSafeForPlugins()) return started;
      started = true;
      try { run(); } catch (err) { console.error('[Outpost Plugin]', pluginId, err); }
      return true;
    };
    if (tryStart()) return;
    console.info('[Outpost] Plugin "' + pluginId + '" will start after the live game ends (fair-play protection).');
    const obs = new MutationObserver(() => { if (tryStart()) obs.disconnect(); });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    registerCleanup(pluginId, () => obs.disconnect());
  };

  function detectPageKind() {
    const p = window.location.pathname;
    if (p === '/' || p === '') return 'home';
    if (p.startsWith('/training')) return 'puzzle';
    if (p.startsWith('/analysis') || p.includes('/analysis')) return 'analysis';
    if (p.startsWith('/@')) return 'profile';
    if (extractGameId(window.location.href)) return 'game';
    return 'other';
  }

`;
}
