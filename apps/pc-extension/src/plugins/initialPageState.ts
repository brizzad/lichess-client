import { DEFAULT_AVATAR_SERVICE_URL, type AvatarSettings } from '@lichessreview/review-core';
import type { ActiveSection, ActiveTab, ThemeTab } from './pluginsTypes';

export function readInitialSection(): ActiveSection {
  const params = new URLSearchParams(window.location.search);
  const s = params.get('section');
  const t = params.get('tab');
  if (params.get('install')) return 'plugins';
  if (s === 'settings' || t === 'settings') return 'settings';
  if (s === 'themes' || t === 'themes' || t === 'theme-studio' || t === 'theme-browser') return 'themes';
  return 'plugins';
}

export function readInitialTab(): ActiveTab {
  const params = new URLSearchParams(window.location.search);
  const t = params.get('tab');
  if (params.get('install')) return 'directory';
  if (t === 'directory' || t === 'submit' || t === 'installed') return t;
  return 'installed';
}

export function readInitialThemeTab(): ThemeTab {
  const t = new URLSearchParams(window.location.search).get('tab');
  if (t === 'theme-studio') return 'studio';
  if (t === 'theme-browser') return 'browser';
  return 'manager';
}

/** Plugin id from a one-click install link (outpost://install/<id>), passed in by the app. */
export function readInitialInstallRequest(): string | null {
  const id = new URLSearchParams(window.location.search).get('install')?.trim().toLowerCase() ?? '';
  return /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(id) ? id : null;
}

export function readInitialNotice(): string | null {
  const params = new URLSearchParams(window.location.search);
  const n = params.get('notice');
  if (n === 'game-review-disabled') {
    return 'The Game Review plugin is currently disabled. Toggle it back on below to use Game Review.';
  }
  return null;
}

export function readInitialAvatarSettings(): AvatarSettings {
  try {
    const raw = window.localStorage.getItem('lichessclient.avatarSettings.v1');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AvatarSettings>;
      return {
        enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
        showBadges: typeof parsed.showBadges === 'boolean' ? parsed.showBadges : true,
        serviceUrl: typeof parsed.serviceUrl === 'string' ? parsed.serviceUrl : DEFAULT_AVATAR_SERVICE_URL,
      };
    }
  } catch {
    // ignore
  }
  return { enabled: true, showBadges: true, serviceUrl: DEFAULT_AVATAR_SERVICE_URL };
}
