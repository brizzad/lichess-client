/**
 * Custom Theme Engine for Lichess Client
 *
 * Allows theming both lichess.org and all custom Lichess Client GUIs,
 * replacing chess pieces with custom images scoped to both sides, self only,
 * or opponent only, and protecting custom client features from breakage.
 */

export type PieceScope = 'both' | 'self' | 'opponent' | 'none';

export type PieceKey =
  | 'wK'
  | 'wQ'
  | 'wR'
  | 'wB'
  | 'wN'
  | 'wP'
  | 'bK'
  | 'bQ'
  | 'bR'
  | 'bB'
  | 'bN'
  | 'bP';

export const ALL_PIECE_KEYS: PieceKey[] = [
  'wK',
  'wQ',
  'wR',
  'wB',
  'wN',
  'wP',
  'bK',
  'bQ',
  'bR',
  'bB',
  'bN',
  'bP',
];

export const PIECE_KEY_META: Record<PieceKey, { color: 'white' | 'black'; role: string; label: string }> = {
  wK: { color: 'white', role: 'king', label: 'White King' },
  wQ: { color: 'white', role: 'queen', label: 'White Queen' },
  wR: { color: 'white', role: 'rook', label: 'White Rook' },
  wB: { color: 'white', role: 'bishop', label: 'White Bishop' },
  wN: { color: 'white', role: 'knight', label: 'White Knight' },
  wP: { color: 'white', role: 'pawn', label: 'White Pawn' },
  bK: { color: 'black', role: 'king', label: 'Black King' },
  bQ: { color: 'black', role: 'queen', label: 'Black Queen' },
  bR: { color: 'black', role: 'rook', label: 'Black Rook' },
  bB: { color: 'black', role: 'bishop', label: 'Black Bishop' },
  bN: { color: 'black', role: 'knight', label: 'Black Knight' },
  bP: { color: 'black', role: 'pawn', label: 'Black Pawn' },
};

export interface ThemePalette {
  bgPage: string;
  bodyGradient: string;
  bgSurface: string;
  bgSurfaceAlt: string;
  bgInput: string;
  border: string;
  borderSubtle: string;
  text: string;
  textBright: string;
  textMuted: string;
  primary: string;
  secondary: string;
  accent: string;
  danger: string;
  warn: string;
}

export interface ThemeBoardStyle {
  lightSquare?: string;
  darkSquare?: string;
  boardImageUrl?: string;
  lastMove?: string;
  selected?: string;
  check?: string;
  coordsLight?: string;
  coordsDark?: string;
}

export interface ThemePiecesConfig {
  scope: PieceScope;
  images: Partial<Record<PieceKey, string>>;
}

export interface LichessTheme {
  format?: 'lctheme';
  id: string;
  name: string;
  author: string;
  version: string;
  description: string;
  mode?: 'dark' | 'light';
  builtin?: boolean;
  tags?: string[];
  palette: Partial<ThemePalette>;
  borderRadiusPx?: number;
  fontFamily?: string;
  backgroundImageUrl?: string;
  backgroundOpacity?: number;
  board?: ThemeBoardStyle;
  pieces?: ThemePiecesConfig;
  customCss?: string;
}

export interface ThemeValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  theme?: LichessTheme;
}

export interface CompiledThemeBundle {
  themeId: string;
  mode: 'dark' | 'light';
  lichessCss: string;
  clientGuiCss: string;
  warnings: string[];
}

export const DEFAULT_THEME_ID = 'lichess-default';

const SAFE_COLOR_RE =
  /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.\s,%\/]+\)|hsla?\(\s*[\d.\s,%deg\/]+\)|transparent)$/i;

const PROTECTED_SELECTOR_PATTERNS: RegExp[] = [
  /#lichessclient-dasher-btn/i,
  /#lichessreview-(open|desktop|apk|android)-btn/i,
  /\.pl-subnav\b/i,
  /\.pl-header\b/i,
  /\.li-header\b/i,
];

export function isSafeThemeColor(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 64) return false;
  return SAFE_COLOR_RE.test(trimmed);
}

function safeCssCommentText(raw: string): string {
  return String(raw).replace(/\/\*|\*\//g, '').replace(/[\r\n]+/g, ' ').trim();
}

export function isSafeThemeImageUrl(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 350_000) return false;
  const dataMatch = trimmed.match(/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)(?:;charset=[^;,]+)?(;base64)?,(.*)$/i);
  if (dataMatch) {
    const subtype = dataMatch[1].toLowerCase();
    const isBase64 = Boolean(dataMatch[2]);
    const payload = dataMatch[3];
    if (subtype === 'svg+xml') {
      let decoded: string;
      if (isBase64) {
        try {
          decoded =
            typeof Buffer !== 'undefined'
              ? Buffer.from(payload, 'base64').toString('utf8')
              : atob(payload);
        } catch {
          return false;
        }
      } else {
        try {
          decoded = decodeURIComponent(payload);
        } catch {
          decoded = payload;
        }
      }
      if (/<script\b|javascript:|on\w+\s*=/i.test(decoded)) return false;
    }
    return true;
  }
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeFontFamily(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 140) return false;
  return /^[a-zA-Z0-9\s,'"-]+$/.test(trimmed);
}

