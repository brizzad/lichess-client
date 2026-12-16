import type { ExplanationStyle, ReviewMode, ReviewSettings } from '@lichessreview/review-core';

/**
 * Review settings the user picks (grading mode, level, explanation style). The browser extension
 * keeps them in chrome.storage.sync; the desktop and Android apps have no chrome.storage, so they
 * use localStorage. Reads merge both so either source works.
 */
const LOCAL_KEY = 'outpost.reviewSettings.v1';

export type StoredReviewSettings = Partial<Pick<ReviewSettings, 'mode' | 'manualElo' | 'explanationStyle'>> & {
  lichessUsername?: string;
};

function hasChromeSync(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.sync);
}

function readLocal(): StoredReviewSettings {
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function clean(raw: Record<string, unknown>): StoredReviewSettings {
  const out: StoredReviewSettings = {};
  if (raw.mode === 'classic' || raw.mode === 'elo-auto' || raw.mode === 'elo-manual') out.mode = raw.mode as ReviewMode;
  const elo = Number(raw.manualElo);
  if (Number.isFinite(elo) && elo >= 100 && elo <= 3200) out.manualElo = Math.round(elo);
  if (raw.explanationStyle === 'detailed' || raw.explanationStyle === 'simple') {
    out.explanationStyle = raw.explanationStyle as ExplanationStyle;
  }
  if (typeof raw.lichessUsername === 'string') out.lichessUsername = raw.lichessUsername;
  return out;
}

export function loadReviewSettings(): Promise<StoredReviewSettings> {
  const local = clean(readLocal() as Record<string, unknown>);
  if (!hasChromeSync()) return Promise.resolve(local);
  return new Promise((resolve) => {
    chrome.storage.sync.get(['mode', 'manualElo', 'explanationStyle', 'lichessUsername'], (res) => {
      resolve({ ...local, ...clean((res ?? {}) as Record<string, unknown>) });
    });
  });
}

export function saveReviewSettings(partial: StoredReviewSettings): void {
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify({ ...readLocal(), ...partial }));
  } catch {
    // storage unavailable
  }
  if (hasChromeSync()) chrome.storage.sync.set(partial);
}

const ONBOARDED_KEY = 'outpost.onboarded.v1';

export function isOnboarded(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboarded(): void {
  try {
    window.localStorage.setItem(ONBOARDED_KEY, '1');
  } catch {
    // storage unavailable
  }
}
