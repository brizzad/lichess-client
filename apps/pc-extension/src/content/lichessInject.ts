import { extractLichessGameId } from '@lichessreview/review-core';

/**
 * Content script injected on https://lichess.org/*
 * Works on BOTH newly finished games AND any past/archived game opened from your Lichess history,
 * including `lichess.org/game/<12-char-id>`, `lichess.org/<id>`, `/white`, `/black`, and `#ply`.
 * Fair Play Guardrail: NEVER injects on live/in-progress games.
 */

const BUTTON_ID = 'lichessreview-open-btn';

function isLiveOngoingGame(): boolean {
  if (document.querySelector('.rclock.running')) return true;
  if (document.querySelector('.ricons .resign, .ricons .draw-yes, .ricons .abort')) return true;
  return false;
}

function isFinishedOrPastGameInDom(): boolean {
  if (isLiveOngoingGame()) return false;

  // 1. Live game that just ended (result banner, status, rematch/follow-up, or flagged clock)
  const resultWrap = document.querySelector('.result-wrap, .rcontrols .status');
  if (resultWrap && resultWrap.textContent && resultWrap.textContent.trim().length > 0) {
    return true;
  }
  if (document.querySelector('.follow-up, .rematch, .rclock.outoftime')) {
    return true;
  }

  // 2. Past/archived game opened from Lichess game history (analysis/replay layout)
  if (document.querySelector('.analyse__tools, .analyse__underboard, .game__meta__infos')) {
    return true;
  }

  // 3. Finished game page with Analysis board link
  if (document.querySelector('a.fbt.analysis, a[href*="/analysis"]')) {
    return true;
  }

  return false;
}

let lastUrl = window.location.href;
let autoOpenedGameId: string | null = null;
let gameReviewPluginEnabled = true;

function injectButtonIfReady(): void {
  if (!gameReviewPluginEnabled) {
    document.getElementById(BUTTON_ID)?.remove();
    return;
  }

  if (window.location.href !== lastUrl) {
    lastUrl = window.location.href;
    document.getElementById(BUTTON_ID)?.remove();
  }

  const gameId = extractLichessGameId(window.location.href);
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
  btn.title = 'Open Chess.com-style Game Review (with Clock & Elo-Reasonable Coach)';
  btn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_REVIEW', gameId });
  });

  // Always visible floating pill in bottom-right so it never hides below the fold on half-screen layouts
  btn.style.cssText =
    'position:fixed;right:18px;bottom:18px;z-index:2147483647;padding:11px 18px;border:2px solid #c7f09b;border-radius:999px;background:#81b64c;color:#111;font-weight:900;cursor:pointer;font-size:14px;box-shadow:0 6px 20px rgba(0,0,0,0.45);display:inline-flex;align-items:center;gap:6px;font-family:system-ui,-apple-system,sans-serif;';

  document.body.appendChild(btn);

  // Auto-open only for games that just finished (never surprise-open when browsing old games)
  const isJustFinished = Boolean(document.querySelector('.result-wrap, .follow-up'));
  if (isJustFinished && autoOpenedGameId !== gameId) {
    autoOpenedGameId = gameId;
    chrome.storage.sync.get(['autoOpen'], (res) => {
      if (res.autoOpen) {
        chrome.runtime.sendMessage({ type: 'OPEN_REVIEW', gameId, auto: true });
      }
    });
  }
}

let injectTimer: number | null = null;
function scheduleInjectCheck(): void {
  if (injectTimer !== null) return;
  injectTimer = window.setTimeout(() => {
    injectTimer = null;
    injectButtonIfReady();
  }, 250);
}

const observer = new MutationObserver(() => scheduleInjectCheck());
observer.observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener('popstate', () => injectButtonIfReady());

if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
  chrome.storage.sync.get(['gameReviewEnabled'], (res) => {
    gameReviewPluginEnabled = res.gameReviewEnabled !== false;
    injectButtonIfReady();
  });
  chrome.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName === 'sync' && 'gameReviewEnabled' in changes) {
      gameReviewPluginEnabled = changes.gameReviewEnabled.newValue !== false;
      injectButtonIfReady();
    }
  });
} else {
  injectButtonIfReady();
}