/**
 * Sanitizes user-authored theme CSS so a theme cannot exfiltrate data,
 * execute script, load insecure remote stylesheets, or hide protected
 * Lichess Client UI controls.
 */
export function sanitizeThemeCss(rawCss: string): { css: string; warnings: string[] } {
  const warnings: string[] = [];
  if (!rawCss || typeof rawCss !== 'string') {
    return { css: '', warnings };
  }
  let css = rawCss.slice(0, 60_000);
  if (rawCss.length > 60_000) {
    warnings.push('Custom CSS exceeded 60KB limit and was truncated.');
  }

  // Strip dangerous at-rules first
  if (/@import\b/i.test(css)) {
    css = css.replace(/@import[^;]*;?/gi, '/* blocked external rule */');
    warnings.push('@import rules were removed for security.');
  }

  // Filter url(...) references to https:// or safe data:image/* BEFORE stripping script keywords
  css = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_match, _q, target: string) => {
    const clean: string = target.trim();
    if (isSafeThemeImageUrl(clean)) {
      return `url("${clean.replace(/"/g, '%22')}")`;
    }
    warnings.push(`Blocked unsafe CSS url(${target.trim().slice(0, 40)}). Only https:// and data:image/* are allowed.`);
    return 'none';
  });

  // Strip legacy CSS script vectors
  if (/expression\s*\(|javascript\s*:|-moz-binding|behavior\s*:/i.test(css)) {
    css = css.replace(/expression\s*\([^)]*\)/gi, 'none');
    css = css.replace(/javascript\s*:/gi, '');
    css = css.replace(/-moz-binding\s*:[^;]+;?/gi, '');
    css = css.replace(/behavior\s*:[^;]+;?/gi, '');
    warnings.push('Unsafe CSS script directives were stripped.');
  }

  // Neutralize rules that attempt to hide or disable protected Lichess Client controls
  css = css.replace(/([^{}]+)\{([^{}]*)\}/g, (block, selector: string, body: string) => {
    const touchesProtected = PROTECTED_SELECTOR_PATTERNS.some((re) => re.test(selector));
    if (!touchesProtected) return block;
    if (
      /display\s*:\s*none|visibility\s*:\s*hidden|pointer-events\s*:\s*none|opacity\s*:\s*0(?:\s|;|!|$)/i.test(
        body
      )
    ) {
      warnings.push(
        `Protected Lichess Client selector (${selector.trim()}) cannot be hidden or disabled by a theme.`
      );
      const safeBody = body
        .replace(/display\s*:\s*none[^;]*;?/gi, '')
        .replace(/visibility\s*:\s*hidden[^;]*;?/gi, '')
        .replace(/pointer-events\s*:\s*none[^;]*;?/gi, '')
        .replace(/opacity\s*:\s*0(?:\.0+)?[^;]*;?/gi, '');
      return `${selector}{${safeBody}}`;
    }
    return block;
  });

  return { css, warnings };
}

