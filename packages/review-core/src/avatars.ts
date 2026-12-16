/**
 * Outpost Profile Pictures (Avatars)
 *
 * Shared utilities + DOM injector script used across Desktop (Electron),
 * Browser Extension (Chrome/Firefox), and Android (WebView) to render
 * Outpost user profile pictures in place of Lichess's default user icon.
 */

import { LCC_BADGE_CATALOG, sanitizeLccBadges } from './badges.js';

export const DEFAULT_AVATAR_SERVICE_URL = 'https://lichess-client-avatars.brizzad.workers.dev';
export const MAX_AVATAR_BYTES = 128 * 1024; // 128 KB

export interface AvatarSettings {
  enabled: boolean;
  /** Whether to show custom Outpost community titles (DEV, YT, TW, etc.) on lichess.org */
  showBadges?: boolean;
  serviceUrl: string;
}

export interface AvatarSelfOverride {
  username: string;
  url: string;
  badges?: string[];
}

export interface AvatarInjectorConfig {
  enabled: boolean;
  showBadges?: boolean;
  serviceUrl?: string;
  selfAvatar?: AvatarSelfOverride | null;
}

const USERNAME_RE = /^[a-z0-9][a-z0-9_-]{1,29}$/;

export function normalizeAvatarUsername(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^@/, '').toLowerCase();
  if (!USERNAME_RE.test(cleaned)) return null;
  return cleaned;
}

export function isSafeAvatarServiceUrl(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function detectAvatarImageMime(bytes: Uint8Array): 'image/webp' | 'image/png' | 'image/jpeg' | null {
  if (bytes.length < 12) return null;
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function decodeAvatarDataUrl(
  dataUrl: string
):
  | { ok: true; mime: 'image/webp' | 'image/png' | 'image/jpeg'; bytes: Uint8Array }
  | { ok: false; error: string } {
  if (typeof dataUrl !== 'string') {
    return { ok: false, error: 'Missing image data.' };
  }
  const match = dataUrl.match(/^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return { ok: false, error: 'Avatar must be a PNG, JPEG, or WebP image.' };
  }
  const b64 = match[2];
  let bytes: Uint8Array;
  try {
    if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(b64, 'base64'));
    } else {
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    }
  } catch {
    return { ok: false, error: 'Could not decode image data.' };
  }

  if (bytes.byteLength === 0) {
    return { ok: false, error: 'Image is empty.' };
  }
  if (bytes.byteLength > MAX_AVATAR_BYTES) {
    return {
      ok: false,
      error: `Image is too large (${Math.ceil(bytes.byteLength / 1024)} KB). Max size is ${Math.round(
        MAX_AVATAR_BYTES / 1024
      )} KB.`,
    };
  }

  const detectedMime = detectAvatarImageMime(bytes);
  if (!detectedMime) {
    return { ok: false, error: 'Invalid image file signature. Use PNG, JPEG, or WebP.' };
  }
  return { ok: true, mime: detectedMime, bytes };
}

/**
 * Builds a self-contained, re-entrant JS snippet to inject into https://lichess.org/* pages.
 * Replaces Lichess's default user icon (`i.line` inside `.user-link`, plus `#user_tag`) with
 * each Outpost user's circular profile picture.
 */
