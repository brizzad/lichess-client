(() => {
  if (window.__lichessClientEasyApiReady) return;
  window.__lichessClientEasyApiReady = true;

  const HIDE_MAP = {"chat":".mchat, .chat__members, .mchat__say","blog":".lobby__blog, .blog-card","spotlights":".lobby__spotlights, .lobby__streams","lobby-feed":".lobby__feed, .lobby__timeline","ratings":".user-link .rating, rating, .ruser-top rating, .ruser-bottom rating","footer":".site-footer, #footer","top-banner":".site-banner, .announcement","tournaments":".lobby__tournaments-simuls"};
  
window.__outpostCreateHostApi = function createPluginHostApi(pluginId, permissions, host, registerCleanup) {
    const granted = permissions ? new Set(permissions) : null;
    const caps = host && Array.isArray(host.capabilities) ? host.capabilities : [];
    function fail(message) {
        throw new Error('[Outpost] ' + pluginId + ': ' + message);
    }
    function need(permission, what) {
        if (!host)
            fail(what + ' is not available here (desktop app and Android only).');
        if (granted && !granted.has(permission)) {
            fail(what + ' needs the "' + permission + '" permission in manifest.json.');
        }
    }
    function needCap(cap, what) {
        if (!caps.includes(cap))
            fail(what + ' is not supported on this platform (' + (host ? host.platform : 'web') + ').');
    }
    const listeners = { message: new Set(), data: new Set() };
    const sockets = new Map();
    const blobUrls = new Map();
    let unsubscribe = null;
    function ensureSubscribed() {
        if (unsubscribe || !host)
            return;
        unsubscribe = host.subscribe((ev) => {
            if (!ev || ev.pluginId !== pluginId)
                return;
            if (ev.type === 'message') {
                for (const fn of Array.from(listeners.message)) {
                    try {
                        fn(ev.data, ev.from);
                    }
                    catch (e) {
                        console.error('[Outpost]', e);
                    }
                }
            }
            else if (ev.type === 'data') {
                for (const fn of Array.from(listeners.data)) {
                    try {
                        fn(ev.key, ev.value);
                    }
                    catch (e) {
                        console.error('[Outpost]', e);
                    }
                }
            }
            else if (ev.type === 'socket') {
                const s = sockets.get(ev.socketId);
                if (s)
                    s.__dispatch(ev);
            }
        });
        registerCleanup(() => {
            if (unsubscribe)
                unsubscribe();
            unsubscribe = null;
            for (const s of Array.from(sockets.values())) {
                try {
                    s.close();
                }
                catch { }
            }
        });
    }
    function cleanAssetPath(relPath) {
        const clean = String(relPath || '').replace(/^\.?\/+/, '');
        if (!clean || clean.split('/').some((seg) => seg === '..' || seg === ''))
            fail('asset paths are relative to the plugin folder, e.g. "img/logo.png".');
        return clean;
    }
    async function readAsset(relPath) {
        needCap('assets', 'Outpost.assets');
        const res = await host.call(pluginId, 'assets.read', { path: cleanAssetPath(relPath) });
        return { bytes: res.bytes, type: res.type || 'application/octet-stream' };
    }
    async function toBytes(body) {
        if (body === undefined || body === null)
            return null;
        if (typeof body === 'string')
            return body;
        if (body instanceof Uint8Array)
            return body;
        if (body instanceof ArrayBuffer)
            return new Uint8Array(body);
        if (ArrayBuffer.isView(body))
            return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
        if (typeof Blob !== 'undefined' && body instanceof Blob)
            return new Uint8Array(await body.arrayBuffer());
        if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams)
            return body.toString();
        return fail('net.fetch body must be a string, ArrayBuffer, typed array, Blob or URLSearchParams.');
    }
    function headersToObject(h) {
        const out = {};
        if (!h)
            return out;
        if (typeof Headers !== 'undefined' && h instanceof Headers) {
            h.forEach((v, k) => { out[k] = v; });
        }
        else if (Array.isArray(h)) {
            for (const pair of h)
                if (Array.isArray(pair) && pair.length >= 2)
                    out[String(pair[0])] = String(pair[1]);
        }
        else if (typeof h === 'object') {
            for (const [k, v] of Object.entries(h))
                if (v !== undefined)
                    out[k] = String(v);
        }
        return out;
    }
    async function netFetch(input, init) {
        need('network', 'Outpost.net.fetch');
        const opts = init || {};
        const url = typeof input === 'string' ? input : input && typeof input.url === 'string' ? input.url : String(input);
        const headers = headersToObject(opts.headers);
        let body = await toBytes(opts.body);
        if (opts.json !== undefined) {
            body = JSON.stringify(opts.json);
            if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type'))
                headers['content-type'] = 'application/json';
        }
        const res = await host.call(pluginId, 'net.fetch', {
            url,
            method: typeof opts.method === 'string' ? opts.method.toUpperCase() : 'GET',
            headers,
            body,
            timeoutMs: typeof opts.timeout === 'number' ? opts.timeout : undefined,
        });
        const nullBody = [101, 204, 205, 304].includes(res.status);
        const response = new Response(nullBody ? null : res.body, {
            status: res.status >= 200 && res.status <= 599 ? res.status : 502,
            statusText: res.statusText || '',
            headers: res.headers || [],
        });
        try {
            Object.defineProperty(response, 'url', { value: res.url || url });
            Object.defineProperty(response, 'redirected', { value: Boolean(res.redirected) });
        }
        catch { }
        return response;
    }
    function netSocket(url, protocols) {
        need('network', 'Outpost.net.socket');
        needCap('socket', 'Outpost.net.socket');
        ensureSubscribed();
        const handlers = { open: new Set(), message: new Set(), close: new Set(), error: new Set() };
        let socketId = null;
        const queue = [];
        const sock = {
            url: String(url),
            readyState: 0,
            protocol: '',
            binaryType: 'arraybuffer',
            onopen: null,
            onmessage: null,
            onclose: null,
            onerror: null,
            CONNECTING: 0,
            OPEN: 1,
            CLOSING: 2,
            CLOSED: 3,
            addEventListener(type, fn) { if (handlers[type])
                handlers[type].add(fn); },
            removeEventListener(type, fn) { if (handlers[type])
                handlers[type].delete(fn); },
            send(data) {
                if (sock.readyState >= 2)
                    fail('socket is closed.');
                const payload = typeof data === 'string' ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : String(data);
                if (sock.readyState === 0 || !socketId)
                    queue.push(payload);
                else
                    void host.call(pluginId, 'socket.send', { socketId, data: payload }).catch(() => { });
            },
            close(code, reason) {
                if (sock.readyState >= 2)
                    return;
                sock.readyState = 2;
                if (socketId)
                    void host.call(pluginId, 'socket.close', { socketId, code, reason }).catch(() => { });
            },
            __dispatch(ev) {
                let event;
                if (ev.event === 'open') {
                    sock.readyState = 1;
                    sock.protocol = ev.protocol || '';
                    event = { type: 'open', target: sock };
                    for (const m of queue.splice(0))
                        sock.send(m);
                }
                else if (ev.event === 'message') {
                    let data = ev.data;
                    if (data instanceof Uint8Array && sock.binaryType === 'blob')
                        data = new Blob([data]);
                    else if (data instanceof Uint8Array)
                        data = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
                    event = { type: 'message', data, target: sock };
                }
                else if (ev.event === 'close') {
                    sock.readyState = 3;
                    if (socketId)
                        sockets.delete(socketId);
                    event = { type: 'close', code: ev.code || 1006, reason: ev.reason || '', wasClean: ev.code === 1000, target: sock };
                }
                else {
                    event = { type: 'error', message: ev.reason || 'socket error', target: sock };
                }
                const prop = sock['on' + event.type];
                if (typeof prop === 'function') {
                    try {
                        prop.call(sock, event);
                    }
                    catch (e) {
                        console.error('[Outpost]', e);
                    }
                }
                for (const fn of Array.from(handlers[event.type] || [])) {
                    try {
                        fn.call(sock, event);
                    }
                    catch (e) {
                        console.error('[Outpost]', e);
                    }
                }
            },
        };
        host
            .call(pluginId, 'socket.open', { url: String(url), protocols: protocols === undefined ? [] : [].concat(protocols) })
            .then((res) => {
            socketId = String(res.socketId);
            sockets.set(socketId, sock);
            if (sock.readyState === 2)
                void host.call(pluginId, 'socket.close', { socketId }).catch(() => { });
            if (res.pending)
                for (const ev of res.pending)
                    sock.__dispatch(ev);
        })
            .catch((err) => {
            sock.__dispatch({ event: 'error', reason: err instanceof Error ? err.message : String(err) });
            sock.__dispatch({ event: 'close', code: 1006, reason: 'connect failed' });
        });
        return sock;
    }
    function on(set, fn) {
        if (typeof fn !== 'function')
            return () => { };
        ensureSubscribed();
        set.add(fn);
        const off = () => { set.delete(fn); };
        registerCleanup(off);
        return off;
    }
    const call = (method, args) => {
        if (!host)
            return Promise.reject(new Error('[Outpost] ' + method + ' is not available here (desktop app and Android only).'));
        return host.call(pluginId, method, args === undefined ? {} : args);
    };
    return {
        pluginId,
        host: { platform: host ? host.platform : 'web', capabilities: caps.slice() },
        net: {
            fetch: netFetch,
            socket: netSocket,
        },
        data: {
            get: (key) => call('data.get', { key: String(key) }),
            set: (key, value) => call('data.set', { key: String(key), value: value === undefined ? null : JSON.parse(JSON.stringify(value)) }),
            remove: (key) => call('data.remove', { key: String(key) }),
            all: () => call('data.all'),
            onChange: (fn) => on(listeners.data, fn),
        },
        messages: {
            send: (data) => {
                if (!caps.includes('messages'))
                    return Promise.resolve(false);
                return call('messages.send', { data: data === undefined ? null : JSON.parse(JSON.stringify(data)) });
            },
            on: (fn) => on(listeners.message, fn),
        },
        notify: (title, body) => {
            need('notifications', 'Outpost.notify');
            return call('notify', { title: String(title ?? ''), body: body === undefined ? '' : String(body) });
        },
        openUrl: (url) => call('openUrl', { url: String(url ?? '') }),
        assets: {
            /** Direct URL, for the plugin's own pages and background page (not lichess.org: use blobUrl). */
            url: (relPath) => {
                const base = host ? host.assetBase(pluginId) : null;
                if (!base)
                    return null;
                let clean;
                try {
                    clean = cleanAssetPath(relPath);
                }
                catch {
                    return null;
                }
                return base + clean.split('/').map(encodeURIComponent).join('/');
            },
            read: async (relPath) => (await readAsset(relPath)).bytes,
            text: async (relPath) => new TextDecoder().decode((await readAsset(relPath)).bytes),
            json: async (relPath) => JSON.parse(new TextDecoder().decode((await readAsset(relPath)).bytes)),
            /** A blob: URL for <img>, <audio>, CSS backgrounds: works on lichess.org too. */
            blobUrl: (relPath) => {
                const key = cleanAssetPath(relPath);
                let p = blobUrls.get(key);
                if (!p) {
                    p = readAsset(key).then(({ bytes, type }) => URL.createObjectURL(new Blob([bytes], { type })));
                    blobUrls.set(key, p);
                    p.catch(() => blobUrls.delete(key));
                    registerCleanup(() => { void p.then((u) => URL.revokeObjectURL(u)).catch(() => { }); blobUrls.delete(key); });
                }
                return p;
            },
        },
    };
};
window.__outpostCreateAndroidHostTransport = function createAndroidPluginHostTransport(bridge) {
    const w = window;
    const pending = new Map();
    const subs = new Set();
    let seq = 0;
    const toB64 = (u8) => {
        let s = '';
        for (let i = 0; i < u8.length; i += 0x8000)
            s += String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + 0x8000)));
        return btoa(s);
    };
    const fromB64 = (b64) => {
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++)
            out[i] = bin.charCodeAt(i);
        return out;
    };
    const encode = (v) => {
        if (v instanceof Uint8Array)
            return { __b64: toB64(v) };
        if (Array.isArray(v))
            return v.map(encode);
        if (v && typeof v === 'object') {
            const o = {};
            for (const k of Object.keys(v))
                o[k] = encode(v[k]);
            return o;
        }
        return v;
    };
    const decode = (v) => {
        if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.__b64 === 'string' && Object.keys(v).length === 1)
            return fromB64(v.__b64);
        if (Array.isArray(v))
            return v.map(decode);
        if (v && typeof v === 'object') {
            const o = {};
            for (const k of Object.keys(v))
                o[k] = decode(v[k]);
            return o;
        }
        return v;
    };
    if (!w.__outpostAndroidHost) {
        w.__outpostAndroidHost = {
            resolve(reqId, ok, json) {
                const p = pending.get(reqId);
                if (!p)
                    return;
                pending.delete(reqId);
                let value = null;
                try {
                    value = decode(JSON.parse(json));
                }
                catch { }
                if (ok)
                    p.resolve(value);
                else
                    p.reject(new Error(typeof value === 'string' ? value : 'Request failed'));
            },
            emit(json) {
                let ev;
                try {
                    ev = decode(JSON.parse(json));
                }
                catch {
                    return;
                }
                for (const fn of Array.from(subs)) {
                    try {
                        fn(ev);
                    }
                    catch { }
                }
            },
        };
    }
    let caps = ['data'];
    try {
        caps = JSON.parse(bridge.capabilities ? bridge.capabilities() : '["data"]');
    }
    catch { }
    return {
        platform: 'android',
        capabilities: caps,
        assetBase: () => null,
        subscribe(fn) {
            subs.add(fn);
            return () => { subs.delete(fn); };
        },
        call(pluginId, method, args) {
            return new Promise((resolve, reject) => {
                const reqId = 'r' + ++seq + '_' + Date.now();
                pending.set(reqId, { resolve, reject });
                try {
                    bridge.call(reqId, pluginId, method, JSON.stringify(encode(args)));
                }
                catch (e) {
                    pending.delete(reqId);
                    reject(e instanceof Error ? e : new Error(String(e)));
                }
            });
        },
    };
};
window.__outpostGetPluginHost = function() {
  if (window.__outpostPluginHost) return window.__outpostPluginHost;
  if (window.OutpostPluginHostAndroid && typeof window.OutpostPluginHostAndroid.call === 'function') {
    if (!window.__outpostAndroidTransport) window.__outpostAndroidTransport = window.__outpostCreateAndroidHostTransport(window.OutpostPluginHostAndroid);
    return window.__outpostAndroidTransport;
  }
  return null;
};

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

  let sharedAudioCtx = null;

  function playTone(kind) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new AudioCtx();
      }
      const ctx = sharedAudioCtx;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch(() => {});
      }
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

  function getButtonTray(position) {
    const pos =
      position === 'bottom-right' || position === 'top-left' || position === 'top-right'
        ? position
        : 'bottom-left';
    const id = 'lc-easy-btn-tray-' + pos;
    let tray = document.getElementById(id);
    if (!tray) {
      tray = document.createElement('div');
      tray.id = id;
      const anchor =
        pos === 'bottom-right' ? 'right:18px;bottom:70px;align-items:flex-end;' :
        pos === 'top-left' ? 'left:18px;top:64px;align-items:flex-start;' :
        pos === 'top-right' ? 'right:18px;top:64px;align-items:flex-end;' :
        'left:18px;bottom:18px;align-items:flex-start;';
      tray.style.cssText =
        'position:fixed;' + anchor +
        'z-index:2147483646;display:flex;flex-direction:column;gap:8px;pointer-events:none;font-family:system-ui,-apple-system,sans-serif;';
      document.body?.appendChild(tray);
    }
    return tray;
  }

  function showConfirmModal(title, message, opts) {
    const o = opts || {};
    return new Promise((resolve) => {
      if (!document.body) { resolve(false); return; }
      const overlay = document.createElement('div');
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;';
      const box = document.createElement('div');
      box.style.cssText =
        'width:min(420px,92vw);background:#262421;border:1px solid #3a3733;border-radius:10px;padding:18px;color:#ececec;box-shadow:0 16px 40px rgba(0,0,0,0.6);';
      const h = document.createElement('h3');
      h.style.cssText = 'margin:0 0 8px 0;font-size:16px;';
      h.textContent = String(title || 'Confirm');
      const p = document.createElement('p');
      p.style.cssText = 'margin:0 0 16px 0;font-size:13px;color:#bababa;line-height:1.45;';
      p.textContent = String(message || '');
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = String(o.cancelLabel || 'Cancel');
      cancelBtn.style.cssText =
        'padding:7px 14px;border-radius:6px;border:1px solid #3a3733;background:#302e2b;color:#ececec;cursor:pointer;font-weight:600;';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.textContent = String(o.confirmLabel || 'Confirm');
      okBtn.style.cssText = o.danger
        ? 'padding:7px 14px;border-radius:6px;border:1px solid #cc3333;background:#b82e2e;color:#fff;cursor:pointer;font-weight:700;'
        : 'padding:7px 14px;border-radius:6px;border:1px solid #81b64c;background:#629924;color:#fff;cursor:pointer;font-weight:700;';

      const onKey = (e) => {
        if (e.key === 'Escape') done(false);
        if (e.key === 'Enter') done(true);
      };
      const done = (val) => {
        window.removeEventListener('keydown', onKey);
        overlay.remove();
        resolve(val);
      };
      window.addEventListener('keydown', onKey);
      cancelBtn.onclick = () => done(false);
      okBtn.onclick = () => done(true);
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      box.appendChild(h);
      box.appendChild(p);
      box.appendChild(actions);
      overlay.appendChild(box);
      document.body?.appendChild(overlay);
      okBtn.focus();
    });
  }

  function showCustomModal(opts) {
    const o = opts || {};
    const fields = Array.isArray(o.fields) ? o.fields : [];
    return new Promise((resolve) => {
      if (!document.body) { resolve(fields.length > 0 ? null : false); return; }
      const overlay = document.createElement('div');
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;';
      const box = document.createElement('div');
      box.style.cssText =
        'width:min(480px,94vw);max-height:86vh;overflow-y:auto;background:#262421;border:1px solid #3a3733;border-radius:10px;padding:18px;color:#ececec;box-shadow:0 16px 40px rgba(0,0,0,0.6);';
      const h = document.createElement('h3');
      h.style.cssText = 'margin:0 0 8px 0;font-size:16px;';
      h.textContent = String(o.title || 'Dialog');
      box.appendChild(h);

      if (o.message) {
        const p = document.createElement('p');
        p.style.cssText = 'margin:0 0 12px 0;font-size:13px;color:#bababa;line-height:1.45;';
        p.textContent = String(o.message);
        box.appendChild(p);
      }

      if (o.body) {
        const bodyWrap = document.createElement('div');
        bodyWrap.style.cssText = 'margin-bottom:14px;';
        if (typeof Node !== 'undefined' && o.body instanceof Node) {
          bodyWrap.appendChild(o.body);
        } else {
          bodyWrap.textContent = String(o.body);
        }
        box.appendChild(bodyWrap);
      }

      const getters = Object.create(null);
      if (fields.length > 0) {
        const form = document.createElement('div');
        form.style.cssText = 'display:flex;flex-direction:column;gap:11px;margin-bottom:16px;';
        fields.forEach((f) => {
          if (!f || !f.key) return;
          const fieldKey = String(f.key);
          if (fieldKey === '__proto__' || fieldKey === 'constructor' || fieldKey === 'prototype') return;
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
          const lbl = document.createElement('label');
          lbl.style.cssText = 'font-size:12.5px;font-weight:600;color:#dedede;';
          lbl.textContent = String(f.label || f.key);
          const fType = f.type || 'text';
          const defVal = f.value !== undefined ? f.value : f.default;

          if (fType === 'boolean' || fType === 'checkbox') {
            const wrap = document.createElement('label');
            wrap.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:#ececec;';
            const inp = document.createElement('input');
            inp.type = 'checkbox';
            inp.checked = Boolean(defVal);
            wrap.appendChild(inp);
            const txt = document.createElement('span');
            txt.textContent = String(f.label || f.key);
            wrap.appendChild(txt);
            row.appendChild(wrap);
            getters[f.key] = () => inp.checked;
          } else if (fType === 'select' && Array.isArray(f.options)) {
            row.appendChild(lbl);
            const sel = document.createElement('select');
            sel.style.cssText =
              'width:100%;padding:8px 10px;border-radius:6px;border:1px solid #3a3733;background:#161512;color:#ececec;font-size:13px;';
            f.options.forEach((opt) => {
              const option = document.createElement('option');
              if (opt && typeof opt === 'object') {
                option.value = String(opt.value);
                option.textContent = String(opt.label || opt.value);
              } else {
                option.value = String(opt);
                option.textContent = String(opt);
              }
              if (String(defVal) === option.value) option.selected = true;
              sel.appendChild(option);
            });
            row.appendChild(sel);
            getters[f.key] = () => sel.value;
          } else if (fType === 'textarea') {
            row.appendChild(lbl);
            const ta = document.createElement('textarea');
            ta.value = defVal != null ? String(defVal) : '';
            ta.placeholder = f.placeholder ? String(f.placeholder) : '';
            ta.style.cssText =
              'width:100%;min-height:76px;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid #3a3733;background:#161512;color:#ececec;font-size:13px;resize:vertical;';
            row.appendChild(ta);
            getters[f.key] = () => ta.value;
          } else {
            row.appendChild(lbl);
            const inp = document.createElement('input');
            inp.type = fType === 'number' ? 'number' : fType === 'color' ? 'color' : 'text';
            inp.value = defVal != null ? String(defVal) : (fType === 'color' ? '#81b64c' : '');
            if (f.placeholder) inp.placeholder = String(f.placeholder);
            if (fType === 'number') {
              if (typeof f.min === 'number') inp.min = String(f.min);
              if (typeof f.max === 'number') inp.max = String(f.max);
              if (typeof f.step === 'number') inp.step = String(f.step);
            }
            inp.style.cssText =
              fType === 'color'
                ? 'width:54px;height:32px;padding:2px;border-radius:6px;border:1px solid #3a3733;background:#161512;cursor:pointer;'
                : 'width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid #3a3733;background:#161512;color:#ececec;font-size:13px;';
            row.appendChild(inp);
            getters[f.key] = () => (fType === 'number' ? Number(inp.value) : inp.value);
          }

          if (f.description) {
            const desc = document.createElement('div');
            desc.style.cssText = 'font-size:11.5px;color:#999;';
            desc.textContent = String(f.description);
            row.appendChild(desc);
          }
          form.appendChild(row);
        });
        box.appendChild(form);
      }

      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = String(o.cancelLabel || 'Cancel');
      cancelBtn.style.cssText =
        'padding:7px 14px;border-radius:6px;border:1px solid #3a3733;background:#302e2b;color:#ececec;cursor:pointer;font-weight:600;';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.textContent = String(o.confirmLabel || (fields.length > 0 ? 'Save' : 'OK'));
      okBtn.style.cssText =
        'padding:7px 14px;border-radius:6px;border:1px solid #81b64c;background:#629924;color:#fff;cursor:pointer;font-weight:700;';

      const onKey = (e) => {
        if (e.key === 'Escape') done(fields.length > 0 ? null : false);
      };
      const done = (val) => {
        window.removeEventListener('keydown', onKey);
        overlay.remove();
        resolve(val);
      };
      window.addEventListener('keydown', onKey);
      cancelBtn.onclick = () => done(fields.length > 0 ? null : false);
      okBtn.onclick = () => {
        if (fields.length > 0) {
          const result = Object.create(null);
          Object.keys(getters).forEach((k) => {
            if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
              result[k] = getters[k]();
            }
          });
          done(result);
        } else {
          done(true);
        }
      };
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      box.appendChild(actions);
      overlay.appendChild(box);
      document.body?.appendChild(overlay);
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

    function parsePlayerName(el) {
      if (!el || !el.textContent) return null;
      const txt = el.textContent.trim().replace(/s+d{3,4}[?]?$/, '').trim();
      return txt || null;
    }

    function detectGameResult(myColor) {
      const statusEl = document.querySelector('.result-wrap .status, .rcontrols .status, .result-wrap');
      const resultText = statusEl && statusEl.textContent ? statusEl.textContent.trim().replace(/s+/g, ' ') : null;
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

    let arrowCleanupRegistered = false;

    function drawArrow(orig, dest, brush) {
      if (!requirePermission('review-hook', 'drawArrow')) return noopRemove;
      const reg = ensureReviewRegistry();
      const list = reg.customArrows.get(pluginId) || [];
      list.push({ orig: String(orig), dest: dest ? String(dest) : undefined, brush: brush || 'blue' });
      reg.customArrows.set(pluginId, list);
      if (!arrowCleanupRegistered) {
        arrowCleanupRegistered = true;
        registerCleanup(pluginId, clearArrows);
      }
      triggerReviewRefresh();
    }

    function clearArrows() {
      const reg = ensureReviewRegistry();
      reg.customArrows.delete(pluginId);
      triggerReviewRefresh();
    }

    // Declarative plugin settings (auto-generates a native Settings modal + persists locally)
    let settingsSchema = [];
    const settingsListeners = [];
    const SETTINGS_KEY = '__settings__';

    function readSettingsValues() {
      const stored = load(SETTINGS_KEY, {});
      const base = stored && typeof stored === 'object' ? stored : {};
      const out = {};
      settingsSchema.forEach((f) => {
        if (!f || !f.key) return;
        out[f.key] = Object.prototype.hasOwnProperty.call(base, f.key) ? base[f.key] : f.default;
      });
      return out;
    }

    function writeSettingsValues(next) {
      save(SETTINGS_KEY, next);
      settingsListeners.forEach((fn) => {
        try { fn(next); } catch (err) { console.error('[EasyPlugin]', pluginId, err); }
      });
    }

    function openSettings(title) {
      if (!settingsSchema.length) return Promise.resolve(null);
      const current = readSettingsValues();
      const modalFields = settingsSchema.map((f) => ({
        ...f,
        value: current[f.key],
      }));
      return showCustomModal({
        title: title || (pluginId + ' Settings'),
        fields: modalFields,
        confirmLabel: 'Save Settings',
      }).then((res) => {
        if (!res) return null;
        writeSettingsValues(res);
        showToast('Settings saved!', { duration: 2200 });
        return res;
      });
    }

    function defineSettings(schema, opts) {
      settingsSchema = Array.isArray(schema) ? schema.filter((f) => f && typeof f.key === 'string') : [];
      const o = opts || {};
      if (o.showButton) {
        addButton(o.buttonLabel || 'Plugin Settings', () => { void openSettings(o.title); }, {
          position: o.position || 'bottom-left',
        });
      }
      if (o.shortcut) {
        onShortcut(o.shortcut, () => { void openSettings(o.title); });
      }
      return {
        get: (key) => readSettingsValues()[key],
        set: (key, value) => {
          const next = { ...readSettingsValues(), [key]: value };
          writeSettingsValues(next);
          return next;
        },
        all: readSettingsValues,
        open: () => openSettings(o.title),
        onChange: (fn) => {
          if (typeof fn !== 'function') return noopRemove;
          settingsListeners.push(fn);
          const remove = () => {
            const idx = settingsListeners.indexOf(fn);
            if (idx >= 0) settingsListeners.splice(idx, 1);
          };
          registerCleanup(pluginId, remove);
          return remove;
        },
      };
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
      addPanel,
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
      fetchGame,
      every,
      after,
      playTone,
      speak,
      setSound: (event, clipOrUrl) => {
        const VALID_EVENTS = new Set([
          'move', 'capture', 'check', 'castle', 'promote',
          'checkmate', 'brilliant', 'blunder', 'notify', 'confirmation',
        ]);
        if (!VALID_EVENTS.has(String(event))) return () => {};
        const isSafeAudioUrl = (u) => {
          if (typeof u !== 'string') return false;
          const s = u.trim();
          if (!s || s.length > 1500000) return false;
          if (/^data:audio\/(mpeg|mp3|ogg|wav|webm|flac|aac)(;base64)?,/i.test(s)) return true;
          try {
            const parsed = new URL(s);
            return parsed.protocol === 'https:';
          } catch {
            return false;
          }
        };
        let normalized = null;
        if (typeof clipOrUrl === 'string') {
          if (isSafeAudioUrl(clipOrUrl)) {
            normalized = { url: clipOrUrl.trim() };
          } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(clipOrUrl.trim())) {
            normalized = { synth: clipOrUrl.trim() };
          }
        } else if (clipOrUrl && typeof clipOrUrl === 'object') {
          const cleanClip = {};
          if (typeof clipOrUrl.url === 'string') {
            if (!isSafeAudioUrl(clipOrUrl.url)) return () => {};
            cleanClip.url = clipOrUrl.url.trim();
          }
          if (typeof clipOrUrl.synth === 'string') {
            cleanClip.synth = clipOrUrl.synth;
          }
          if (typeof clipOrUrl.volume === 'number' && Number.isFinite(clipOrUrl.volume)) {
            cleanClip.volume = Math.max(0, Math.min(2, clipOrUrl.volume));
          }
          if (cleanClip.url || cleanClip.synth) normalized = cleanClip;
        }
        if (!normalized) return () => {};
        if (!window.__lichessClientSoundOverrides) {
          window.__lichessClientSoundOverrides = new Map();
        }
        const entry = window.__lichessClientSoundOverrides.get(pluginId) || {};
        entry[event] = normalized;
        window.__lichessClientSoundOverrides.set(pluginId, entry);
        const undo = () => {
          const cur = window.__lichessClientSoundOverrides && window.__lichessClientSoundOverrides.get(pluginId);
          if (cur) {
            delete cur[event];
            if (Object.keys(cur).length === 0) {
              window.__lichessClientSoundOverrides.delete(pluginId);
            }
          }
        };
        registerCleanup(pluginId, undo);
        return undo;
      },
      setSoundPack: (clipsMap) => {
        if (!clipsMap || typeof clipsMap !== 'object') return () => {};
        const undos = [];
        for (const [ev, val] of Object.entries(clipsMap)) {
          undos.push(api.setSound(ev, val));
        }
        return () => undos.forEach((u) => { try { u(); } catch {} });
      },
      copyText,
      save,
      load,
      remove: removeKey,
      getStorageAll,
      prompt: showPromptModal,
      confirm: showConfirmModal,
      modal: showCustomModal,
      defineSettings,
      getSettings: readSettingsValues,
      getSetting: (key) => readSettingsValues()[key],
      openSettings,
      modifyReview,
      onReviewMove,
      onReviewLoaded,
      drawArrow,
      clearArrows,
    };

    // Host capabilities (internet, shared data, messaging, notifications, bundled assets).
    // The app enforces the manifest's permissions and hosts; these checks only explain mistakes.
    const hostApi = window.__outpostCreateHostApi(
      pluginId,
      Array.from(grantedPermissions),
      window.__outpostGetPluginHost(),
      (fn) => registerCleanup(pluginId, fn)
    );
    api.net = hostApi.net;
    api.data = hostApi.data;
    api.messages = hostApi.messages;
    api.notify = hostApi.notify;
    api.openUrl = hostApi.openUrl;
    api.assets = hostApi.assets;
    api.host = hostApi.host;

    // Standard Programming SDK facade, bound to THIS plugin (its id and permissions), never to
    // whatever id the plugin code claims. The injection wrapper exposes it as window.OutpostSDK (and the legacy window.LichessClientSDK)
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
              addPanel: pApi.addPanel,
              addGameButton: pApi.addGameButton,
              addPostGameButton: pApi.addPostGameButton,
              prompt: pApi.prompt,
              confirm: pApi.confirm,
              modal: pApi.modal,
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
              fetchGame: pApi.fetchGame,
            },
            timers: {
              every: pApi.every,
              after: pApi.after,
            },
            settings: {
              define: pApi.defineSettings,
              get: pApi.getSetting,
              all: pApi.getSettings,
              open: pApi.openSettings,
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
              setSound: pApi.setSound,
              setSoundPack: pApi.setSoundPack,
            },
            clipboard: {
              copy: pApi.copyText,
            },
            net: pApi.net,
            data: pApi.data,
            messages: pApi.messages,
            notify: pApi.notify,
            openUrl: pApi.openUrl,
            assets: pApi.assets,
            host: pApi.host,
          };
          const teardown = typeof setup === 'function' ? setup(ctx) : undefined;
          if (typeof teardown === 'function') registerCleanup(id, teardown);
        } catch (err) {
          console.error('[OutpostSDK]', err);
        }
      },
    };

    return api;
  };
})();