export function validateLichessTheme(
  raw: unknown,
  options?: { allowPartialPalette?: boolean }
): ThemeValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['Theme must be a JSON object.'], warnings };
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : '';
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const author = typeof obj.author === 'string' ? obj.author.trim() : 'Community';
  const version = typeof obj.version === 'string' ? obj.version.trim() : '1.0.0';
  const description = typeof obj.description === 'string' ? obj.description.trim() : '';
  const mode: 'dark' | 'light' | undefined =
    obj.mode === 'light' ? 'light' : obj.mode === 'dark' ? 'dark' : undefined;

  if (!id || !/^[a-z0-9][a-z0-9-]{1,48}$/.test(id)) {
    errors.push('Theme id must be 2–49 lowercase alphanumeric/hyphen characters.');
  }
  if (!name || name.length < 2 || name.length > 60) {
    errors.push('Theme name must be 2–60 characters.');
  }

  const palRaw = (obj.palette ?? {}) as Record<string, unknown>;
  const fallbackPal = (mode === 'light' ? AMETHYST_MIST_THEME.palette : LICHESS_DEFAULT_THEME.palette) as ThemePalette;
  const allowPartial = Boolean(options?.allowPartialPalette);
  const palette: Partial<ThemePalette> = allowPartial ? {} : { ...fallbackPal };
  for (const key of Object.keys(fallbackPal) as Array<keyof ThemePalette>) {
    if (palRaw[key] !== undefined && palRaw[key] !== '') {
      if (isSafeThemeColor(palRaw[key])) {
        palette[key] = palRaw[key].trim();
      } else {
        warnings.push(`Invalid color for palette.${key}; ignored.`);
      }
    }
  }

  let borderRadiusPx: number | undefined;
  if (typeof obj.borderRadiusPx === 'number' && Number.isFinite(obj.borderRadiusPx)) {
    borderRadiusPx = Math.max(0, Math.min(12, Math.round(obj.borderRadiusPx)));
  }

  let fontFamily: string | undefined;
  if (typeof obj.fontFamily === 'string' && obj.fontFamily.trim()) {
    if (isSafeFontFamily(obj.fontFamily)) {
      fontFamily = obj.fontFamily.trim();
    } else {
      warnings.push('Ignored unsafe fontFamily value.');
    }
  }

  let backgroundImageUrl: string | undefined;
  if (typeof obj.backgroundImageUrl === 'string' && obj.backgroundImageUrl.trim()) {
    if (isSafeThemeImageUrl(obj.backgroundImageUrl)) {
      backgroundImageUrl = obj.backgroundImageUrl.trim();
    } else {
      warnings.push('Ignored unsafe backgroundImageUrl.');
    }
  }

  let backgroundOpacity: number | undefined;
  if (typeof obj.backgroundOpacity === 'number' && Number.isFinite(obj.backgroundOpacity)) {
    backgroundOpacity = Math.max(0.05, Math.min(1, obj.backgroundOpacity));
  }

  let board: ThemeBoardStyle | undefined;
  if (obj.board && typeof obj.board === 'object') {
    const b = obj.board as Record<string, unknown>;
    const cleanBoard: ThemeBoardStyle = {};
    for (const k of ['lightSquare', 'darkSquare', 'lastMove', 'selected', 'check', 'coordsLight', 'coordsDark'] as const) {
      if (isSafeThemeColor(b[k])) cleanBoard[k] = b[k].trim();
    }
    if (isSafeThemeImageUrl(b.boardImageUrl)) {
      cleanBoard.boardImageUrl = b.boardImageUrl.trim();
    }
    if (Object.keys(cleanBoard).length > 0) board = cleanBoard;
  }

  let pieces: ThemePiecesConfig | undefined;
  if (obj.pieces && typeof obj.pieces === 'object') {
    const p = obj.pieces as Record<string, unknown>;
    const scope: PieceScope =
      p.scope === 'self' || p.scope === 'opponent' || p.scope === 'none' ? p.scope : 'both';
    const images: Partial<Record<PieceKey, string>> = {};
    if (p.images && typeof p.images === 'object') {
      const imgs = p.images as Record<string, unknown>;
      for (const pk of ALL_PIECE_KEYS) {
        if (imgs[pk] !== undefined && imgs[pk] !== '') {
          if (isSafeThemeImageUrl(imgs[pk])) {
            images[pk] = imgs[pk].trim();
          } else {
            warnings.push(`Ignored unsafe image URL for piece ${pk}.`);
          }
        }
      }
    }
    pieces = { scope, images };
  }

  let customCss: string | undefined;
  if (typeof obj.customCss === 'string' && obj.customCss.trim()) {
    const sanitized = sanitizeThemeCss(obj.customCss);
    customCss = sanitized.css;
    warnings.push(...sanitized.warnings);
  }

  const tags = Array.isArray(obj.tags)
    ? obj.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 6)
    : undefined;

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  return {
    valid: true,
    errors: [],
    warnings,
    theme: {
      format: 'lctheme',
      id,
      name,
      author: author || 'Community',
      version: version || '1.0.0',
      description,
      mode,
      builtin: Boolean(obj.builtin),
      tags,
      palette,
      borderRadiusPx,
      fontFamily,
      backgroundImageUrl,
      backgroundOpacity,
      board,
      pieces,
      customCss,
    },
  };
}

/**
 * Generates Chessground piece replacement CSS that works identically on
 * lichess.org (live games, analysis, puzzles) AND Lichess Client's Game Review
 * / Play vs. Coach boards. Supports scoping to both sides, self (bottom), or
 * opponent (top).
 */
