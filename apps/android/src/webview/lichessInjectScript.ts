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

    if (document.getElementById(BUTTON_ID)) return;

    var btn = document.createElement('button');
    btn.id = BUTTON_ID;
    btn.type = 'button';

    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    var poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2');
    svg.appendChild(poly);
    btn.appendChild(svg);
    btn.appendChild(document.createTextNode('Game Review'));

    btn.addEventListener('click', function() {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'OPEN_REVIEW', gameId: gameId }));
      }
    });

    btn.style.cssText =
      'position:fixed;right:14px;bottom:20px;z-index:2147483647;padding:12px 18px;' +
      'border:2px solid #c7f09b;border-radius:999px;background:#81b64c;color:#111;' +
      'font-weight:900;cursor:pointer;font-size:15px;box-shadow:0 6px 20px rgba(0,0,0,0.5);' +
      'display:inline-flex;align-items:center;gap:7px;font-family:system-ui,-apple-system,sans-serif;' +
      'touch-action:manipulation;';

    document.body.appendChild(btn);
  }

  var timer = null;
  function scheduleCheck() {
    if (timer !== null) return;
    timer = setTimeout(function() {
      timer = null;
      injectButtonIfReady();
    }, 250);
  }

  var observer = new MutationObserver(scheduleCheck);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('popstate', injectButtonIfReady);
  injectButtonIfReady();
})();
true;
`;
