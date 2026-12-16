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
var LICHESS_USERNAME_RE = /^[a-zA-Z0-9_-]{2,30}$/;
function assertValidLichessUsername(username) {
  const clean = (username || "").trim();
  if (!LICHESS_USERNAME_RE.test(clean)) {
    throw new Error("Invalid Lichess username.");
  }
  return clean;
}
async function fetchRecentUserGames(username, options = {}) {
  const safeUser = assertValidLichessUsername(username);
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
  const url = `${LICHESS_ORIGIN}/api/games/user/${encodeURIComponent(safeUser)}?${params.toString()}`;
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

// ../../packages/review-core/dist/pluginHost.js
var PLUGIN_NET_LIMITS = {
  maxRequestBytes: 4 * 1024 * 1024,
  maxResponseBytes: 16 * 1024 * 1024,
  timeoutMs: 3e4,
  maxRedirects: 5,
  maxSocketsPerPlugin: 8,
  maxSocketMessageBytes: 1024 * 1024
};
var PLUGIN_DATA_MAX_BYTES = 5 * 1024 * 1024;

// ../../packages/review-core/dist/plugins.js
var PLUGIN_FILE_LIMITS = {
  maxFiles: 64,
  maxFileBytes: 2 * 1024 * 1024
};
var MAX_LCC_FILES = PLUGIN_FILE_LIMITS.maxFiles;
var MAX_LCC_FILE_CHARS = PLUGIN_FILE_LIMITS.maxFileBytes;

// ../../packages/review-core/dist/themes.js
function svgDataUri(inner) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45">${inner}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
function buildAmethystPieceSet() {
  const wFill = "#faf5ff";
  const wAccent = "#d9c2ff";
  const wStroke = "#3f266e";
  const bFill = "#5a359c";
  const bAccent = "#c5a3ff";
  const bStroke = "#241242";
  const mkKing = (fill, stroke, detail) => svgDataUri(`<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.6V6M20 8h5" stroke-width="1.8"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/><path d="M12.5 37c5.5 3.5 14.5 3.5 20 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-2.5-7.5-12-10.5-16-4-3 6 6 10.5 6 10.5v7z"/><path d="M12.5 30c5.5-3 14.5-3 20 0M12.5 33.5c5.5-3 14.5-3 20 0M12.5 37c5.5-3 14.5-3 20 0" fill="none" stroke="${detail}" stroke-width="1.3"/></g>`);
  const mkQueen = (fill, stroke, detail) => svgDataUri(`<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2.3"/><circle cx="14" cy="9" r="2.3"/><circle cx="22.5" cy="8" r="2.3"/><circle cx="31" cy="9" r="2.3"/><circle cx="39" cy="12" r="2.3"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/><path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" stroke="${detail}" stroke-width="1.3"/></g>`);
  const mkRook = (fill, stroke, detail) => svgDataUri(`<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/><path d="M34 14l-3 3H14l-3-3"/><path d="M31 17v12.5H14V17"/><path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/><path d="M14 17h17M14 29.5h17" fill="none" stroke="${detail}" stroke-width="1.3"/></g>`);
  const mkBishop = (fill, stroke, detail) => svgDataUri(`<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.4"/><path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none" stroke="${detail}" stroke-width="1.4"/></g>`);
  const mkKnight = (fill, stroke, detail) => svgDataUri(`<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/><path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.04-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.99-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.99 2.5-3c1 0 1 3 1 3"/><circle cx="15" cy="15.5" r="1.1" fill="${detail}" stroke="none"/><path d="M24.55 10.4l-.45 1.45.5.15c3.15 1 5.65 2.49 7.9 6.75S35.75 29.06 35.25 39l-.05.5h2.25l.05-.5c.5-10.06-.88-16.85-3.25-21.34-2.37-4.49-5.79-6.64-9.19-7.16l-.51-.1z" fill="${detail}" stroke="none" opacity="0.55"/></g>`);
  const mkPawn = (fill, stroke, detail) => svgDataUri(`<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"/><path d="M16 36.5h13" fill="none" stroke="${detail}" stroke-width="1.4"/></g>`);
  return {
    wK: mkKing(wFill, wStroke, wStroke),
    wQ: mkQueen(wFill, wStroke, wStroke),
    wR: mkRook(wFill, wStroke, wStroke),
    wB: mkBishop(wFill, wStroke, wStroke),
    wN: mkKnight(wFill, wStroke, wAccent),
    wP: mkPawn(wFill, wStroke, wStroke),
    bK: mkKing(bFill, bStroke, bAccent),
    bQ: mkQueen(bFill, bStroke, bAccent),
    bR: mkRook(bFill, bStroke, bAccent),
    bB: mkBishop(bFill, bStroke, bAccent),
    bN: mkKnight(bFill, bStroke, bAccent),
    bP: mkPawn(bFill, bStroke, bAccent)
  };
}
var AMETHYST_MIST_THEME = {
  format: "lctheme",
  id: "amethyst-mist",
  name: "Amethyst Mist",
  author: "Outpost",
  version: "1.0.0",
  description: "Light purple-inspired showcase theme with soft lavender surfaces, royal violet accents, a matching lavender/amethyst board, and a custom 12-piece violet Staunton SVG set.",
  mode: "light",
  builtin: true,
  tags: ["light", "purple", "custom-pieces", "showcase"],
  palette: {
    bgPage: "#f3eefb",
    bodyGradient: "#e2d4f7",
    bgSurface: "#fcfaff",
    bgSurfaceAlt: "#eee6fa",
    bgInput: "#f6f1fd",
    border: "#cbb8e8",
    borderSubtle: "#dfd2f2",
    text: "#473663",
    textBright: "#24163b",
    textMuted: "#786694",
    primary: "#6f3ce8",
    secondary: "#63912b",
    accent: "#9b3fe0",
    danger: "#c93852",
    warn: "#b87614"
  },
  borderRadiusPx: 4,
  board: {
    lightSquare: "#f2eaff",
    darkSquare: "#8e6ec8",
    lastMove: "rgba(155, 63, 224, 0.34)",
    selected: "rgba(111, 60, 232, 0.45)",
    check: "rgba(214, 48, 86, 0.85)",
    coordsLight: "#6847a3",
    coordsDark: "#f5eeff"
  },
  pieces: {
    scope: "both",
    images: buildAmethystPieceSet()
  },
  sounds: {
    preset: "crystal",
    volume: 0.9,
    clips: {
      move: { synth: "crystal_move" },
      capture: { synth: "crystal_capture" },
      check: { synth: "crystal_check" },
      castle: { synth: "crystal_castle" },
      promote: { synth: "crystal_promote" },
      checkmate: { synth: "crystal_checkmate" },
      brilliant: { synth: "crystal_brilliant" },
      blunder: { synth: "crystal_blunder" }
    }
  },
  customCss: `
/* Soft violet scrollbar & focus glow */
*:focus-visible { outline: 2px solid rgba(111, 60, 232, 0.55); outline-offset: 1px; }
::-webkit-scrollbar { width: 9px; height: 9px; }
::-webkit-scrollbar-track { background: #ede5f8; }
::-webkit-scrollbar-thumb { background: #c1aae6; border-radius: 4px; }
::-webkit-scrollbar-thumb:hover { background: #9b7cd1; }
`.trim()
};

// ../../packages/review-core/dist/themePackZip.js
var CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();
var textEncoder = new TextEncoder();
var textDecoder = new TextDecoder("utf-8");
var MAX_UNCOMPRESSED_FILE_BYTES = 10 * 1024 * 1024;
var MAX_TOTAL_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;

// ../../packages/review-core/dist/trainingSuite.js
var DAY_MS = 24 * 60 * 60 * 1e3;

// ../../packages/review-core/dist/badges.js
var LCC_BADGE_CATALOG = {
  DEV: {
    id: "DEV",
    label: "DEV",
    title: "Outpost Developer",
    description: "Core developer who builds and maintains Outpost.",
    bg: "rgba(139, 111, 214, 0.22)",
    fg: "#cbb8ff",
    border: "rgba(139, 111, 214, 0.65)"
  },
  MOD: {
    id: "MOD",
    label: "MOD",
    title: "Outpost Moderator",
    description: "Community and plugin moderation team member.",
    bg: "rgba(27, 172, 166, 0.22)",
    fg: "#7be8e3",
    border: "rgba(27, 172, 166, 0.65)"
  },
  HELPER: {
    id: "HELPER",
    label: "HELPER",
    title: "Outpost Helper",
    description: "Community helper who assists users, escalates reports to staff, and has Helper permissions in Discord.",
    bg: "rgba(56, 189, 248, 0.22)",
    fg: "#7dd3fc",
    border: "rgba(56, 189, 248, 0.65)"
  },
  CONTRIB: {
    id: "CONTRIB",
    label: "CONTRIB",
    title: "Open-Source Contributor",
    description: "Helped build Outpost via code, themes, or plugins.",
    bg: "rgba(54, 146, 231, 0.22)",
    fg: "#8ec8ff",
    border: "rgba(54, 146, 231, 0.65)"
  },
  YT: {
    id: "YT",
    label: "YT",
    title: "Verified Chess YouTuber",
    description: "Verified YouTube chess creator.",
    bg: "rgba(229, 57, 53, 0.22)",
    fg: "#ff9693",
    border: "rgba(229, 57, 53, 0.7)"
  },
  TW: {
    id: "TW",
    label: "TW",
    title: "Verified Twitch Streamer",
    description: "Verified Twitch chess streamer.",
    bg: "rgba(145, 70, 255, 0.24)",
    fg: "#d4b3ff",
    border: "rgba(145, 70, 255, 0.72)"
  },
  CREATOR: {
    id: "CREATOR",
    label: "CREATOR",
    title: "Chess Content Creator",
    description: "Verified chess content creator across platforms.",
    bg: "rgba(229, 143, 42, 0.22)",
    fg: "#ffc880",
    border: "rgba(229, 143, 42, 0.68)"
  },
  COACH: {
    id: "COACH",
    label: "COACH",
    title: "Community Chess Coach",
    description: "Verified chess coach in the Outpost community.",
    bg: "rgba(98, 153, 36, 0.24)",
    fg: "#b6e67a",
    border: "rgba(98, 153, 36, 0.7)"
  },
  SUPPORTER: {
    id: "SUPPORTER",
    label: "SUPPORTER",
    title: "Outpost Supporter",
    description: "Supports the open-source development of Outpost.",
    bg: "rgba(212, 160, 23, 0.22)",
    fg: "#ffe082",
    border: "rgba(212, 160, 23, 0.68)"
  },
  VIP: {
    id: "VIP",
    label: "VIP",
    title: "Community VIP",
    description: "Recognized Outpost community member.",
    bg: "rgba(216, 90, 152, 0.22)",
    fg: "#ffa8d1",
    border: "rgba(216, 90, 152, 0.68)"
  }
};
var ALL_LCC_BADGE_IDS = Object.keys(LCC_BADGE_CATALOG);

// ../../packages/review-core/dist/avatars.js
var MAX_AVATAR_BYTES = 128 * 1024;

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
function isSafeTrustedUpdateUrl(raw, allowedPrefixes) {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    return allowedPrefixes.some((prefix) => parsed.href.startsWith(prefix));
  } catch {
    return false;
  }
}
var TRUSTED_MANIFEST_PREFIXES = [
  "https://raw.githubusercontent.com/brizzad/lichess-client/",
  "https://github.com/brizzad/lichess-client/"
];
var TRUSTED_DOWNLOAD_PREFIXES = [
  "https://github.com/brizzad/lichess-client/releases/",
  "https://raw.githubusercontent.com/brizzad/lichess-client/"
];
async function checkForExtensionUpdate(customUrl) {
  try {
    const manifest = chrome.runtime.getManifest();
    const currentVersion = manifest.version;
    const url = customUrl && isSafeTrustedUpdateUrl(customUrl, TRUSTED_MANIFEST_PREFIXES) ? customUrl : DEFAULT_UPDATE_MANIFEST_URL;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    const addonEntry = data.addons?.["lichess-client@brizzad.github.io"] ?? data.addons?.["lichessreview@local.dev"];
    const updates = addonEntry?.updates ?? [];
    if (updates.length === 0) return null;
    const latest = updates[updates.length - 1];
    if (latest && isSafeTrustedUpdateUrl(latest.update_link, TRUSTED_DOWNLOAD_PREFIXES) && compareSemver(latest.version, currentVersion) > 0) {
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
async function ensureAlarms() {
  const existingPoll = await chrome.alarms.get(POLL_ALARM);
  if (!existingPoll) {
    chrome.alarms.create(POLL_ALARM, { periodInMinutes: 1 });
  }
  const existingUpdate = await chrome.alarms.get(UPDATE_ALARM);
  if (!existingUpdate) {
    chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: 720 });
  }
}
async function runUpdateCheckWithConfig() {
  const cfg = await chrome.storage.sync.get(["updateManifestUrl"]);
  await checkForExtensionUpdate(cfg.updateManifestUrl);
}
chrome.runtime.onInstalled.addListener(() => {
  void ensureAlarms();
  void runUpdateCheckWithConfig();
});
chrome.runtime.onStartup?.addListener(() => {
  void ensureAlarms();
  void runUpdateCheckWithConfig();
});
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === UPDATE_ALARM) {
    await runUpdateCheckWithConfig();
    return;
  }
  if (alarm.name !== POLL_ALARM) return;
  const cfg = await chrome.storage.sync.get([
    "lichessUsername",
    "lastSeenGameId",
    "lastSeenUsername",
    "autoOpen",
    "gameReviewEnabled"
  ]);
  if (cfg.gameReviewEnabled === false) return;
  const username = cfg.lichessUsername?.trim();
  if (!username) return;
  const normUser = username.toLowerCase();
  try {
    const token = await getStoredLichessToken();
    const games = await fetchRecentUserGames(username, {
      max: 1,
      token
    });
    const latest = games[0];
    if (!latest || !isGameFinished(latest)) return;
    const sameUser = cfg.lastSeenUsername?.toLowerCase() === normUser;
    if (sameUser && cfg.lastSeenGameId && cfg.lastSeenGameId !== latest.id) {
      await chrome.storage.sync.set({ lastSeenGameId: latest.id, lastSeenUsername: normUser });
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
    } else if (!sameUser || !cfg.lastSeenGameId) {
      await chrome.storage.sync.set({ lastSeenGameId: latest.id, lastSeenUsername: normUser });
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
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id && sender.id !== chrome.runtime.id) return;
  if (msg?.type === "OPEN_REVIEW" && typeof msg.gameId === "string") {
    const safeGameId = extractLichessGameId(msg.gameId);
    if (safeGameId) {
      openReviewTab(safeGameId, Boolean(msg.auto));
    }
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
