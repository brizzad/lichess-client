import { extractLichessGameId } from '@lichessreview/review-core';

/**
 * Content script injected on https://lichess.org/*
 * Works on BOTH newly finished games AND any past/archived game opened from your Lichess history,
 * including `lichess.org/game/<12-char-id>`, `lichess.org/<id>`, `/white`, `/black`, and `#ply`.
 * Fair Play Guardrail: NEVER injects on live/in-progress games.
 */

const BUTTON_ID = 'lichessreview-open-btn';
const DASHER_CLIENT_BTN_ID = 'lichessclient-dasher-btn';
const THEME_STYLE_ID = 'lichessclient-theme-style';

function applyLichessThemeCss(css: string): void {
  if (!css || !css.trim()) {
    document.getElementById(THEME_STYLE_ID)?.remove();
    return;
  }
  let el = document.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = THEME_STYLE_ID;
    (document.head || document.documentElement).appendChild(el);
  }
  el.textContent = css;
}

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

  const followUp = document.querySelector<HTMLElement>('.follow-up');
  const existing = document.getElementById(BUTTON_ID);
  if (existing) {
    if (followUp && existing.parentElement !== followUp) {
      existing.remove();
    } else {
      return;
    }
  }

  const btn = document.createElement('button');
  btn.id = BUTTON_ID;
  btn.type = 'button';
  btn.title = 'Open Game Review (with Clock & Elo-Reasonable Coach)';
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    chrome.runtime.sendMessage({ type: 'OPEN_REVIEW', gameId });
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
      'border:1px solid var(--c-border, #403d39);border-radius:3px;' +
      'background:var(--c-bg-box, #262421);color:var(--c-font-clear, #d8d4ce);' +
      'font-weight:600;cursor:pointer;font-size:12.5px;letter-spacing:0.03em;' +
      'text-transform:uppercase;box-shadow:0 2px 8px rgba(0,0,0,0.35);' +
      'font-family:"Noto Sans",system-ui,-apple-system,sans-serif;transition:background 120ms,color 120ms;';
    btn.addEventListener('mouseenter', () => {
      btn.style.background = 'var(--c-primary, #3692e7)';
      btn.style.color = '#fff';
      btn.style.borderColor = 'var(--c-primary, #3692e7)';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.background = 'var(--c-bg-box, #262421)';
      btn.style.color = 'var(--c-font-clear, #d8d4ce)';
      btn.style.borderColor = 'var(--c-border, #403d39)';
    });
    document.body.appendChild(btn);
  }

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

function injectDasherClientButton(): void {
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
  btn.textContent = 'Lichess Client';
  btn.title = 'Open Lichess Client (Plugin Manager & Settings)';
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    chrome.runtime.sendMessage({ type: 'OPEN_CLIENT' });
  });

  prefsLink.insertAdjacentElement('afterend', btn);
}

let injectTimer: number | null = null;
function scheduleInjectCheck(): void {
  injectDasherClientButton();
  if (injectTimer !== null) return;
  injectTimer = window.setTimeout(() => {
    injectTimer = null;
    injectButtonIfReady();
    injectDasherClientButton();
  }, 250);
}

const observer = new MutationObserver(() => scheduleInjectCheck());
observer.observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener('popstate', () => {
  injectButtonIfReady();
  injectDasherClientButton();
});
injectDasherClientButton();

if (typeof chrome !== 'undefined' && chrome.storage?.local) {
  chrome.storage.local.get(['activeThemeCompiled'], (res) => {
    const bundle = res.activeThemeCompiled as { lichessCss?: string } | undefined;
    if (bundle && typeof bundle.lichessCss === 'string') {
      applyLichessThemeCss(bundle.lichessCss);
    }
  });
}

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
    if (areaName === 'local' && 'activeThemeCompiled' in changes) {
      const next = changes.activeThemeCompiled.newValue as { lichessCss?: string } | undefined;
      applyLichessThemeCss(next?.lichessCss ?? '');
    }
  });
} else {
  injectButtonIfReady();
}
