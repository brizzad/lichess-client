import{al as Y,am as U,an as pe,ao as fe,ap as M,r as q}from"./themeRuntime-BDdEbDVI.js";const He=32,me=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,ge=/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;function he(t){if(typeof t!="string")return null;const o=t.trim().toLowerCase();if(!o||o.length>253)return null;const e=/^(\*\.)?([^:/\s]+)(?::(\d{1,5}))?$/.exec(o);if(!e)return null;const n=!!e[1],s=e[2],i=e[3]??null;if(i!==null&&(Number(i)<1||Number(i)>65535))return null;if(ge.test(s))return n?null:{wildcard:n,host:s,port:i};if(s==="localhost")return n?null:{wildcard:n,host:s,port:i};const p=s.split(".");return p.length<2||!p.every(w=>me.test(w))||n&&p.length<2||/^\d+$/.test(p[p.length-1])?null:{wildcard:n,host:s,port:i}}function Ve(t){return he(t)!==null}function ye(t,o,e,n){const s=o?new Set(o):null,i=e&&Array.isArray(e.capabilities)?e.capabilities:[];function p(r){throw new Error("[Outpost] "+t+": "+r)}function w(r,a){e||p(a+" is not available here (desktop app and Android only)."),s&&!s.has(r)&&p(a+' needs the "'+r+'" permission in manifest.json.')}function x(r,a){i.includes(r)||p(a+" is not supported on this platform ("+(e?e.platform:"web")+").")}const k={message:new Set,data:new Set},d=new Map,g=new Map;let f=null;function v(){f||!e||(f=e.subscribe(r=>{if(!(!r||r.pluginId!==t)){if(r.type==="message")for(const a of Array.from(k.message))try{a(r.data,r.from)}catch(u){console.error("[Outpost]",u)}else if(r.type==="data")for(const a of Array.from(k.data))try{a(r.key,r.value)}catch(u){console.error("[Outpost]",u)}else if(r.type==="socket"){const a=d.get(r.socketId);a&&a.__dispatch(r)}}}),n(()=>{f&&f(),f=null;for(const r of Array.from(d.values()))try{r.close()}catch{}}))}function S(r){const a=String(r||"").replace(/^\.?\/+/,"");return(!a||a.split("/").some(u=>u===".."||u===""))&&p('asset paths are relative to the plugin folder, e.g. "img/logo.png".'),a}async function P(r){x("assets","Outpost.assets");const a=await e.call(t,"assets.read",{path:S(r)});return{bytes:a.bytes,type:a.type||"application/octet-stream"}}async function F(r){return r==null?null:typeof r=="string"||r instanceof Uint8Array?r:r instanceof ArrayBuffer?new Uint8Array(r):ArrayBuffer.isView(r)?new Uint8Array(r.buffer,r.byteOffset,r.byteLength):typeof Blob<"u"&&r instanceof Blob?new Uint8Array(await r.arrayBuffer()):typeof URLSearchParams<"u"&&r instanceof URLSearchParams?r.toString():p("net.fetch body must be a string, ArrayBuffer, typed array, Blob or URLSearchParams.")}function le(r){const a={};if(!r)return a;if(typeof Headers<"u"&&r instanceof Headers)r.forEach((u,h)=>{a[h]=u});else if(Array.isArray(r))for(const u of r)Array.isArray(u)&&u.length>=2&&(a[String(u[0])]=String(u[1]));else if(typeof r=="object")for(const[u,h]of Object.entries(r))h!==void 0&&(a[u]=String(h));return a}async function ce(r,a){w("network","Outpost.net.fetch");const u=a||{},h=typeof r=="string"?r:r&&typeof r.url=="string"?r.url:String(r),T=le(u.headers);let m=await F(u.body);u.json!==void 0&&(m=JSON.stringify(u.json),Object.keys(T).some(b=>b.toLowerCase()==="content-type")||(T["content-type"]="application/json"));const c=await e.call(t,"net.fetch",{url:h,method:typeof u.method=="string"?u.method.toUpperCase():"GET",headers:T,body:m,timeoutMs:typeof u.timeout=="number"?u.timeout:void 0}),y=[101,204,205,304].includes(c.status),O=new Response(y?null:c.body,{status:c.status>=200&&c.status<=599?c.status:502,statusText:c.statusText||"",headers:c.headers||[]});try{Object.defineProperty(O,"url",{value:c.url||h}),Object.defineProperty(O,"redirected",{value:!!c.redirected})}catch{}return O}function de(r,a){w("network","Outpost.net.socket"),x("socket","Outpost.net.socket"),v();const u={open:new Set,message:new Set,close:new Set,error:new Set};let h=null;const T=[],m={url:String(r),readyState:0,protocol:"",binaryType:"arraybuffer",onopen:null,onmessage:null,onclose:null,onerror:null,CONNECTING:0,OPEN:1,CLOSING:2,CLOSED:3,addEventListener(c,y){u[c]&&u[c].add(y)},removeEventListener(c,y){u[c]&&u[c].delete(y)},send(c){m.readyState>=2&&p("socket is closed.");const y=typeof c=="string"?c:c instanceof ArrayBuffer?new Uint8Array(c):ArrayBuffer.isView(c)?new Uint8Array(c.buffer,c.byteOffset,c.byteLength):String(c);m.readyState===0||!h?T.push(y):e.call(t,"socket.send",{socketId:h,data:y}).catch(()=>{})},close(c,y){m.readyState>=2||(m.readyState=2,h&&e.call(t,"socket.close",{socketId:h,code:c,reason:y}).catch(()=>{}))},__dispatch(c){let y;if(c.event==="open"){m.readyState=1,m.protocol=c.protocol||"",y={type:"open",target:m};for(const b of T.splice(0))m.send(b)}else if(c.event==="message"){let b=c.data;b instanceof Uint8Array&&m.binaryType==="blob"?b=new Blob([b]):b instanceof Uint8Array&&(b=b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)),y={type:"message",data:b,target:m}}else c.event==="close"?(m.readyState=3,h&&d.delete(h),y={type:"close",code:c.code||1006,reason:c.reason||"",wasClean:c.code===1e3,target:m}):y={type:"error",message:c.reason||"socket error",target:m};const O=m["on"+y.type];if(typeof O=="function")try{O.call(m,y)}catch(b){console.error("[Outpost]",b)}for(const b of Array.from(u[y.type]||[]))try{b.call(m,y)}catch(ue){console.error("[Outpost]",ue)}}};return e.call(t,"socket.open",{url:String(r),protocols:a===void 0?[]:[].concat(a)}).then(c=>{if(h=String(c.socketId),d.set(h,m),m.readyState===2&&e.call(t,"socket.close",{socketId:h}).catch(()=>{}),c.pending)for(const y of c.pending)m.__dispatch(y)}).catch(c=>{m.__dispatch({event:"error",reason:c instanceof Error?c.message:String(c)}),m.__dispatch({event:"close",code:1006,reason:"connect failed"})}),m}function W(r,a){if(typeof a!="function")return()=>{};v(),r.add(a);const u=()=>{r.delete(a)};return n(u),u}const I=(r,a)=>e?e.call(t,r,a===void 0?{}:a):Promise.reject(new Error("[Outpost] "+r+" is not available here (desktop app and Android only)."));return{pluginId:t,host:{platform:e?e.platform:"web",capabilities:i.slice()},net:{fetch:ce,socket:de},data:{get:r=>I("data.get",{key:String(r)}),set:(r,a)=>I("data.set",{key:String(r),value:a===void 0?null:JSON.parse(JSON.stringify(a))}),remove:r=>I("data.remove",{key:String(r)}),all:()=>I("data.all"),onChange:r=>W(k.data,r)},messages:{send:r=>i.includes("messages")?I("messages.send",{data:r===void 0?null:JSON.parse(JSON.stringify(r))}):Promise.resolve(!1),on:r=>W(k.message,r)},notify:(r,a)=>(w("notifications","Outpost.notify"),I("notify",{title:String(r??""),body:a===void 0?"":String(a)})),openUrl:r=>I("openUrl",{url:String(r??"")}),assets:{url:r=>{const a=e?e.assetBase(t):null;if(!a)return null;let u;try{u=S(r)}catch{return null}return a+u.split("/").map(encodeURIComponent).join("/")},read:async r=>(await P(r)).bytes,text:async r=>new TextDecoder().decode((await P(r)).bytes),json:async r=>JSON.parse(new TextDecoder().decode((await P(r)).bytes)),blobUrl:r=>{const a=S(r);let u=g.get(a);return u||(u=P(a).then(({bytes:h,type:T})=>URL.createObjectURL(new Blob([h],{type:T}))),g.set(a,u),u.catch(()=>g.delete(a)),n(()=>{u.then(h=>URL.revokeObjectURL(h)).catch(()=>{}),g.delete(a)})),u}}}}function be(t){const o=window,e=new Map,n=new Set;let s=0;const i=d=>{let g="";for(let f=0;f<d.length;f+=32768)g+=String.fromCharCode.apply(null,Array.from(d.subarray(f,f+32768)));return btoa(g)},p=d=>{const g=atob(d),f=new Uint8Array(g.length);for(let v=0;v<g.length;v++)f[v]=g.charCodeAt(v);return f},w=d=>{if(d instanceof Uint8Array)return{__b64:i(d)};if(Array.isArray(d))return d.map(w);if(d&&typeof d=="object"){const g={};for(const f of Object.keys(d))g[f]=w(d[f]);return g}return d},x=d=>{if(d&&typeof d=="object"&&!Array.isArray(d)&&typeof d.__b64=="string"&&Object.keys(d).length===1)return p(d.__b64);if(Array.isArray(d))return d.map(x);if(d&&typeof d=="object"){const g={};for(const f of Object.keys(d))g[f]=x(d[f]);return g}return d};o.__outpostAndroidHost||(o.__outpostAndroidHost={resolve(d,g,f){const v=e.get(d);if(!v)return;e.delete(d);let S=null;try{S=x(JSON.parse(f))}catch{}g?v.resolve(S):v.reject(new Error(typeof S=="string"?S:"Request failed"))},emit(d){let g;try{g=x(JSON.parse(d))}catch{return}for(const f of Array.from(n))try{f(g)}catch{}}});let k=["data"];try{k=JSON.parse(t.capabilities?t.capabilities():'["data"]')}catch{}return{platform:"android",capabilities:k,assetBase:()=>null,subscribe(d){return n.add(d),()=>{n.delete(d)}},call(d,g,f){return new Promise((v,S)=>{const P="r"+ ++s+"_"+Date.now();e.set(P,{resolve:v,reject:S});try{t.call(P,d,g,JSON.stringify(w(f)))}catch(F){e.delete(P),S(F instanceof Error?F:new Error(String(F)))}})}}}function we(){return`
window.__outpostCreateHostApi = ${ye.toString()};
window.__outpostCreateAndroidHostTransport = ${be.toString()};
window.__outpostGetPluginHost = function() {
  if (window.__outpostPluginHost) return window.__outpostPluginHost;
  if (window.OutpostPluginHostAndroid && typeof window.OutpostPluginHostAndroid.call === 'function') {
    if (!window.__outpostAndroidTransport) window.__outpostAndroidTransport = window.__outpostCreateAndroidHostTransport(window.OutpostPluginHostAndroid);
    return window.__outpostAndroidTransport;
  }
  return null;
};
`}const ve={chat:".mchat, .chat__members, .mchat__say",blog:".lobby__blog, .blog-card",spotlights:".lobby__spotlights, .lobby__streams","lobby-feed":".lobby__feed, .lobby__timeline",ratings:".user-link .rating, rating, .ruser-top rating, .ruser-bottom rating",footer:".site-footer, #footer","top-banner":".site-banner, .announcement",tournaments:".lobby__tournaments-simuls"},We=[{id:"distraction-free",title:"Distraction-Free Focus",category:"theme",description:"Hides chat, blog cards, and spotlights while darkening the background for deep focus.",code:`// Distraction-Free Focus (Easy Scripting API)
Outpost.setBackground('#121316');
Outpost.hide('chat');
Outpost.hide('blog');
Outpost.hide('spotlights');
Outpost.toast('Focus Mode active — good luck!', { duration: 2500 });
`},{id:"postgame-reminder",title:"Post-Game Review Reminder & Chime",category:"training",description:"Plays a gentle chime and reminds you to check your biggest turning point after every game.",code:`// Post-Game Review Reminder (Fair-Play Safe: only runs after games finish)
Outpost.onGameFinished((game) => {
  Outpost.playTone('chime');
  Outpost.toast('Game finished! Ask yourself: what was the key turning point?', { duration: 5000 });
});
`},{id:"checklist-banner",title:"Pre-Move Mental Checklist Banner",category:"training",description:"Pins a dismissible reminder bar at the top of Lichess with a quick keyboard shortcut.",code:`// Mental Checklist Banner
Outpost.showBanner('Checklist: Checks · Captures · Threats · King Safety', {
  position: 'bottom',
  color: '#2c3d22',
});

Outpost.onShortcut('Alt+C', () => {
  Outpost.toast('Remember: scan all Checks, Captures, and Threats!');
});
`},{id:"quick-note-button",title:"Quick Post-Game Takeaway Button",category:"utility",description:"Adds a button after finished games to jot down a 1-sentence lesson saved locally.",code:`// Quick Post-Game Takeaway Button
Outpost.addPostGameButton('Save Takeaway', async (game) => {
  const prev = Outpost.load('lastNote', '');
  const note = await Outpost.prompt('Game Takeaway', 'What did you learn from game ' + game.id + '?', prev);
  if (note) {
    Outpost.save('lastNote', note);
    Outpost.toast('Saved takeaway: ' + note, { duration: 4000 });
  }
});
`},{id:"low-time-alert",title:"Low-Time Audio & Border Alert",category:"utility",description:"Plays an alert tone and flashes a subtle red board glow when your clock drops under 15 seconds in a live game.",code:`// Low-Time QoL Alert (runs live in-game!)
Outpost.onLowTime(15, ({ secondsLeft }) => {
  Outpost.playTone('alert');
  Outpost.setBoardStyle({ border: '3px solid #ca3431', shadow: '0 0 22px rgba(202,52,49,0.55)' });
  Outpost.toast('Low time: ' + secondsLeft + 's left!', { color: '#ca3431', duration: 2500 });
});
`},{id:"auto-zen-live",title:"Auto-Zen During Live Games",category:"theme",description:"Automatically hides chat & ratings when a live game starts, and adds an in-game button to toggle.",code:`// Auto-Zen During Live Games
Outpost.onGameStart((game) => {
  Outpost.zenMode({ hideChat: true, hideRatings: true, dimSidebar: true });
  Outpost.toast('Live game started — Zen Mode active!', { duration: 2000 });
});
`},{id:"custom-review-coach",title:"Customize Built-in Game Review Coach",category:"analysis",description:"Modifies the built-in Game Review Coach notes, adds custom board arrows, and displays a custom checklist card.",code:`// Customize Built-in Game Review (works on Linux, Windows & Android!)
Outpost.modifyReview({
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
`},{id:"custom-sound-pack",title:"Custom Sound Pack Override (Retro / Meme SFX)",category:"theme",description:"Replaces chess move, capture, checkmate, and blunder sounds using built-in synth presets or custom audio URLs.",code:`// Custom Sound Pack Plugin (auto-cleaned when disabled)
Outpost.setSoundPack({
  move: { synth: 'thud_move' },
  capture: { synth: 'anime_capture' },
  brilliant: { synth: 'retro_brilliant' },
  blunder: { synth: 'anime_blunder' },
});
Outpost.toast('Custom Sound Pack plugin active!', { duration: 2200 });
`}];function xe(t){return`(() => {
  if (window.__lichessClientEasyApiReady) return;
  window.__lichessClientEasyApiReady = true;

  const HIDE_MAP = ${t};
  ${we()}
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

`}function ke(){return`  let sharedAudioCtx = null;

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

`}function Se(){return`  window.__lichessClientCleanupEasyApi = function(pluginId) {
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

`}function Ce(){return`    function save(key, value) {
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

`}function Ae(){return`    // Built-in Game Review modification registry (consumed live by ReviewApp on Linux, Windows & Android!)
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

`}function Pe(){return`    const api = {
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
          if (/^data:audio\\/(mpeg|mp3|ogg|wav|webm|flac|aac)(;base64)?,/i.test(s)) return true;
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
})();`}function Ke(){const t=JSON.stringify(ve);return xe(t)+ke()+Se()+Ce()+Ae()+Pe()}function Je(t){const o=new Set;return/\b(Outpost|LC|LichessPlugin)\.(onMove|onGameStart|onLowTime)\b|\bctx\.lichess\.(onMove|onGameStart|onLowTime)\b/.test(t)&&o.add("live-game-qol"),/\b(Outpost|LC|LichessPlugin)\.(onGameFinished|addPostGameButton|fetchGame)\b|\bctx\.lichess\.(onGameFinished|fetchGame)\b|\bctx\.ui\.addPostGameButton\b/.test(t)&&o.add("game-finished-hook"),/\b(Outpost|LC|LichessPlugin)\.(modifyReview|onReviewMove|onReviewLoaded|drawArrow|clearArrows)\b|\bctx\.review\./.test(t)&&o.add("review-hook"),Array.from(o)}const Te=[{code:"en",name:"English"},{code:"es",name:"Español"},{code:"pt",name:"Português"},{code:"fr",name:"Français"},{code:"de",name:"Deutsch"},{code:"ru",name:"Русский"}],$={"onboard.title":"Welcome to Outpost","onboard.subtitle":"A free coach for your Lichess games. Three quick steps and you are set.","onboard.step":"Step {n} of 3","onboard.language":"Language","onboard.usernameLabel":"Your Lichess username","onboard.usernameHelp":"Outpost uses it to put you at the bottom of the board and to build your profile. It is only sent to Lichess.","onboard.usernameRequired":"Enter your Lichess username to continue.","onboard.next":"Next","onboard.back":"Back","onboard.skip":"Skip for now","onboard.finish":"Finish","onboard.ratingTitle":"How should your moves be graded?","onboard.ratingHelp":"Pick your level so the coach expects the right things from you. You can change it in any review.","onboard.levelAuto":"Match my rating","onboard.levelAutoDesc":"Uses your rating in each game. Best for most players.","onboard.levelManual":"Grade me at a fixed level","onboard.levelManualDesc":"Moves are judged as if you were rated {elo}.","onboard.levelClassic":"Strict engine grading","onboard.levelClassicDesc":"Every move is compared with Stockfish's best move, whatever your rating.","onboard.firstTitle":"Review your recent games","onboard.firstHelp":"Outpost analyzes your last {count} games on this device, so your profile and habits are ready straight away. It takes a few minutes.","onboard.firstStart":"Review my last {count} games","import.placeholder":"Paste a Lichess link, game ID or PGN","import.review":"Review","import.reanalyze":"Re-analyze","import.pgnButton":"Paste PGN","import.pgnTitle":"Review a PGN","import.pgnHelp":"Paste a finished game from anywhere: over the board, a tournament or another site.","import.pgnPlaceholder":`[White "You"]
[Black "Opponent"]
[Result "1-0"]

1. e4 e5 2. Nf3 ...`,"import.openFile":"Open .pgn file","import.side":"I played","import.sideAuto":"Find me by name","import.white":"White","import.black":"Black","import.cancel":"Cancel","import.analyzing":"Analyzing your game with Stockfish 19 ({done}/{total} positions)...","gif.button":"Make GIF","gif.title":"Make a GIF of this game","gif.help":"Moves get their grade icons, and Brilliant moves pulse blue. Great for sharing.","gif.moves":"Moves","gif.allMoves":"Whole game","gif.keyMoments":"Key moments only","gif.icons":"Grade icons on","gif.iconsMine":"My moves","gif.iconsAll":"Both players","gif.speed":"Speed","gif.slow":"Slow","gif.normal":"Normal","gif.fast":"Fast","gif.size":"Size","gif.create":"Create GIF","gif.creating":"Creating GIF… {pct}%","gif.ready":"Your GIF is ready ({size}).","gif.download":"Download","gif.share":"Share","gif.close":"Close","gif.failed":"Could not create the GIF: {error}","gif.watermark":"Reviewed with Outpost","class.brilliant":"Brilliant","class.great":"Great","class.best":"Best","class.excellent":"Excellent","class.good":"Good","class.solid_missed_line":"Solid (Elo)","class.book":"Book","class.forced":"Forced","class.inaccuracy":"Inaccuracy","class.mistake":"Mistake","class.miss":"Miss","class.blunder":"Blunder","dir.downloads":"{count} downloads","dir.likes":"{count} likes","dir.like":"Like","dir.liked":"Liked","dir.signInToLike":"Sign in with Lichess in the desktop app to like plugins.","dir.sort":"Sort","dir.sortFeatured":"Featured","dir.sortPopular":"Most downloaded","dir.sortLiked":"Most liked","dir.sortName":"Name","dir.by":"by","dir.popularCreator":"Popular creator","dir.official":"Official","dir.creators":"Creators","dir.plugins":"Plugins","dir.creatorPlugins":"{count} plugins","dir.viewCreator":"All plugins by {name}","dir.allCreators":"← All creators","dir.profile":"Profile","dir.installPromptTitle":"Install from Pawnshop?","dir.installPromptBody":`You followed a link to install "{name}" by {author}. Every directory plugin passed Outpost's review.`,"dir.installPromptMissing":'The plugin "{id}" is not in the directory. It may have been removed.',"dir.install":"Install","dir.cancel":"Cancel","settings.language":"Language","settings.languageHelp":"Translations cover the main screens. Anything not translated yet is shown in English.","settings.shareCounts":"Count my plugin installs","settings.shareCountsHelp":"Adds one to a plugin's public download count when you install it. Only a random device ID is sent, never your username."},Ee={"onboard.title":"Bienvenido a Outpost","onboard.subtitle":"Un entrenador gratuito para tus partidas de Lichess. Tres pasos rápidos y listo.","onboard.step":"Paso {n} de 3","onboard.language":"Idioma","onboard.usernameLabel":"Tu usuario de Lichess","onboard.usernameHelp":"Outpost lo usa para ponerte en la parte de abajo del tablero y crear tu perfil. Solo se envía a Lichess.","onboard.usernameRequired":"Escribe tu usuario de Lichess para continuar.","onboard.next":"Siguiente","onboard.back":"Atrás","onboard.skip":"Omitir por ahora","onboard.finish":"Terminar","onboard.ratingTitle":"¿Cómo quieres que se califiquen tus jugadas?","onboard.ratingHelp":"Elige tu nivel para que el entrenador espere lo adecuado de ti. Puedes cambiarlo en cualquier análisis.","onboard.levelAuto":"Según mi rating","onboard.levelAutoDesc":"Usa tu rating en cada partida. Lo mejor para la mayoría.","onboard.levelManual":"Calificarme con un nivel fijo","onboard.levelManualDesc":"Las jugadas se juzgan como si tuvieras {elo} de rating.","onboard.levelClassic":"Calificación estricta del motor","onboard.levelClassicDesc":"Cada jugada se compara con la mejor de Stockfish, sea cual sea tu rating.","onboard.firstTitle":"Analiza tus partidas recientes","onboard.firstHelp":"Outpost analiza tus últimas {count} partidas en este dispositivo para que tu perfil y tus hábitos estén listos desde ya. Tarda unos minutos.","onboard.firstStart":"Analizar mis últimas {count} partidas","import.placeholder":"Pega un enlace de Lichess, un ID de partida o un PGN","import.review":"Analizar","import.reanalyze":"Volver a analizar","import.pgnButton":"Pegar PGN","import.pgnTitle":"Analizar un PGN","import.pgnHelp":"Pega una partida terminada de cualquier sitio: sobre el tablero, un torneo u otra web.","import.pgnPlaceholder":`[White "Tú"]
[Black "Rival"]
[Result "1-0"]

1. e4 e5 2. Nf3 ...`,"import.openFile":"Abrir archivo .pgn","import.side":"Jugué con","import.sideAuto":"Encontrarme por nombre","import.white":"Blancas","import.black":"Negras","import.cancel":"Cancelar","import.analyzing":"Analizando tu partida con Stockfish 19 ({done}/{total} posiciones)...","gif.button":"Crear GIF","gif.title":"Crea un GIF de esta partida","gif.help":"Las jugadas llevan su icono de calificación y las brillantes laten en azul. Ideal para compartir.","gif.moves":"Jugadas","gif.allMoves":"Toda la partida","gif.keyMoments":"Solo momentos clave","gif.icons":"Iconos en","gif.iconsMine":"Mis jugadas","gif.iconsAll":"Ambos jugadores","gif.speed":"Velocidad","gif.slow":"Lenta","gif.normal":"Normal","gif.fast":"Rápida","gif.size":"Tamaño","gif.create":"Crear GIF","gif.creating":"Creando GIF… {pct}%","gif.ready":"Tu GIF está listo ({size}).","gif.download":"Descargar","gif.share":"Compartir","gif.close":"Cerrar","gif.failed":"No se pudo crear el GIF: {error}","gif.watermark":"Analizado con Outpost","class.brilliant":"Brillante","class.great":"Muy buena","class.best":"Mejor","class.excellent":"Excelente","class.good":"Buena","class.solid_missed_line":"Sólida (Elo)","class.book":"Teoría","class.forced":"Forzada","class.inaccuracy":"Imprecisión","class.mistake":"Error","class.miss":"Fallo","class.blunder":"Error grave","dir.downloads":"{count} descargas","dir.likes":"{count} me gusta","dir.like":"Me gusta","dir.liked":"Te gusta","dir.signInToLike":"Inicia sesión con Lichess en la app de escritorio para dar me gusta.","dir.sort":"Ordenar","dir.sortFeatured":"Destacados","dir.sortPopular":"Más descargados","dir.sortLiked":"Más gustados","dir.sortName":"Nombre","dir.by":"de","dir.popularCreator":"Creador popular","dir.official":"Oficial","dir.creators":"Creadores","dir.plugins":"Plugins","dir.creatorPlugins":"{count} plugins","dir.viewCreator":"Todos los plugins de {name}","dir.allCreators":"← Todos los creadores","dir.profile":"Perfil","dir.installPromptTitle":"¿Instalar desde Pawnshop?","dir.installPromptBody":'Abriste un enlace para instalar "{name}" de {author}. Todos los plugins del directorio pasaron la revisión de Outpost.',"dir.installPromptMissing":'El plugin "{id}" no está en el directorio. Puede que lo hayan retirado.',"dir.install":"Instalar","dir.cancel":"Cancelar","settings.language":"Idioma","settings.languageHelp":"Las traducciones cubren las pantallas principales. Lo que aún no está traducido aparece en inglés.","settings.shareCounts":"Contar mis instalaciones de plugins","settings.shareCountsHelp":"Suma uno al contador público de descargas cuando instalas un plugin. Solo se envía un ID aleatorio del dispositivo, nunca tu usuario."},Ie={"onboard.title":"Bem-vindo ao Outpost","onboard.subtitle":"Um treinador gratuito para suas partidas no Lichess. Três passos rápidos e pronto.","onboard.step":"Passo {n} de 3","onboard.language":"Idioma","onboard.usernameLabel":"Seu usuário do Lichess","onboard.usernameHelp":"O Outpost usa para colocar você na parte de baixo do tabuleiro e montar seu perfil. Ele só é enviado ao Lichess.","onboard.usernameRequired":"Digite seu usuário do Lichess para continuar.","onboard.next":"Próximo","onboard.back":"Voltar","onboard.skip":"Pular por enquanto","onboard.finish":"Concluir","onboard.ratingTitle":"Como seus lances devem ser avaliados?","onboard.ratingHelp":"Escolha seu nível para o treinador esperar o certo de você. Dá para mudar em qualquer análise.","onboard.levelAuto":"De acordo com meu rating","onboard.levelAutoDesc":"Usa seu rating em cada partida. O melhor para a maioria.","onboard.levelManual":"Avaliar com um nível fixo","onboard.levelManualDesc":"Os lances são julgados como se você tivesse rating {elo}.","onboard.levelClassic":"Avaliação rígida do motor","onboard.levelClassicDesc":"Cada lance é comparado com o melhor do Stockfish, seja qual for seu rating.","onboard.firstTitle":"Analise suas partidas recentes","onboard.firstHelp":"O Outpost analisa suas últimas {count} partidas neste aparelho para que seu perfil e seus hábitos fiquem prontos na hora. Leva alguns minutos.","onboard.firstStart":"Analisar minhas últimas {count} partidas","import.placeholder":"Cole um link do Lichess, um ID de partida ou um PGN","import.review":"Analisar","import.reanalyze":"Analisar de novo","import.pgnButton":"Colar PGN","import.pgnTitle":"Analisar um PGN","import.pgnHelp":"Cole uma partida terminada de qualquer lugar: no tabuleiro, num torneio ou em outro site.","import.pgnPlaceholder":`[White "Você"]
[Black "Adversário"]
[Result "1-0"]

1. e4 e5 2. Nf3 ...`,"import.openFile":"Abrir arquivo .pgn","import.side":"Joguei de","import.sideAuto":"Me encontrar pelo nome","import.white":"Brancas","import.black":"Pretas","import.cancel":"Cancelar","import.analyzing":"Analisando sua partida com o Stockfish 19 ({done}/{total} posições)...","gif.button":"Criar GIF","gif.title":"Crie um GIF desta partida","gif.help":"Os lances ganham o ícone da avaliação e os brilhantes pulsam em azul. Ótimo para compartilhar.","gif.moves":"Lances","gif.allMoves":"Partida inteira","gif.keyMoments":"Só momentos-chave","gif.icons":"Ícones em","gif.iconsMine":"Meus lances","gif.iconsAll":"Os dois jogadores","gif.speed":"Velocidade","gif.slow":"Lenta","gif.normal":"Normal","gif.fast":"Rápida","gif.size":"Tamanho","gif.create":"Criar GIF","gif.creating":"Criando GIF… {pct}%","gif.ready":"Seu GIF está pronto ({size}).","gif.download":"Baixar","gif.share":"Compartilhar","gif.close":"Fechar","gif.failed":"Não foi possível criar o GIF: {error}","gif.watermark":"Analisado com Outpost","class.brilliant":"Brilhante","class.great":"Ótimo","class.best":"Melhor","class.excellent":"Excelente","class.good":"Bom","class.solid_missed_line":"Sólido (Elo)","class.book":"Teoria","class.forced":"Forçado","class.inaccuracy":"Imprecisão","class.mistake":"Erro","class.miss":"Chance perdida","class.blunder":"Erro grave","dir.downloads":"{count} downloads","dir.likes":"{count} curtidas","dir.like":"Curtir","dir.liked":"Curtido","dir.signInToLike":"Entre com o Lichess no app para computador para curtir plugins.","dir.sort":"Ordenar","dir.sortFeatured":"Destaques","dir.sortPopular":"Mais baixados","dir.sortLiked":"Mais curtidos","dir.sortName":"Nome","dir.by":"por","dir.popularCreator":"Criador popular","dir.official":"Oficial","dir.creators":"Criadores","dir.plugins":"Plugins","dir.creatorPlugins":"{count} plugins","dir.viewCreator":"Todos os plugins de {name}","dir.allCreators":"← Todos os criadores","dir.profile":"Perfil","dir.installPromptTitle":"Instalar pela Pawnshop?","dir.installPromptBody":'Você abriu um link para instalar "{name}" de {author}. Todos os plugins do diretório passaram pela revisão do Outpost.',"dir.installPromptMissing":'O plugin "{id}" não está no diretório. Ele pode ter sido removido.',"dir.install":"Instalar","dir.cancel":"Cancelar","settings.language":"Idioma","settings.languageHelp":"As traduções cobrem as telas principais. O que ainda não foi traduzido aparece em inglês.","settings.shareCounts":"Contar minhas instalações de plugins","settings.shareCountsHelp":"Soma um ao contador público de downloads quando você instala um plugin. Só é enviado um ID aleatório do aparelho, nunca seu usuário."},Le={"onboard.title":"Bienvenue sur Outpost","onboard.subtitle":"Un coach gratuit pour vos parties Lichess. Trois étapes rapides et c’est prêt.","onboard.step":"Étape {n} sur 3","onboard.language":"Langue","onboard.usernameLabel":"Votre pseudo Lichess","onboard.usernameHelp":"Outpost s’en sert pour vous placer en bas de l’échiquier et construire votre profil. Il n’est envoyé qu’à Lichess.","onboard.usernameRequired":"Saisissez votre pseudo Lichess pour continuer.","onboard.next":"Suivant","onboard.back":"Retour","onboard.skip":"Plus tard","onboard.finish":"Terminer","onboard.ratingTitle":"Comment noter vos coups ?","onboard.ratingHelp":"Choisissez votre niveau pour que le coach attende ce qu’il faut de vous. Modifiable dans chaque analyse.","onboard.levelAuto":"Selon mon classement","onboard.levelAutoDesc":"Utilise votre classement dans chaque partie. Le meilleur choix pour la plupart.","onboard.levelManual":"Me noter à un niveau fixe","onboard.levelManualDesc":"Les coups sont jugés comme si vous étiez classé {elo}.","onboard.levelClassic":"Notation stricte du moteur","onboard.levelClassicDesc":"Chaque coup est comparé au meilleur coup de Stockfish, quel que soit votre classement.","onboard.firstTitle":"Analysez vos parties récentes","onboard.firstHelp":"Outpost analyse vos {count} dernières parties sur cet appareil pour que votre profil et vos habitudes soient prêts tout de suite. Cela prend quelques minutes.","onboard.firstStart":"Analyser mes {count} dernières parties","import.placeholder":"Collez un lien Lichess, un ID de partie ou un PGN","import.review":"Analyser","import.reanalyze":"Réanalyser","import.pgnButton":"Coller un PGN","import.pgnTitle":"Analyser un PGN","import.pgnHelp":"Collez une partie terminée de n’importe où : sur l’échiquier, en tournoi ou sur un autre site.","import.pgnPlaceholder":`[White "Vous"]
[Black "Adversaire"]
[Result "1-0"]

1. e4 e5 2. Nf3 ...`,"import.openFile":"Ouvrir un fichier .pgn","import.side":"J’avais","import.sideAuto":"Me trouver par mon nom","import.white":"Les Blancs","import.black":"Les Noirs","import.cancel":"Annuler","import.analyzing":"Analyse de votre partie avec Stockfish 19 ({done}/{total} positions)...","gif.button":"Créer un GIF","gif.title":"Créer un GIF de cette partie","gif.help":"Les coups portent leur icône de note et les coups brillants pulsent en bleu. Idéal à partager.","gif.moves":"Coups","gif.allMoves":"Toute la partie","gif.keyMoments":"Moments clés seulement","gif.icons":"Icônes sur","gif.iconsMine":"Mes coups","gif.iconsAll":"Les deux joueurs","gif.speed":"Vitesse","gif.slow":"Lente","gif.normal":"Normale","gif.fast":"Rapide","gif.size":"Taille","gif.create":"Créer le GIF","gif.creating":"Création du GIF… {pct} %","gif.ready":"Votre GIF est prêt ({size}).","gif.download":"Télécharger","gif.share":"Partager","gif.close":"Fermer","gif.failed":"Impossible de créer le GIF : {error}","gif.watermark":"Analysé avec Outpost","class.brilliant":"Brillant","class.great":"Très bon","class.best":"Meilleur","class.excellent":"Excellent","class.good":"Bon","class.solid_missed_line":"Solide (Elo)","class.book":"Théorie","class.forced":"Forcé","class.inaccuracy":"Imprécision","class.mistake":"Erreur","class.miss":"Occasion manquée","class.blunder":"Gaffe","dir.downloads":"{count} téléchargements","dir.likes":"{count} j’aime","dir.like":"J’aime","dir.liked":"Aimé","dir.signInToLike":"Connectez-vous avec Lichess dans l’application de bureau pour aimer des plugins.","dir.sort":"Trier","dir.sortFeatured":"À la une","dir.sortPopular":"Plus téléchargés","dir.sortLiked":"Plus aimés","dir.sortName":"Nom","dir.by":"par","dir.popularCreator":"Créateur populaire","dir.official":"Officiel","dir.creators":"Créateurs","dir.plugins":"Plugins","dir.creatorPlugins":"{count} plugins","dir.viewCreator":"Tous les plugins de {name}","dir.allCreators":"← Tous les créateurs","dir.profile":"Profil","dir.installPromptTitle":"Installer depuis Pawnshop ?","dir.installPromptBody":"Vous avez suivi un lien pour installer « {name} » de {author}. Tous les plugins de l’annuaire ont passé la vérification d’Outpost.","dir.installPromptMissing":"Le plugin « {id} » n’est pas dans l’annuaire. Il a peut-être été retiré.","dir.install":"Installer","dir.cancel":"Annuler","settings.language":"Langue","settings.languageHelp":"Les traductions couvrent les écrans principaux. Le reste s’affiche en anglais.","settings.shareCounts":"Compter mes installations de plugins","settings.shareCountsHelp":"Ajoute un au compteur public de téléchargements quand vous installez un plugin. Seul un identifiant aléatoire de l’appareil est envoyé, jamais votre pseudo."},Oe={"onboard.title":"Willkommen bei Outpost","onboard.subtitle":"Ein kostenloser Trainer für deine Lichess-Partien. Drei kurze Schritte und du bist startklar.","onboard.step":"Schritt {n} von 3","onboard.language":"Sprache","onboard.usernameLabel":"Dein Lichess-Benutzername","onboard.usernameHelp":"Outpost stellt dich damit unten aufs Brett und baut dein Profil auf. Er wird nur an Lichess gesendet.","onboard.usernameRequired":"Gib deinen Lichess-Benutzernamen ein, um fortzufahren.","onboard.next":"Weiter","onboard.back":"Zurück","onboard.skip":"Später","onboard.finish":"Fertig","onboard.ratingTitle":"Wie sollen deine Züge bewertet werden?","onboard.ratingHelp":"Wähle dein Niveau, damit der Trainer das Richtige von dir erwartet. Du kannst es in jeder Analyse ändern.","onboard.levelAuto":"Passend zu meiner Wertung","onboard.levelAutoDesc":"Nutzt deine Wertung in jeder Partie. Für die meisten am besten.","onboard.levelManual":"Mit festem Niveau bewerten","onboard.levelManualDesc":"Züge werden bewertet, als hättest du eine Wertung von {elo}.","onboard.levelClassic":"Strenge Engine-Bewertung","onboard.levelClassicDesc":"Jeder Zug wird mit dem besten Zug von Stockfish verglichen, egal welche Wertung du hast.","onboard.firstTitle":"Analysiere deine letzten Partien","onboard.firstHelp":"Outpost analysiert deine letzten {count} Partien auf diesem Gerät, damit dein Profil und deine Gewohnheiten sofort bereit sind. Das dauert ein paar Minuten.","onboard.firstStart":"Meine letzten {count} Partien analysieren","import.placeholder":"Lichess-Link, Partie-ID oder PGN einfügen","import.review":"Analysieren","import.reanalyze":"Neu analysieren","import.pgnButton":"PGN einfügen","import.pgnTitle":"Eine PGN analysieren","import.pgnHelp":"Füge eine beendete Partie von überall ein: am Brett, aus einem Turnier oder von einer anderen Seite.","import.pgnPlaceholder":`[White "Du"]
[Black "Gegner"]
[Result "1-0"]

1. e4 e5 2. Nf3 ...`,"import.openFile":".pgn-Datei öffnen","import.side":"Ich spielte","import.sideAuto":"Mich am Namen erkennen","import.white":"Weiß","import.black":"Schwarz","import.cancel":"Abbrechen","import.analyzing":"Deine Partie wird mit Stockfish 19 analysiert ({done}/{total} Stellungen)...","gif.button":"GIF erstellen","gif.title":"Ein GIF dieser Partie erstellen","gif.help":"Züge bekommen ihr Bewertungssymbol und brillante Züge pulsieren blau. Ideal zum Teilen.","gif.moves":"Züge","gif.allMoves":"Ganze Partie","gif.keyMoments":"Nur Schlüsselmomente","gif.icons":"Symbole bei","gif.iconsMine":"Meinen Zügen","gif.iconsAll":"Beiden Spielern","gif.speed":"Tempo","gif.slow":"Langsam","gif.normal":"Normal","gif.fast":"Schnell","gif.size":"Größe","gif.create":"GIF erstellen","gif.creating":"GIF wird erstellt… {pct} %","gif.ready":"Dein GIF ist fertig ({size}).","gif.download":"Herunterladen","gif.share":"Teilen","gif.close":"Schließen","gif.failed":"Das GIF konnte nicht erstellt werden: {error}","gif.watermark":"Analysiert mit Outpost","class.brilliant":"Brillant","class.great":"Großartig","class.best":"Bester","class.excellent":"Exzellent","class.good":"Gut","class.solid_missed_line":"Solide (Elo)","class.book":"Theorie","class.forced":"Erzwungen","class.inaccuracy":"Ungenauigkeit","class.mistake":"Fehler","class.miss":"Verpasst","class.blunder":"Patzer","dir.downloads":"{count} Downloads","dir.likes":"{count} Likes","dir.like":"Gefällt mir","dir.liked":"Gefällt dir","dir.signInToLike":"Melde dich in der Desktop-App mit Lichess an, um Plugins zu liken.","dir.sort":"Sortieren","dir.sortFeatured":"Empfohlen","dir.sortPopular":"Meiste Downloads","dir.sortLiked":"Meiste Likes","dir.sortName":"Name","dir.by":"von","dir.popularCreator":"Beliebter Ersteller","dir.official":"Offiziell","dir.creators":"Ersteller","dir.plugins":"Plugins","dir.creatorPlugins":"{count} Plugins","dir.viewCreator":"Alle Plugins von {name}","dir.allCreators":"← Alle Ersteller","dir.profile":"Profil","dir.installPromptTitle":"Aus Pawnshop installieren?","dir.installPromptBody":"Du bist einem Link gefolgt, um „{name}“ von {author} zu installieren. Alle Plugins im Verzeichnis wurden von Outpost geprüft.","dir.installPromptMissing":"Das Plugin „{id}“ ist nicht im Verzeichnis. Es wurde vielleicht entfernt.","dir.install":"Installieren","dir.cancel":"Abbrechen","settings.language":"Sprache","settings.languageHelp":"Die Übersetzungen decken die wichtigsten Bildschirme ab. Noch nicht Übersetztes erscheint auf Englisch.","settings.shareCounts":"Meine Plugin-Installationen zählen","settings.shareCountsHelp":"Erhöht den öffentlichen Download-Zähler eines Plugins um eins, wenn du es installierst. Gesendet wird nur eine zufällige Geräte-ID, nie dein Benutzername."},Be={"onboard.title":"Добро пожаловать в Outpost","onboard.subtitle":"Бесплатный тренер для ваших партий на Lichess. Три быстрых шага — и всё готово.","onboard.step":"Шаг {n} из 3","onboard.language":"Язык","onboard.usernameLabel":"Ваш ник на Lichess","onboard.usernameHelp":"Outpost использует его, чтобы показывать вас внизу доски и составлять ваш профиль. Он отправляется только на Lichess.","onboard.usernameRequired":"Введите ник на Lichess, чтобы продолжить.","onboard.next":"Далее","onboard.back":"Назад","onboard.skip":"Пропустить","onboard.finish":"Готово","onboard.ratingTitle":"Как оценивать ваши ходы?","onboard.ratingHelp":"Выберите уровень, чтобы тренер ждал от вас подходящего. Его можно изменить в любом разборе.","onboard.levelAuto":"По моему рейтингу","onboard.levelAutoDesc":"Учитывает ваш рейтинг в каждой партии. Подходит большинству.","onboard.levelManual":"Оценивать на фиксированном уровне","onboard.levelManualDesc":"Ходы оцениваются так, будто ваш рейтинг {elo}.","onboard.levelClassic":"Строгая оценка движком","onboard.levelClassicDesc":"Каждый ход сравнивается с лучшим ходом Stockfish, независимо от рейтинга.","onboard.firstTitle":"Разберите последние партии","onboard.firstHelp":"Outpost разберёт ваши последние {count} партий на этом устройстве, чтобы профиль и привычки были готовы сразу. Это займёт несколько минут.","onboard.firstStart":"Разобрать последние {count} партий","import.placeholder":"Вставьте ссылку Lichess, ID партии или PGN","import.review":"Разобрать","import.reanalyze":"Разобрать заново","import.pgnButton":"Вставить PGN","import.pgnTitle":"Разбор PGN","import.pgnHelp":"Вставьте завершённую партию откуда угодно: за доской, с турнира или с другого сайта.","import.pgnPlaceholder":`[White "Вы"]
[Black "Соперник"]
[Result "1-0"]

1. e4 e5 2. Nf3 ...`,"import.openFile":"Открыть файл .pgn","import.side":"Я играл","import.sideAuto":"Найти меня по имени","import.white":"Белыми","import.black":"Чёрными","import.cancel":"Отмена","import.analyzing":"Stockfish 19 разбирает вашу партию ({done}/{total} позиций)...","gif.button":"Сделать GIF","gif.title":"GIF этой партии","gif.help":"У ходов есть значки оценки, а блестящие ходы пульсируют синим. Удобно, чтобы делиться.","gif.moves":"Ходы","gif.allMoves":"Вся партия","gif.keyMoments":"Только ключевые моменты","gif.icons":"Значки у","gif.iconsMine":"Моих ходов","gif.iconsAll":"Обоих игроков","gif.speed":"Скорость","gif.slow":"Медленно","gif.normal":"Обычно","gif.fast":"Быстро","gif.size":"Размер","gif.create":"Создать GIF","gif.creating":"Создаём GIF… {pct}%","gif.ready":"GIF готов ({size}).","gif.download":"Скачать","gif.share":"Поделиться","gif.close":"Закрыть","gif.failed":"Не удалось создать GIF: {error}","gif.watermark":"Разобрано в Outpost","class.brilliant":"Блестящий","class.great":"Отличный","class.best":"Лучший","class.excellent":"Превосходный","class.good":"Хороший","class.solid_missed_line":"Надёжный (Elo)","class.book":"Теория","class.forced":"Вынужденный","class.inaccuracy":"Неточность","class.mistake":"Ошибка","class.miss":"Упущение","class.blunder":"Зевок","dir.downloads":"Загрузок: {count}","dir.likes":"Лайков: {count}","dir.like":"Нравится","dir.liked":"Вам нравится","dir.signInToLike":"Войдите через Lichess в приложении для компьютера, чтобы ставить лайки.","dir.sort":"Сортировка","dir.sortFeatured":"Рекомендуемые","dir.sortPopular":"Больше всего загрузок","dir.sortLiked":"Больше всего лайков","dir.sortName":"Название","dir.by":"автор:","dir.popularCreator":"Популярный автор","dir.official":"Официальный","dir.creators":"Авторы","dir.plugins":"Плагины","dir.creatorPlugins":"Плагинов: {count}","dir.viewCreator":"Все плагины автора {name}","dir.allCreators":"← Все авторы","dir.profile":"Профиль","dir.installPromptTitle":"Установить из Pawnshop?","dir.installPromptBody":"Вы перешли по ссылке, чтобы установить «{name}» (автор: {author}). Все плагины каталога прошли проверку Outpost.","dir.installPromptMissing":"Плагина «{id}» нет в каталоге. Возможно, его удалили.","dir.install":"Установить","dir.cancel":"Отмена","settings.language":"Язык","settings.languageHelp":"Переведены основные экраны. Остальное пока показывается на английском.","settings.shareCounts":"Учитывать мои установки плагинов","settings.shareCountsHelp":"Добавляет единицу к публичному счётчику загрузок плагина при установке. Отправляется только случайный ID устройства, а не ваш ник."},_e={en:$,es:Ee,pt:Ie,fr:Le,de:Oe,ru:Be},V="outpost.language.v1",j="outpost-language-changed";function R(t){return typeof t=="string"&&Te.some(o=>o.code===t)}function Fe(t){for(const o of t??[]){const e=String(o).toLowerCase().split(/[-_]/)[0];if(R(e))return e}return"en"}function qe(){var t;try{const o=window.localStorage.getItem(V);if(R(o))return o}catch{}return typeof navigator<"u"?Fe((t=navigator.languages)!=null&&t.length?navigator.languages:[navigator.language]):"en"}function Ge(t){try{window.localStorage.setItem(V,t)}catch{}try{window.dispatchEvent(new CustomEvent(j,{detail:t}))}catch{}}function Me(t,o,e={}){var s;return(((s=_e[t])==null?void 0:s[o])??$[o]??o).replace(/\{(\w+)\}/g,(i,p)=>Object.prototype.hasOwnProperty.call(e,p)?String(e[p]):i)}const Q={move:"Move.mp3",capture:"Capture.mp3",notify:"GenericNotify.mp3",confirmation:"Confirmation.mp3",error:"Error.mp3"},Re={move:"move",capture:"capture",check:"notify",castle:"move",promote:"confirmation",checkmate:"notify",brilliant:"confirmation",blunder:"error",notify:"notify",confirmation:"confirmation"};let B=null;const H=new Map,N=new Map,_=new Map,D=new Map;let K=!1,J=!1,A=null;function X(t){var e;const o=`sounds/${Q[t]}`;return typeof chrome<"u"&&((e=chrome.runtime)!=null&&e.getURL)?chrome.runtime.getURL(o):`./${o}`}function L(){if(typeof window>"u")return null;if(!B){const t=window.AudioContext||window.webkitAudioContext;t&&(B=new t)}return B&&B.state==="suspended"&&B.resume().catch(()=>{}),B}function z(){if(K||typeof window>"u")return;K=!0;const t=()=>{const o=L();o&&o.state==="suspended"&&o.resume().catch(()=>{}),re()};window.addEventListener("pointerdown",t,{once:!0,passive:!0}),window.addEventListener("keydown",t,{once:!0,passive:!0})}function ee(){var t,o;J||typeof window>"u"||(J=!0,window.addEventListener("lichessclient-sounds-updated",e=>{A=e.detail??U()}),window.addEventListener("storage",e=>{(e.key===pe||e.key===fe)&&(A=U())}),typeof chrome<"u"&&((t=chrome.storage)!=null&&t.local)&&(chrome.storage.local.get([M],e=>{const n=e[M];n&&n.clips&&(!A||Object.keys(A.clips).length===0)&&(A=n)}),(o=chrome.storage.onChanged)==null||o.addListener((e,n)=>{n==="local"&&e[M]&&(A=e[M].newValue??{packIds:[],packNames:[],clips:{},sources:{}})})))}function te(){return ee(),A||(A=U()),A}function ze(t){if(typeof window>"u")return null;const e=window.__lichessClientSoundOverrides;if(!e||e.size===0)return null;let n=null;for(const s of e.values()){const i=s==null?void 0:s[t];i&&(i.url||i.synth)&&(n=i)}return n}async function ne(t){const o=H.get(t);if(o)return o;const e=N.get(t);if(e)return e;const n=L();if(!n)return null;const s=fetch(X(t)).then(i=>{if(!i.ok)throw new Error(`HTTP ${i.status}`);return i.arrayBuffer()}).then(i=>n.decodeAudioData(i)).then(i=>(H.set(t,i),i)).catch(()=>null).finally(()=>{N.delete(t)});return N.set(t,s),s}async function oe(t){if(!Y(t))return null;const o=_.get(t);if(o)return o;const e=D.get(t);if(e)return e;const n=L();if(!n)return null;const s=fetch(t,{credentials:"omit",mode:"cors"}).then(i=>{if(!i.ok)throw new Error(`HTTP ${i.status}`);return i.arrayBuffer()}).then(i=>n.decodeAudioData(i)).then(i=>{if(_.size>48){const p=_.keys().next().value;p!==void 0&&_.delete(p)}return _.set(t,i),i}).catch(()=>null).finally(()=>{D.delete(t)});return D.set(t,s),s}function l(t,o){const e=t.currentTime+(o.delay??0),n=t.createOscillator(),s=t.createGain();if(n.type=o.type,n.frequency.setValueAtTime(o.startFreq,e),o.endFreq&&o.endFreq!==o.startFreq&&n.frequency.exponentialRampToValueAtTime(Math.max(20,o.endFreq),e+o.duration),s.gain.setValueAtTime(1e-4,e),s.gain.linearRampToValueAtTime(Math.min(1,o.gain),e+Math.min(.008,o.duration*.2)),s.gain.exponentialRampToValueAtTime(1e-4,e+o.duration),o.filterFreq){const i=t.createBiquadFilter();i.type="lowpass",i.frequency.setValueAtTime(o.filterFreq,e),n.connect(i),i.connect(s)}else n.connect(s);s.connect(t.destination),n.start(e),n.stop(e+o.duration+.02)}function E(t,o){const e=t.currentTime+(o.delay??0),n=Math.max(1,Math.floor(t.sampleRate*o.duration)),s=t.createBuffer(1,n,t.sampleRate),i=s.getChannelData(0);for(let k=0;k<n;k++)i[k]=(Math.random()*2-1)*Math.exp(-k/n*4);const p=t.createBufferSource();p.buffer=s;const w=t.createBiquadFilter();w.type=o.filterType??"lowpass",w.frequency.setValueAtTime(o.filterFreq,e);const x=t.createGain();x.gain.setValueAtTime(Math.min(1,o.gain),e),x.gain.exponentialRampToValueAtTime(1e-4,e+o.duration),p.connect(w),w.connect(x),x.connect(t.destination),p.start(e)}function Ne(t,o=1){const e=L();if(!e)return!1;e.state==="suspended"&&e.resume().catch(()=>{});const n=Math.max(.05,Math.min(1.5,o));switch(t){case"thud_move":return l(e,{type:"sine",startFreq:165,endFreq:52,duration:.085,gain:.65*n,filterFreq:420}),E(e,{duration:.045,gain:.25*n,filterType:"lowpass",filterFreq:550}),!0;case"thud_capture":return l(e,{type:"triangle",startFreq:210,endFreq:44,duration:.13,gain:.85*n,filterFreq:520}),E(e,{duration:.075,gain:.45*n,filterType:"bandpass",filterFreq:680}),!0;case"thud_check":return l(e,{type:"triangle",startFreq:310,endFreq:85,duration:.11,gain:.7*n}),l(e,{type:"sine",startFreq:520,endFreq:260,delay:.03,duration:.12,gain:.4*n}),!0;case"thud_castle":return l(e,{type:"sine",startFreq:160,endFreq:52,duration:.075,gain:.6*n}),l(e,{type:"sine",startFreq:185,endFreq:58,delay:.085,duration:.09,gain:.7*n}),!0;case"thud_promote":return l(e,{type:"sine",startFreq:180,endFreq:65,duration:.09,gain:.65*n}),l(e,{type:"triangle",startFreq:440,endFreq:660,delay:.05,duration:.18,gain:.35*n}),!0;case"thud_checkmate":return l(e,{type:"sine",startFreq:140,endFreq:32,duration:.32,gain:.95*n,filterFreq:360}),E(e,{duration:.14,gain:.55*n,filterType:"lowpass",filterFreq:500}),!0;case"thud_brilliant":return l(e,{type:"sine",startFreq:170,endFreq:60,duration:.09,gain:.55*n}),l(e,{type:"sine",startFreq:587,endFreq:880,delay:.04,duration:.24,gain:.36*n}),!0;case"thud_blunder":return l(e,{type:"sawtooth",startFreq:135,endFreq:58,duration:.22,gain:.45*n,filterFreq:320}),!0;case"retro_move":return l(e,{type:"square",startFreq:330,endFreq:440,duration:.055,gain:.24*n}),!0;case"retro_capture":return l(e,{type:"square",startFreq:520,endFreq:160,duration:.095,gain:.3*n}),E(e,{duration:.055,gain:.22*n,filterType:"highpass",filterFreq:1400}),!0;case"retro_check":return l(e,{type:"square",startFreq:740,duration:.06,gain:.28*n}),l(e,{type:"square",startFreq:988,delay:.065,duration:.09,gain:.28*n}),!0;case"retro_castle":return l(e,{type:"square",startFreq:262,duration:.05,gain:.24*n}),l(e,{type:"square",startFreq:330,delay:.055,duration:.05,gain:.24*n}),l(e,{type:"square",startFreq:523,delay:.11,duration:.08,gain:.26*n}),!0;case"retro_promote":return[523,659,784,1046].forEach((s,i)=>l(e,{type:"square",startFreq:s,delay:i*.055,duration:.08,gain:.24*n})),!0;case"retro_checkmate":return[523,659,784,1046,784,1046].forEach((s,i)=>l(e,{type:"square",startFreq:s,delay:i*.075,duration:i===5?.28:.07,gain:.26*n})),!0;case"retro_brilliant":return l(e,{type:"square",startFreq:988,duration:.07,gain:.26*n}),l(e,{type:"square",startFreq:1319,delay:.075,duration:.18,gain:.28*n}),!0;case"retro_blunder":return l(e,{type:"sawtooth",startFreq:290,endFreq:145,duration:.12,gain:.28*n}),l(e,{type:"sawtooth",startFreq:195,endFreq:92,delay:.12,duration:.22,gain:.3*n}),!0;case"anime_move":return E(e,{duration:.08,gain:.38*n,filterType:"bandpass",filterFreq:2200}),l(e,{type:"sine",startFreq:680,endFreq:220,duration:.075,gain:.25*n}),!0;case"anime_capture":return l(e,{type:"sawtooth",startFreq:280,endFreq:48,duration:.16,gain:.55*n,filterFreq:900}),E(e,{duration:.09,gain:.5*n,filterType:"bandpass",filterFreq:1350}),!0;case"anime_check":return l(e,{type:"sine",startFreq:880,endFreq:2200,duration:.18,gain:.42*n}),l(e,{type:"triangle",startFreq:1320,endFreq:2640,delay:.03,duration:.16,gain:.28*n}),!0;case"anime_castle":return l(e,{type:"sawtooth",startFreq:220,endFreq:660,duration:.18,gain:.28*n,filterFreq:1600}),l(e,{type:"sine",startFreq:440,endFreq:880,delay:.05,duration:.18,gain:.3*n}),!0;case"anime_promote":return[587,784,988,1175,1568].forEach((s,i)=>l(e,{type:"sine",startFreq:s,delay:i*.045,duration:.16,gain:.28*n})),!0;case"anime_checkmate":return l(e,{type:"sine",startFreq:145,endFreq:28,duration:.55,gain:.95*n}),l(e,{type:"sawtooth",startFreq:95,endFreq:32,duration:.42,gain:.4*n,filterFreq:240}),E(e,{duration:.16,gain:.42*n,filterType:"lowpass",filterFreq:750}),!0;case"anime_brilliant":return[784,1046,1319,1568].forEach((s,i)=>l(e,{type:"triangle",startFreq:s,delay:i*.05,duration:.22,gain:.32*n})),!0;case"anime_blunder":return l(e,{type:"sine",startFreq:115,endFreq:34,duration:.48,gain:.95*n}),l(e,{type:"triangle",startFreq:82,endFreq:30,duration:.42,gain:.55*n,filterFreq:190}),E(e,{duration:.09,gain:.32*n,filterType:"lowpass",filterFreq:400}),!0;case"crystal_move":return l(e,{type:"sine",startFreq:698,endFreq:660,duration:.09,gain:.25*n}),!0;case"crystal_capture":return l(e,{type:"sine",startFreq:988,endFreq:784,duration:.13,gain:.3*n}),l(e,{type:"triangle",startFreq:1480,duration:.09,gain:.16*n}),!0;case"crystal_check":return l(e,{type:"sine",startFreq:1046,duration:.12,gain:.28*n}),l(e,{type:"sine",startFreq:1319,delay:.06,duration:.16,gain:.28*n}),!0;case"crystal_castle":return l(e,{type:"sine",startFreq:659,duration:.09,gain:.24*n}),l(e,{type:"sine",startFreq:880,delay:.07,duration:.14,gain:.26*n}),!0;case"crystal_promote":return[659,880,1175,1319].forEach((s,i)=>l(e,{type:"sine",startFreq:s,delay:i*.05,duration:.2,gain:.25*n})),!0;case"crystal_checkmate":return[523,659,784,1046,1319].forEach((s,i)=>l(e,{type:"sine",startFreq:s,delay:i*.06,duration:.35,gain:.26*n})),!0;case"crystal_brilliant":return l(e,{type:"sine",startFreq:1046,duration:.24,gain:.28*n}),l(e,{type:"sine",startFreq:1568,delay:.04,duration:.28,gain:.26*n}),!0;case"crystal_blunder":return l(e,{type:"triangle",startFreq:311,endFreq:233,duration:.22,gain:.3*n}),l(e,{type:"sine",startFreq:294,endFreq:220,delay:.04,duration:.24,gain:.25*n}),!0}}function G(t,o=1){const e=Math.max(.05,Math.min(1.5,o*(t.gain??1)));if(t.url&&Y(t.url)){const n=L(),s=_.get(t.url);if(n&&s){n.state==="suspended"&&n.resume().catch(()=>{});const i=n.createBufferSource(),p=n.createGain();return i.buffer=s,p.gain.setValueAtTime(Math.min(1.5,e),n.currentTime),i.connect(p),p.connect(n.destination),i.start(0),!0}if(oe(t.url),typeof Audio<"u")try{const i=new Audio(t.url);return i.volume=Math.min(1,Math.max(0,e)),i.play().catch(()=>{}),!0}catch{}}return t.synth?Ne(t.synth,e):!1}function De(t,o=1){z();const e=L(),n=H.get(t);if(e&&n){e.state==="suspended"&&e.resume().catch(()=>{});const s=e.createBufferSource(),i=e.createGain();s.buffer=n,i.gain.setValueAtTime(o,e.currentTime),s.connect(i),i.connect(e.destination),s.start(0);return}if(ne(t),typeof Audio<"u")try{const s=new Audio(X(t));s.volume=Math.min(1,Math.max(0,o)),s.play().catch(()=>{})}catch{}}function re(){ee();for(const o of Object.keys(Q))ne(o);const t=te();for(const o of Object.values(t.clips))o!=null&&o.url&&oe(o.url)}function C(t,o=1){z();const e=ze(t);if(e&&G(e,o))return;const s=te().clips[t];s&&G(s,o)||De(Re[t],o)}function Ze(t,o=1){z(),G(t,o)}function Ye(t,o=1){z();const e=["move","capture","brilliant"];let n=0;for(const s of e){const i=t[s];if(i){const p=n;window.setTimeout(()=>G(i,o),p),n+=260}}if(n===0){const s=Object.values(t).find(i=>!!(i&&(i.url||i.synth)));s&&G(s,o)}}function $e(){const t=L();t&&t.state==="suspended"&&t.resume().catch(()=>{}),re(),C("confirmation",.9)}function Qe(t,o){if(t.includes("#")){C("checkmate",1);return}if(o==="brilliant"||o==="great"){C("brilliant",1);return}if(o==="blunder"){C("blunder",.95);return}if(t.includes("=")){C("promote",1);return}if(t==="O-O"||t==="O-O-O"||t.startsWith("O-O")){C("castle",1);return}if(t.includes("+")){C("check",1);return}if(t.includes("x")){C("capture",1);return}C("move",1)}function Xe(){const[t,o]=q.useState(()=>qe());q.useEffect(()=>{const s=p=>{const w=p.detail;R(w)&&o(w)},i=p=>{p.key===V&&R(p.newValue)&&o(p.newValue)};return window.addEventListener(j,s),window.addEventListener("storage",i),()=>{window.removeEventListener(j,s),window.removeEventListener("storage",i)}},[]),q.useEffect(()=>{document.documentElement.lang=t},[t]);const e=q.useCallback(s=>{Ge(s),o(s)},[]),n=q.useCallback((s,i)=>Me(t,s,i),[t]);return{language:t,setLanguage:e,t:n}}const ie="outpost.reviewSettings.v1";function se(){var t;return typeof chrome<"u"&&!!((t=chrome.storage)!=null&&t.sync)}function ae(){try{const t=window.localStorage.getItem(ie),o=t?JSON.parse(t):{};return o&&typeof o=="object"?o:{}}catch{return{}}}function Z(t){const o={};(t.mode==="classic"||t.mode==="elo-auto"||t.mode==="elo-manual")&&(o.mode=t.mode);const e=Number(t.manualElo);return Number.isFinite(e)&&e>=100&&e<=3200&&(o.manualElo=Math.round(e)),(t.explanationStyle==="detailed"||t.explanationStyle==="simple")&&(o.explanationStyle=t.explanationStyle),typeof t.lichessUsername=="string"&&(o.lichessUsername=t.lichessUsername),o}function et(){const t=Z(ae());return se()?new Promise(o=>{chrome.storage.sync.get(["mode","manualElo","explanationStyle","lichessUsername"],e=>{o({...t,...Z(e??{})})})}):Promise.resolve(t)}function tt(t){try{window.localStorage.setItem(ie,JSON.stringify({...ae(),...t}))}catch{}se()&&chrome.storage.sync.set(t)}const Ue="outpost.onboarded.v1";function nt(){try{window.localStorage.setItem(Ue,"1")}catch{}}export{We as E,Te as L,He as M,Ze as a,Je as b,ve as c,R as d,Qe as e,Ke as f,$e as g,re as h,Ve as i,et as l,nt as m,Ye as p,tt as s,Xe as u};
