/**
 * Easy Plugin API runtime (part 4 of 6): Inside `__lichessClientCreateEasyApi`: local storage, game info/result parsing, fetchGame,
 * board style, live-game events (start/move/low time), game buttons, platform, speech, clipboard.
 * Concatenated in order by buildEasyPluginApiRuntimeScript() in ../easyPluginApi.ts.
 */
export function buildEasyRuntimeApiGameSource(): string {
  return `    function save(key, value) {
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

    function parsePlayerName(el) {
      if (!el || !el.textContent) return null;
      const txt = el.textContent.trim().replace(/\s+\d{3,4}[?]?$/, '').trim();
      return txt || null;
    }

    function detectGameResult(myColor) {
      const statusEl = document.querySelector('.result-wrap .status, .rcontrols .status, .result-wrap');
      const resultText = statusEl && statusEl.textContent ? statusEl.textContent.trim().replace(/\s+/g, ' ') : null;
      if (!resultText) return { result: null, resultText: null };
      const lower = resultText.toLowerCase();
      if (lower.includes('draw') || lower.includes('stalemate') || lower.includes('½-½') || lower.includes('1/2-1/2')) {
        return { result: 'draw', resultText };
      }
      const whiteWon =
        lower.includes('white is victorious') ||
        lower.includes('black resigned') ||
        lower.includes('black left') ||
        lower.includes('1-0');
      const blackWon =
        lower.includes('black is victorious') ||
        lower.includes('white resigned') ||
        lower.includes('white left') ||
        lower.includes('0-1');
      if (whiteWon && myColor) return { result: myColor === 'white' ? 'win' : 'loss', resultText };
      if (blackWon && myColor) return { result: myColor === 'black' ? 'win' : 'loss', resultText };
      return { result: null, resultText };
    }

    function getGameInfo() {
      const id = extractGameId(window.location.href);
      const isLive = isLiveOngoingGame();
      const isFinished = isFinishedOrPastGame();
      const moves = document.querySelectorAll('l4x kwdb, .tview2 move, rm6 l4x kwdb');
      const bottomClock = document.querySelector('.rclock-bottom .time');
      const cgWrap = document.querySelector('.cg-wrap');
      const myColor = cgWrap
        ? (cgWrap.classList.contains('orientation-black') ? 'black' : cgWrap.classList.contains('orientation-white') ? 'white' : null)
        : null;
      const me = parsePlayerName(document.querySelector('.ruser-bottom .user-link'));
      const opponent = parsePlayerName(document.querySelector('.ruser-top .user-link'));
      const { result, resultText } = isFinished ? detectGameResult(myColor) : { result: null, resultText: null };
      return {
        id,
        url: window.location.href,
        isLive,
        isFinished,
        moveCount: moves.length,
        myClockSec: parseClockSeconds(bottomClock),
        myColor,
        me,
        opponent,
        result,
        resultText,
      };
    }

    async function fetchGame(gameId) {
      if (!requirePermission('game-finished-hook', 'fetchGame')) return null;
      if (isLiveOngoingGame()) {
        console.warn('[Outpost Plugin] "' + pluginId + '" cannot call fetchGame() during a live game (fair-play protection).');
        return null;
      }
      const id = (gameId ? String(gameId).trim() : extractGameId(window.location.href)) || '';
      if (!/^[a-zA-Z0-9]{8}$/.test(id)) return null;
      try {
        const resp = await fetch(
          'https://lichess.org/game/export/' + encodeURIComponent(id) + '?pgnInJson=true&clocks=true&opening=true',
          { headers: { Accept: 'application/json' } }
        );
        if (!resp.ok) return null;
        const data = await resp.json();
        if (!data || typeof data.status !== 'string' || data.status === 'created' || data.status === 'started') {
          console.warn('[Outpost Plugin] "' + pluginId + '" cannot fetch an ongoing game (fair-play protection).');
          return null;
        }
        return data;
      } catch {
        return null;
      }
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
      const stopObs = createCoalescedObserver(check, 80);
      window.addEventListener('popstate', check);
      check();
      const remove = () => { stopObs(); window.removeEventListener('popstate', check); };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onMove(handler) {
      if (!requirePermission('live-game-qol', 'onMove')) return noopRemove;
      let lastGameId = null;
      let lastCount = -1;
      const check = () => {
        const gid = extractGameId(window.location.href);
        if (gid !== lastGameId) {
          lastGameId = gid;
          lastCount = -1;
        }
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
            gameId: gid,
          });
        } catch (err) {
          console.error('[EasyPlugin]', pluginId, err);
        }
      };
      const stopObs = createCoalescedObserver(check, 60);
      check();
      const remove = () => stopObs();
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
      const stopObs = createCoalescedObserver(sync, 80);
      window.addEventListener('popstate', sync);
      sync();
      const remove = () => {
        stopObs();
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
      const stopObs = createCoalescedObserver(scan, 80);
      scan();
      const remove = () => stopObs();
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
            try {
              out[k.slice(storagePrefix.length)] = JSON.parse(window.localStorage.getItem(k) || 'null');
            } catch {
              // ignore corrupt storage entry and continue reading remaining keys
            }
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

`;
}
