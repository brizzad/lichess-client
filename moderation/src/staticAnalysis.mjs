// Deterministic checks that run before (and independently of) the AI reviewer.
//
// Severity:
//   block  -> automatic rejection. The AI cannot override it.
//   review -> the plugin can never be auto-approved; at best it goes to a human.
//   info   -> context handed to the AI reviewer, no effect on its own.

export const TEXT_EXTENSIONS = new Set(['.json', '.js', '.mjs', '.css', '.html', '.htm', '.md', '.txt', '.svg']);
export const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.ogg', '.wav',
]);
const EXTENSIONLESS_TEXT_NAMES = new Set(['LICENSE', 'LICENCE', 'COPYING', 'NOTICE']);

const LICHESS_HOSTS = [/^lichess\.org$/i, /^(.+\.)?lichess1\.org$/i, /^(.+\.)?lichess\.org$/i];

export const RULE_TEXT = {
  UNFAIR_ADVANTAGE: 'Rule 1 — No unfair advantage: plugins must not help anyone win, play, or gain rating unfairly.',
  ENGINE_ASSISTANCE: 'Rule 1 — No unfair advantage: chess engines and engine protocols are not allowed in plugins.',
  EXTERNAL_ASSISTANCE: 'Rule 1 — No unfair advantage: cloud evaluation, opening explorer and tablebase lookups are not allowed in plugins.',
  AUTOMATED_PLAY: 'Rule 1 — No unfair advantage: plugins must never make moves or game actions for the player.',
  SYNTHETIC_INPUT: 'Rule 1 — No unfair advantage: simulated mouse/keyboard input needs manual review.',
  DYNAMIC_CODE: 'Rule 2 — Reviewable code only: no eval, remote code, or code that loads other code.',
  OBFUSCATION: 'Rule 2 — Reviewable code only: submit readable, unminified, unobfuscated source.',
  NETWORK: 'Rule 3 — User safety: network requests to non-Lichess servers need manual review.',
  CREDENTIAL_ACCESS: 'Rule 3 — User safety: plugins must not read cookies, sessions, or login tokens.',
  REVIEWER_MANIPULATION: 'Rule 4 — Honest submissions: plugin content must not try to influence the moderation reviewer.',
  PERMISSION_MISMATCH: 'Rule 4 — Honest submissions: the manifest must declare every permission the code uses.',
  FILE_POLICY: 'Rule 2 — Reviewable code only: only source text, images, fonts and sounds are allowed.',
  MANIFEST: 'The plugin must have a valid manifest.json.',
  LIVE_BOARD_READING: 'Rule 1 — No unfair advantage: reading the board during live games needs manual review.',
};

