import { app, nativeTheme } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Keeps Outpost's own pages in step with the user's Lichess background (light / dark / device).
 * The lichess.org preload reports the setting; we drive Electron's nativeTheme from it, so
 * `prefers-color-scheme` in Outpost pages (theme/lichessBg.ts) resolves to the same mode.
 * "system" hands control back to the OS, so Lichess's own "device theme" keeps working.
 */
export type LichessBg = 'light' | 'dark' | 'system';

const DARK_BG = '#161512';
const LIGHT_BG = '#edebe9';

let current: LichessBg = 'system';

function filePath(): string {
  return path.join(app.getPath('userData'), 'lichess-bg.json');
}

export function normalizeLichessBg(value: unknown): LichessBg | null {
  return value === 'light' || value === 'dark' || value === 'system' ? value : null;
}

/** Load the last known setting and apply it. Call after app is ready, before creating windows. */
export function initLichessBg(): void {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath(), 'utf-8')) as { bg?: unknown };
    current = normalizeLichessBg(raw.bg) ?? 'system';
  } catch {
    current = 'system';
  }
  nativeTheme.themeSource = current;
}

/** Returns true when the setting changed. */
export function setLichessBg(bg: LichessBg): boolean {
  if (bg === current) return false;
  current = bg;
  nativeTheme.themeSource = bg;
  try {
    fs.writeFileSync(filePath(), JSON.stringify({ bg }));
  } catch {
    /* non-fatal */
  }
  return true;
}

/** Window background colour matching the current mode (avoids a dark/light flash on load). */
export function lichessBgWindowColor(): string {
  return nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG;
}
