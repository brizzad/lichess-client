"use strict";
(() => {
  // ../../node_modules/chess.js/dist/esm/chess.js
  function peg$subclass(child, parent) {
    function C() {
      this.constructor = child;
    }
    C.prototype = parent.prototype;
    child.prototype = new C();
  }
  function peg$SyntaxError(message, expected, found, location) {
    var self = Error.call(this, message);
    if (Object.setPrototypeOf) {
      Object.setPrototypeOf(self, peg$SyntaxError.prototype);
    }
    self.expected = expected;
    self.found = found;
    self.location = location;
    self.name = "SyntaxError";
    return self;
  }
  peg$subclass(peg$SyntaxError, Error);
  function peg$padEnd(str, targetLength, padString) {
    padString = padString || " ";
    if (str.length > targetLength) {
      return str;
    }
    targetLength -= str.length;
    padString += padString.repeat(targetLength);
    return str + padString.slice(0, targetLength);
  }
  peg$SyntaxError.prototype.format = function(sources) {
    var str = "Error: " + this.message;
    if (this.location) {
      var src = null;
      var k;
      for (k = 0; k < sources.length; k++) {
        if (sources[k].source === this.location.source) {
          src = sources[k].text.split(/\r\n|\n|\r/g);
          break;
        }
      }
      var s = this.location.start;
      var offset_s = this.location.source && typeof this.location.source.offset === "function" ? this.location.source.offset(s) : s;
      var loc = this.location.source + ":" + offset_s.line + ":" + offset_s.column;
      if (src) {
        var e = this.location.end;
        var filler = peg$padEnd("", offset_s.line.toString().length, " ");
        var line = src[s.line - 1];
        var last = s.line === e.line ? e.column : line.length + 1;
        var hatLen = last - s.column || 1;
        str += "\n --> " + loc + "\n" + filler + " |\n" + offset_s.line + " | " + line + "\n" + filler + " | " + peg$padEnd("", s.column - 1, " ") + peg$padEnd("", hatLen, "^");
      } else {
        str += "\n at " + loc;
      }
    }
    return str;
  };
  peg$SyntaxError.buildMessage = function(expected, found) {
    var DESCRIBE_EXPECTATION_FNS = {
      literal: function(expectation) {
        return '"' + literalEscape(expectation.text) + '"';
      },
      class: function(expectation) {
        var escapedParts = expectation.parts.map(function(part) {
          return Array.isArray(part) ? classEscape(part[0]) + "-" + classEscape(part[1]) : classEscape(part);
        });
        return "[" + (expectation.inverted ? "^" : "") + escapedParts.join("") + "]";
      },
      any: function() {
        return "any character";
      },
      end: function() {
        return "end of input";
      },
      other: function(expectation) {
        return expectation.description;
      }
    };
    function hex(ch) {
      return ch.charCodeAt(0).toString(16).toUpperCase();
    }
    function literalEscape(s) {
      return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\0/g, "\\0").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/[\x00-\x0F]/g, function(ch) {
        return "\\x0" + hex(ch);
      }).replace(/[\x10-\x1F\x7F-\x9F]/g, function(ch) {
        return "\\x" + hex(ch);
      });
    }
    function classEscape(s) {
      return s.replace(/\\/g, "\\\\").replace(/\]/g, "\\]").replace(/\^/g, "\\^").replace(/-/g, "\\-").replace(/\0/g, "\\0").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/[\x00-\x0F]/g, function(ch) {
        return "\\x0" + hex(ch);
      }).replace(/[\x10-\x1F\x7F-\x9F]/g, function(ch) {
        return "\\x" + hex(ch);
      });
    }
    function describeExpectation(expectation) {
      return DESCRIBE_EXPECTATION_FNS[expectation.type](expectation);
    }
    function describeExpected(expected2) {
      var descriptions = expected2.map(describeExpectation);
      var i, j;
      descriptions.sort();
      if (descriptions.length > 0) {
        for (i = 1, j = 1; i < descriptions.length; i++) {
          if (descriptions[i - 1] !== descriptions[i]) {
            descriptions[j] = descriptions[i];
            j++;
          }
        }
        descriptions.length = j;
      }
      switch (descriptions.length) {
        case 1:
          return descriptions[0];
        case 2:
          return descriptions[0] + " or " + descriptions[1];
        default:
          return descriptions.slice(0, -1).join(", ") + ", or " + descriptions[descriptions.length - 1];
      }
    }
    function describeFound(found2) {
      return found2 ? '"' + literalEscape(found2) + '"' : "end of input";
    }
    return "Expected " + describeExpected(expected) + " but " + describeFound(found) + " found.";
  };
  var MASK64 = 0xffffffffffffffffn;
  function rotl(x, k) {
    return (x << k | x >> 64n - k) & 0xffffffffffffffffn;
  }
  function wrappingMul(x, y) {
    return x * y & MASK64;
  }
  function xoroshiro128(state) {
    return function() {
      let s0 = BigInt(state & MASK64);
      let s1 = BigInt(state >> 64n & MASK64);
      const result = wrappingMul(rotl(wrappingMul(s0, 5n), 7n), 9n);
      s1 ^= s0;
      s0 = (rotl(s0, 24n) ^ s1 ^ s1 << 16n) & MASK64;
      s1 = rotl(s1, 37n);
      state = s1 << 64n | s0;
      return result;
    };
  }
  var rand = xoroshiro128(0xa187eb39cdcaed8f31c4b365b102e01en);
  var PIECE_KEYS = Array.from({ length: 2 }, () => Array.from({ length: 6 }, () => Array.from({ length: 128 }, () => rand())));
  var EP_KEYS = Array.from({ length: 8 }, () => rand());
  var CASTLING_KEYS = Array.from({ length: 16 }, () => rand());
  var SIDE_KEY = rand();
  var QUEEN = "q";
  var KING = "k";
  var BITS = {
    NORMAL: 1,
    CAPTURE: 2,
    BIG_PAWN: 4,
    EP_CAPTURE: 8,
    PROMOTION: 16,
    KSIDE_CASTLE: 32,
    QSIDE_CASTLE: 64,
    NULL_MOVE: 128
  };
  var SEVEN_TAG_ROSTER = {
    Event: "?",
    Site: "?",
    Date: "????.??.??",
    Round: "?",
    White: "?",
    Black: "?",
    Result: "*"
  };
  var SUPLEMENTAL_TAGS = {
    WhiteTitle: null,
    BlackTitle: null,
    WhiteElo: null,
    BlackElo: null,
    WhiteUSCF: null,
    BlackUSCF: null,
    WhiteNA: null,
    BlackNA: null,
    WhiteType: null,
    BlackType: null,
    EventDate: null,
    EventSponsor: null,
    Section: null,
    Stage: null,
    Board: null,
    Opening: null,
    Variation: null,
    SubVariation: null,
    ECO: null,
    NIC: null,
    Time: null,
    UTCTime: null,
    UTCDate: null,
    TimeControl: null,
    SetUp: null,
    FEN: null,
    Termination: null,
    Annotator: null,
    Mode: null,
    PlyCount: null
  };
  var HEADER_TEMPLATE = {
    ...SEVEN_TAG_ROSTER,
    ...SUPLEMENTAL_TAGS
  };
  var Ox88 = {
    a8: 0,
    b8: 1,
    c8: 2,
    d8: 3,
    e8: 4,
    f8: 5,
    g8: 6,
    h8: 7,
    a7: 16,
    b7: 17,
    c7: 18,
    d7: 19,
    e7: 20,
    f7: 21,
    g7: 22,
    h7: 23,
    a6: 32,
    b6: 33,
    c6: 34,
    d6: 35,
    e6: 36,
    f6: 37,
    g6: 38,
    h6: 39,
    a5: 48,
    b5: 49,
    c5: 50,
    d5: 51,
    e5: 52,
    f5: 53,
    g5: 54,
    h5: 55,
    a4: 64,
    b4: 65,
    c4: 66,
    d4: 67,
    e4: 68,
    f4: 69,
    g4: 70,
    h4: 71,
    a3: 80,
    b3: 81,
    c3: 82,
    d3: 83,
    e3: 84,
    f3: 85,
    g3: 86,
    h3: 87,
    a2: 96,
    b2: 97,
    c2: 98,
    d2: 99,
    e2: 100,
    f2: 101,
    g2: 102,
    h2: 103,
    a1: 112,
    b1: 113,
    c1: 114,
    d1: 115,
    e1: 116,
    f1: 117,
    g1: 118,
    h1: 119
  };
  var SIDES = {
    [KING]: BITS.KSIDE_CASTLE,
    [QUEEN]: BITS.QSIDE_CASTLE
  };
  var ROOKS = {
    w: [
      { square: Ox88.a1, flag: BITS.QSIDE_CASTLE },
      { square: Ox88.h1, flag: BITS.KSIDE_CASTLE }
    ],
    b: [
      { square: Ox88.a8, flag: BITS.QSIDE_CASTLE },
      { square: Ox88.h8, flag: BITS.KSIDE_CASTLE }
    ]
  };

  // ../../packages/review-core/dist/lichess.js
  var NON_GAME_SEGMENTS = /* @__PURE__ */ new Set([
    "game",
    "export",
    "analysis",
    "white",
    "black",
    "login",
    "signup",
    "inbox",
    "learn",
    "practice",
    "study",
    "training",
    "tv",
    "watch",
    "tournament",
    "swiss",
    "simul",
    "broadcast",
    "player",
    "team",
    "forum",
    "blog",
    "editor",
    "paste",
    "account",
    "preferences",
    "api"
  ]);
  function extractLichessGameId(input) {
    const trimmed = (input || "").trim();
    if (!trimmed)
      return null;
    if (/^[a-zA-Z0-9]{8,12}$/.test(trimmed) && !NON_GAME_SEGMENTS.has(trimmed.toLowerCase())) {
      return trimmed.slice(0, 8);
    }
    let pathname = trimmed;
    try {
      const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const u = new URL(withProto);
      pathname = u.pathname;
    } catch {
      pathname = trimmed.replace(/^https?:\/\/[^/]+/i, "");
    }
    const segments = pathname.split(/[/?#]/).map((s) => s.trim()).filter(Boolean);
    for (const seg of segments) {
      if (seg.startsWith("@"))
        return null;
      if (NON_GAME_SEGMENTS.has(seg.toLowerCase()))
        continue;
      if (/^[a-zA-Z0-9]{8,12}$/.test(seg)) {
        return seg.slice(0, 8);
      }
    }
    return null;
  }

  // ../../packages/review-core/dist/plugins.js
  var MAX_LCC_FILE_CHARS = 512 * 1024;

  // src/content/lichessInject.ts
  var BUTTON_ID = "lichessreview-open-btn";
  var DASHER_CLIENT_BTN_ID = "lichessclient-dasher-btn";
  function isLiveOngoingGame() {
    if (document.querySelector(".rclock.running")) return true;
    if (document.querySelector(".ricons .resign, .ricons .draw-yes, .ricons .abort")) return true;
    return false;
  }
  function isFinishedOrPastGameInDom() {
    if (isLiveOngoingGame()) return false;
    const resultWrap = document.querySelector(".result-wrap, .rcontrols .status");
    if (resultWrap && resultWrap.textContent && resultWrap.textContent.trim().length > 0) {
      return true;
    }
    if (document.querySelector(".follow-up, .rematch, .rclock.outoftime")) {
      return true;
    }
    if (document.querySelector(".analyse__tools, .analyse__underboard, .game__meta__infos")) {
      return true;
    }
    if (document.querySelector('a.fbt.analysis, a[href*="/analysis"]')) {
      return true;
    }
    return false;
  }
  var lastUrl = window.location.href;
  var autoOpenedGameId = null;
  var gameReviewPluginEnabled = true;
  function injectButtonIfReady() {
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
    const followUp = document.querySelector(".follow-up");
    const existing = document.getElementById(BUTTON_ID);
    if (existing) {
      if (followUp && existing.parentElement !== followUp) {
        existing.remove();
      } else {
        return;
      }
    }
    const btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    btn.title = "Open Game Review (with Clock & Elo-Reasonable Coach)";
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      chrome.runtime.sendMessage({ type: "OPEN_REVIEW", gameId });
    });
    if (followUp) {
      btn.className = "fbt";
      btn.textContent = "Game Review";
      followUp.appendChild(btn);
    } else {
      btn.className = "button";
      btn.textContent = "Game Review";
      btn.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:8px 14px;border:1px solid var(--c-border, #403d39);border-radius:3px;background:var(--c-bg-box, #262421);color:var(--c-font-clear, #d8d4ce);font-weight:600;cursor:pointer;font-size:12.5px;letter-spacing:0.03em;text-transform:uppercase;box-shadow:0 2px 8px rgba(0,0,0,0.35);font-family:"Noto Sans",system-ui,-apple-system,sans-serif;transition:background 120ms,color 120ms;';
      btn.addEventListener("mouseenter", () => {
        btn.style.background = "var(--c-primary, #3692e7)";
        btn.style.color = "#fff";
        btn.style.borderColor = "var(--c-primary, #3692e7)";
      });
      btn.addEventListener("mouseleave", () => {
        btn.style.background = "var(--c-bg-box, #262421)";
        btn.style.color = "var(--c-font-clear, #d8d4ce)";
        btn.style.borderColor = "var(--c-border, #403d39)";
      });
      document.body.appendChild(btn);
    }
    const isJustFinished = Boolean(document.querySelector(".result-wrap, .follow-up"));
    if (isJustFinished && autoOpenedGameId !== gameId) {
      autoOpenedGameId = gameId;
      chrome.storage.sync.get(["autoOpen"], (res) => {
        if (res.autoOpen) {
          chrome.runtime.sendMessage({ type: "OPEN_REVIEW", gameId, auto: true });
        }
      });
    }
  }
  function injectDasherClientButton() {
    const linksContainer = document.querySelector("#dasher_app .links");
    if (!linksContainer) return;
    const prefsLink = linksContainer.querySelector('a[href="/account/profile"]') ?? linksContainer.querySelector('a[href^="/account/preferences"]');
    if (!prefsLink) return;
    const existing = document.getElementById(DASHER_CLIENT_BTN_ID);
    if (existing) {
      if (existing.previousElementSibling !== prefsLink) {
        prefsLink.insertAdjacentElement("afterend", existing);
      }
      return;
    }
    const btn = document.createElement("button");
    btn.id = DASHER_CLIENT_BTN_ID;
    btn.type = "button";
    btn.className = "text";
    btn.setAttribute("data-icon", "\uE05B");
    btn.textContent = "Lichess Client";
    btn.title = "Open Lichess Client (Plugin Manager & Settings)";
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      chrome.runtime.sendMessage({ type: "OPEN_CLIENT" });
    });
    prefsLink.insertAdjacentElement("afterend", btn);
  }
  var injectTimer = null;
  function scheduleInjectCheck() {
    injectDasherClientButton();
    if (injectTimer !== null) return;
    injectTimer = window.setTimeout(() => {
      injectTimer = null;
      injectButtonIfReady();
      injectDasherClientButton();
    }, 250);
  }
  var observer = new MutationObserver(() => scheduleInjectCheck());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("popstate", () => {
    injectButtonIfReady();
    injectDasherClientButton();
  });
  injectDasherClientButton();
  if (typeof chrome !== "undefined" && chrome.storage?.sync) {
    chrome.storage.sync.get(["gameReviewEnabled"], (res) => {
      gameReviewPluginEnabled = res.gameReviewEnabled !== false;
      injectButtonIfReady();
    });
    chrome.storage.onChanged?.addListener((changes, areaName) => {
      if (areaName === "sync" && "gameReviewEnabled" in changes) {
        gameReviewPluginEnabled = changes.gameReviewEnabled.newValue !== false;
        injectButtonIfReady();
      }
    });
  } else {
    injectButtonIfReady();
  }
})();
/*! Bundled license information:

chess.js/dist/esm/chess.js:
  (**
   * @license
   * Copyright (c) 2025, Jeff Hlywa (jhlywa@gmail.com)
   * All rights reserved.
   *
   * Redistribution and use in source and binary forms, with or without
   * modification, are permitted provided that the following conditions are met:
   *
   * 1. Redistributions of source code must retain the above copyright notice,
   *    this list of conditions and the following disclaimer.
   * 2. Redistributions in binary form must reproduce the above copyright notice,
   *    this list of conditions and the following disclaimer in the documentation
   *    and/or other materials provided with the distribution.
   *
   * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
   * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
   * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
   * ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
   * LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
   * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
   * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
   * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
   * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
   * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
   * POSSIBILITY OF SUCH DAMAGE.
   *)
*/