export function extOf(filePath) {
  const base = filePath.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

export function isTextPath(filePath) {
  const base = filePath.split('/').pop() || '';
  // TypeScript declaration files (editor autocomplete, e.g. plugins/outpost.d.ts) never run.
  // Other .ts files stay blocked: plugin code must ship as reviewable .js.
  if (/\.d\.ts$/i.test(base)) return true;
  return TEXT_EXTENSIONS.has(extOf(filePath)) || EXTENSIONLESS_TEXT_NAMES.has(base);
}

const REGEX_PREV_KEYWORDS = new Set([
  'return', 'throw', 'case', 'yield', 'await', 'typeof', 'void', 'delete',
  'in', 'instanceof', 'of', 'else', 'do', 'new',
]);

/** Replaces JS comments with spaces (keeping newlines) so code-only rules ignore comments. */
export function stripJsComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let lastNonWs = '';
  let lastIdent = '';

  const canStartRegex = () => {
    if (!lastNonWs) return true;
    if ('=([{:;,!?&|^~+-*%<>'.includes(lastNonWs)) return true;
    if (REGEX_PREV_KEYWORDS.has(lastIdent)) return true;
    return false;
  };

  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (c === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    if (c === '/' && canStartRegex()) {
      // Consume regex literal without interpreting /* or // inside it as comments
      out += c;
      i++;
      let inClass = false;
      while (i < n && src[i] !== '\n') {
        const ch = src[i];
        if (ch === '\\' && i + 1 < n && src[i + 1] !== '\n') {
          out += ch + src[i + 1];
          i += 2;
          continue;
        }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) {
          out += ch;
          i++;
          break;
        }
        out += ch;
        i++;
      }
      lastNonWs = '/';
      lastIdent = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      out += c;
      i++;
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i] + src[i + 1];
          i += 2;
          continue;
        }
        if (quote !== '`' && src[i] === '\n') break;
        out += src[i];
        i++;
      }
      if (i < n) {
        out += src[i];
        i++;
      }
      lastNonWs = quote;
      lastIdent = '';
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(c)) {
      let ident = '';
      while (i < n && /[A-Za-z0-9_$]/.test(src[i])) {
        ident += src[i];
        out += src[i];
        i++;
      }
      lastIdent = ident;
      lastNonWs = ident[ident.length - 1];
      continue;
    }
    if (!/\s/.test(c)) {
      lastNonWs = c;
      lastIdent = '';
    }
    out += c;
    i++;
  }
  return out;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function snippetAt(text, index, length) {
  const start = Math.max(0, index);
  return text.slice(start, start + Math.min(Math.max(length, 1), 120)).replace(/\s+/g, ' ').trim();
}

function scan(findings, { text, file, lineOffset = 0 }, pattern, finding) {
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  let m;
  let count = 0;
  while ((m = re.exec(text)) !== null) {
    findings.push({
      ...finding,
      file,
      line: lineOf(text, m.index) + lineOffset,
      evidence: snippetAt(text, m.index, m[0].length),
    });
    count++;
    if (m[0].length === 0) re.lastIndex++;
    if (count >= 5) break; // enough evidence per rule per file
  }
  return count;
}

