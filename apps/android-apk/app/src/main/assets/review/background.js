// ../../packages/review-core/dist/fairplay.js
var FORBIDDEN_LIVE_STATUSES = /* @__PURE__ */ new Set(["created", "started"]);
var ALLOWED_FINISHED_STATUSES = /* @__PURE__ */ new Set([
  "aborted",
  "mate",
  "resign",
  "stalemate",
  "timeout",
  "draw",
  "outoftime",
  "cheat",
  "noStart",
  "unknownFinish",
  "variantEnd"
]);
var FairPlayViolationError = class extends Error {
  status;
  constructor(status, message) {
    super(message ?? `Fair Play Guardrail: Analysis is strictly disabled for in-progress games (status="${status}"). Finish the game first.`);
    this.name = "FairPlayViolationError";
    this.status = status;
  }
};
function assertGameFinished(game) {
  if (!game || !game.status) {
    throw new FairPlayViolationError("unknown", "Fair Play Guardrail: Missing game status.");
  }
  if (FORBIDDEN_LIVE_STATUSES.has(game.status)) {
    throw new FairPlayViolationError(game.status);
  }
  if (!ALLOWED_FINISHED_STATUSES.has(game.status)) {
    throw new FairPlayViolationError(game.status, `Fair Play Guardrail: Unrecognized game status "${game.status}".`);
  }
  if (game.pgn && /\[Result\s+"\*"]/.test(game.pgn) && game.status !== "aborted" && game.status !== "noStart") {
    throw new FairPlayViolationError("in_progress_pgn", 'Fair Play Guardrail: PGN result is "*" (ongoing game).');
  }
}
function isGameFinished(game) {
  try {
    assertGameFinished(game);
    return true;
  } catch {
    return false;
  }
}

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
var LICHESS_ORIGIN = "https://lichess.org";
function normalizeLichessGame(raw) {
  const w = raw.players?.white;
  const b = raw.players?.black;
  return {
    id: raw.id,
    url: `${LICHESS_ORIGIN}/${raw.id}`,
    status: raw.status,
    createdAt: raw.createdAt,
    lastMoveAt: raw.lastMoveAt,
    speed: raw.speed,
    perf: raw.perf,
    winner: raw.winner,
    white: {
      name: w?.user?.name ?? (w?.aiLevel ? `Stockfish Level ${w.aiLevel}` : "Anonymous"),
      rating: w?.rating,
      ratingDiff: w?.ratingDiff,
      title: w?.user?.title
    },
    black: {
      name: b?.user?.name ?? (b?.aiLevel ? `Stockfish Level ${b.aiLevel}` : "Anonymous"),
      rating: b?.rating,
      ratingDiff: b?.ratingDiff,
      title: b?.user?.title
    },
    opening: raw.opening,
    moves: raw.moves ?? "",
    pgn: raw.pgn,
    initialFen: raw.initialFen,
    clock: raw.clock,
    clocks: raw.clocks
  };
}
function buildHeaders(token, accept = "application/json") {
  const h = { Accept: accept };
  if (token) {
    h.Authorization = `Bearer ${token}`;
  }
  return h;
}
async function fetchRecentUserGames(username, options = {}) {
  const params = new URLSearchParams({
    max: String(options.max ?? 10),
    opening: "true",
    moves: "true",
    pgnInJson: "true",
    clocks: "true",
    ongoing: "false",
    finished: "true"
  });
  if (options.since)
    params.set("since", String(options.since));
  if (options.until)
    params.set("until", String(options.until));
  const url = `${LICHESS_ORIGIN}/api/games/user/${encodeURIComponent(username)}?${params.toString()}`;
  const res = await fetch(url, {
    headers: buildHeaders(options.token, "application/x-ndjson")
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch recent games for ${username}: HTTP ${res.status}`);
  }
  const text = await res.text();
  const games = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed)
      continue;
    try {
      games.push(normalizeLichessGame(JSON.parse(trimmed)));
    } catch {
    }
  }
  return games;
}

// ../../packages/review-core/dist/plugins.js
var MAX_LCC_FILE_CHARS = 512 * 1024;

// src/background/updater.ts
var DEFAULT_UPDATE_MANIFEST_URL = "https://raw.githubusercontent.com/brizzad/lichess-client/main/release/updates.json";
function compareSemver(a, b) {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return 1;
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return -1;
  }
  return 0;
}
function isSafeHttpsUrl(raw) {
  if (!raw || typeof raw !== "string") return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}
async function checkForExtensionUpdate(customUrl) {
  try {
    const manifest = chrome.runtime.getManifest();
    const currentVersion = manifest.version;
    const url = customUrl && isSafeHttpsUrl(customUrl) ? customUrl : DEFAULT_UPDATE_MANIFEST_URL;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    const addonEntry = data.addons?.["lichessreview@local.dev"];
    const updates = addonEntry?.updates ?? [];
    if (updates.length === 0) return null;
    const latest = updates[updates.length - 1];
    if (latest && isSafeHttpsUrl(latest.update_link) && compareSemver(latest.version, currentVersion) > 0) {
      const info = {
        version: latest.version,
        downloadUrl: latest.update_link,
        notes: latest.release_notes,
        checkedAt: Date.now()
      };
      await chrome.storage.local.set({ availableUpdate: info });
      return info;
    }
    await chrome.storage.local.remove("availableUpdate");
    return null;
  } catch {
    return null;
  }
}

// src/background/watcher.ts
var POLL_ALARM = "lichessreview-poll-games";
var UPDATE_ALARM = "lichessreview-check-update";
var recentOpenedGames = /* @__PURE__ */ new Map();
var OPEN_DEDUPE_MS = 15e3;
function openReviewTab(gameId, dedupe = false) {
  const now = Date.now();
  if (dedupe) {
    const prev = recentOpenedGames.get(gameId);
    if (prev && now - prev < OPEN_DEDUPE_MS) return;
  }
  recentOpenedGames.set(gameId, now);
  const url = chrome.runtime.getURL(`review.html?gameId=${encodeURIComponent(gameId)}`);
  chrome.tabs.create({ url });
}
async function getStoredLichessToken() {
  const localRes = await chrome.storage.local.get(["lichessToken"]);
  if (localRes.lichessToken?.trim()) {
    return localRes.lichessToken.trim();
  }
  const syncRes = await chrome.storage.sync.get(["lichessToken"]);
  if (syncRes.lichessToken?.trim()) {
    const migrated = syncRes.lichessToken.trim();
    await chrome.storage.local.set({ lichessToken: migrated });
    await chrome.storage.sync.remove("lichessToken");
    return migrated;
  }
  return void 0;
}
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(POLL_ALARM, { periodInMinutes: 1 });
  chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: 720 });
  checkForExtensionUpdate();
});
chrome.runtime.onStartup?.addListener(() => {
  checkForExtensionUpdate();
});
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === UPDATE_ALARM) {
    const cfg2 = await chrome.storage.sync.get(["updateManifestUrl"]);
    await checkForExtensionUpdate(cfg2.updateManifestUrl);
    return;
  }
  if (alarm.name !== POLL_ALARM) return;
  const cfg = await chrome.storage.sync.get([
    "lichessUsername",
    "lastSeenGameId",
    "autoOpen",
    "gameReviewEnabled"
  ]);
  if (cfg.gameReviewEnabled === false) return;
  const username = cfg.lichessUsername?.trim();
  if (!username) return;
  try {
    const token = await getStoredLichessToken();
    const games = await fetchRecentUserGames(username, {
      max: 1,
      token
    });
    const latest = games[0];
    if (!latest || !isGameFinished(latest)) return;
    if (cfg.lastSeenGameId && cfg.lastSeenGameId !== latest.id) {
      await chrome.storage.sync.set({ lastSeenGameId: latest.id });
      if (cfg.autoOpen) {
        openReviewTab(latest.id, true);
      } else {
        chrome.notifications.create(`review:${latest.id}`, {
          type: "basic",
          iconUrl: chrome.runtime.getURL("icon.png"),
          title: "Lichess Game Finished \u2014 Ready to Review!",
          message: `${latest.white.name} vs ${latest.black.name} (${latest.status}). Click to open Game Review.`
        });
      }
    } else if (!cfg.lastSeenGameId) {
      await chrome.storage.sync.set({ lastSeenGameId: latest.id });
    }
  } catch {
  }
});
chrome.notifications.onClicked.addListener((notifId) => {
  if (notifId.startsWith("review:")) {
    const gameId = notifId.slice("review:".length);
    openReviewTab(gameId, false);
  }
});
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "OPEN_REVIEW" && typeof msg.gameId === "string") {
    openReviewTab(msg.gameId, Boolean(msg.auto));
  } else if (msg?.type === "OPEN_CLIENT") {
    const tab = msg.tab === "settings" || msg.tab === "directory" || msg.tab === "submit" ? `?tab=${encodeURIComponent(msg.tab)}` : "";
    const url = chrome.runtime.getURL(`plugins.html${tab}`);
    chrome.tabs.create({ url });
  }
});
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
