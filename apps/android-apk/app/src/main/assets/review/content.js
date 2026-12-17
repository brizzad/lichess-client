"use strict";
(() => {
  // src/theme/lichessBg.ts
  var LICHESS_BG_STORAGE_KEY = "outpost.lichessBg";
  function readLichessBgFromDocument(doc = document) {
    const data = doc.body?.dataset?.theme ?? "";
    if (data.includes("light")) return "light";
    if (data.includes("dark")) return "dark";
    if (data.includes("system")) return "system";
    const cls = doc.documentElement.classList;
    if (cls.contains("light")) return "light";
    if (cls.contains("dark")) return "dark";
    return null;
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
  var FORBIDDEN_CHESS_TITLES = /* @__PURE__ */ new Set([
    "GM",
    "IM",
    "FM",
    "CM",
    "NM",
    "WGM",
    "WIM",
    "WFM",
    "WCM",
    "WNM",
    "LM",
    "BOT"
  ]);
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
  function sanitizeLccBadges(raw) {
    if (!Array.isArray(raw))
      return [];
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const item of raw) {
      if (typeof item !== "string")
        continue;
      const upper = item.trim().toUpperCase();
      if (FORBIDDEN_CHESS_TITLES.has(upper))
        continue;
      if (Object.prototype.hasOwnProperty.call(LCC_BADGE_CATALOG, upper)) {
        const id = upper;
        if (!seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
    }
    return out;
  }

  // ../../packages/review-core/dist/avatars.js
  var DEFAULT_AVATAR_SERVICE_URL = "https://lichess-client-avatars.brizzad.workers.dev";
  var MAX_AVATAR_BYTES = 128 * 1024;
  var USERNAME_RE = /^[a-z0-9][a-z0-9_-]{1,29}$/;
  function normalizeAvatarUsername(raw) {
    if (typeof raw !== "string")
      return null;
    const cleaned = raw.trim().replace(/^@/, "").toLowerCase();
    if (!USERNAME_RE.test(cleaned))
      return null;
    return cleaned;
  }
  function isSafeAvatarServiceUrl(raw) {
    if (!raw || typeof raw !== "string")
      return false;
    try {
      const u = new URL(raw.trim());
      if (u.protocol === "https:")
        return true;
      if (u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  // ../../packages/review-core/dist/gameReviewButton.js
  var GAME_REVIEW_ICON = "\uE018";
  var GAME_REVIEW_WRAP_CLASS = "outpost-review-bar";
  var UNDERBOARD_SELECTORS = [".analyse__underboard", ".round__underboard"];
  function createButton(doc, id, onClick) {
    const btn = doc.createElement("button");
    btn.id = id;
    btn.type = "button";
    btn.className = "button button-metal text";
    btn.setAttribute("data-icon", GAME_REVIEW_ICON);
    btn.title = "Open Outpost Game Review for this game";
    btn.textContent = "Game Review";
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onClick();
    });
    return btn;
  }
  function mountGameReviewButton(doc, id, onClick) {
    const existing = doc.getElementById(id);
    const underboard = UNDERBOARD_SELECTORS.map((s) => doc.querySelector(s)).find(Boolean) ?? null;
    if (underboard) {
      const wrap = existing?.parentElement;
      if (existing && wrap?.classList.contains(GAME_REVIEW_WRAP_CLASS) && wrap.parentElement === underboard) {
        if (underboard.firstElementChild !== wrap)
          underboard.prepend(wrap);
        return existing;
      }
      removeGameReviewButton(doc, id);
      const bar = doc.createElement("div");
      bar.className = GAME_REVIEW_WRAP_CLASS;
      bar.style.cssText = "display:flex;margin:0 0 1em;";
      const btn = createButton(doc, id, onClick);
      btn.style.cssText = "flex:1 1 auto;";
      bar.appendChild(btn);
      underboard.prepend(bar);
      return btn;
    }
    const followUp = doc.querySelector(".follow-up");
    if (followUp) {
      if (existing && existing.parentElement === followUp)
        return existing;
      removeGameReviewButton(doc, id);
      const btn = createButton(doc, id, onClick);
      btn.className = "fbt";
      btn.removeAttribute("data-icon");
      followUp.appendChild(btn);
      return btn;
    }
    removeGameReviewButton(doc, id);
    return null;
  }
  function removeGameReviewButton(doc, id) {
    const el = doc.getElementById(id);
    if (!el)
      return;
    const wrap = el.parentElement;
    if (wrap?.classList.contains(GAME_REVIEW_WRAP_CLASS))
      wrap.remove();
    else
      el.remove();
  }

  // src/content/lichessInject.ts
  var BUTTON_ID = "lichessreview-open-btn";
  var DASHER_CLIENT_BTN_ID = "lichessclient-dasher-btn";
  var THEME_STYLE_ID = "lichessclient-theme-style";
  function applyLichessThemeCss(css) {
    if (!css || !css.trim()) {
      document.getElementById(THEME_STYLE_ID)?.remove();
      return;
    }
    let el = document.getElementById(THEME_STYLE_ID);
    if (!el) {
      el = document.createElement("style");
      el.id = THEME_STYLE_ID;
      (document.head || document.documentElement).appendChild(el);
    }
    el.textContent = css;
  }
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
    if (document.querySelector('.follow-up a[href*="/analysis"], .round__underboard a[href*="/analysis"], a.fbt.analysis')) {
      return true;
    }
    return false;
  }
  var lastUrl = window.location.href;
  var autoOpenedGameId = null;
  var gameReviewPluginEnabled = true;
  function injectButtonIfReady() {
    if (!gameReviewPluginEnabled) {
      removeGameReviewButton(document, BUTTON_ID);
      return;
    }
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      removeGameReviewButton(document, BUTTON_ID);
    }
    const gameId = extractLichessGameId(window.location.href);
    if (!gameId || !isFinishedOrPastGameInDom()) {
      removeGameReviewButton(document, BUTTON_ID);
      return;
    }
    mountGameReviewButton(document, BUTTON_ID, () => {
      chrome.runtime.sendMessage({ type: "OPEN_REVIEW", gameId });
    });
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
    btn.textContent = "Outpost";
    btn.title = "Open Outpost (Plugin Manager & Settings)";
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      chrome.runtime.sendMessage({ type: "OPEN_CLIENT" });
    });
    prefsLink.insertAdjacentElement("afterend", btn);
  }
  var AVATAR_STYLE_ID = "lcc-avatar-style";
  var AVATAR_CLASS = "lcc-user-avatar";
  var BADGES_WRAP_CLASS = "lcc-badges-wrap";
  var BADGE_CLASS = "lcc-badge";
  var HIDDEN_ICON_CLASS = "lcc-avatar-replaced-icon";
  var MAX_AVATAR_CACHE = 1e3;
  var avatarCache = /* @__PURE__ */ new Map();
  var avatarPending = /* @__PURE__ */ new Set();
  var avatarInFlight = /* @__PURE__ */ new Set();
  var avatarFailedUrls = /* @__PURE__ */ new Set();
  var avatarGeneration = 0;
  var avatarBatchTimer = null;
  function setAvatarCacheEntry(username, entry) {
    if (avatarCache.has(username)) avatarCache.delete(username);
    avatarCache.set(username, entry);
    if (avatarCache.size > MAX_AVATAR_CACHE) {
      const oldest = avatarCache.keys().next().value;
      if (oldest !== void 0) avatarCache.delete(oldest);
    }
  }
  var avatarSettings = {
    enabled: true,
    showBadges: true,
    serviceUrl: DEFAULT_AVATAR_SERVICE_URL
  };
  function ensureAvatarStyle() {
    if (document.getElementById(AVATAR_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = AVATAR_STYLE_ID;
    style.textContent = `.${AVATAR_CLASS}{display:inline-block;width:1.35em;height:1.35em;border-radius:50%;object-fit:cover;vertical-align:-0.24em;margin-right:0.35em;background:#262421;border:1px solid rgba(255,255,255,0.16);flex-shrink:0;}.user-link.online > .${AVATAR_CLASS}{box-shadow:0 0 0 1.5px #629924;border-color:transparent;}h1.user-link > .${AVATAR_CLASS},#user_tag > .${AVATAR_CLASS}{width:1.45em;height:1.45em;vertical-align:-0.28em;margin-right:0.4em;}.${BADGES_WRAP_CLASS}{display:inline-flex;align-items:center;gap:3px;flex-wrap:wrap;vertical-align:middle;margin:0 0.34em 0 0.16em;line-height:1;}.${BADGE_CLASS}{display:inline-flex;align-items:center;padding:1px 5px;border-radius:3px;font-size:0.68em;font-weight:700;letter-spacing:0.04em;line-height:1.25;text-transform:uppercase;white-space:nowrap;border:1px solid transparent;font-family:"Noto Sans",system-ui,-apple-system,sans-serif;}h1.user-link .${BADGE_CLASS}{font-size:0.48em;padding:2px 6px;}.${HIDDEN_ICON_CLASS}{display:none !important;}`;
    (document.head || document.documentElement).appendChild(style);
  }
  function cleanupAvatars() {
    document.querySelectorAll(`img.${AVATAR_CLASS}`).forEach((img) => img.remove());
    document.querySelectorAll(`.${HIDDEN_ICON_CLASS}`).forEach((el) => el.classList.remove(HIDDEN_ICON_CLASS));
  }
  function cleanupBadges() {
    document.querySelectorAll(`.${BADGES_WRAP_CLASS}`).forEach((el) => el.remove());
  }
  function extractUsernameFromEl(el) {
    if (el.id === "user_tag") {
      const clone = el.cloneNode(true);
      clone.querySelectorAll(`i, .utitle, .${AVATAR_CLASS}, .${BADGES_WRAP_CLASS}`).forEach((n) => n.remove());
      return normalizeAvatarUsername(clone.textContent || "");
    }
    const href = el.getAttribute("href") || el.getAttribute("data-href") || "";
    const m = href.match(/\/@\/([a-zA-Z0-9_-]{2,30})(?:[/?#]|$)/);
    if (m) return normalizeAvatarUsername(m[1]);
    if (el.tagName === "H1" && el.classList.contains("user-link")) {
      const pm = window.location.pathname.match(/\/@\/([a-zA-Z0-9_-]{2,30})(?:[/?#]|$)/);
      if (pm) return normalizeAvatarUsername(pm[1]);
    }
    if (el.classList.contains("user-link")) {
      const clone = el.cloneNode(true);
      clone.querySelectorAll(`i, .utitle, .rating, .${AVATAR_CLASS}, .${BADGES_WRAP_CLASS}`).forEach((n) => n.remove());
      const token = (clone.textContent || "").trim().split(/\s+/)[0] || "";
      const u = normalizeAvatarUsername(token);
      if (u && u !== "anonymous" && u !== "stockfish") return u;
    }
    return null;
  }
  function applyAvatarToElement(el, username, url, showAvatars) {
    const existing = el.querySelector(`:scope > img.${AVATAR_CLASS}`);
    const icon = el.querySelector(`:scope > i.line`);
    if (!showAvatars || !url || avatarFailedUrls.has(url)) {
      existing?.remove();
      icon?.classList.remove(HIDDEN_ICON_CLASS);
      return;
    }
    if (existing) {
      if (existing.getAttribute("data-lcc-src") !== url) {
        existing.setAttribute("data-lcc-src", url);
        existing.src = url;
      }
      icon?.classList.add(HIDDEN_ICON_CLASS);
      return;
    }
    const img = document.createElement("img");
    img.className = AVATAR_CLASS;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.setAttribute("data-lcc-user", username);
    img.setAttribute("data-lcc-src", url);
    img.src = url;
    img.addEventListener("error", () => {
      avatarFailedUrls.add(url);
      const prev = avatarCache.get(username);
      if (prev && prev.url === url) {
        setAvatarCacheEntry(username, {
          url: null,
          badges: prev.badges,
          expiresAt: Date.now() + 2 * 60 * 1e3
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
  function applyBadgesToElement(el, username, badges, showBadges) {
    const existing = el.querySelector(`:scope > span.${BADGES_WRAP_CLASS}`);
    if (!showBadges || badges.length === 0) {
      existing?.remove();
      return;
    }
    const sig = badges.join(",");
    if (existing && existing.getAttribute("data-lcc-badges") === sig) return;
    existing?.remove();
    const wrap = document.createElement("span");
    wrap.className = BADGES_WRAP_CLASS;
    wrap.setAttribute("data-lcc-user", username);
    wrap.setAttribute("data-lcc-badges", sig);
    for (const id of badges) {
      const def = LCC_BADGE_CATALOG[id];
      if (!def) continue;
      const pill = document.createElement("span");
      pill.className = BADGE_CLASS;
      pill.setAttribute("data-lcc-badge", def.id);
      pill.title = def.title;
      pill.textContent = def.label;
      pill.style.background = def.bg;
      pill.style.color = def.fg;
      pill.style.borderColor = def.border;
      wrap.appendChild(pill);
    }
    if (wrap.childElementCount === 0) return;
    const utitle = el.querySelector(":scope > .utitle");
    if (utitle && utitle.parentNode === el) {
      el.insertBefore(wrap, utitle.nextSibling);
      return;
    }
    const icon = el.querySelector(":scope > i.line");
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
  function flushAvatarBatch() {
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
    const base = avatarSettings.serviceUrl.replace(/\/+$/, "");
    fetch(`${base}/v1/avatars/batch?users=${encodeURIComponent(users.join(","))}`, {
      method: "GET",
      mode: "cors",
      credentials: "omit"
    }).then((r) => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))).then((data) => {
      if (reqGen !== avatarGeneration) return;
      const avatarMap = data?.avatars ?? {};
      const badgeMap = data?.badges ?? {};
      const now = Date.now();
      for (const u of users) {
        avatarInFlight.delete(u);
        const rawUrl = typeof avatarMap[u]?.url === "string" && isSafeAvatarServiceUrl(avatarMap[u].url) ? avatarMap[u].url : null;
        const url = rawUrl && !avatarFailedUrls.has(rawUrl) ? rawUrl : null;
        const badges = sanitizeLccBadges(badgeMap[u] ?? []);
        const hasAny = Boolean(url) || badges.length > 0;
        setAvatarCacheEntry(u, { url, badges, expiresAt: now + (hasAny ? 5 * 60 * 1e3 : 2 * 60 * 1e3) });
      }
      scanLichessAvatars();
    }).catch(() => {
      if (reqGen !== avatarGeneration) return;
      const now = Date.now();
      for (const u of users) {
        avatarInFlight.delete(u);
        setAvatarCacheEntry(u, { url: null, badges: [], expiresAt: now + 30 * 1e3 });
      }
    });
  }
  function scanLichessAvatars() {
    const showAvatars = Boolean(avatarSettings.enabled);
    const showBadges = avatarSettings.showBadges !== false;
    if (!showAvatars) cleanupAvatars();
    if (!showBadges) cleanupBadges();
    if (!showAvatars && !showBadges) return;
    if (!document.body) return;
    ensureAvatarStyle();
    const nodes = document.querySelectorAll("a.user-link, span.user-link, h1.user-link, #user_tag");
    const now = Date.now();
    let needFetch = false;
    nodes.forEach((el) => {
      const u = extractUsernameFromEl(el);
      if (!u || u === "anonymous" || u === "stockfish") return;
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
  var injectTimer = null;
  function scheduleInjectCheck() {
    if (injectTimer !== null) return;
    injectTimer = window.setTimeout(() => {
      injectTimer = null;
      injectButtonIfReady();
      injectDasherClientButton();
      scanLichessAvatars();
    }, 250);
  }
  var observer = new MutationObserver(() => scheduleInjectCheck());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("popstate", () => {
    injectButtonIfReady();
    injectDasherClientButton();
    scanLichessAvatars();
  });
  injectDasherClientButton();
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    chrome.storage.local.get(["activeThemeCompiled", "lccAvatarSettings"], (res) => {
      const bundle = res.activeThemeCompiled;
      if (bundle && typeof bundle.lichessCss === "string") {
        applyLichessThemeCss(bundle.lichessCss);
      }
      const savedAv = res.lccAvatarSettings;
      if (savedAv) {
        avatarSettings = {
          enabled: typeof savedAv.enabled === "boolean" ? savedAv.enabled : true,
          showBadges: typeof savedAv.showBadges === "boolean" ? savedAv.showBadges : true,
          serviceUrl: typeof savedAv.serviceUrl === "string" ? savedAv.serviceUrl : DEFAULT_AVATAR_SERVICE_URL
        };
      }
      scanLichessAvatars();
    });
  } else {
    scanLichessAvatars();
  }
  if (typeof chrome !== "undefined" && chrome.storage?.sync) {
    chrome.storage.sync.get(["gameReviewEnabled"], (res) => {
      gameReviewPluginEnabled = res.gameReviewEnabled !== false;
      injectButtonIfReady();
    });
  } else {
    injectButtonIfReady();
  }
  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "sync" && "gameReviewEnabled" in changes) {
        gameReviewPluginEnabled = changes.gameReviewEnabled.newValue !== false;
        injectButtonIfReady();
      }
      if (areaName === "local" && "activeThemeCompiled" in changes) {
        const next = changes.activeThemeCompiled.newValue;
        applyLichessThemeCss(next?.lichessCss ?? "");
      }
      if (areaName === "local" && "lccAvatarSettings" in changes) {
        const next = changes.lccAvatarSettings.newValue;
        avatarSettings = {
          enabled: typeof next?.enabled === "boolean" ? next.enabled : true,
          showBadges: typeof next?.showBadges === "boolean" ? next.showBadges : true,
          serviceUrl: typeof next?.serviceUrl === "string" ? next.serviceUrl : DEFAULT_AVATAR_SERVICE_URL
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
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    let lastLichessBg = null;
    const reportLichessBg = () => {
      const bg = readLichessBgFromDocument();
      if (!bg || bg === lastLichessBg) return;
      lastLichessBg = bg;
      try {
        chrome.storage.local.set({ [LICHESS_BG_STORAGE_KEY]: bg });
      } catch {
      }
    };
    const startLichessBgReporter = () => {
      reportLichessBg();
      if (document.body) {
        new MutationObserver(reportLichessBg).observe(document.body, {
          attributes: true,
          attributeFilter: ["data-theme"]
        });
      }
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", startLichessBgReporter, { once: true });
    } else {
      startLichessBgReporter();
    }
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
