(function() {
  var cfg = {"enabled":true,"showBadges":true,"serviceUrl":"https://lichess-client-avatars.brizzad.workers.dev","selfAvatar":null};
  var BADGE_CATALOG = {"DEV":{"id":"DEV","label":"DEV","title":"Outpost Developer","description":"Core developer who builds and maintains Outpost.","bg":"rgba(139, 111, 214, 0.22)","fg":"#cbb8ff","border":"rgba(139, 111, 214, 0.65)"},"MOD":{"id":"MOD","label":"MOD","title":"Outpost Moderator","description":"Community and plugin moderation team member.","bg":"rgba(27, 172, 166, 0.22)","fg":"#7be8e3","border":"rgba(27, 172, 166, 0.65)"},"HELPER":{"id":"HELPER","label":"HELPER","title":"Outpost Helper","description":"Community helper who assists users, escalates reports to staff, and has Helper permissions in Discord.","bg":"rgba(56, 189, 248, 0.22)","fg":"#7dd3fc","border":"rgba(56, 189, 248, 0.65)"},"CONTRIB":{"id":"CONTRIB","label":"CONTRIB","title":"Open-Source Contributor","description":"Helped build Outpost via code, themes, or plugins.","bg":"rgba(54, 146, 231, 0.22)","fg":"#8ec8ff","border":"rgba(54, 146, 231, 0.65)"},"YT":{"id":"YT","label":"YT","title":"Verified Chess YouTuber","description":"Verified YouTube chess creator.","bg":"rgba(229, 57, 53, 0.22)","fg":"#ff9693","border":"rgba(229, 57, 53, 0.7)"},"TW":{"id":"TW","label":"TW","title":"Verified Twitch Streamer","description":"Verified Twitch chess streamer.","bg":"rgba(145, 70, 255, 0.24)","fg":"#d4b3ff","border":"rgba(145, 70, 255, 0.72)"},"CREATOR":{"id":"CREATOR","label":"CREATOR","title":"Chess Content Creator","description":"Verified chess content creator across platforms.","bg":"rgba(229, 143, 42, 0.22)","fg":"#ffc880","border":"rgba(229, 143, 42, 0.68)"},"COACH":{"id":"COACH","label":"COACH","title":"Community Chess Coach","description":"Verified chess coach in the Outpost community.","bg":"rgba(98, 153, 36, 0.24)","fg":"#b6e67a","border":"rgba(98, 153, 36, 0.7)"},"SUPPORTER":{"id":"SUPPORTER","label":"SUPPORTER","title":"Outpost Supporter","description":"Supports the open-source development of Outpost.","bg":"rgba(212, 160, 23, 0.22)","fg":"#ffe082","border":"rgba(212, 160, 23, 0.68)"},"VIP":{"id":"VIP","label":"VIP","title":"Community VIP","description":"Recognized Outpost community member.","bg":"rgba(216, 90, 152, 0.22)","fg":"#ffa8d1","border":"rgba(216, 90, 152, 0.68)"}};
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
    var m = href.match(/\/@\/([a-zA-Z0-9_-]{2,30})(?:[/?#]|$)/);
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
      var txt = (clone.textContent || '').trim().split(/\s+/)[0];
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
})();