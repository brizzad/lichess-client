import {
  BUILTIN_THEMES,
  DEFAULT_THEME_ID,
  compileThemeStack,
  validateLichessTheme,
  type CompiledThemeBundle,
  type LichessTheme,
  type PieceScope,
} from '@lichessreview/review-core';

export type PieceScopeSetting = 'theme' | PieceScope;

export interface StoredThemeState {
  /** Ordered stack of active theme pack IDs: index 0 = TOP (highest priority). */
  activeThemeIds: string[];
  /** Catalog/official theme IDs the user has added to their Theme Manager library. */
  installedCatalogIds: string[];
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
        activeThemeIds: [],
        installedCatalogIds: [],
        pieceScopeOverride: 'theme',
        customThemes: [],
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredThemeState> & { activeThemeId?: string };
    const customThemes: LichessTheme[] = [];
    if (Array.isArray(parsed.customThemes)) {
      for (const item of parsed.customThemes) {
        const res = validateLichessTheme(item, { allowPartialPalette: true });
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

    let activeThemeIds: string[] = [];
    if (Array.isArray(parsed.activeThemeIds)) {
      activeThemeIds = parsed.activeThemeIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0 && id !== DEFAULT_THEME_ID
      );
    } else if (typeof parsed.activeThemeId === 'string' && parsed.activeThemeId !== DEFAULT_THEME_ID) {
      // Backward compatibility from single-theme storage
      activeThemeIds = [parsed.activeThemeId];
    }

    const installedCatalogIds = Array.isArray(parsed.installedCatalogIds)
      ? parsed.installedCatalogIds.filter((id): id is string => typeof id === 'string')
      : [];

    // Ensure any active catalog theme is also listed in installedCatalogIds
    const builtinIds = new Set(BUILTIN_THEMES.map((t) => t.id));
    for (const id of activeThemeIds) {
      if (builtinIds.has(id) && !installedCatalogIds.includes(id)) {
        installedCatalogIds.push(id);
      }
    }

    return {
      activeThemeIds,
      installedCatalogIds,
      pieceScopeOverride,
      customThemes,
    };
  } catch {
    return {
      activeThemeIds: [],
      installedCatalogIds: [],
      pieceScopeOverride: 'theme',
      customThemes: [],
    };
  }
}

/** All known themes (official catalog + user-imported/created packs). */
export function getAllKnownThemes(state: StoredThemeState): LichessTheme[] {
  const builtinIds = new Set(BUILTIN_THEMES.map((t) => t.id));
  const userThemes = state.customThemes.filter((t) => !builtinIds.has(t.id));
  return [...BUILTIN_THEMES, ...userThemes];
}

/** Official downloadable/browsable catalog themes (excluding reset default). */
export function getCatalogThemes(): LichessTheme[] {
  return BUILTIN_THEMES.filter((t) => t.id !== DEFAULT_THEME_ID);
}

/** Themes installed in the user's Theme Manager (installed catalog packs + custom/imported packs). */
export function getInstalledThemes(state: StoredThemeState): LichessTheme[] {
  const installedCatalog = BUILTIN_THEMES.filter(
    (t) => t.id !== DEFAULT_THEME_ID && state.installedCatalogIds.includes(t.id)
  );
  const installedIds = new Set(installedCatalog.map((t) => t.id));
  const custom = state.customThemes.filter((t) => !installedIds.has(t.id));
  return [...installedCatalog, ...custom];
}

/** Ordered active theme stack (index 0 = top / highest priority). */
export function resolveActiveThemeStack(state: StoredThemeState): LichessTheme[] {
  const byId = new Map(getAllKnownThemes(state).map((t) => [t.id, t]));
  const stack: LichessTheme[] = [];
  for (const id of state.activeThemeIds) {
    const found = byId.get(id);
    if (found && found.id !== DEFAULT_THEME_ID) {
      stack.push(found);
    }
  }
  return stack;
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

  const stack = resolveActiveThemeStack(state);
  const scopeOverride = state.pieceScopeOverride === 'theme' ? undefined : state.pieceScopeOverride;
  const compiled = compileThemeStack(stack, { pieceScopeOverride: scopeOverride });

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

let clientThemeListenersAttached = false;

export function applySavedThemeOnClientPage(): void {
  if (typeof window === 'undefined') return;
  if (isThemeSafeMode()) {
    document.getElementById(THEME_STYLE_ELEMENT_ID)?.remove();
    return;
  }

  const state = loadThemeState();
  const stack = resolveActiveThemeStack(state);
  const scopeOverride = state.pieceScopeOverride === 'theme' ? undefined : state.pieceScopeOverride;
  const compiled = compileThemeStack(stack, { pieceScopeOverride: scopeOverride });
  applyCompiledCssToDocument(compiled.clientGuiCss);

  if (clientThemeListenersAttached) return;
  clientThemeListenersAttached = true;

  // Listen for cross-tab localStorage updates
  window.addEventListener('storage', (ev) => {
    if (ev.key === THEME_STATE_STORAGE_KEY) {
      const next = loadThemeState();
      const nextStack = resolveActiveThemeStack(next);
      const nextScope = next.pieceScopeOverride === 'theme' ? undefined : next.pieceScopeOverride;
      applyCompiledCssToDocument(
        compileThemeStack(nextStack, { pieceScopeOverride: nextScope }).clientGuiCss
      );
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