export function buildPieceOverrideCss(
  pieces: ThemePiecesConfig | undefined,
  scopeOverride?: PieceScope
): string {
  if (!pieces) return '';
  const scope = scopeOverride ?? pieces.scope ?? 'both';
  if (scope === 'none') return '';

  const rules: string[] = [];
  for (const key of ALL_PIECE_KEYS) {
    const img = pieces.images[key];
    if (!img || !isSafeThemeImageUrl(img)) continue;
    const { color, role } = PIECE_KEY_META[key];
    const safeUrl = img.replace(/"/g, '%22');
    const selectors: string[] = [];

    if (scope === 'both') {
      selectors.push(`.cg-wrap piece.${color}.${role}`);
    } else if (scope === 'self') {
      // Bottom side matches the board orientation class
      selectors.push(`.cg-wrap.orientation-${color} piece.${color}.${role}`);
    } else if (scope === 'opponent') {
      // Top side is opposite to the board orientation class
      const oppOrient = color === 'white' ? 'black' : 'white';
      selectors.push(`.cg-wrap.orientation-${oppOrient} piece.${color}.${role}`);
    }

    if (selectors.length > 0) {
      rules.push(
        `${selectors.join(', ')} { background-image: url("${safeUrl}") !important; background-size: contain !important; background-position: center !important; background-repeat: no-repeat !important; }`
      );
    }
  }
  return rules.join('\n');
}

/**
 * Generates custom Chessground board square & highlight CSS.
 */
export function buildBoardOverrideCss(board: ThemeBoardStyle | undefined): string {
  if (!board) return '';
  const rules: string[] = [];

  if (board.boardImageUrl && isSafeThemeImageUrl(board.boardImageUrl)) {
    const safeUrl = board.boardImageUrl.replace(/"/g, '%22');
    rules.push(
      `cg-board { background-image: url("${safeUrl}") !important; background-size: cover !important; }`
    );
  } else if (board.lightSquare && board.darkSquare && isSafeThemeColor(board.lightSquare) && isSafeThemeColor(board.darkSquare)) {
    const light = board.lightSquare.trim();
    const dark = board.darkSquare.trim();
    // Crisp 8x8 SVG checkerboard data URI — renders identically at any board size without blur
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><rect width="8" height="8" fill="${light}"/><path fill="${dark}" d="M1 0h1v1H1zm2 0h1v1H3zm2 0h1v1H5zm2 0h1v1H7zM0 1h1v1H0zm2 1h1v1H2zm2 1h1v1H4zm2 1h1v1H6zM1 2h1v1H1zm2 2h1v1H3zm2 2h1v1H5zm2 2h1v1H7zM0 3h1v1H0zm2 3h1v1H2zm2 3h1v1H4zm2 3h1v1H6zM1 4h1v1H1zm2 4h1v1H3zm2 4h1v1H5zm2 4h1v1H7zM0 5h1v1H0zm2 5h1v1H2zm2 5h1v1H4zm2 5h1v1H6zM1 6h1v1H1zm2 6h1v1H3zm2 6h1v1H5zm2 6h1v1H7zM0 7h1v1H0zm2 7h1v1H2zm2 7h1v1H4zm2 7h1v1H6z"/></svg>`;
    const dataUri = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    rules.push(`cg-board { background-image: url("${dataUri}") !important; background-size: 100% 100% !important; }`);
  }

  if (board.lastMove && isSafeThemeColor(board.lastMove)) {
    rules.push(`cg-board square.last-move { background-color: ${board.lastMove} !important; }`);
  }
  if (board.selected && isSafeThemeColor(board.selected)) {
    rules.push(`cg-board square.selected { background-color: ${board.selected} !important; }`);
  }
  if (board.check && isSafeThemeColor(board.check)) {
    rules.push(
      `cg-board square.check { background: radial-gradient(ellipse at center, ${board.check} 0%, ${board.check} 28%, rgba(169, 0, 0, 0) 89%) !important; }`
    );
  }
  if (board.coordsLight && isSafeThemeColor(board.coordsLight)) {
    rules.push(`.cg-wrap coords coord:nth-child(odd) { color: ${board.coordsLight} !important; }`);
  }
  if (board.coordsDark && isSafeThemeColor(board.coordsDark)) {
    rules.push(`.cg-wrap coords coord:nth-child(even) { color: ${board.coordsDark} !important; }`);
  }

  return rules.join('\n');
}

/**
 * Safety guardrail CSS always appended AFTER theme CSS so custom Lichess Client
 * features (dasher menu button, post-game Game Review button, board badges,
 * heatmap, navigation rails, Chessground piece layout) can never be broken or
 * hidden by any theme.
 */
export function buildFeatureProtectionCss(): string {
  return `
/* Lichess Client Custom-Feature Protection Guardrail */
#lichessclient-dasher-btn,
#lichessreview-open-btn,
#lichessreview-desktop-btn,
#lichessreview-apk-btn,
#lichessreview-android-btn {
  visibility: visible !important;
  opacity: 1 !important;
  pointer-events: auto !important;
}
#lichessclient-dasher-btn {
  display: flex !important;
}
.follow-up #lichessreview-open-btn,
.follow-up #lichessreview-desktop-btn,
.follow-up #lichessreview-apk-btn,
.follow-up #lichessreview-android-btn {
  display: flex !important;
}
.pl-header,
.pl-subnav,
.pl-box,
.li-header,
.li-panel {
  visibility: visible !important;
  pointer-events: auto !important;
}
.cg-wrap piece {
  position: absolute !important;
  pointer-events: none !important;
}
.board-badge {
  pointer-events: none !important;
  z-index: 25 !important;
}
.heatmap-overlay {
  pointer-events: none !important;
  z-index: 15 !important;
}
`.trim();
}

/**
 * Merges an ordered stack of Theme Packs (index 0 = TOP / highest priority,
 * just like Minecraft Resource Packs!).
 * Lower packs supply any palette keys, board properties, piece images, or
 * custom CSS that higher packs leave undefined.
 */
export function mergeThemeStack(activePacksTopFirst: LichessTheme[]): LichessTheme | null {
  const effectivePacks = activePacksTopFirst.filter((t) => t.id !== DEFAULT_THEME_ID);
  if (effectivePacks.length === 0) return null;

  // Apply from bottom (lowest priority) to top (highest priority)
  const bottomToTop = [...effectivePacks].reverse();
  const basePalette: ThemePalette = { ...(LICHESS_DEFAULT_THEME.palette as ThemePalette) };
  let resolvedMode: 'dark' | 'light' = 'dark';
  let borderRadiusPx: number | undefined;
  let fontFamily: string | undefined;
  let backgroundImageUrl: string | undefined;
  let backgroundOpacity: number | undefined;
  const mergedBoard: ThemeBoardStyle = {};
  const mergedPieceImages: Partial<Record<PieceKey, string>> = {};
  let mergedPieceScope: PieceScope | undefined;
  const cssLayers: string[] = [];

  for (const pack of bottomToTop) {
    if (pack.mode === 'light' || pack.mode === 'dark') {
      resolvedMode = pack.mode;
    }
    if (pack.palette) {
      for (const [k, v] of Object.entries(pack.palette)) {
        if (typeof v === 'string' && isSafeThemeColor(v)) {
          basePalette[k as keyof ThemePalette] = v;
        }
      }
    }
    if (typeof pack.borderRadiusPx === 'number') borderRadiusPx = pack.borderRadiusPx;
    if (pack.fontFamily) fontFamily = pack.fontFamily;
    if (pack.backgroundImageUrl) backgroundImageUrl = pack.backgroundImageUrl;
    if (typeof pack.backgroundOpacity === 'number') backgroundOpacity = pack.backgroundOpacity;

    if (pack.board) {
      if (pack.board.lightSquare && pack.board.darkSquare && !pack.board.boardImageUrl) {
        delete mergedBoard.boardImageUrl;
      }
      for (const [k, v] of Object.entries(pack.board)) {
        if (typeof v === 'string' && v.trim()) {
          mergedBoard[k as keyof ThemeBoardStyle] = v;
        }
      }
    }

    if (pack.pieces) {
      if (pack.pieces.scope) {
        mergedPieceScope = pack.pieces.scope;
      }
      if (pack.pieces.images) {
        for (const pk of ALL_PIECE_KEYS) {
          const img = pack.pieces.images[pk];
          if (img && isSafeThemeImageUrl(img)) {
            mergedPieceImages[pk] = img;
          }
        }
      }
    }

    if (pack.customCss && pack.customCss.trim()) {
      cssLayers.push(`/* Layer: ${safeCssCommentText(pack.name)} */\n${pack.customCss.trim()}`);
    }
  }

  return {
    format: 'lctheme',
    id: effectivePacks.map((t) => t.id).join('+'),
    name: effectivePacks.map((t) => t.name).join(' + '),
    author: effectivePacks[0].author,
    version: effectivePacks[0].version,
    description: `Stacked theme (${effectivePacks.length} packs, top priority: ${effectivePacks[0].name})`,
    mode: resolvedMode,
    palette: basePalette,
    borderRadiusPx,
    fontFamily,
    backgroundImageUrl,
    backgroundOpacity,
    board: Object.keys(mergedBoard).length > 0 ? mergedBoard : undefined,
    pieces:
      Object.keys(mergedPieceImages).length > 0
        ? { scope: mergedPieceScope ?? 'both', images: mergedPieceImages }
        : undefined,
    customCss: cssLayers.length > 0 ? cssLayers.join('\n\n') : undefined,
  };
}

export function compileThemeStack(
  activePacksTopFirst: LichessTheme[],
  options?: { pieceScopeOverride?: PieceScope }
): CompiledThemeBundle {
  const merged = mergeThemeStack(activePacksTopFirst);
  if (!merged) {
    return {
      themeId: DEFAULT_THEME_ID,
      mode: 'dark',
      lichessCss: '',
      clientGuiCss: '',
      warnings: [],
    };
  }
  return compileThemeCss(merged, options);
}

export function compileThemeCss(
  theme: LichessTheme,
  options?: { pieceScopeOverride?: PieceScope }
): CompiledThemeBundle {
  if (theme.id === DEFAULT_THEME_ID && !theme.customCss && !theme.board && !theme.pieces) {
    return {
      themeId: theme.id,
      mode: theme.mode ?? 'dark',
      lichessCss: '',
      clientGuiCss: '',
      warnings: [],
    };
  }

  const p: ThemePalette = {
    ...(LICHESS_DEFAULT_THEME.palette as ThemePalette),
  };
  if (theme.palette) {
    for (const [k, v] of Object.entries(theme.palette)) {
      if (typeof v === 'string' && isSafeThemeColor(v)) {
        p[k as keyof ThemePalette] = v.trim();
      }
    }
  }
  const radius =
    typeof theme.borderRadiusPx === 'number'
      ? `${Math.max(0, Math.min(12, Math.round(theme.borderRadiusPx)))}px`
      : '3px';
  const fontRule =
    theme.fontFamily && isSafeFontFamily(theme.fontFamily)
      ? `font-family: ${theme.fontFamily}, 'Noto Sans', system-ui, sans-serif !important;`
      : '';

  const bgImageRule =
    theme.backgroundImageUrl && isSafeThemeImageUrl(theme.backgroundImageUrl)
      ? `body::before { content: ''; position: fixed; inset: 0; z-index: -1; pointer-events: none; background-image: url("${theme.backgroundImageUrl.replace(
          /"/g,
          '%22'
        )}"); background-size: cover; background-position: center; opacity: ${
          theme.backgroundOpacity ?? 0.25
        }; }`
      : '';

  const boardCss = buildBoardOverrideCss(theme.board);
  const piecesCss = buildPieceOverrideCss(theme.pieces, options?.pieceScopeOverride);
  const { css: safeCustomCss, warnings } = sanitizeThemeCss(theme.customCss ?? '');
  const guardCss = buildFeatureProtectionCss();

  const colorScheme = theme.mode === 'light' ? 'light' : 'dark';
  const boxShadow =
    theme.mode === 'light'
      ? '0 2px 6px rgba(44, 32, 64, 0.08), 0 1px 2px rgba(44, 32, 64, 0.06)'
      : '0 2px 2px 0 rgba(0, 0, 0, 0.14), 0 3px 1px -2px rgba(0, 0, 0, 0.2), 0 1px 5px 0 rgba(0, 0, 0, 0.12)';

  const safeName = safeCssCommentText(theme.name);
  const safeId = safeCssCommentText(theme.id);
  const lichessCss = `