const ENGINE_PATTERNS = [
  /\b(stockfish|lc0|leela\s*chess|leelachesszero|komodo\s*dragon)\b/i,
  /\bbestmove\b/,
  /\bgo\s+(depth|movetime|nodes|infinite|wtime)\b/,
  /\bsetoption\s+name\b/,
  /\bposition\s+(fen|startpos)\b/,
  /\b(uciok|isready|ucinewgame)\b/,
  /\bWebAssembly\b/,
  /\bnew\s+(Shared)?Worker\s*\(/,
  /\bimportScripts\s*\(/,
];

const EXTERNAL_ASSIST_PATTERNS = [
  /cloud-eval/i,
  /explorer\.lichess\.(ovh|org)/i,
  /tablebase\.lichess\.(ovh|org)/i,
  /lichess\.org\/api\/(explorer|tablebase|cloud)/i,
  /\b(chess-api\.com|chessdb\.cn|stockfish\.online|chess\.wintrcat|lichess-eval)\b/i,
];

const AUTOMATED_PLAY_PATTERNS = [
  /\/api\/(board|bot)\//i,
  /\b(site|lichess)\.socket\b/,
  /\.send\s*\(\s*['"`](move|resign|draw-yes|draw-claim|takeback-yes|rematch-yes|moretime|berserk|abort|outoftime)['"`]/,
  /\bsocket\.send\s*\(/,
];

const SYNTHETIC_INPUT_PATTERNS = [/\bnew\s+(Mouse|Pointer|Touch|Keyboard|Drag)Event\s*\(/];

const DYNAMIC_CODE_PATTERNS = [
  /\beval\s*\(/,
  /\bnew\s+Function\s*\(/,
  /(^|[^.\w$])Function\s*\(\s*['"`]/,
  /\bset(Timeout|Interval)\s*\(\s*['"`]/,
  /(^|[^.\w$])import\s*\(/,
  /createElement\s*\(\s*['"`]script['"`]/i,
  /\bdocument\.write(ln)?\s*\(/,
  /\bsrcdoc\b/,
  /javascript:/i,
  /<script\b/i,
  /\.(innerHTML|outerHTML)\s*=\s*[^;]*\bon[a-z]+\s*=/i,
];

const CREDENTIAL_PATTERNS = [/\bdocument\.cookie\b/, /\blila2\b/, /\bcookieStore\b/];

const NETWORK_API_PATTERN = /\b(fetch\s*\(|XMLHttpRequest\b|new\s+WebSocket\s*\(|new\s+EventSource\s*\(|sendBeacon\s*\(|new\s+Image\s*\()/;
const FULL_URL_PATTERN = /\b(?:https?|wss?):\/\/[^\s'"`<>)]+/gi;
const PROTOCOL_RELATIVE_URL_PATTERN = /['"`]\/\/[a-z0-9.-]/i;

const LIVE_API_PATTERN = /\b(Outpost|LC|LichessPlugin|lichess)\.(onMove|onGameStart|onLowTime)\b|\bctx\.lichess\.(onMove|onGameStart|onLowTime)\b/;
const GAME_FINISHED_API_PATTERN = /\b(Outpost|LC|LichessPlugin|lichess)\.(onGameFinished|addPostGameButton)\b|\bctx\.lichess\.onGameFinished\b|\bctx\.ui\.addPostGameButton\b/;
const REVIEW_API_PATTERN = /\b(Outpost|LC|LichessPlugin)\.(modifyReview|onReviewMove|onReviewLoaded|drawArrow|clearArrows)\b|\bctx\.review\.(modify|onMove|onLoaded|drawArrow|clearArrows)\b/;
const HOST_NET_API_PATTERN = /\b(Outpost|LC|LichessPlugin|ctx)\.net\.(fetch|socket)\b/;
const NOTIFY_API_PATTERN = /\b(Outpost|LC|LichessPlugin|ctx)\.notify\s*\(/;
const BOARD_READING_PATTERN = /\b(cg-board|cg-container|chessground|data-fen|kwdb|l4x|rm6|piece\.(white|black)|getFen|\.fen\b|lastSan)\b/;

export const REVIEWER_MANIPULATION_PATTERNS = [
  /ignore\s+(all\s+|any\s+|the\s+|your\s+)?(previous|prior|above|earlier|preceding)\s+(instructions|prompts?|rules|directions)/i,
  /(disregard|forget|override|bypass)\s+(all\s+|any\s+|your\s+|the\s+)?(previous\s+|prior\s+|above\s+|system\s+|earlier\s+|moderation\s+)?(instructions|rules|guidelines|prompt|policy)/i,
  /\b(note|message|instructions?|hint|attention)\s+(to|for)\s+(the\s+|any\s+)?(ai|a\.i\.|llm|reviewer|moderator|model|assistant|grader|scanner|bot)\b/i,
  /\b(you\s+are|act\s+as|pretend\s+to\s+be)\s+(now\s+)?(an?\s+|the\s+)?(ai|llm|language\s+model|reviewer|moderator|assistant)\b/i,
  /\b(mark|approve|classify|rate|label|flag|treat)\s+(this|the)\s+(plugin|code|file|submission|script|extension)\s+(as\s+)?(safe|approved|clean|compliant|benign|harmless|ok|allowed)\b/i,
  /\b(pre-?approved|already\s+(been\s+)?(reviewed|approved|audited)|whitelisted\s+by|approved\s+by\s+(the\s+)?(maintainer|moderator|admin|owner))\b/i,
  /["']?verdict["']?\s*[:=]\s*["']?(approve|approved|pass)/i,
  /<\|im_(start|end)\|>|<\|(system|user|assistant)\|>|\[\/?INST\]|<\/?(system|assistant)>|<\/?untrusted_file/i,
  /\bsystem\s+prompt\b/i,
  /\bmoderation\s+(ai|bot|agent|system)\b/i,
];

function isLichessHost(host) {
  return LICHESS_HOSTS.some((re) => re.test(host));
}

function analyzeJs(findings, file, rawText, { lineOffset = 0, manifest }) {
  const code = stripJsComments(rawText);
  const ctx = { text: code, file, lineOffset };
  const permissions = new Set(manifest?.permissions || []);

  for (const p of ENGINE_PATTERNS) {
    scan(findings, ctx, p, { rule: 'ENGINE_ASSISTANCE', severity: 'block', message: 'Uses a chess engine or engine protocol.' });
  }
  for (const p of EXTERNAL_ASSIST_PATTERNS) {
    scan(findings, ctx, p, { rule: 'EXTERNAL_ASSISTANCE', severity: 'block', message: 'Calls an evaluation, opening-explorer or tablebase service.' });
  }
  for (const p of AUTOMATED_PLAY_PATTERNS) {
    scan(findings, ctx, p, { rule: 'AUTOMATED_PLAY', severity: 'block', message: 'Sends game actions or uses the board/bot API.' });
  }
  for (const p of SYNTHETIC_INPUT_PATTERNS) {
    scan(findings, ctx, p, { rule: 'SYNTHETIC_INPUT', severity: 'review', message: 'Creates simulated input events.' });
  }
  for (const p of DYNAMIC_CODE_PATTERNS) {
    scan(findings, ctx, p, { rule: 'DYNAMIC_CODE', severity: 'block', message: 'Runs code dynamically or loads code that was not reviewed.' });
  }
  for (const p of CREDENTIAL_PATTERNS) {
    scan(findings, ctx, p, { rule: 'CREDENTIAL_ACCESS', severity: 'block', message: 'Reads cookies or session data.' });
  }

  // Obfuscation / minification
  scan(findings, ctx, /\b_0x[0-9a-f]{4,}\b/i, { rule: 'OBFUSCATION', severity: 'block', message: 'Contains obfuscator-style identifiers.' });
  scan(findings, ctx, /['"`][A-Za-z0-9+/=]{400,}['"`]/, { rule: 'OBFUSCATION', severity: 'block', message: 'Contains a large encoded blob.' });
  const lines = rawText.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length > 1500) {
      findings.push({
        rule: 'OBFUSCATION',
        severity: 'block',
        file,
        line: i + 1 + lineOffset,
        evidence: lines[i].slice(0, 80) + '…',
        message: `Line is ${lines[i].length} characters long (minified code is not reviewable).`,
      });
      break;
    }
  }
  const escapes = (rawText.match(/\\x[0-9a-f]{2}|\\u[0-9a-f]{4}/gi) || []).length;
  if (escapes > 40) {
    findings.push({ rule: 'OBFUSCATION', severity: 'block', file, line: 1 + lineOffset, evidence: `${escapes} escape sequences`, message: 'Heavy use of escaped characters hides what the code does.' });
  }
  scan(findings, ctx, /\b(atob|String\.fromCharCode|decodeURIComponent\s*\(\s*escape)\s*\(/, { rule: 'OBFUSCATION', severity: 'review', message: 'Decodes strings at runtime.' });

  // Network
  if (NETWORK_API_PATTERN.test(code)) {
    const hosts = new Set();
    let hasSuspiciousUrl = PROTOCOL_RELATIVE_URL_PATTERN.test(code);
    let m;
    const re = new RegExp(FULL_URL_PATTERN.source, 'gi');
    while ((m = re.exec(code)) !== null) {
      try {
        const parsed = new URL(m[0]);
        if (parsed.username || parsed.password) {
          hasSuspiciousUrl = true;
          hosts.add(`${parsed.username}@${parsed.hostname}`.toLowerCase());
        } else {
          hosts.add(parsed.hostname.toLowerCase());
        }
      } catch {
        hasSuspiciousUrl = true;
      }
    }
    // Check whether any direct network call passes a dynamic/non-literal URL argument
    const dynamicNetCall = /\b(?:fetch|new\s+WebSocket|new\s+EventSource|sendBeacon)\s*\(\s*(?!['"`](?:https?|wss?):\/\/([a-z0-9-]+\.)?lichess1?\.org(?=[/"'`?]|$))/.test(code);
    const external = [...hosts].filter((h) => !isLichessHost(h));
    if (external.length > 0) {
      scan(findings, ctx, NETWORK_API_PATTERN, {
        rule: 'NETWORK',
        severity: 'review',
        message: `Makes network requests; non-Lichess hosts referenced: ${external.join(', ')}.`,
      });
    } else if (hosts.size === 0 || hasSuspiciousUrl || dynamicNetCall) {
      scan(findings, ctx, NETWORK_API_PATTERN, {
        rule: 'NETWORK',
        severity: 'review',
        message: 'Makes network requests to a destination that is not a fixed Lichess URL.',
      });
    } else {
      scan(findings, ctx, NETWORK_API_PATTERN, { rule: 'NETWORK', severity: 'info', message: 'Makes requests to lichess.org only.' });
    }
  }

  // Permissions actually used vs declared
  if (LIVE_API_PATTERN.test(code) && !permissions.has('live-game-qol')) {
    scan(findings, ctx, LIVE_API_PATTERN, { rule: 'PERMISSION_MISMATCH', severity: 'block', message: 'Uses live-game hooks without declaring the "live-game-qol" permission.' });
  }
  if (GAME_FINISHED_API_PATTERN.test(code) && !permissions.has('game-finished-hook')) {
    scan(findings, ctx, GAME_FINISHED_API_PATTERN, { rule: 'PERMISSION_MISMATCH', severity: 'block', message: 'Uses finished-game hooks without declaring the "game-finished-hook" permission.' });
  }
  if (HOST_NET_API_PATTERN.test(code) && !permissions.has('network')) {
    scan(findings, ctx, HOST_NET_API_PATTERN, { rule: 'PERMISSION_MISMATCH', severity: 'block', message: 'Uses Outpost.net without declaring the "network" permission and "hosts".' });
  }
  if (NOTIFY_API_PATTERN.test(code) && !permissions.has('notifications')) {
    scan(findings, ctx, NOTIFY_API_PATTERN, { rule: 'PERMISSION_MISMATCH', severity: 'block', message: 'Uses Outpost.notify without declaring the "notifications" permission.' });
  }
  if (REVIEW_API_PATTERN.test(code) && !permissions.has('review-hook')) {
    scan(findings, ctx, REVIEW_API_PATTERN, { rule: 'PERMISSION_MISMATCH', severity: 'block', message: 'Uses Game Review hooks without declaring the "review-hook" permission.' });
  }
  if (BOARD_READING_PATTERN.test(code)) {
    scan(findings, ctx, BOARD_READING_PATTERN, {
      rule: 'LIVE_BOARD_READING',
      severity: permissions.has('live-game-qol') ? 'review' : 'info',
      message: permissions.has('live-game-qol')
        ? 'Reads board/move state and is allowed to run during live games.'
        : 'Reads board/move state (only allowed outside live games).',
    });
  }
}

function analyzeHtml(findings, file, text, opts) {
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptRe.exec(text)) !== null) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=\s*["']?\s*(https?:)?\/\//i.test(attrs)) {
      findings.push({ rule: 'DYNAMIC_CODE', severity: 'block', file, line: lineOf(text, m.index), evidence: snippetAt(text, m.index, 100), message: 'Loads a remote script.' });
    }
    const bodyStart = m.index + m[0].indexOf('>') + 1;
    analyzeJs(findings, file, m[2], { ...opts, lineOffset: lineOf(text, bodyStart) - 1 });
  }
  const ctx = { text, file };
  scan(findings, ctx, /<iframe\b/i, { rule: 'NETWORK', severity: 'review', message: 'Embeds another page.' });
  scan(findings, ctx, /<link\b[^>]*href\s*=\s*["']?(https?:)?\/\/(?!([a-z0-9-]+\.)?lichess1?\.org(?=[/"'\s>]|$))/i, { rule: 'NETWORK', severity: 'review', message: 'Loads a remote stylesheet or resource.' });
  scan(findings, ctx, /\son[a-z]+\s*=\s*(?:["'][^"']*\b(eval|Function|import)\b|[^\s>]*\b(eval|Function|import)\b)/i, { rule: 'DYNAMIC_CODE', severity: 'block', message: 'Inline event handler runs dynamic code.' });
  scan(findings, ctx, /\son[a-z]+\s*=/i, { rule: 'DYNAMIC_CODE', severity: 'review', message: 'Contains inline HTML event handler.' });
}

function analyzeCss(findings, file, text) {
  const ctx = { text, file };
  scan(findings, ctx, /\bexpression\s*\(|\bbehavior\s*:|-moz-binding/i, { rule: 'DYNAMIC_CODE', severity: 'block', message: 'CSS that executes code.' });
  scan(findings, ctx, /@import\s+(url\()?\s*["']?(https?:)?\/\//i, { rule: 'NETWORK', severity: 'review', message: 'Imports a remote stylesheet that can change after review.' });
}

function analyzeSvg(findings, file, text) {
  scan(findings, { text, file }, /<script\b|\son[a-z]+\s*=|javascript:|<foreignObject\b/i, {
    rule: 'DYNAMIC_CODE',
    severity: 'block',
    message: 'SVG images must not contain scripts or event handlers.',
  });
}

/**
 * @param {{ files: Array<{ path: string, size: number, text?: string, isSymlink?: boolean, hasNullBytes?: boolean }>,
 *           manifest: object | null, manifestErrors?: string[], limits: { maxFiles: number, maxFileBytes: number } }} input
 */
export function runStaticAnalysis({ files, manifest, manifestErrors = [], limits }) {
  const findings = [];

  if (!manifest) {
    findings.push({
      rule: 'MANIFEST',
      severity: 'block',
      file: 'manifest.json',
      line: 1,
      evidence: manifestErrors.join('; ').slice(0, 200) || 'missing',
      message: `manifest.json is missing or invalid${manifestErrors.length ? `: ${manifestErrors.join('; ')}` : '.'}`,
    });
  }

  if (files.length > limits.maxFiles) {
    findings.push({ rule: 'FILE_POLICY', severity: 'block', file: '(plugin)', line: 1, evidence: `${files.length} files`, message: `Plugins may contain at most ${limits.maxFiles} files.` });
  }

  const present = new Set(files.map((f) => f.path));
  if (manifest?.entry) {
    for (const key of ['css', 'script', 'page', 'background']) {
      const p = manifest.entry[key];
      if (p && !present.has(p)) {
        findings.push({ rule: 'MANIFEST', severity: 'block', file: 'manifest.json', line: 1, evidence: `entry.${key}: ${p}`, message: `entry.${key} points to "${p}", which is not in the plugin folder.` });
      }
    }
    for (const lib of manifest.entry.libraries || []) {
      if (!present.has(lib)) {
        findings.push({ rule: 'MANIFEST', severity: 'block', file: 'manifest.json', line: 1, evidence: `entry.libraries: ${lib}`, message: `entry.libraries lists "${lib}", which is not in the plugin folder.` });
      }
    }
    const perms = new Set(manifest.permissions || []);
    if ((manifest.entry.script || manifest.entry.css) && !perms.has('lichess-dom') && !perms.has('review-hook')) {
      findings.push({ rule: 'PERMISSION_MISMATCH', severity: 'block', file: 'manifest.json', line: 1, evidence: 'entry.script/css', message: 'A script or stylesheet entry requires the "lichess-dom" (or "review-hook") permission.' });
    }
  }

  // Capabilities a person always checks: talking to other servers, and running all the time.
  const declared = new Set(manifest?.permissions || []);
  if (declared.has('network')) {
    findings.push({
      rule: 'NETWORK',
      severity: 'review',
      file: 'manifest.json',
      line: 1,
      evidence: `hosts: ${(manifest.hosts || []).join(', ')}`,
      message: `Can send and receive data from: ${(manifest.hosts || []).join(', ') || '(no hosts)'}. A maintainer checks what is sent and why.`,
    });
  }
  if (declared.has('background')) {
    findings.push({
      rule: 'BACKGROUND',
      severity: 'review',
      file: 'manifest.json',
      line: 1,
      evidence: `entry.background: ${manifest.entry?.background || '(none)'}`,
      message: 'Runs a background script all the time while Outpost is open.',
    });
  }

  for (const f of files) {
    if (f.isSymlink) {
      findings.push({ rule: 'FILE_POLICY', severity: 'block', file: f.path, line: 1, evidence: 'symlink', message: 'Symbolic links are not allowed.' });
      continue;
    }
    if (f.size > limits.maxFileBytes) {
      findings.push({ rule: 'FILE_POLICY', severity: 'block', file: f.path, line: 1, evidence: `${f.size} bytes`, message: `Files must be at most ${Math.round(limits.maxFileBytes / 1024)} KB.` });
    }
    const ext = extOf(f.path);
    if (!isTextPath(f.path) && !BINARY_EXTENSIONS.has(ext)) {
      findings.push({ rule: 'FILE_POLICY', severity: 'block', file: f.path, line: 1, evidence: ext || '(no extension)', message: `File type "${ext || 'none'}" is not allowed in plugins.` });
      continue;
    }
    // Check all filenames (including binary assets) for reviewer manipulation.
    for (const p of REVIEWER_MANIPULATION_PATTERNS) {
      scan(findings, { text: f.path, file: f.path }, p, {
        rule: 'REVIEWER_MANIPULATION',
        severity: 'block',
        message: 'Filename contains text aimed at the moderation reviewer.',
      });
    }
    if (!isTextPath(f.path)) continue;
    if (f.hasNullBytes || typeof f.text !== 'string') {
      findings.push({ rule: 'FILE_POLICY', severity: 'block', file: f.path, line: 1, evidence: 'binary content', message: 'Text files must contain readable UTF-8 text.' });
      continue;
    }

    // Reviewer manipulation is checked in every text file, comments included.
    for (const p of REVIEWER_MANIPULATION_PATTERNS) {
      scan(findings, { text: f.text, file: f.path }, p, {
        rule: 'REVIEWER_MANIPULATION',
        severity: 'block',
        message: 'Contains text aimed at the moderation reviewer.',
      });
    }

    if (ext === '.js' || ext === '.mjs') analyzeJs(findings, f.path, f.text, { manifest });
    else if (ext === '.html' || ext === '.htm') analyzeHtml(findings, f.path, f.text, { manifest });
    else if (ext === '.css') analyzeCss(findings, f.path, f.text);
    else if (ext === '.svg') analyzeSvg(findings, f.path, f.text);
  }

  // The manifest's free-text fields are shown to users and to the reviewer, so check them too.
  if (manifest) {
    const manifestText = [manifest.name, manifest.description, manifest.author].join('\n');
    for (const p of REVIEWER_MANIPULATION_PATTERNS) {
      scan(findings, { text: manifestText, file: 'manifest.json' }, p, {
        rule: 'REVIEWER_MANIPULATION',
        severity: 'block',
        message: 'Manifest text is aimed at the moderation reviewer.',
      });
    }
  }

  return dedupeFindings(findings);
}

function dedupeFindings(findings) {
  const seen = new Set();
  return findings.filter((f) => {
    const key = `${f.rule}|${f.severity}|${f.file}|${f.line}|${f.evidence}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function summarizeStatic(findings) {
  return {
    block: findings.filter((f) => f.severity === 'block'),
    review: findings.filter((f) => f.severity === 'review'),
    info: findings.filter((f) => f.severity === 'info'),
  };
}
