import {
  BUILTIN_THEMES,
  DEFAULT_THEME_ID,
  compileThemeCss,
  validateLichessTheme,
  type CompiledThemeBundle,
  type LichessTheme,
  type PieceScope,
} from '@lichessreview/review-core';

export type PieceScopeSetting = 'theme' | PieceScope;

export interface StoredThemeState {
  activeThemeId: string;
  pieceScopeOverride: PieceScopeSetting;
  customThemes: LichessTheme[];
}

export const THEME_STATE_STORAGE_KEY = 'lichessclient.themes.v1';
export const THEME_STYLE_ELEMENT_ID = 'lichessclient-theme-style';
export const CHROME_THEME_CSS_KEY = 'activeThemeCompiled';

interface DesktopThemesBridge {
  syncActiveTheme?: (payload: {
    themeId: string;
    mode: 'dark' | 'light';
    lichessCss: string;
    clientGuiCss: string;
  }) => Promise<boolean> | void;
}

interface AndroidThemesBridge {
  syncActiveThemeCss?: (lichessCss: string, clientGuiCss: string) => void;
}

declare global {
  interface Window {
    lichessClientThemes?: DesktopThemesBridge;
    LichessClientPluginsAndroid?: {
      syncActiveInjections?: (payloadJson: string) => void;
      syncActiveThemeCss?: (lichessCss: string, clientGuiCss: string) => void;
    };
  }
}

export function isThemeSafeMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('safeMode') === '1';
  } catch {
    return false;
  }
}

export function loadThemeState(): StoredThemeState {
  try {
    const raw = window.localStorage.getItem(THEME_STATE_STORAGE_KEY);
    if (!raw) {
      return {
        activeThemeId: DEFAULT_THEME_ID,
        pieceScopeOverride: 'theme',
        customThemes: [],
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredThemeState>;
    const customThemes: LichessTheme[] = [];
    if (Array.isArray(parsed.customThemes)) {
      for (const item of parsed.customThemes) {
        const res = validateLichessTheme(item);
        if (res.valid && res.theme && !res.theme.builtin) {
          customThemes.push({ ...res.theme, builtin: false });
        }
      }
    }
    const pieceScopeOverride: PieceScopeSetting =
      parsed.pieceScopeOverride === 'both' ||
      parsed.pieceScopeOverride === 'self' ||
      parsed.pieceScopeOverride === 'opponent' ||
      parsed.pieceScopeOverride === 'none'
        ? parsed.pieceScopeOverride
        : 'theme';

    return {
      activeThemeId: typeof parsed.activeThemeId === 'string' ? parsed.activeThemeId : DEFAULT_THEME_ID,
      pieceScopeOverride,
      customThemes,
    };
  } catch {
    return {
      activeThemeId: DEFAULT_THEME_ID,
      pieceScopeOverride: 'theme',
      customThemes: [],
    };
  }
}

export function getAllThemes(state: StoredThemeState): LichessTheme[] {
  const builtinIds = new Set(BUILTIN_THEMES.map((t) => t.id));
  const userThemes = state.customThemes.filter((t) => !builtinIds.has(t.id));
  return [...BUILTIN_THEMES, ...userThemes];
}

export function resolveActiveTheme(state: StoredThemeState): LichessTheme {
  const all = getAllThemes(state);
  return all.find((t) => t.id === state.activeThemeId) ?? BUILTIN_THEMES[0];
}

export function applyCompiledCssToDocument(css: string): void {
  if (typeof document === 'undefined') return;
  if (isThemeSafeMode() || !css.trim()) {
    document.getElementById(THEME_STYLE_ELEMENT_ID)?.remove();
    return;
  }
  let el = document.getElementById(THEME_STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = THEME_STYLE_ELEMENT_ID;
    (document.head || document.documentElement).appendChild(el);
  }
  el.textContent = css;
}

export function saveAndSyncThemeState(state: StoredThemeState): CompiledThemeBundle {
  try {
    window.localStorage.setItem(THEME_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }

  const theme = resolveActiveTheme(state);
  const scopeOverride = state.pieceScopeOverride === 'theme' ? undefined : state.pieceScopeOverride;
  const compiled = compileThemeCss(theme, { pieceScopeOverride: scopeOverride });

  // 1. Apply immediately to current Lichess Client GUI document
  applyCompiledCssToDocument(compiled.clientGuiCss);

  // 2. Sync to Browser Extension storage (so open lichess.org tabs + popup update live)
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      chrome.storage.local.set({
        [CHROME_THEME_CSS_KEY]: {
          themeId: compiled.themeId,
          mode: compiled.mode,
          lichessCss: compiled.lichessCss,
          clientGuiCss: compiled.clientGuiCss,
        },
      });
    } catch {
      // ignore extension storage errors
    }
  }

  // 3. Sync to Desktop Electron main process (injects into lichess.org + lichessclient://app)
  try {
    window.lichessClientThemes?.syncActiveTheme?.({
      themeId: compiled.themeId,
      mode: compiled.mode,
      lichessCss: compiled.lichessCss,
      clientGuiCss: compiled.clientGuiCss,
    });
  } catch {
    // ignore desktop bridge errors
  }

  // 4. Sync to Android APK native bridge (injects into lichessWebView + reviewWebView)
  try {
    const androidBridge = window.LichessClientPluginsAndroid as AndroidThemesBridge | undefined;
    androidBridge?.syncActiveThemeCss?.(compiled.lichessCss, compiled.clientGuiCss);
  } catch {
    // ignore android bridge errors
  }

  return compiled;
}

export function applySavedThemeOnClientPage(): void {
  if (typeof window === 'undefined') return;
  if (isThemeSafeMode()) {
    document.getElementById(THEME_STYLE_ELEMENT_ID)?.remove();
    return;
  }

  const state = loadThemeState();
  const theme = resolveActiveTheme(state);
  const scopeOverride = state.pieceScopeOverride === 'theme' ? undefined : state.pieceScopeOverride;
  const compiled = compileThemeCss(theme, { pieceScopeOverride: scopeOverride });
  applyCompiledCssToDocument(compiled.clientGuiCss);

  // Listen for cross-tab localStorage updates
  window.addEventListener('storage', (ev) => {
    if (ev.key === THEME_STATE_STORAGE_KEY) {
      const next = loadThemeState();
      const nextTheme = resolveActiveTheme(next);
      const nextScope = next.pieceScopeOverride === 'theme' ? undefined : next.pieceScopeOverride;
      applyCompiledCssToDocument(compileThemeCss(nextTheme, { pieceScopeOverride: nextScope }).clientGuiCss);
    }
  });

  // Extension fallback: also read compiled CSS from chrome.storage.local
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    chrome.storage.local.get([CHROME_THEME_CSS_KEY], (res) => {
      const bundle = res[CHROME_THEME_CSS_KEY] as { clientGuiCss?: string } | undefined;
      if (bundle && typeof bundle.clientGuiCss === 'string' && !compiled.clientGuiCss) {
        applyCompiledCssToDocument(bundle.clientGuiCss);
      }
    });
    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area === 'local' && changes[CHROME_THEME_CSS_KEY]) {
        const nextBundle = changes[CHROME_THEME_CSS_KEY].newValue as { clientGuiCss?: string } | undefined;
        applyCompiledCssToDocument(nextBundle?.clientGuiCss ?? '');
      }
    });
  }
}
