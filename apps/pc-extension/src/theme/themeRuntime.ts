import {
  BUILTIN_THEMES,
  DEFAULT_THEME_ID,
  compileThemeStack,
  mergeSoundStack,
  themeHasSoundMod,
  validateLichessTheme,
  type CompiledSoundBundle,
  type CompiledThemeBundle,
  type LichessTheme,
  type PieceScope,
} from '@lichessreview/review-core';

export type PieceScopeSetting = 'theme' | PieceScope;

export interface StoredThemeState {
  /** Ordered stack of active theme pack IDs: index 0 = TOP (highest priority). */
  activeThemeIds: string[];
  /** Ordered stack of active Sound Pack IDs: index 0 = TOP (highest priority). */
  activeSoundPackIds: string[];
  /** Visual theme IDs whose sound layer was detached so they no longer auto-attach sounds. */
  detachedSoundThemeIds: string[];
  /** Catalog/official theme IDs the user has added to their Theme Manager library. */
  installedCatalogIds: string[];
  pieceScopeOverride: PieceScopeSetting;
  customThemes: LichessTheme[];
}

export const THEME_STATE_STORAGE_KEY = 'lichessclient.themes.v1';
export const ACTIVE_SOUND_STORAGE_KEY = 'lichessclient.activeSounds.v1';
export const THEME_STYLE_ELEMENT_ID = 'lichessclient-theme-style';
export const CHROME_THEME_CSS_KEY = 'activeThemeCompiled';
export const CHROME_SOUND_BUNDLE_KEY = 'activeSoundBundle';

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
        activeSoundPackIds: [],
        detachedSoundThemeIds: [],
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

    const activeSoundPackIds = Array.isArray(parsed.activeSoundPackIds)
      ? parsed.activeSoundPackIds.filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0 && id !== DEFAULT_THEME_ID
        )
      : [];

    const detachedSoundThemeIds = Array.isArray(parsed.detachedSoundThemeIds)
      ? parsed.detachedSoundThemeIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];

    const installedCatalogIds = Array.isArray(parsed.installedCatalogIds)
      ? parsed.installedCatalogIds.filter((id): id is string => typeof id === 'string')
      : [];

    // Ensure any active catalog theme or sound pack is also listed in installedCatalogIds
    const builtinIds = new Set(BUILTIN_THEMES.map((t) => t.id));
    for (const id of [...activeThemeIds, ...activeSoundPackIds]) {
      if (builtinIds.has(id) && !installedCatalogIds.includes(id)) {
        installedCatalogIds.push(id);
      }
    }

    return {
      activeThemeIds,
      activeSoundPackIds,
      detachedSoundThemeIds,
      installedCatalogIds,
      pieceScopeOverride,
      customThemes,
    };
  } catch {
    return {
      activeThemeIds: [],
      activeSoundPackIds: [],
      detachedSoundThemeIds: [],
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

/**
 * Ordered active Sound Pack stack (index 0 = top / highest priority).
 * Explicit sound packs in `activeSoundPackIds` come first; then any active visual
 * theme with sound modifications whose sound layer has NOT been detached.
 */
export function resolveActiveSoundStack(state: StoredThemeState): LichessTheme[] {
  const byId = new Map(getAllKnownThemes(state).map((t) => [t.id, t]));
  const detached = new Set(state.detachedSoundThemeIds ?? []);
  const seen = new Set<string>();
  const stack: LichessTheme[] = [];

  for (const id of state.activeSoundPackIds ?? []) {
    if (seen.has(id)) continue;
    const found = byId.get(id);
    if (found && themeHasSoundMod(found)) {
      stack.push(found);
      seen.add(id);
    }
  }
  for (const id of state.activeThemeIds ?? []) {
    if (seen.has(id) || detached.has(id)) continue;
    const found = byId.get(id);
    if (found && themeHasSoundMod(found)) {
      stack.push(found);
      seen.add(id);
    }
  }
  return stack;
}

export function loadCompiledSoundBundle(): CompiledSoundBundle {
  if (typeof window === 'undefined') {
    return { packIds: [], packNames: [], clips: {}, sources: {} };
  }
  try {
    const state = loadThemeState();
    return mergeSoundStack(resolveActiveSoundStack(state));
  } catch {
    return { packIds: [], packNames: [], clips: {}, sources: {} };
  }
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
  const soundBundle = mergeSoundStack(resolveActiveSoundStack(state));

  try {
    window.localStorage.setItem(ACTIVE_SOUND_STORAGE_KEY, JSON.stringify(soundBundle));
    window.dispatchEvent(new CustomEvent('lichessclient-sounds-updated', { detail: soundBundle }));
  } catch {
    // ignore storage/event errors
  }

  // 1. Apply immediately to current Outpost GUI document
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
        [CHROME_SOUND_BUNDLE_KEY]: soundBundle,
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
