import type { ExplanationStyle, ReviewMode } from '@lichessreview/review-core';
import { saveReviewSettings } from '../review/reviewSettingsStore';

const CLIENT_SETTINGS_STORAGE_KEY = 'lichessclient.settings.v1';

export interface ClientSettings {
  reviewMode: ReviewMode;
  explanationStyle: ExplanationStyle;
  autoOpenReview: boolean;
}

export const DEFAULT_CLIENT_SETTINGS: ClientSettings = {
  reviewMode: 'classic',
  explanationStyle: 'detailed',
  autoOpenReview: false,
};

/** Normalizes the `mode` / `explanationStyle` / `autoOpen` values read from chrome.storage.sync. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function clientSettingsFromChromeSync(res: { [key: string]: any }): ClientSettings {
  return {
    reviewMode:
      res.mode === 'classic' || res.mode === 'elo-auto' || res.mode === 'elo-manual'
        ? res.mode
        : DEFAULT_CLIENT_SETTINGS.reviewMode,
    explanationStyle:
      res.explanationStyle === 'detailed' || res.explanationStyle === 'simple'
        ? res.explanationStyle
        : DEFAULT_CLIENT_SETTINGS.explanationStyle,
    autoOpenReview: Boolean(res.autoOpen),
  };
}

/** Reads saved settings from localStorage (non-extension builds); null when nothing valid is stored. */
export function loadClientSettingsFromLocalStorage(): ClientSettings | null {
  try {
    const raw = window.localStorage.getItem(CLIENT_SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ClientSettings>;
      return {
        reviewMode:
          parsed.reviewMode === 'classic' ||
          parsed.reviewMode === 'elo-auto' ||
          parsed.reviewMode === 'elo-manual'
            ? parsed.reviewMode
            : DEFAULT_CLIENT_SETTINGS.reviewMode,
        explanationStyle:
          parsed.explanationStyle === 'detailed' || parsed.explanationStyle === 'simple'
            ? parsed.explanationStyle
            : DEFAULT_CLIENT_SETTINGS.explanationStyle,
        autoOpenReview: Boolean(parsed.autoOpenReview),
      };
    }
  } catch {
    // ignore invalid localStorage data
  }
  return null;
}

/** Saves settings to the review settings store and to chrome.storage.sync or localStorage. */
export function persistClientSettings(next: ClientSettings): void {
  saveReviewSettings({ mode: next.reviewMode, explanationStyle: next.explanationStyle });
  if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
    chrome.storage.sync.set({
      mode: next.reviewMode,
      explanationStyle: next.explanationStyle,
      autoOpen: next.autoOpenReview,
    });
  } else {
    try {
      window.localStorage.setItem(CLIENT_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
}