/* Lichess Client Theme: ${safeName} (${safeId}) */
:root, body {
  color-scheme: ${colorScheme};
  --c-bg-page: ${p.bgPage} !important;
  --c-body-gradient: ${p.bodyGradient} !important;
  --c-bg: ${p.bgSurface} !important;
  --c-bg-box: ${p.bgSurface} !important;
  --c-bg-high: ${p.bgSurface} !important;
  --c-bg-opaque: ${p.bgSurface} !important;
  --c-bg-mid: ${p.bgSurfaceAlt} !important;
  --c-bg-low: ${p.bgSurfaceAlt} !important;
  --c-bg-popup: ${p.bgSurface} !important;
  --c-bg-header-dropdown: ${p.bgSurface} !important;
  --c-bg-zebra: ${p.bgSurfaceAlt} !important;
  --c-bg-input: ${p.bgInput} !important;
  --c-page-input: ${p.bgInput} !important;
  --c-metal-top: ${p.bgSurfaceAlt} !important;
  --c-metal-bottom: ${p.bgSurface} !important;
  --c-metal-top-hover: ${p.bgSurface} !important;
  --c-metal-bottom-hover: ${p.bgSurfaceAlt} !important;
  --c-border: ${p.border} !important;
  --c-border-page: ${p.borderSubtle} !important;
  --c-font: ${p.text} !important;
  --c-font-clear: ${p.textBright} !important;
  --c-font-clearer: ${p.textBright} !important;
  --c-font-dim: ${p.textMuted} !important;
  --c-font-page: ${p.textMuted} !important;
  --c-header-dropdown: ${p.text} !important;
  --c-primary: ${p.primary} !important;
  --c-link: ${p.primary} !important;
  --c-secondary: ${p.secondary} !important;
  --c-good: ${p.secondary} !important;
  --c-accent: ${p.accent} !important;
  --c-bad: ${p.danger} !important;
  --c-error: ${p.danger} !important;
  --c-brag: ${p.warn} !important;
  --c-warn: ${p.warn} !important;
}
body {
  background: ${p.bgPage} linear-gradient(to bottom, ${p.bodyGradient}, ${p.bgPage} 116px) no-repeat !important;
  color: ${p.text} !important;
  ${fontRule}
}
.box, #dasher_app .links, .lobby__box, .round__app__table, .analyse__tools, .rclock {
  border-radius: ${radius} !important;
}
${bgImageRule}
${boardCss}
${piecesCss}
${safeCustomCss}
${guardCss}
`.trim();

  const clientGuiCss = `
