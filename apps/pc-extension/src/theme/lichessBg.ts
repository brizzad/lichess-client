/**
 * Makes Outpost pages follow the user's Lichess background setting (light / dark / device).
 *
 * Lichess marks its own pages with `<body data-theme="light|dark|system|transp …">`.
 * Each platform reads that on lichess.org and hands it to Outpost pages:
 *  - Desktop: the main process sets Electron's nativeTheme, so `prefers-color-scheme`
 *    already matches; it also calls `window.__outpostSetLichessBg`.
 *  - Browser extension: the content script stores it in chrome.storage.local.
 *  - Android: the app calls `window.__outpostSetLichessBg` and we keep it in localStorage.
 *
 * The result is applied as `html.light` / `html.dark`, which lichess-palette.css keys off.
 */
export type LichessBg = 'light' | 'dark' | 'system';

export const LICHESS_BG_STORAGE_KEY = 'outpost.lichessBg';

declare global {
  interface Window {
    __outpostSetLichessBg?: (bg: string) => void;
  }
}

/** Reads Lichess's own theme marker from a lichess.org document. */
export function readLichessBgFromDocument(doc: Document = document): LichessBg | null {
  const data = doc.body?.dataset?.theme ?? '';
  if (data.includes('light')) return 'light';
  if (data.includes('dark')) return 'dark';
  if (data.includes('system')) return 'system';
  const cls = doc.documentElement.classList;
  if (cls.contains('light')) return 'light';
  if (cls.contains('dark')) return 'dark';
  return null;
}

export function normalizeLichessBg(value: unknown): LichessBg | null {
  return value === 'light' || value === 'dark' || value === 'system' ? value : null;
}

let current: LichessBg = 'system';
let started = false;

const prefersLight = (): boolean => {
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches;
  } catch {
    return false;
  }
};

export function resolvedLichessMode(bg: LichessBg = current): 'light' | 'dark' {
  if (bg === 'light' || bg === 'dark') return bg;
  return prefersLight() ? 'light' : 'dark';
}

function apply(): void {
  const mode = resolvedLichessMode();
  const html = document.documentElement;
  html.classList.toggle('light', mode === 'light');
  html.classList.toggle('dark', mode === 'dark');
  html.dataset.lichessBg = current;
  window.dispatchEvent(new CustomEvent('outpost:lichess-bg', { detail: { bg: current, mode } }));
}

function set(bg: LichessBg, persist: boolean): void {
  current = bg;
  if (persist) {
    try {
      window.localStorage.setItem(LICHESS_BG_STORAGE_KEY, bg);
    } catch {
      /* storage unavailable */
    }
  }
  apply();
}

/** Call once, before rendering, on every Outpost page. */
export function initLichessBg(): void {
  if (typeof window === 'undefined' || started) return;
  started = true;

  try {
    current = normalizeLichessBg(window.localStorage.getItem(LICHESS_BG_STORAGE_KEY)) ?? 'system';
  } catch {
    current = 'system';
  }
  apply();

  window.__outpostSetLichessBg = (bg: string) => {
    const next = normalizeLichessBg(bg);
    if (next) set(next, true);
  };

  try {
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => apply());
  } catch {
    /* old engines */
  }

  window.addEventListener('storage', (ev) => {
    if (ev.key !== LICHESS_BG_STORAGE_KEY) return;
    const next = normalizeLichessBg(ev.newValue);
    if (next) set(next, false);
  });

  const ext = (globalThis as { chrome?: typeof chrome }).chrome;
  if (ext?.storage?.local) {
    try {
      ext.storage.local.get([LICHESS_BG_STORAGE_KEY], (res) => {
        const next = normalizeLichessBg(res?.[LICHESS_BG_STORAGE_KEY]);
        if (next) set(next, true);
      });
      ext.storage.onChanged?.addListener((changes, area) => {
        if (area !== 'local' || !changes[LICHESS_BG_STORAGE_KEY]) return;
        const next = normalizeLichessBg(changes[LICHESS_BG_STORAGE_KEY].newValue);
        if (next) set(next, true);
      });
    } catch {
      /* not an extension page */
    }
  }
}
