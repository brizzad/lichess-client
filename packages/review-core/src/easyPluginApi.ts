export interface EasyScriptRecipe {
  id: string;
  title: string;
  category: 'analysis' | 'theme' | 'utility' | 'training';
  description: string;
  code: string;
}

export const EASY_HIDE_TARGETS: Record<string, string> = {
  chat: '.mchat, .chat__members, .mchat__say',
  blog: '.lobby__blog, .blog-card',
  spotlights: '.lobby__spotlights, .lobby__streams',
  'lobby-feed': '.lobby__feed, .lobby__timeline',
  ratings: '.user-link .rating, rating, .ruser-top rating, .ruser-bottom rating',
  footer: '.site-footer, #footer',
  'top-banner': '.site-banner, .announcement',
  tournaments: '.lobby__tournaments-simuls',
};

export const EASY_SCRIPT_RECIPES: EasyScriptRecipe[] = [
  {
    id: 'distraction-free',
    title: 'Distraction-Free Focus',
    category: 'theme',
    description: 'Hides chat, blog cards, and spotlights while darkening the background for deep focus.',
    code: `// Distraction-Free Focus (Easy Scripting API)
LC.setBackground('#121316');
LC.hide('chat');
LC.hide('blog');
LC.hide('spotlights');
LC.toast('Focus Mode active — good luck!', { duration: 2500 });
`,
  },
  {
    id: 'postgame-reminder',
    title: 'Post-Game Review Reminder & Chime',
    category: 'training',
    description: 'Plays a gentle chime and reminds you to check your biggest turning point after every game.',
    code: `// Post-Game Review Reminder (Fair-Play Safe: only runs after games finish)
LC.onGameFinished((game) => {
  LC.playTone('chime');
  LC.toast('Game finished! Ask yourself: what was the key turning point?', { duration: 5000 });
});
`,
  },
  {
    id: 'checklist-banner',
    title: 'Pre-Move Mental Checklist Banner',
    category: 'training',
    description: 'Pins a dismissible reminder bar at the top of Lichess with a quick keyboard shortcut.',
    code: `// Mental Checklist Banner
LC.showBanner('Checklist: Checks · Captures · Threats · King Safety', {
  position: 'bottom',
  color: '#2c3d22',
});

LC.onShortcut('Alt+C', () => {
  LC.toast('Remember: scan all Checks, Captures, and Threats!');
});
`,
  },
  {
    id: 'quick-note-button',
    title: 'Quick Post-Game Takeaway Button',
    category: 'utility',
    description: 'Adds a button after finished games to jot down a 1-sentence lesson saved locally.',
    code: `// Quick Post-Game Takeaway Button
LC.addPostGameButton('Save Takeaway', async (game) => {
  const prev = LC.load('lastNote', '');
  const note = await LC.prompt('Game Takeaway', 'What did you learn from game ' + game.id + '?', prev);
  if (note) {
    LC.save('lastNote', note);
    LC.toast('Saved takeaway: ' + note, { duration: 4000 });
  }
});
`,
  },
  {
    id: 'low-time-alert',
    title: 'Low-Time Audio & Border Alert',
    category: 'utility',
    description: 'Plays an alert tone and flashes a subtle red board glow when your clock drops under 15 seconds in a live game.',
    code: `// Low-Time QoL Alert (runs live in-game!)
LC.onLowTime(15, ({ secondsLeft }) => {
  LC.playTone('alert');
  LC.setBoardStyle({ border: '3px solid #ca3431', shadow: '0 0 22px rgba(202,52,49,0.55)' });
  LC.toast('Low time: ' + secondsLeft + 's left!', { color: '#ca3431', duration: 2500 });
});
`,
  },
  {
    id: 'auto-zen-live',
    title: 'Auto-Zen During Live Games',
    category: 'theme',
    description: 'Automatically hides chat & ratings when a live game starts, and adds an in-game button to toggle.',
    code: `// Auto-Zen During Live Games
LC.onGameStart((game) => {
  LC.zenMode({ hideChat: true, hideRatings: true, dimSidebar: true });
  LC.toast('Live game started — Zen Mode active!', { duration: 2000 });
});
`,
  },
  {
    id: 'custom-review-coach',
    title: 'Customize Built-in Game Review Coach',
    category: 'analysis',
    description: 'Modifies the built-in Game Review Coach notes, adds custom board arrows, and displays a custom checklist card.',
    code: `// Customize Built-in Game Review (works on Linux, Windows & Android!)
LC.modifyReview({
  modifyCoachNote: (ctx) => {
    if (ctx.classification === 'blunder') {
      return {
        explanation: ctx.explanation + ' (Personal reminder: always check forcing checks & captures first!)',
      };
    }
  },
  addPanelSection: (ctx) => ({
    title: 'My Review Checklist',
    lines: [
      'Move: ' + ctx.moveNumber + (ctx.color === 'w' ? '.' : '...') + ' ' + ctx.san,
      'Best was: ' + ctx.bestMoveSan + ' (' + ctx.evalText + ')',
    ],
  }),
});
`,
  },
];