/* Lichess Client GUI Theme: ${safeName} (${safeId}) */
:root {
  color-scheme: ${colorScheme};
  /* Client Manager / Plugins tokens */
  --c-bg-page: ${p.bgPage};
  --c-body-gradient: ${p.bodyGradient};
  --c-bg: ${p.bgSurface};
  --c-bg-mid: ${p.bgSurfaceAlt};
  --c-bg-low: ${p.bgSurfaceAlt};
  --c-bg-zebra: ${p.bgSurfaceAlt};
  --c-bg-input: ${p.bgInput};
  --c-metal-top: ${p.bgSurfaceAlt};
  --c-metal-bottom: ${p.bgSurface};
  --c-metal-top-hover: ${p.bgSurface};
  --c-metal-bottom-hover: ${p.bgSurfaceAlt};
  --c-border: ${p.border};
  --c-border-page: ${p.borderSubtle};
  --c-font: ${p.text};
  --c-font-clear: ${p.textBright};
  --c-font-clearer: ${p.textBright};
  --c-font-dim: ${p.textMuted};
  --c-font-dimmer: ${p.border};
  --c-primary: ${p.primary};
  --c-secondary: ${p.secondary};
  --c-secondary-hover: ${p.secondary};
  --c-accent: ${p.accent};
  --c-accent-cloud: ${p.accent};
  --c-bad: ${p.danger};
  --c-brag: ${p.warn};
  --box-shadow: ${boxShadow};

  /* Game Review tokens */
  --li-bg: ${p.bgPage};
  --li-body-gradient: ${p.bodyGradient};
  --li-surface: ${p.bgSurface};
  --li-surface-2: ${p.bgSurfaceAlt};
  --li-inset: ${p.bgInput};
  --li-metal-top: ${p.bgSurfaceAlt};
  --li-metal-bottom: ${p.bgSurface};
  --li-metal-top-hover: ${p.bgSurface};
  --li-metal-bottom-hover: ${p.bgSurfaceAlt};
  --li-border: ${p.border};
  --li-border-subtle: ${p.borderSubtle};
  --li-text: ${p.text};
  --li-text-bright: ${p.textBright};
  --li-muted: ${p.textMuted};
  --li-blue: ${p.primary};
  --li-green: ${p.secondary};
  --li-green-hover: ${p.secondary};
  --li-orange: ${p.accent};
  --li-box-shadow: ${boxShadow};
}
body {
  background: ${p.bgPage} linear-gradient(to bottom, ${p.bodyGradient}, ${p.bgPage} 116px) no-repeat !important;
  color: ${p.text} !important;
  ${fontRule}
}
.pl-box, .li-panel, .coach-card, .pl-btn, .li-btn, .pl-input, .pl-select, .pl-textarea {
  border-radius: ${radius};
}
${
  theme.mode === 'light'
    ? `
.pl-brand, .li-brand-wordmark { text-shadow: none !important; }
.pl-btn, .li-btn { text-shadow: none !important; }
.pl-btn-primary, .pl-btn-green, .li-btn.green, .li-btn.blue, .chesscom-next-btn { color: #ffffff !important; }
.pl-row:nth-child(even) { background: rgba(74, 54, 112, 0.03); }
.li-move-num { background: ${p.bgSurfaceAlt}; }
.li-move-cell:hover { background: ${p.bgSurfaceAlt}; }
.li-move-row { border-bottom-color: ${p.borderSubtle}; }
.tally-row { border-bottom-color: ${p.borderSubtle}; }
.niche-tray { background: ${p.bgInput}; border-color: ${p.borderSubtle}; }
.insights-tod-box, .insights-quality-chip { background: ${p.bgSurface}; border-color: ${p.borderSubtle}; }
`
    : ''
}
${bgImageRule}
${boardCss}
${piecesCss}
${safeCustomCss}
${guardCss}
`.trim();

  return {
    themeId: theme.id,
    mode: theme.mode ?? 'dark',
    lichessCss,
    clientGuiCss,
    warnings,
  };
}

// ===== Handcrafted Custom SVG Piece Set for Amethyst Mist =====
function svgDataUri(inner: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45">${inner}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function buildAmethystPieceSet(): Record<PieceKey, string> {
  const wFill = '#faf5ff';
  const wAccent = '#d9c2ff';
  const wStroke = '#3f266e';

  const bFill = '#5a359c';
  const bAccent = '#c5a3ff';
  const bStroke = '#241242';

  const mkKing = (fill: string, stroke: string, detail: string) =>
    svgDataUri(
      `<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
        `<path d="M22.5 11.6V6M20 8h5" stroke-width="1.8"/>` +
        `<path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/>` +
        `<path d="M12.5 37c5.5 3.5 14.5 3.5 20 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-2.5-7.5-12-10.5-16-4-3 6 6 10.5 6 10.5v7z"/>` +
        `<path d="M12.5 30c5.5-3 14.5-3 20 0M12.5 33.5c5.5-3 14.5-3 20 0M12.5 37c5.5-3 14.5-3 20 0" fill="none" stroke="${detail}" stroke-width="1.3"/>` +
        `</g>`
    );

  const mkQueen = (fill: string, stroke: string, detail: string) =>
    svgDataUri(
      `<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
        `<circle cx="6" cy="12" r="2.3"/><circle cx="14" cy="9" r="2.3"/><circle cx="22.5" cy="8" r="2.3"/><circle cx="31" cy="9" r="2.3"/><circle cx="39" cy="12" r="2.3"/>` +
        `<path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/>` +
        `<path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/>` +
        `<path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" stroke="${detail}" stroke-width="1.3"/>` +
        `</g>`
    );

  const mkRook = (fill: string, stroke: string, detail: string) =>
    svgDataUri(
      `<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
        `<path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/>` +
        `<path d="M34 14l-3 3H14l-3-3"/>` +
        `<path d="M31 17v12.5H14V17"/>` +
        `<path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/>` +
        `<path d="M14 17h17M14 29.5h17" fill="none" stroke="${detail}" stroke-width="1.3"/>` +
        `</g>`
    );

  const mkBishop = (fill: string, stroke: string, detail: string) =>
    svgDataUri(
      `<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
        `<path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2z"/>` +
        `<path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/>` +
        `<circle cx="22.5" cy="8" r="2.4"/>` +
        `<path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none" stroke="${detail}" stroke-width="1.4"/>` +
        `</g>`
    );

  const mkKnight = (fill: string, stroke: string, detail: string) =>
    svgDataUri(
      `<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
        `<path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/>` +
        `<path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.04-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.99-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.99 2.5-3c1 0 1 3 1 3"/>` +
        `<circle cx="15" cy="15.5" r="1.1" fill="${detail}" stroke="none"/>` +
        `<path d="M24.55 10.4l-.45 1.45.5.15c3.15 1 5.65 2.49 7.9 6.75S35.75 29.06 35.25 39l-.05.5h2.25l.05-.5c.5-10.06-.88-16.85-3.25-21.34-2.37-4.49-5.79-6.64-9.19-7.16l-.51-.1z" fill="${detail}" stroke="none" opacity="0.55"/>` +
        `</g>`
    );

  const mkPawn = (fill: string, stroke: string, detail: string) =>
    svgDataUri(
      `<g fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
        `<path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"/>` +
        `<path d="M16 36.5h13" fill="none" stroke="${detail}" stroke-width="1.4"/>` +
        `</g>`
    );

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
    bP: mkPawn(bFill, bStroke, bAccent),
  };
}