export function buildLichessAvatarInjectorScript(config: AvatarInjectorConfig): string {
  const safeServiceUrl =
    config.serviceUrl && isSafeAvatarServiceUrl(config.serviceUrl)
      ? config.serviceUrl.trim().replace(/\/+$/, '')
      : '';
  const safeSelf =
    config.selfAvatar && normalizeAvatarUsername(config.selfAvatar.username)
      ? {
          username: normalizeAvatarUsername(config.selfAvatar.username)!,
          url:
            typeof config.selfAvatar.url === 'string' &&
            (isSafeAvatarServiceUrl(config.selfAvatar.url) ||
              /^data:image\/(webp|png|jpeg);base64,/.test(config.selfAvatar.url))
              ? config.selfAvatar.url
              : '',
          badges: sanitizeLccBadges(config.selfAvatar.badges ?? []),
        }
      : null;

  const hasValidSelf = safeSelf && (safeSelf.url || safeSelf.badges.length > 0) ? safeSelf : null;

  const serializedConfig = JSON.stringify({
    enabled: Boolean(config.enabled),
    showBadges: config.showBadges !== false,
    serviceUrl: safeServiceUrl,
    selfAvatar: hasValidSelf,
  });

  const serializedBadgeCatalog = JSON.stringify(LCC_BADGE_CATALOG);

  return `(function() {
  var cfg = ${serializedConfig};
  var BADGE_CATALOG = ${serializedBadgeCatalog};
  window.__lccAvatarConfig = cfg;

  if (window.__lccAvatarRuntime && typeof window.__lccAvatarRuntime.applyConfig === 'function') {
    window.__lccAvatarRuntime.applyConfig(cfg);
    return;
  }

  var STYLE_ID = 'lcc-avatar-style';
  var AVATAR_CLASS = 'lcc-user-avatar';
  var BADGES_WRAP_CLASS = 'lcc-badges-wrap';
  var BADGE_CLASS = 'lcc-badge';
  var HIDDEN_ICON_CLASS = 'lcc-avatar-replaced-icon';
  var USERNAME_RE = /^[a-z0-9][a-z0-9_-]{1,29}$/;
  var HIT_TTL_MS = 5 * 60 * 1000;
  var MISS_TTL_MS = 2 * 60 * 1000;
  var MAX_CACHE_ENTRIES = 1000;

  var cache = new Map();
  var pending = new Set();
  var inFlight = new Set();
  var failedUrls = new Set();
  var configGen = 0;
  var batchTimer = null;
  var scanTimer = null;
  var observer = null;

  function isSafeRemoteImgUrl(raw) {
    if (!raw || typeof raw !== 'string') return false;
    try {
      var u = new URL(raw);
      if (u.protocol === 'https:') return true;
      if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return true;
      return false;
    } catch (e) {
      return false;
    }
  }

  function setCacheEntry(key, val) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, val);
    if (cache.size > MAX_CACHE_ENTRIES) {
      var oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent =
      '.' + AVATAR_CLASS + '{' +
        'display:inline-block;width:1.35em;height:1.35em;border-radius:50%;' +
        'object-fit:cover;vertical-align:-0.24em;margin-right:0.35em;' +
        'background:#262421;border:1px solid rgba(255,255,255,0.16);flex-shrink:0;' +
      '}' +
      '.user-link.online > .' + AVATAR_CLASS + '{' +
        'box-shadow:0 0 0 1.5px #629924;border-color:transparent;' +
      '}' +
      'h1.user-link > .' + AVATAR_CLASS + ',#user_tag > .' + AVATAR_CLASS + '{' +
        'width:1.45em;height:1.45em;vertical-align:-0.28em;margin-right:0.4em;' +
      '}' +
      '.' + BADGES_WRAP_CLASS + '{' +
        'display:inline-flex;align-items:center;gap:3px;flex-wrap:wrap;' +
        'vertical-align:middle;margin:0 0.34em 0 0.16em;line-height:1;' +
      '}' +
      '.' + BADGE_CLASS + '{' +
        'display:inline-flex;align-items:center;padding:1px 5px;border-radius:3px;' +
        'font-size:0.68em;font-weight:700;letter-spacing:0.04em;line-height:1.25;' +
        'text-transform:uppercase;white-space:nowrap;border:1px solid transparent;' +
        'font-family:"Noto Sans",system-ui,-apple-system,sans-serif;' +
      '}' +
      'h1.user-link .' + BADGE_CLASS + '{font-size:0.48em;padding:2px 6px;}' +
      '.' + HIDDEN_ICON_CLASS + '{display:none !important;}';
    (document.head || document.documentElement).appendChild(style);
  }

  function cleanupAvatars() {
    var imgs = document.querySelectorAll('img.' + AVATAR_CLASS);
    for (var i = 0; i < imgs.length; i++) imgs[i].remove();
    var hidden = document.querySelectorAll('.' + HIDDEN_ICON_CLASS);
    for (var j = 0; j < hidden.length; j++) hidden[j].classList.remove(HIDDEN_ICON_CLASS);
  }

  function cleanupBadges() {
    var wraps = document.querySelectorAll('.' + BADGES_WRAP_CLASS);
    for (var i = 0; i < wraps.length; i++) wraps[i].remove();
  }

  function cleanupAll() {
    cleanupAvatars();
    cleanupBadges();
  }

  function normalizeUser(raw) {
    if (!raw || typeof raw !== 'string') return null;
    var u = raw.trim().replace(/^@/, '').toLowerCase();
    if (!USERNAME_RE.test(u)) return null;
    if (u === 'anonymous' || u === 'stockfish') return null;
    return u;
  }

  function extractFromHref(href) {
    if (!href) return null;
    var m = href.match(/\\/@\\/([a-zA-Z0-9_-]{2,30})(?:[/?#]|$)/);
    return m ? normalizeUser(m[1]) : null;
  }

  function extractUsername(el) {
    if (!el) return null;
    if (el.id === 'user_tag') {
      var tagClone = el.cloneNode(true);
      var tagDrop = tagClone.querySelectorAll('i, .utitle, .' + AVATAR_CLASS + ', .' + BADGES_WRAP_CLASS);
      for (var t = 0; t < tagDrop.length; t++) tagDrop[t].remove();
      return normalizeUser(tagClone.textContent || '');
    }
    var href = el.getAttribute('href') || el.getAttribute('data-href');
    var fromHref = extractFromHref(href);
    if (fromHref) return fromHref;

    if (el.tagName === 'H1' && el.classList.contains('user-link')) {
      var fromPath = extractFromHref(window.location.pathname);
      if (fromPath) return fromPath;
    }

    // Fallback for span.user-link without href
    if (el.classList.contains('user-link')) {
      var clone = el.cloneNode(true);
      var drop = clone.querySelectorAll('i, .utitle, .rating, .' + AVATAR_CLASS + ', .' + BADGES_WRAP_CLASS);
      for (var i = 0; i < drop.length; i++) drop[i].remove();
      var txt = (clone.textContent || '').trim().split(/\\s+/)[0];
      return normalizeUser(txt);
    }
    return null;
  }

  function getCachedEntry(username) {
    var currentCfg = window.__lccAvatarConfig;
    var entry = cache.get(username);
    var hit = false;
    var url = null;
    var badges = [];
    if (entry && Date.now() <= entry.expiresAt) {
      hit = true;
      url = entry.url;
      badges = entry.badges || [];
    } else if (entry) {
      cache.delete(username);
    }
    if (currentCfg && currentCfg.selfAvatar && currentCfg.selfAvatar.username === username) {
      if (currentCfg.selfAvatar.url) url = currentCfg.selfAvatar.url;
      if (currentCfg.selfAvatar.badges && currentCfg.selfAvatar.badges.length > 0) {
        badges = currentCfg.selfAvatar.badges;
      }
      if (!currentCfg.serviceUrl) hit = true;
    }
    return { hit: hit, url: url, badges: badges };
  }

  function applyAvatarToElement(el, username, avatarUrl, showAvatars) {
    var existing = el.querySelector(':scope > img.' + AVATAR_CLASS);
    var icon = el.querySelector(':scope > i.line');

    if (!showAvatars || !avatarUrl || failedUrls.has(avatarUrl)) {
      if (existing) existing.remove();
      if (icon) icon.classList.remove(HIDDEN_ICON_CLASS);
      return;
    }

    if (existing) {
      if (existing.getAttribute('data-lcc-src') !== avatarUrl) {
        existing.setAttribute('data-lcc-src', avatarUrl);
        existing.src = avatarUrl;
      }
      if (icon) icon.classList.add(HIDDEN_ICON_CLASS);
      return;
    }

    var img = document.createElement('img');
    img.className = AVATAR_CLASS;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.setAttribute('data-lcc-user', username);
    img.setAttribute('data-lcc-src', avatarUrl);
    img.src = avatarUrl;
    img.addEventListener('error', function() {
      failedUrls.add(avatarUrl);
      var prev = cache.get(username);
      if (prev && prev.url === avatarUrl) {
        setCacheEntry(username, { url: null, badges: prev.badges || [], expiresAt: Date.now() + MISS_TTL_MS });
      }
      img.remove();
      if (icon) icon.classList.remove(HIDDEN_ICON_CLASS);
    });

    if (icon) {
      icon.classList.add(HIDDEN_ICON_CLASS);
      el.insertBefore(img, icon);
    } else {
      el.insertBefore(img, el.firstChild);
    }
  }

  function applyBadgesToElement(el, username, badges, showBadges) {
    var existing = el.querySelector(':scope > span.' + BADGES_WRAP_CLASS);
    var valid = [];
    var seenBadges = Object.create(null);
    if (showBadges && Array.isArray(badges)) {
      for (var i = 0; i < badges.length; i++) {
        var bid = badges[i];
        if (typeof bid === 'string' && Object.prototype.hasOwnProperty.call(BADGE_CATALOG, bid) && !seenBadges[bid]) {
          seenBadges[bid] = true;
          valid.push(BADGE_CATALOG[bid]);
        }
      }
    }
    if (valid.length === 0) {
      if (existing) existing.remove();
      return;
    }
    var sig = valid.map(function(d) { return d.id; }).join(',');
    if (existing && existing.getAttribute('data-lcc-badges') === sig) {
      return;
    }
    if (existing) existing.remove();

    var wrap = document.createElement('span');
    wrap.className = BADGES_WRAP_CLASS;
    wrap.setAttribute('data-lcc-user', username);
    wrap.setAttribute('data-lcc-badges', sig);
    for (var j = 0; j < valid.length; j++) {
      var d = valid[j];
      var pill = document.createElement('span');
      pill.className = BADGE_CLASS;
      pill.setAttribute('data-lcc-badge', d.id);
      pill.title = d.title;
      pill.textContent = d.label;
      pill.style.background = d.bg;
      pill.style.color = d.fg;
      pill.style.borderColor = d.border;
      wrap.appendChild(pill);
    }

    // Place right after Lichess's official .utitle (e.g. IM, GM) if present,
    // otherwise after the user icon/avatar so multiple tags sit cleanly before the username.
    var utitle = el.querySelector(':scope > .utitle');
    if (utitle && utitle.parentNode === el) {
      el.insertBefore(wrap, utitle.nextSibling);
      return;
    }
    var icon = el.querySelector(':scope > i.line');
    if (icon && icon.parentNode === el) {
      el.insertBefore(wrap, icon.nextSibling);
      return;
    }
    var avatar = el.querySelector(':scope > img.' + AVATAR_CLASS);
    if (avatar && avatar.parentNode === el) {
      el.insertBefore(wrap, avatar.nextSibling);
      return;
    }
    el.insertBefore(wrap, el.firstChild);
  }

  function flushBatch() {
    batchTimer = null;
    var currentCfg = window.__lccAvatarConfig;
    if (!currentCfg || (!currentCfg.enabled && !currentCfg.showBadges) || !currentCfg.serviceUrl) {
      pending.clear();
      return;
    }
    if (pending.size === 0) return;

    var users = Array.from(pending).slice(0, 50);
    for (var i = 0; i < users.length; i++) {
      pending.delete(users[i]);
      inFlight.add(users[i]);
    }
    if (pending.size > 0 && !batchTimer) {
      batchTimer = setTimeout(flushBatch, 150);
    }

    var reqGen = configGen;
    var endpoint = currentCfg.serviceUrl + '/v1/avatars/batch?users=' + encodeURIComponent(users.join(','));
    // lichess.org's security policy blocks requests to other servers from the page, so the
    // desktop app looks avatars up for it (window.__outpostAvatarBatch, exposed by its preload).
    var lookup = typeof window.__outpostAvatarBatch === 'function'
      ? window.__outpostAvatarBatch(users)
      : fetch(endpoint, { method: 'GET', mode: 'cors', credentials: 'omit' }).then(function(r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        });
    Promise.resolve(lookup)
      .then(function(data) {
        if (reqGen !== configGen) return;
        var avatarMap = (data && data.avatars && typeof data.avatars === 'object') ? data.avatars : {};
        var badgeMap = (data && data.badges && typeof data.badges === 'object') ? data.badges : {};
        var now = Date.now();
        for (var j = 0; j < users.length; j++) {
          var u = users[j];
          inFlight.delete(u);
          var av = Object.prototype.hasOwnProperty.call(avatarMap, u) ? avatarMap[u] : null;
          var rawUrl = (av && typeof av.url === 'string' && isSafeRemoteImgUrl(av.url)) ? av.url : null;
          var url = (rawUrl && !failedUrls.has(rawUrl)) ? rawUrl : null;
          var badges = (Object.prototype.hasOwnProperty.call(badgeMap, u) && Array.isArray(badgeMap[u])) ? badgeMap[u] : [];
          var hasAny = Boolean(url) || badges.length > 0;
          setCacheEntry(u, { url: url, badges: badges, expiresAt: now + (hasAny ? HIT_TTL_MS : MISS_TTL_MS) });
        }
        scanDom();
      })
      .catch(function() {
        if (reqGen !== configGen) return;
        var now = Date.now();
        for (var j = 0; j < users.length; j++) {
          inFlight.delete(users[j]);
          setCacheEntry(users[j], { url: null, badges: [], expiresAt: now + 30 * 1000 });
        }
      });
  }

  function scanDom() {
    var currentCfg = window.__lccAvatarConfig;
    if (!currentCfg || (!currentCfg.enabled && !currentCfg.showBadges)) {
      cleanupAll();
      return;
    }
    if (!currentCfg.enabled) cleanupAvatars();
    if (!currentCfg.showBadges) cleanupBadges();
    if (!document.body) return;
    ensureStyle();

    var nodes = document.querySelectorAll('a.user-link, span.user-link, h1.user-link, #user_tag');
    var needFetch = false;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var username = extractUsername(el);
      if (!username) continue;

      var cached = getCachedEntry(username);
      if (cached.url || cached.badges.length > 0 || cached.hit) {
        applyAvatarToElement(el, username, cached.url, Boolean(currentCfg.enabled));
        applyBadgesToElement(el, username, cached.badges, Boolean(currentCfg.showBadges));
      }
      if (!cached.hit && currentCfg.serviceUrl && !inFlight.has(username) && !pending.has(username)) {
        pending.add(username);
        needFetch = true;
      }
    }

    if (needFetch && !batchTimer) {
      batchTimer = setTimeout(flushBatch, 120);
    }
  }

  function scheduleScan() {
    if (scanTimer !== null) return;
    scanTimer = setTimeout(function() {
      scanTimer = null;
      scanDom();
    }, 180);
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('popstate', scheduleScan);
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    window.removeEventListener('popstate', scheduleScan);
    if (batchTimer !== null) {
      clearTimeout(batchTimer);
      batchTimer = null;
    }
    if (scanTimer !== null) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
  }

  window.__lccAvatarRuntime = {
    applyConfig: function(nextCfg) {
      configGen++;
      window.__lccAvatarConfig = nextCfg;
      cache.clear();
      pending.clear();
      inFlight.clear();
      failedUrls.clear();
      if (!nextCfg || (!nextCfg.enabled && !nextCfg.showBadges)) {
        stopObserver();
        cleanupAll();
        return;
      }
      startObserver();
      scanDom();
    },
    refresh: function() {
      configGen++;
      cache.clear();
      pending.clear();
      inFlight.clear();
      failedUrls.clear();
      scanDom();
    }
  };

  if (cfg.enabled || cfg.showBadges) {
    startObserver();
    scanDom();
  }
})();`;
}