/**
 * Generates the self-contained browser runtime script that exposes
 * `window.__lichessClientCreateEasyApi(pluginId)` and
 * `window.__lichessClientCleanupEasyApi(pluginId)` on lichess.org pages.
 *
 * Completely optional — standard plugins do not need to call it,
 * and Fair-Play guardrails are built into `onGameFinished` and `addPostGameButton`.
 */
export function buildEasyPluginApiRuntimeScript(): string {
  const hideMapJson = JSON.stringify(EASY_HIDE_TARGETS);

  return `(() => {
  if (window.__lichessClientEasyApiReady) return;
  window.__lichessClientEasyApiReady = true;

  const HIDE_MAP = ${hideMapJson};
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
      try { run(); } catch (err) { console.error('[Lichess Client Plugin]', pluginId, err); }
      return;
    }
    let started = false;
    const tryStart = () => {
      if (started || !pageIsSafeForPlugins()) return started;
      started = true;
      try { run(); } catch (err) { console.error('[Lichess Client Plugin]', pluginId, err); }
      return true;
    };
    if (tryStart()) return;
    console.info('[Lichess Client] Plugin "' + pluginId + '" will start after the live game ends (fair-play protection).');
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

  function playTone(kind) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes =
        kind === 'bell' ? [523.25, 659.25] :
        kind === 'alert' ? [440, 349.23] :
        kind === 'soft' ? [392] :
        [523.25, 659.25, 783.99]; // chime default

      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, now + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.09 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.32);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.35);
      });
    } catch {}
  }

  function getToastContainer() {
    let el = document.getElementById('lc-easy-toast-stack');
    if (!el) {
      el = document.createElement('div');
      el.id = 'lc-easy-toast-stack';
      el.style.cssText =
        'position:fixed;right:18px;top:64px;z-index:2147483646;display:flex;flex-direction:column;gap:8px;max-width:340px;pointer-events:none;font-family:system-ui,-apple-system,sans-serif;';
      document.body?.appendChild(el);
    }
    return el;
  }

  function showToast(message, opts) {
    const duration = (opts && typeof opts.duration === 'number') ? opts.duration : 3500;
    const color = (opts && typeof opts.color === 'string') ? opts.color : '#81b64c';
    const stack = getToastContainer();
    const toast = document.createElement('div');
    toast.style.cssText =
      'pointer-events:auto;background:#262421;color:#ececec;border:1px solid ' + color +
      ';border-left:4px solid ' + color +
      ';border-radius:8px;padding:10px 14px;font-size:13px;line-height:1.4;box-shadow:0 8px 24px rgba(0,0,0,0.45);';
    toast.textContent = String(message);
    stack.appendChild(toast);
    const tid = setTimeout(() => toast.remove(), Math.max(800, duration));
    toast.addEventListener('click', () => { clearTimeout(tid); toast.remove(); });
    return () => { clearTimeout(tid); toast.remove(); };
  }

  function showPromptModal(title, message, defaultValue) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;';
      const box = document.createElement('div');
      box.style.cssText =
        'width:min(440px,92vw);background:#262421;border:1px solid #3a3733;border-radius:10px;padding:18px;color:#ececec;box-shadow:0 16px 40px rgba(0,0,0,0.6);';
      const h = document.createElement('h3');
      h.style.cssText = 'margin:0 0 8px 0;font-size:16px;';
      h.textContent = String(title || 'Input');
      const p = document.createElement('p');
      p.style.cssText = 'margin:0 0 12px 0;font-size:13px;color:#bababa;';
      p.textContent = String(message || '');
      const input = document.createElement('input');
      input.type = 'text';
      input.value = defaultValue ? String(defaultValue) : '';
      input.style.cssText =
        'width:100%;box-sizing:border-box;padding:9px 10px;border-radius:6px;border:1px solid #3a3733;background:#161512;color:#ececec;font-size:14px;margin-bottom:14px;';
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.style.cssText =
        'padding:7px 14px;border-radius:6px;border:1px solid #3a3733;background:#302e2b;color:#ececec;cursor:pointer;font-weight:600;';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.textContent = 'Save';
      okBtn.style.cssText =
        'padding:7px 14px;border-radius:6px;border:1px solid #81b64c;background:#629924;color:#fff;cursor:pointer;font-weight:700;';

      const done = (val) => { overlay.remove(); resolve(val); };
      cancelBtn.onclick = () => done(null);
      okBtn.onclick = () => done(input.value);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') done(input.value);
        if (e.key === 'Escape') done(null);
      });
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      box.appendChild(h);
      box.appendChild(p);
      box.appendChild(input);
      box.appendChild(actions);
      overlay.appendChild(box);
      document.body?.appendChild(overlay);
      input.focus();
    });
  }

  window.__lichessClientCleanupEasyApi = function(pluginId) {
    const fns = cleanupsByPlugin.get(pluginId);
    if (fns) {
      for (const fn of fns) {
        try { fn(); } catch {}
      }
      cleanupsByPlugin.delete(pluginId);
    }
    if (window.__lichessClientPluginsLoaded) {
      delete window.__lichessClientPluginsLoaded[pluginId];
    }
  };

  window.__lichessClientCreateEasyApi = function(pluginId, permissions) {
    const storagePrefix = 'lc_easy_plugin:' + pluginId + ':';
    const grantedPermissions = new Set(Array.isArray(permissions) ? permissions : []);

    // Hooks are only available when the plugin's manifest declared the matching permission.
    function requirePermission(permission, fnName) {
      if (grantedPermissions.has(permission)) return true;
      console.warn('[Lichess Client Plugin] "' + pluginId + '" called ' + fnName + '() without the "' + permission + '" permission in manifest.json; ignoring.');
      return false;
    }
    const noopRemove = () => {};

    function addCSS(cssText) {
      const style = document.createElement('style');
      style.dataset.lcEasyPlugin = pluginId;
      style.textContent = String(cssText || '');
      (document.head || document.documentElement).appendChild(style);
      const remove = () => style.remove();
      registerCleanup(pluginId, remove);
      return remove;
    }

    function setBackground(color) {
      return addCSS('html, body { background-color: ' + String(color) + ' !important; }');
    }

    function setAccentColor(color) {
      const c = String(color);
      return addCSS(
        'a:hover, .site-title span, .button-green { accent-color: ' + c + '; } ' +
        '.button:not(.button-red), button.submit { border-color: ' + c + ' !important; }'
      );
    }

    function hide(target) {
      const key = String(target || '').trim().toLowerCase();
      const selector = HIDE_MAP[key] || String(target || '').trim();
      if (!selector) return () => {};
      return addCSS(selector + ' { display: none !important; }');
    }

    function zenMode(opts) {
      const o = opts || {};
      const removers = [];
      if (o.hideChat !== false) removers.push(hide('chat'));
      if (o.hideBlog !== false) removers.push(hide('blog'));
      if (o.hideSpotlights !== false) removers.push(hide('spotlights'));
      if (o.hideRatings === true) removers.push(hide('ratings'));
      if (o.dimSidebar !== false) {
        removers.push(addCSS('.round__side, .lobby__side { opacity: 0.72; transition: opacity 0.2s; } .round__side:hover, .lobby__side:hover { opacity: 1; }'));
      }
      return () => removers.forEach((r) => r());
    }

    function showBanner(text, opts) {
      const o = opts || {};
      const pos = o.position === 'top' ? 'top:12px;' : 'bottom:18px;';
      const bg = o.color || '#262421';
      const bar = document.createElement('div');
      bar.dataset.lcEasyPlugin = pluginId;
      bar.style.cssText =
        'position:fixed;left:50%;transform:translateX(-50%);' + pos +
        'z-index:2147483645;background:' + bg +
        ';color:#ececec;border:1px solid #4a4640;border-radius:999px;padding:8px 16px;' +
        'display:inline-flex;align-items:center;gap:10px;font-size:13px;font-weight:600;' +
        'box-shadow:0 6px 20px rgba(0,0,0,0.45);font-family:system-ui,-apple-system,sans-serif;';
      const span = document.createElement('span');
      span.textContent = String(text);
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = '×';
      close.style.cssText =
        'background:none;border:none;color:#bababa;cursor:pointer;font-size:16px;line-height:1;padding:0 2px;';
      close.onclick = () => bar.remove();
      bar.appendChild(span);
      bar.appendChild(close);
      document.body?.appendChild(bar);
      const remove = () => bar.remove();
      registerCleanup(pluginId, remove);
      return remove;
    }

    function addButton(label, onClick, opts) {
      const o = opts || {};
      const pos =
        o.position === 'bottom-right' ? 'right:18px;bottom:70px;' :
        o.position === 'top-left' ? 'left:18px;top:64px;' :
        o.position === 'top-right' ? 'right:18px;top:64px;' :
        'left:18px;bottom:18px;';
      const bg = o.color || '#302e2b';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.lcEasyPlugin = pluginId;
      btn.textContent = String(label);
      btn.style.cssText =
        'position:fixed;' + pos +
        'z-index:2147483646;padding:9px 15px;border-radius:999px;border:1px solid #57524c;' +
        'background:' + bg + ';color:#ececec;font-weight:700;font-size:13px;cursor:pointer;' +
        'box-shadow:0 6px 18px rgba(0,0,0,0.4);font-family:system-ui,-apple-system,sans-serif;';
      btn.addEventListener('click', () => {
        try { onClick(); } catch (e) { console.error('[EasyPlugin]', pluginId, e); }
      });
      document.body?.appendChild(btn);
      const remove = () => btn.remove();
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onShortcut(combo, handler) {
      const parts = String(combo || '').toLowerCase().split('+').map((s) => s.trim());
      const wantCtrl = parts.includes('ctrl') || parts.includes('cmd');
      const wantAlt = parts.includes('alt');
      const wantShift = parts.includes('shift');
      const key = parts[parts.length - 1];
      const listener = (e) => {
        if (Boolean(e.ctrlKey || e.metaKey) !== wantCtrl) return;
        if (Boolean(e.altKey) !== wantAlt) return;
        if (Boolean(e.shiftKey) !== wantShift) return;
        if (e.key.toLowerCase() !== key) return;
        e.preventDefault();
        try { handler(e); } catch (err) { console.error('[EasyPlugin]', pluginId, err); }
      };
      window.addEventListener('keydown', listener);
      const remove = () => window.removeEventListener('keydown', listener);
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onPage(kind, handler) {
      const target = String(kind || 'any').toLowerCase();
      const run = () => {
        const current = detectPageKind();
        if (target === 'any' || target === current) {
          try {
            handler({ page: current, url: window.location.href, gameId: extractGameId(window.location.href) });
          } catch (err) {
            console.error('[EasyPlugin]', pluginId, err);
          }
        }
      };
      run();
      window.addEventListener('popstate', run);
      const remove = () => window.removeEventListener('popstate', run);
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onGameFinished(handler) {
      if (!requirePermission('game-finished-hook', 'onGameFinished')) return noopRemove;
      let lastNotifiedId = null;
      const check = () => {
        const id = extractGameId(window.location.href);
        if (!id || !isFinishedOrPastGame()) return;
        if (lastNotifiedId === id) return;
        lastNotifiedId = id;
        const isJustFinished = Boolean(document.querySelector('.result-wrap, .follow-up'));
        try {
          handler({ id, url: window.location.href, isJustFinished });
        } catch (err) {
          console.error('[EasyPlugin]', pluginId, err);
        }
      };
      const obs = new MutationObserver(() => check());
      obs.observe(document.documentElement, { childList: true, subtree: true });
      window.addEventListener('popstate', check);
      check();
      const remove = () => { obs.disconnect(); window.removeEventListener('popstate', check); };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function addPostGameButton(label, onClick, opts) {
      if (!requirePermission('game-finished-hook', 'addPostGameButton')) return noopRemove;
      let removeBtn = null;
      let currentId = null;
      const sync = () => {
        const id = extractGameId(window.location.href);
        if (!id || !isFinishedOrPastGame()) {
          if (removeBtn) { removeBtn(); removeBtn = null; currentId = null; }
          return;
        }
        if (currentId === id && removeBtn) return;
        if (removeBtn) removeBtn();
        currentId = id;
        removeBtn = addButton(label, () => onClick({ id, url: window.location.href }), {
          position: 'bottom-left',
          color: '#302e2b',
          ...(opts || {}),
        });
      };
      const obs = new MutationObserver(() => sync());
      obs.observe(document.documentElement, { childList: true, subtree: true });
      window.addEventListener('popstate', sync);
      sync();
      const remove = () => {
        obs.disconnect();
        window.removeEventListener('popstate', sync);
        if (removeBtn) removeBtn();
      };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function save(key, value) {
      try {
        window.localStorage.setItem(storagePrefix + String(key), JSON.stringify(value));
      } catch {}
    }

    function load(key, fallback) {
      try {
        const raw = window.localStorage.getItem(storagePrefix + String(key));
        return raw === null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    }

    function parseClockSeconds(el) {
      if (!el || !el.textContent) return null;
      const txt = el.textContent.trim();
      const parts = txt.split(':').map((p) => parseFloat(p));
      if (parts.some((n) => Number.isNaN(n))) return null;
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      return null;
    }

    function getGameInfo() {
      const id = extractGameId(window.location.href);
      const isLive = isLiveOngoingGame();
      const isFinished = isFinishedOrPastGame();
      const moves = document.querySelectorAll('l4x kwdb, .tview2 move, rm6 l4x kwdb');
      const bottomClock = document.querySelector('.rclock-bottom .time');
      return {
        id,
        url: window.location.href,
        isLive,
        isFinished,
        moveCount: moves.length,
        myClockSec: parseClockSeconds(bottomClock),
      };
    }

    function setBoardStyle(opts) {
      const o = opts || {};
      const rules = [];
      if (o.border) rules.push('border: ' + String(o.border) + ' !important;');
      if (o.radius) rules.push('border-radius: ' + String(o.radius) + ' !important;');
      if (o.shadow) rules.push('box-shadow: ' + String(o.shadow) + ' !important;');
      if (!rules.length) return () => {};
      return addCSS('cg-board, .cg-wrap { ' + rules.join(' ') + ' }');
    }

    function onGameStart(handler) {
      if (!requirePermission('live-game-qol', 'onGameStart')) return noopRemove;
      let lastStartedId = null;
      const check = () => {
        const id = extractGameId(window.location.href);
        if (!id || !isLiveOngoingGame()) return;
        if (lastStartedId === id) return;
        lastStartedId = id;
        try {
          handler({ id, url: window.location.href });
        } catch (err) {
          console.error('[EasyPlugin]', pluginId, err);
        }
      };
      const obs = new MutationObserver(() => check());
      obs.observe(document.documentElement, { childList: true, subtree: true });
      window.addEventListener('popstate', check);
      check();
      const remove = () => { obs.disconnect(); window.removeEventListener('popstate', check); };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onMove(handler) {
      if (!requirePermission('live-game-qol', 'onMove')) return noopRemove;
      let lastCount = -1;
      const check = () => {
        const nodes = document.querySelectorAll('l4x kwdb, .tview2 move');
        if (nodes.length === 0 || nodes.length === lastCount) return;
        const prev = lastCount;
        lastCount = nodes.length;
        if (prev === -1) return; // skip initial load burst
        const lastEl = nodes[nodes.length - 1];
        try {
          handler({
            moveCount: nodes.length,
            lastSan: lastEl ? (lastEl.textContent || '').trim() : '',
            isLive: isLiveOngoingGame(),
            gameId: extractGameId(window.location.href),
          });
        } catch (err) {
          console.error('[EasyPlugin]', pluginId, err);
        }
      };
      const obs = new MutationObserver(() => check());
      obs.observe(document.documentElement, { childList: true, subtree: true });
      check();
      const remove = () => obs.disconnect();
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onLowTime(thresholdSeconds, handler) {
      if (!requirePermission('live-game-qol', 'onLowTime')) return noopRemove;
      const limit = Number(thresholdSeconds) > 0 ? Number(thresholdSeconds) : 15;
      let firedForGameId = null;
      const tid = window.setInterval(() => {
        const info = getGameInfo();
        if (!info.id || !info.isLive || info.myClockSec === null) return;
        if (info.myClockSec <= limit && firedForGameId !== info.id) {
          firedForGameId = info.id;
          try {
            handler({ id: info.id, secondsLeft: Math.ceil(info.myClockSec) });
          } catch (err) {
            console.error('[EasyPlugin]', pluginId, err);
          }
        }
      }, 500);
      const remove = () => window.clearInterval(tid);
      registerCleanup(pluginId, remove);
      return remove;
    }

    function addGameButton(label, onClick, opts) {
      let removeBtn = null;
      let currentId = null;
      const sync = () => {
        const id = extractGameId(window.location.href);
        if (!id) {
          if (removeBtn) { removeBtn(); removeBtn = null; currentId = null; }
          return;
        }
        if (currentId === id && removeBtn) return;
        if (removeBtn) removeBtn();
        currentId = id;
        removeBtn = addButton(label, () => onClick(getGameInfo()), {
          position: 'bottom-left',
          color: '#302e2b',
          ...(opts || {}),
        });
      };
      const obs = new MutationObserver(() => sync());
      obs.observe(document.documentElement, { childList: true, subtree: true });
      window.addEventListener('popstate', sync);
      sync();
      const remove = () => {
        obs.disconnect();
        window.removeEventListener('popstate', sync);
        if (removeBtn) removeBtn();
      };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onElement(selector, handler) {
      const seen = new WeakSet();
      const scan = () => {
        const els = document.querySelectorAll(String(selector));
        els.forEach((el) => {
          if (seen.has(el)) return;
          seen.add(el);
          try { handler(el); } catch (err) { console.error('[EasyPlugin]', pluginId, err); }
        });
      };
      const obs = new MutationObserver(() => scan());
      obs.observe(document.documentElement, { childList: true, subtree: true });
      scan();
      const remove = () => obs.disconnect();
      registerCleanup(pluginId, remove);
      return remove;
    }

    function getPlatform() {
      const ua = (navigator.userAgent || '').toLowerCase();
      const isAndroid = ua.includes('android') || new URLSearchParams(window.location.search).get('embed') === 'android';
      const isWindows = ua.includes('windows');
      const isMac = ua.includes('mac os') || ua.includes('macintosh');
      const isLinux = ua.includes('linux') && !isAndroid;
      const os = isAndroid ? 'android' : isWindows ? 'windows' : isMac ? 'macos' : isLinux ? 'linux' : 'web';
      const isDesktop = Boolean(window.lichessReviewDesktop);
      const isExtension = typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);
      return { os, isMobile: isAndroid || window.innerWidth <= 720, isDesktop, isExtension };
    }

    function removeKey(key) {
      try { window.localStorage.removeItem(storagePrefix + String(key)); } catch {}
    }

    function getStorageAll() {
      const out = {};
      try {
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i);
          if (k && k.startsWith(storagePrefix)) {
            out[k.slice(storagePrefix.length)] = JSON.parse(window.localStorage.getItem(k) || 'null');
          }
        }
      } catch {}
      return out;
    }

    function speak(text) {
      try {
        if (!('speechSynthesis' in window)) return;
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(String(text || ''));
        window.speechSynthesis.speak(u);
      } catch {}
    }

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(String(text || ''));
        return true;
      } catch {
        return false;
      }
    }

    function overrideThemeVars(vars) {
      if (!vars || typeof vars !== 'object') return () => {};
      const lines = Object.entries(vars)
        .filter(([k]) => String(k).startsWith('--'))
        .map(([k, v]) => String(k) + ': ' + String(v) + ' !important;');
      if (!lines.length) return () => {};
      return addCSS(':root { ' + lines.join(' ') + ' }');
    }

    // Built-in Game Review modification registry (consumed live by ReviewApp on Linux, Windows & Android!)
    function ensureReviewRegistry() {
      window.__lichessClientReviewHooks = window.__lichessClientReviewHooks || {
        modifiers: new Map(),
        moveListeners: new Map(),
        loadListeners: new Map(),
        customArrows: new Map(),
        notifyChanged: null,
      };
      return window.__lichessClientReviewHooks;
    }

    function triggerReviewRefresh() {
      const reg = ensureReviewRegistry();
      if (typeof reg.notifyChanged === 'function') {
        try { reg.notifyChanged(); } catch {}
      }
    }

    function modifyReview(hooks) {
      if (!requirePermission('review-hook', 'modifyReview')) return noopRemove;
      const reg = ensureReviewRegistry();
      reg.modifiers.set(pluginId, hooks || {});
      triggerReviewRefresh();
      const remove = () => {
        reg.modifiers.delete(pluginId);
        triggerReviewRefresh();
      };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onReviewMove(handler) {
      if (!requirePermission('review-hook', 'onReviewMove')) return noopRemove;
      const reg = ensureReviewRegistry();
      if (!reg.moveListeners.has(pluginId)) reg.moveListeners.set(pluginId, []);
      reg.moveListeners.get(pluginId).push(handler);
      const remove = () => {
        const arr = reg.moveListeners.get(pluginId) || [];
        reg.moveListeners.set(pluginId, arr.filter((fn) => fn !== handler));
      };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onReviewLoaded(handler) {
      if (!requirePermission('review-hook', 'onReviewLoaded')) return noopRemove;
      const reg = ensureReviewRegistry();
      if (!reg.loadListeners.has(pluginId)) reg.loadListeners.set(pluginId, []);
      reg.loadListeners.get(pluginId).push(handler);
      const remove = () => {
        const arr = reg.loadListeners.get(pluginId) || [];
        reg.loadListeners.set(pluginId, arr.filter((fn) => fn !== handler));
      };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function drawArrow(orig, dest, brush) {
      if (!requirePermission('review-hook', 'drawArrow')) return noopRemove;
      const reg = ensureReviewRegistry();
      const list = reg.customArrows.get(pluginId) || [];
      list.push({ orig: String(orig), dest: dest ? String(dest) : undefined, brush: brush || 'blue' });
      reg.customArrows.set(pluginId, list);
      triggerReviewRefresh();
    }

    function clearArrows() {
      const reg = ensureReviewRegistry();
      reg.customArrows.delete(pluginId);
      triggerReviewRefresh();
    }

    const api = {
      pluginId,
      getPlatform,
      addCSS,
      overrideThemeVars,
      setBackground,
      setAccentColor,
      setBoardStyle,
      hide,
      zenMode,
      toast: showToast,
      showBanner,
      addButton,
      addGameButton,
      addPostGameButton,
      onShortcut,
      onPage,
      onGameStart,
      onGameFinished,
      onMove,
      onLowTime,
      onElement,
      getGameInfo,
      playTone,
      speak,
      copyText,
      save,
      load,
      remove: removeKey,
      getStorageAll,
      prompt: showPromptModal,
      modifyReview,
      onReviewMove,
      onReviewLoaded,
      drawArrow,
      clearArrows,
    };

    // Standard Programming SDK facade, bound to THIS plugin (its id and permissions), never to
    // whatever id the plugin code claims. The injection wrapper exposes it as window.LichessClientSDK
    // only while this plugin's top-level code runs.
    api.sdk = {
      definePlugin: (manifest, setup) => {
        try {
          const id = pluginId;
          const pApi = api;
          const ctx = {
            manifest,
            platform: pApi.getPlatform(),
            ui: {
              addCSS: pApi.addCSS,
              overrideThemeVars: pApi.overrideThemeVars,
              setBackground: pApi.setBackground,
              setAccentColor: pApi.setAccentColor,
              setBoardStyle: pApi.setBoardStyle,
              hide: pApi.hide,
              zenMode: pApi.zenMode,
              toast: pApi.toast,
              showBanner: pApi.showBanner,
              addButton: pApi.addButton,
              addGameButton: pApi.addGameButton,
              addPostGameButton: pApi.addPostGameButton,
              prompt: pApi.prompt,
              onShortcut: pApi.onShortcut,
            },
            lichess: {
              onPage: pApi.onPage,
              onGameStart: pApi.onGameStart,
              onGameFinished: pApi.onGameFinished,
              onMove: pApi.onMove,
              onLowTime: pApi.onLowTime,
              onElement: pApi.onElement,
              getGameInfo: pApi.getGameInfo,
            },
            review: {
              modify: pApi.modifyReview,
              onMove: pApi.onReviewMove,
              onLoaded: pApi.onReviewLoaded,
              drawArrow: pApi.drawArrow,
              clearArrows: pApi.clearArrows,
            },
            storage: {
              get: pApi.load,
              set: pApi.save,
              remove: pApi.remove,
              all: pApi.getStorageAll,
            },
            audio: {
              playTone: pApi.playTone,
              speak: pApi.speak,
            },
            clipboard: {
              copy: pApi.copyText,
            },
          };
          const teardown = typeof setup === 'function' ? setup(ctx) : undefined;
          if (typeof teardown === 'function') registerCleanup(id, teardown);
        } catch (err) {
          console.error('[LichessClientSDK]', err);
        }
      },
    };

    return api;
  };
})();`;
}