export const LICHESS_DEFAULT_THEME: LichessTheme = {
  format: 'lctheme',
  id: DEFAULT_THEME_ID,
  name: 'Lichess Default',
  author: 'Lichess',
  version: '1.0.0',
  description: 'Official Lichess dark theme with standard pieces and board. Resets all theme overrides.',
  mode: 'dark',
  builtin: true,
  tags: ['default', 'dark'],
  palette: {
    bgPage: '#161512',
    bodyGradient: '#2e2a24',
    bgSurface: '#262421',
    bgSurfaceAlt: '#33312e',
    bgInput: '#211f1c',
    border: '#404040',
    borderSubtle: '#383838',
    text: '#bababa',
    textBright: '#e3e3e3',
    textMuted: '#949494',
    primary: '#3692e7',
    secondary: '#629924',
    accent: '#d64f00',
    danger: '#cc3333',
    warn: '#bf811d',
  },
  borderRadiusPx: 3,
};

export const AMETHYST_MIST_THEME: LichessTheme = {
  format: 'lctheme',
  id: 'amethyst-mist',
  name: 'Amethyst Mist',
  author: 'Lichess Client',
  version: '1.0.0',
  description:
    'Light purple-inspired showcase theme with soft lavender surfaces, royal violet accents, a matching lavender/amethyst board, and a custom 12-piece violet Staunton SVG set.',
  mode: 'light',
  builtin: true,
  tags: ['light', 'purple', 'custom-pieces', 'showcase'],
  palette: {
    bgPage: '#f3eefb',
    bodyGradient: '#e2d4f7',
    bgSurface: '#fcfaff',
    bgSurfaceAlt: '#eee6fa',
    bgInput: '#f6f1fd',
    border: '#cbb8e8',
    borderSubtle: '#dfd2f2',
    text: '#473663',
    textBright: '#24163b',
    textMuted: '#786694',
    primary: '#6f3ce8',
    secondary: '#63912b',
    accent: '#9b3fe0',
    danger: '#c93852',
    warn: '#b87614',
  },
  borderRadiusPx: 4,
  board: {
    lightSquare: '#f2eaff',
    darkSquare: '#8e6ec8',
    lastMove: 'rgba(155, 63, 224, 0.34)',
    selected: 'rgba(111, 60, 232, 0.45)',
    check: 'rgba(214, 48, 86, 0.85)',
    coordsLight: '#6847a3',
    coordsDark: '#f5eeff',
  },
  pieces: {
    scope: 'both',
    images: buildAmethystPieceSet(),
  },
  customCss: `
/* Soft violet scrollbar & focus glow */
*:focus-visible { outline: 2px solid rgba(111, 60, 232, 0.55); outline-offset: 1px; }
::-webkit-scrollbar { width: 9px; height: 9px; }
::-webkit-scrollbar-track { background: #ede5f8; }
::-webkit-scrollbar-thumb { background: #c1aae6; border-radius: 4px; }
::-webkit-scrollbar-thumb:hover { background: #9b7cd1; }
`.trim(),
};

