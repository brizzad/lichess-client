/**
 * JavaScript injected into the Android in-app Lichess WebView.
 * Mirrors the desktop/browser extension Fair Play Guardrail:
 * - NEVER injects on live / in-progress games.
 * - Injects a touch-friendly green "Game Review" button on finished or archived games.
 * - Sends `{ type: 'OPEN_REVIEW', gameId }` to React Native via `window.ReactNativeWebView.postMessage`
 *   so Game Review opens seamlessly inside the same app without leaving Lichess.
 */
export const LICHESS_ANDROID_INJECT_JS = `
(function() {
  if (window.__lichessReviewInjected) return;
  window.__lichessReviewInjected = true;

  var BUTTON_ID = 'lichessreview-android-btn';
  var DASHER_CLIENT_BTN_ID = 'lichessclient-dasher-btn';
  function injectDasherClientButton() {
    var links = document.querySelector('#dasher_app .links');
    if (!links) return;
    var prefs = links.querySelector('a[href="/account/profile"]') ||
      links.querySelector('a[href^="/account/preferences"]');
    if (!prefs) return;
    var existing = document.getElementById(DASHER_CLIENT_BTN_ID);
    if (existing) {
      if (existing.previousElementSibling !== prefs) {
        prefs.insertAdjacentElement('afterend', existing);
      }
      return;
    }
    var cbtn = document.createElement('button');
    cbtn.id = DASHER_CLIENT_BTN_ID;
    cbtn.type = 'button';
    cbtn.className = 'text';
    cbtn.setAttribute('data-icon', '\\ue05b');
    cbtn.textContent = 'Lichess Client';
    cbtn.addEventListener('click', function(ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'OPEN_CLIENT' }));
      }
    });
    prefs.insertAdjacentElement('afterend', cbtn);
  }
  var NON_GAME_SEGMENTS = {
    game: 1, export: 1, analysis: 1, white: 1, black: 1,
    login: 1, signup: 1, inbox: 1, learn: 1, practice: 1,
    study: 1, training: 1, tv: 1, watch: 1, tournament: 1,
    swiss: 1, simul: 1, broadcast: 1, player: 1, team: 1,
    forum: 1, blog: 1, editor: 1, paste: 1, account: 1,
    preferences: 1, api: 1
  };

  function extractGameId(href) {
    try {
      var u = new URL(href);
      var segs = u.pathname.split('/').filter(Boolean);
      for (var i = 0; i < segs.length; i++) {
        var seg = segs[i];
        if (seg.charAt(0) === '@') return null;
        if (NON_GAME_SEGMENTS[seg.toLowerCase()]) continue;
        if (/^[a-zA-Z0-9]{8,12}$/.test(seg)) return seg.slice(0, 8);
      }
    } catch (e) {}
    return null;
  }

  function isLiveOngoingGame() {
    if (document.querySelector('.rclock.running')) return true;
    if (document.querySelector('.ricons .resign, .ricons .draw-yes, .ricons .abort')) return true;
    return false;
  }

  function isFinishedOrPastGameInDom() {
    if (isLiveOngoingGame()) return false;
    var resultWrap = document.querySelector('.result-wrap, .rcontrols .status');
    if (resultWrap && resultWrap.textContent && resultWrap.textContent.trim().length > 0) return true;
    if (document.querySelector('.follow-up, .rematch, .rclock.outoftime')) return true;
    if (document.querySelector('.analyse__tools, .analyse__underboard, .game__meta__infos')) return true;
    if (document.querySelector('a.fbt.analysis, a[href*="/analysis"]')) return true;
    return false;
  }

  var lastUrl = '';
  function injectButtonIfReady() {
    if (!document.body) return;
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      var old = document.getElementById(BUTTON_ID);
      if (old) old.remove();
    }

    var gameId = extractGameId(window.location.href);
    if (!gameId || !isFinishedOrPastGameInDom()) {
      var existing = document.getElementById(BUTTON_ID);
      if (existing) existing.remove();
      return;
    }

    var followUp = document.querySelector('.follow-up');
    var existingBtn = document.getElementById(BUTTON_ID);
    if (existingBtn) {
      if (followUp && existingBtn.parentElement !== followUp) {
        existingBtn.remove();
      } else {
        return;
      }
    }

    var btn = document.createElement('button');
    btn.id = BUTTON_ID;
    btn.type = 'button';
    btn.textContent = 'Game Review';
    btn.addEventListener('click', function(ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'OPEN_REVIEW', gameId: gameId }));
      }
    });

    if (followUp) {
      btn.className = 'fbt';
      followUp.appendChild(btn);
    } else {
      btn.className = 'button';
      btn.style.cssText =
        'position:fixed;right:14px;bottom:16px;z-index:2147483647;padding:9px 15px;' +
        'border:1px solid var(--c-border, #403d39);border-radius:3px;' +
        'background:var(--c-bg-box, #262421);color:var(--c-font-clear, #d8d4ce);' +
        'font-weight:600;cursor:pointer;font-size:13px;letter-spacing:0.03em;' +
        'text-transform:uppercase;box-shadow:0 2px 10px rgba(0,0,0,0.4);' +
        'font-family:"Noto Sans",system-ui,-apple-system,sans-serif;touch-action:manipulation;';
      document.body.appendChild(btn);
    }
  }

  var timer = null;
  function scheduleCheck() {
    injectDasherClientButton();
    if (timer !== null) return;
    timer = setTimeout(function() {
      timer = null;
      injectButtonIfReady();
      injectDasherClientButton();
    }, 250);
  }

  var observer = new MutationObserver(scheduleCheck);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('popstate', function() {
    injectButtonIfReady();
    injectDasherClientButton();
  });
  injectButtonIfReady();
  injectDasherClientButton();
})();
true;
`;
