import { LICHESS_BG_STORAGE_KEY, readLichessBgFromDocument, type LichessBg } from '../theme/lichessBg';
import {
  DEFAULT_AVATAR_SERVICE_URL,
  LCC_BADGE_CATALOG,
  extractLichessGameId,
  isSafeAvatarServiceUrl,
  normalizeAvatarUsername,
  sanitizeLccBadges,
  type AvatarSettings,
  type LccBadgeId,
} from '@lichessreview/review-core';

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

  // 3. Finished game page with Analysis board link (scoped to game area, not global #topnav)
  if (document.querySelector('.follow-up a[href*="/analysis"], .round__underboard a[href*="/analysis"], a.fbt.analysis')) {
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
  btn.textContent = 'Outpost';
  btn.title = 'Open Outpost (Plugin Manager & Settings)';
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    chrome.runtime.sendMessage({ type: 'OPEN_CLIENT' });
  });

  prefsLink.insertAdjacentElement('afterend', btn);
}

const AVATAR_STYLE_ID = 'lcc-avatar-style';
const AVATAR_CLASS = 'lcc-user-avatar';
const BADGES_WRAP_CLASS = 'lcc-badges-wrap';
const BADGE_CLASS = 'lcc-badge';
const HIDDEN_ICON_CLASS = 'lcc-avatar-replaced-icon';
const MAX_AVATAR_CACHE = 1000;
const avatarCache = new Map<string, { url: string | null; badges: LccBadgeId[]; expiresAt: number }>();
const avatarPending = new Set<string>();
const avatarInFlight = new Set<string>();
const avatarFailedUrls = new Set<string>();
let avatarGeneration = 0;
let avatarBatchTimer: number | null = null;

function setAvatarCacheEntry(
  username: string,
  entry: { url: string | null; badges: LccBadgeId[]; expiresAt: number }
): void {
  if (avatarCache.has(username)) avatarCache.delete(username);
  avatarCache.set(username, entry);
  if (avatarCache.size > MAX_AVATAR_CACHE) {
    const oldest = avatarCache.keys().next().value;
    if (oldest !== undefined) avatarCache.delete(oldest);
  }
}
let avatarSettings: AvatarSettings = {
  enabled: true,
  showBadges: true,
  serviceUrl: DEFAULT_AVATAR_SERVICE_URL,
};