export interface PluginInjectionInput {
  id: string;
  script: string;
  permissions: readonly string[];
  /**
   * Only true for directory plugins that declared "live-game-qol", passed moderation, and whose
   * files still match the reviewed hashes. Everything else waits until no live game is on screen.
   */
  allowDuringLiveGames: boolean;
}

/**
 * Wraps a plugin script for injection into lichess.org (desktop and Android use the same wrapper).
 * The script runs once per page, with its own Easy API instance (bound to its id and declared
 * permissions), and only when the fair-play gate says the page is safe.
 * Requires buildEasyPluginApiRuntimeScript() to have run in the page first.
 */
export function buildPluginInjectionScript(input: PluginInjectionInput): string {
  const safeId = JSON.stringify(input.id);
  const perms = JSON.stringify(Array.from(input.permissions));
  const allowLive = input.allowDuringLiveGames ? 'true' : 'false';
  // The plugin source travels as a string literal and is compiled INSIDE the gate. Pasting it
  // into the wrapper as code would let a script close the wrapper early ("}); })(); …") and run
  // outside the fair-play gate. If a page ever forbids eval, plugins simply don't run (fail-safe).
  const source = jsStringLiteral(input.script);
  return `(() => {
  window.__lichessClientPluginsLoaded = window.__lichessClientPluginsLoaded || {};
  if (window.__lichessClientPluginsLoaded[${safeId}]) return;
  window.__lichessClientPluginsLoaded[${safeId}] = true;
  if (!window.__lichessClientRunWhenSafe) return;
  window.__lichessClientRunWhenSafe(${safeId}, ${allowLive}, () => {
    const LC = window.__lichessClientCreateEasyApi(${safeId}, ${perms});
    const previousSdk = window.LichessClientSDK;
    window.LichessClientSDK = LC.sdk;
    try {
      new Function('LC', 'LichessPlugin', 'window', 'document', ${source})(LC, LC, window, document);
    } catch (e) {
      console.warn('[Lichess Client] plugin failed', ${safeId}, e);
    } finally {
      window.LichessClientSDK = previousSdk;
    }
  });
})();`;
}

/** A JS string literal for arbitrary text (JSON escaping plus the two line separators). */
function jsStringLiteral(text: string): string {
  return JSON.stringify(text).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** Permissions a script needs, based on the Easy API / SDK hooks it calls. */
export function inferPermissionsFromScript(code: string): string[] {
  const out = new Set<string>();
  if (/\b(LC|LichessPlugin)\.(onMove|onGameStart|onLowTime)\b|\bctx\.lichess\.(onMove|onGameStart|onLowTime)\b/.test(code)) {
    out.add('live-game-qol');
  }
  if (/\b(LC|LichessPlugin)\.(onGameFinished|addPostGameButton)\b|\bctx\.lichess\.onGameFinished\b|\bctx\.ui\.addPostGameButton\b/.test(code)) {
    out.add('game-finished-hook');
  }
  if (/\b(LC|LichessPlugin)\.(modifyReview|onReviewMove|onReviewLoaded|drawArrow|clearArrows)\b|\bctx\.review\./.test(code)) {
    out.add('review-hook');
  }
  return Array.from(out);
}
