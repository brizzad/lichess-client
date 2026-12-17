/**
 * Easy Plugin API runtime (part 3 of 6): `__lichessClientCleanupEasyApi`, then the start of `__lichessClientCreateEasyApi`: permissions,
 * CSS/theme/hide/zen, banners, buttons, panels, timers, shortcuts, page events and post-game hooks.
 * Concatenated in order by buildEasyPluginApiRuntimeScript() in ../easyPluginApi.ts.
 */
export function buildEasyRuntimeApiPageUiSource(): string {
  return `  window.__lichessClientCleanupEasyApi = function(pluginId) {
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
      console.warn('[Outpost Plugin] "' + pluginId + '" called ' + fnName + '() without the "' + permission + '" permission in manifest.json; ignoring.');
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
      const tray = getButtonTray(o.position);
      const bg = o.color || '#302e2b';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.lcEasyPlugin = pluginId;
      btn.textContent = String(label);
      btn.style.cssText =
        'pointer-events:auto;padding:9px 15px;border-radius:999px;border:1px solid #57524c;' +
        'background:' + bg + ';color:#ececec;font-weight:700;font-size:13px;cursor:pointer;' +
        'box-shadow:0 6px 18px rgba(0,0,0,0.4);font-family:system-ui,-apple-system,sans-serif;';
      btn.addEventListener('click', () => {
        try { onClick(); } catch (e) { console.error('[EasyPlugin]', pluginId, e); }
      });
      tray.appendChild(btn);
      const remove = () => {
        btn.remove();
        if (tray.childElementCount === 0) tray.remove();
      };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function addPanel(title, content, opts) {
      const o = opts || {};
      const tray = getButtonTray(o.position || 'bottom-right');
      const accent = o.color || '#81b64c';
      const width = typeof o.width === 'number' ? Math.max(180, Math.min(480, o.width)) : 280;
      const collapsible = o.collapsible !== false;
      let collapsed = Boolean(o.collapsed);

      const card = document.createElement('div');
      card.dataset.lcEasyPlugin = pluginId;
      card.style.cssText =
        'pointer-events:auto;width:' + width + 'px;max-width:92vw;background:#262421;color:#ececec;' +
        'border:1px solid #3a3733;border-top:3px solid ' + accent + ';border-radius:8px;' +
        'box-shadow:0 10px 26px rgba(0,0,0,0.45);overflow:hidden;font-family:system-ui,-apple-system,sans-serif;';

      const header = document.createElement('div');
      header.style.cssText =
        'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;' +
        'background:#2e2b27;border-bottom:1px solid #3a3733;' + (collapsible ? 'cursor:pointer;' : '');
      const titleEl = document.createElement('strong');
      titleEl.style.cssText = 'font-size:12.5px;color:#ececec;';
      titleEl.textContent = String(title || pluginId);
      header.appendChild(titleEl);

      const toggleBtn = document.createElement('span');
      toggleBtn.style.cssText = 'font-size:12px;color:#bababa;user-select:none;';
      toggleBtn.textContent = collapsed ? '+' : '−';
      if (collapsible) header.appendChild(toggleBtn);

      const body = document.createElement('div');
      body.style.cssText =
        'padding:10px 12px;font-size:12.5px;line-height:1.45;color:#d6d3ce;' +
        (collapsed ? 'display:none;' : '');

      const setContent = (next) => {
        body.textContent = '';
        if (typeof Node !== 'undefined' && next instanceof Node) {
          body.appendChild(next);
        } else if (Array.isArray(next)) {
          next.forEach((line) => {
            const p = document.createElement('div');
            p.style.cssText = 'margin-bottom:4px;';
            p.textContent = String(line);
            body.appendChild(p);
          });
        } else if (next != null) {
          body.textContent = String(next);
        }
      };
      setContent(content);

      const toggle = () => {
        collapsed = !collapsed;
        body.style.display = collapsed ? 'none' : '';
        toggleBtn.textContent = collapsed ? '+' : '−';
      };
      if (collapsible) header.addEventListener('click', toggle);

      card.appendChild(header);
      card.appendChild(body);
      tray.appendChild(card);

      const remove = () => {
        card.remove();
        if (tray.childElementCount === 0) tray.remove();
      };
      registerCleanup(pluginId, remove);

      return {
        element: card,
        body,
        setContent,
        setTitle: (nextTitle) => { titleEl.textContent = String(nextTitle || ''); },
        toggle,
        remove,
      };
    }

    function every(ms, handler) {
      const delay = Math.max(50, Number(ms) || 1000);
      const tid = window.setInterval(() => {
        try { handler(); } catch (err) { console.error('[EasyPlugin]', pluginId, err); }
      }, delay);
      const stop = () => window.clearInterval(tid);
      registerCleanup(pluginId, stop);
      return stop;
    }

    function after(ms, handler) {
      const delay = Math.max(0, Number(ms) || 0);
      const tid = window.setTimeout(() => {
        try { handler(); } catch (err) { console.error('[EasyPlugin]', pluginId, err); }
      }, delay);
      const cancel = () => window.clearTimeout(tid);
      registerCleanup(pluginId, cancel);
      return cancel;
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
        if (!e.key || e.key.toLowerCase() !== key) return;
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

    function createCoalescedObserver(fn, delayMs) {
      let tid = null;
      const schedule = () => {
        if (tid !== null) return;
        tid = window.setTimeout(() => {
          tid = null;
          fn();
        }, delayMs || 60);
      };
      const obs = new MutationObserver(schedule);
      obs.observe(document.documentElement, { childList: true, subtree: true });
      return () => {
        obs.disconnect();
        if (tid !== null) {
          window.clearTimeout(tid);
          tid = null;
        }
      };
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
        const info = getGameInfo();
        try {
          handler({
            id,
            url: window.location.href,
            isJustFinished,
            myColor: info.myColor,
            me: info.me,
            opponent: info.opponent,
            result: info.result,
            resultText: info.resultText,
          });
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

`;
}