function ensureAvatarStyle(): void {
  if (document.getElementById(AVATAR_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = AVATAR_STYLE_ID;
  style.textContent =
    `.${AVATAR_CLASS}{display:inline-block;width:1.35em;height:1.35em;border-radius:50%;` +
    `object-fit:cover;vertical-align:-0.24em;margin-right:0.35em;background:#262421;` +
    `border:1px solid rgba(255,255,255,0.16);flex-shrink:0;}` +
    `.user-link.online > .${AVATAR_CLASS}{box-shadow:0 0 0 1.5px #629924;border-color:transparent;}` +
    `h1.user-link > .${AVATAR_CLASS},#user_tag > .${AVATAR_CLASS}{width:1.45em;height:1.45em;vertical-align:-0.28em;margin-right:0.4em;}` +
    `.${BADGES_WRAP_CLASS}{display:inline-flex;align-items:center;gap:3px;flex-wrap:wrap;vertical-align:middle;margin:0 0.34em 0 0.16em;line-height:1;}` +
    `.${BADGE_CLASS}{display:inline-flex;align-items:center;padding:1px 5px;border-radius:3px;font-size:0.68em;font-weight:700;letter-spacing:0.04em;line-height:1.25;text-transform:uppercase;white-space:nowrap;border:1px solid transparent;font-family:"Noto Sans",system-ui,-apple-system,sans-serif;}` +
    `h1.user-link .${BADGE_CLASS}{font-size:0.48em;padding:2px 6px;}` +
    `.${HIDDEN_ICON_CLASS}{display:none !important;}`;
  (document.head || document.documentElement).appendChild(style);
}

function cleanupAvatars(): void {
  document.querySelectorAll(`img.${AVATAR_CLASS}`).forEach((img) => img.remove());
  document.querySelectorAll(`.${HIDDEN_ICON_CLASS}`).forEach((el) => el.classList.remove(HIDDEN_ICON_CLASS));
}

function cleanupBadges(): void {
  document.querySelectorAll(`.${BADGES_WRAP_CLASS}`).forEach((el) => el.remove());
}

function extractUsernameFromEl(el: Element): string | null {
  if (el.id === 'user_tag') {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(`i, .utitle, .${AVATAR_CLASS}, .${BADGES_WRAP_CLASS}`).forEach((n) => n.remove());
    return normalizeAvatarUsername(clone.textContent || '');
  }
  const href = el.getAttribute('href') || el.getAttribute('data-href') || '';
  const m = href.match(/\/@\/([a-zA-Z0-9_-]{2,30})(?:[/?#]|$)/);
  if (m) return normalizeAvatarUsername(m[1]);
  if (el.tagName === 'H1' && el.classList.contains('user-link')) {
    const pm = window.location.pathname.match(/\/@\/([a-zA-Z0-9_-]{2,30})(?:[/?#]|$)/);
    if (pm) return normalizeAvatarUsername(pm[1]);
  }
  if (el.classList.contains('user-link')) {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(`i, .utitle, .rating, .${AVATAR_CLASS}, .${BADGES_WRAP_CLASS}`).forEach((n) => n.remove());
    const token = (clone.textContent || '').trim().split(/\s+/)[0] || '';
    const u = normalizeAvatarUsername(token);
    if (u && u !== 'anonymous' && u !== 'stockfish') return u;
  }
  return null;
}

function applyAvatarToElement(el: Element, username: string, url: string | null, showAvatars: boolean): void {
  const existing = el.querySelector<HTMLImageElement>(`:scope > img.${AVATAR_CLASS}`);
  const icon = el.querySelector(`:scope > i.line`);
  if (!showAvatars || !url || avatarFailedUrls.has(url)) {
    existing?.remove();
    icon?.classList.remove(HIDDEN_ICON_CLASS);
    return;
  }
  if (existing) {
    if (existing.getAttribute('data-lcc-src') !== url) {
      existing.setAttribute('data-lcc-src', url);
      existing.src = url;
    }
    icon?.classList.add(HIDDEN_ICON_CLASS);
    return;
  }
  const img = document.createElement('img');
  img.className = AVATAR_CLASS;
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.setAttribute('data-lcc-user', username);
  img.setAttribute('data-lcc-src', url);
  img.src = url;
  img.addEventListener('error', () => {
    avatarFailedUrls.add(url);
    const prev = avatarCache.get(username);
    if (prev && prev.url === url) {
      setAvatarCacheEntry(username, {
        url: null,
        badges: prev.badges,
        expiresAt: Date.now() + 2 * 60 * 1000,
      });
    }
    img.remove();
    icon?.classList.remove(HIDDEN_ICON_CLASS);
  });
  if (icon) {
    icon.classList.add(HIDDEN_ICON_CLASS);
    el.insertBefore(img, icon);
  } else {
    el.insertBefore(img, el.firstChild);
  }
}

function applyBadgesToElement(el: Element, username: string, badges: LccBadgeId[], showBadges: boolean): void {
  const existing = el.querySelector<HTMLSpanElement>(`:scope > span.${BADGES_WRAP_CLASS}`);
  if (!showBadges || badges.length === 0) {
    existing?.remove();
    return;
  }
  const sig = badges.join(',');
  if (existing && existing.getAttribute('data-lcc-badges') === sig) return;
  existing?.remove();

  const wrap = document.createElement('span');
  wrap.className = BADGES_WRAP_CLASS;
  wrap.setAttribute('data-lcc-user', username);
  wrap.setAttribute('data-lcc-badges', sig);
  for (const id of badges) {
    const def = LCC_BADGE_CATALOG[id];
    if (!def) continue;
    const pill = document.createElement('span');
    pill.className = BADGE_CLASS;
    pill.setAttribute('data-lcc-badge', def.id);
    pill.title = def.title;
    pill.textContent = def.label;
    pill.style.background = def.bg;
    pill.style.color = def.fg;
    pill.style.borderColor = def.border;
    wrap.appendChild(pill);
  }
  if (wrap.childElementCount === 0) return;

  const utitle = el.querySelector(':scope > .utitle');
  if (utitle && utitle.parentNode === el) {
    el.insertBefore(wrap, utitle.nextSibling);
    return;
  }
  const icon = el.querySelector(':scope > i.line');
  if (icon && icon.parentNode === el) {
    el.insertBefore(wrap, icon.nextSibling);
    return;
  }
  const avatar = el.querySelector(`:scope > img.${AVATAR_CLASS}`);
  if (avatar && avatar.parentNode === el) {
    el.insertBefore(wrap, avatar.nextSibling);
    return;
  }
  el.insertBefore(wrap, el.firstChild);
}

function flushAvatarBatch(): void {
  avatarBatchTimer = null;
  const showAny = avatarSettings.enabled || avatarSettings.showBadges !== false;
  if (!showAny || !isSafeAvatarServiceUrl(avatarSettings.serviceUrl)) {
    avatarPending.clear();
    return;
  }
  if (avatarPending.size === 0) return;
  const users = Array.from(avatarPending).slice(0, 50);
  for (const u of users) {
    avatarPending.delete(u);
    avatarInFlight.add(u);
  }
  if (avatarPending.size > 0 && avatarBatchTimer === null) {
    avatarBatchTimer = window.setTimeout(flushAvatarBatch, 150);
  }
  const reqGen = avatarGeneration;
  const base = avatarSettings.serviceUrl.replace(/\/+$/, '');
  fetch(`${base}/v1/avatars/batch?users=${encodeURIComponent(users.join(','))}`, {
    method: 'GET',
    mode: 'cors',
    credentials: 'omit',
  })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((data: { avatars?: Record<string, { url?: string }>; badges?: Record<string, string[]> }) => {
      if (reqGen !== avatarGeneration) return;
      const avatarMap = data?.avatars ?? {};
      const badgeMap = data?.badges ?? {};
      const now = Date.now();
      for (const u of users) {
        avatarInFlight.delete(u);
        const rawUrl =
          typeof avatarMap[u]?.url === 'string' && isSafeAvatarServiceUrl(avatarMap[u].url)
            ? avatarMap[u].url
            : null;
        const url = rawUrl && !avatarFailedUrls.has(rawUrl) ? rawUrl : null;
        const badges = sanitizeLccBadges(badgeMap[u] ?? []);
        const hasAny = Boolean(url) || badges.length > 0;
        setAvatarCacheEntry(u, { url, badges, expiresAt: now + (hasAny ? 5 * 60 * 1000 : 2 * 60 * 1000) });
      }
      scanLichessAvatars();
    })
    .catch(() => {
      if (reqGen !== avatarGeneration) return;
      const now = Date.now();
      for (const u of users) {
        avatarInFlight.delete(u);
        setAvatarCacheEntry(u, { url: null, badges: [], expiresAt: now + 30 * 1000 });
      }
    });
}

function scanLichessAvatars(): void {
  const showAvatars = Boolean(avatarSettings.enabled);
  const showBadges = avatarSettings.showBadges !== false;
  if (!showAvatars) cleanupAvatars();
  if (!showBadges) cleanupBadges();
  if (!showAvatars && !showBadges) return;
  if (!document.body) return;
  ensureAvatarStyle();
  const nodes = document.querySelectorAll('a.user-link, span.user-link, h1.user-link, #user_tag');
  const now = Date.now();
  let needFetch = false;
  nodes.forEach((el) => {
    const u = extractUsernameFromEl(el);
    if (!u || u === 'anonymous' || u === 'stockfish') return;
    const cached = avatarCache.get(u);
    if (cached && now <= cached.expiresAt) {
      applyAvatarToElement(el, u, cached.url, showAvatars);
      applyBadgesToElement(el, u, cached.badges, showBadges);
    } else if (isSafeAvatarServiceUrl(avatarSettings.serviceUrl) && !avatarInFlight.has(u) && !avatarPending.has(u)) {
      avatarPending.add(u);
      needFetch = true;
    }
  });
  if (needFetch && avatarBatchTimer === null) {
    avatarBatchTimer = window.setTimeout(flushAvatarBatch, 120);
  }
}

let injectTimer: number | null = null;
function scheduleInjectCheck(): void {
  if (injectTimer !== null) return;
  injectTimer = window.setTimeout(() => {
    injectTimer = null;
    injectButtonIfReady();
    injectDasherClientButton();
    scanLichessAvatars();
  }, 250);
}

const observer = new MutationObserver(() => scheduleInjectCheck());
observer.observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener('popstate', () => {
  injectButtonIfReady();
  injectDasherClientButton();
  scanLichessAvatars();
});
injectDasherClientButton();

if (typeof chrome !== 'undefined' && chrome.storage?.local) {
  chrome.storage.local.get(['activeThemeCompiled', 'lccAvatarSettings'], (res) => {
    const bundle = res.activeThemeCompiled as { lichessCss?: string } | undefined;
    if (bundle && typeof bundle.lichessCss === 'string') {
      applyLichessThemeCss(bundle.lichessCss);
    }
    const savedAv = res.lccAvatarSettings as Partial<AvatarSettings> | undefined;
    if (savedAv) {
      avatarSettings = {
        enabled: typeof savedAv.enabled === 'boolean' ? savedAv.enabled : true,
        showBadges: typeof savedAv.showBadges === 'boolean' ? savedAv.showBadges : true,
        serviceUrl:
          typeof savedAv.serviceUrl === 'string' ? savedAv.serviceUrl : DEFAULT_AVATAR_SERVICE_URL,
      };
    }
    scanLichessAvatars();
  });
} else {
  scanLichessAvatars();
}

if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
  chrome.storage.sync.get(['gameReviewEnabled'], (res) => {
    gameReviewPluginEnabled = res.gameReviewEnabled !== false;
    injectButtonIfReady();
  });
} else {
  injectButtonIfReady();
}

if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'sync' && 'gameReviewEnabled' in changes) {
      gameReviewPluginEnabled = changes.gameReviewEnabled.newValue !== false;
      injectButtonIfReady();
    }
    if (areaName === 'local' && 'activeThemeCompiled' in changes) {
      const next = changes.activeThemeCompiled.newValue as { lichessCss?: string } | undefined;
      applyLichessThemeCss(next?.lichessCss ?? '');
    }
    if (areaName === 'local' && 'lccAvatarSettings' in changes) {
      const next = changes.lccAvatarSettings.newValue as Partial<AvatarSettings> | undefined;
      avatarSettings = {
        enabled: typeof next?.enabled === 'boolean' ? next.enabled : true,
        showBadges: typeof next?.showBadges === 'boolean' ? next.showBadges : true,
        serviceUrl:
          typeof next?.serviceUrl === 'string' ? next.serviceUrl : DEFAULT_AVATAR_SERVICE_URL,
      };
      avatarGeneration++;
      avatarCache.clear();
      avatarPending.clear();
      avatarInFlight.clear();
      avatarFailedUrls.clear();
      if (avatarBatchTimer !== null) {
        window.clearTimeout(avatarBatchTimer);
        avatarBatchTimer = null;
      }
      scanLichessAvatars();
    }
  });
}

// Share the user's Lichess background (light / dark / device theme) with Outpost's extension
// pages (review, plugins, popup) so they match it. See theme/lichessBg.ts.
if (typeof chrome !== 'undefined' && chrome.storage?.local) {
  let lastLichessBg: LichessBg | null = null;
  const reportLichessBg = () => {
    const bg = readLichessBgFromDocument();
    if (!bg || bg === lastLichessBg) return;
    lastLichessBg = bg;
    try {
      chrome.storage.local.set({ [LICHESS_BG_STORAGE_KEY]: bg });
    } catch {
      /* extension context invalidated (reloaded) */
    }
  };
  const startLichessBgReporter = () => {
    reportLichessBg();
    if (document.body) {
      new MutationObserver(reportLichessBg).observe(document.body, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startLichessBgReporter, { once: true });
  } else {
    startLichessBgReporter();
  }
}