export const OBSIDIAN_VIOLET_THEME: LichessTheme = {
  format: 'lctheme',
  id: 'obsidian-violet',
  name: 'Obsidian Violet',
  author: 'Lichess Client',
  version: '1.0.0',
  description:
    'Deep midnight-plum dark theme with soft lavender highlights and a muted amethyst chessboard.',
  mode: 'dark',
  builtin: true,
  tags: ['dark', 'purple'],
  palette: {
    bgPage: '#13101a',
    bodyGradient: '#251d36',
    bgSurface: '#1d1829',
    bgSurfaceAlt: '#282138',
    bgInput: '#171321',
    border: '#3e3357',
    borderSubtle: '#2f2642',
    text: '#c8bedb',
    textBright: '#f0ebfa',
    textMuted: '#8d80a6',
    primary: '#9d74ff',
    secondary: '#6ea832',
    accent: '#c26eff',
    danger: '#e0526a',
    warn: '#d99a32',
  },
  borderRadiusPx: 3,
  board: {
    lightSquare: '#d8cef0',
    darkSquare: '#644a96',
    lastMove: 'rgba(194, 110, 255, 0.34)',
    selected: 'rgba(157, 116, 255, 0.45)',
    coordsLight: '#543c82',
    coordsDark: '#e9e2fa',
  },
};

export const BUILTIN_THEMES: LichessTheme[] = [
  LICHESS_DEFAULT_THEME,
  AMETHYST_MIST_THEME,
  OBSIDIAN_VIOLET_THEME,
];
