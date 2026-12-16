/**
 * Built-in Auto-Update Checker.
 * Works alongside Firefox's native `browser_specific_settings.gecko.update_url`
 * and Chrome's `update_url` so users are notified and updated automatically.
 */

export interface AvailableUpdate {
  version: string;
  downloadUrl: string;
  notes?: string;
  checkedAt: number;
}

const DEFAULT_UPDATE_MANIFEST_URL =
  'https://raw.githubusercontent.com/brizzad/lichess-client/main/release/updates.json';

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return 1;
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return -1;
  }
  return 0;
}

function isSafeHttpsUrl(raw?: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeTrustedUpdateUrl(raw: string, allowedPrefixes: string[]): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    return allowedPrefixes.some((prefix) => parsed.href.startsWith(prefix));
  } catch {
    return false;
  }
}

const TRUSTED_MANIFEST_PREFIXES = [
  'https://raw.githubusercontent.com/brizzad/lichess-client/',
  'https://github.com/brizzad/lichess-client/',
];

const TRUSTED_DOWNLOAD_PREFIXES = [
  'https://github.com/brizzad/lichess-client/releases/',
  'https://raw.githubusercontent.com/brizzad/lichess-client/',
];

export async function checkForExtensionUpdate(customUrl?: string): Promise<AvailableUpdate | null> {
  try {
    const manifest = chrome.runtime.getManifest();
    const currentVersion = manifest.version;
    const url =
      customUrl && isSafeTrustedUpdateUrl(customUrl, TRUSTED_MANIFEST_PREFIXES)
        ? customUrl
        : DEFAULT_UPDATE_MANIFEST_URL;

    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      addons?: Record<
        string,
        { updates?: Array<{ version: string; update_link: string; release_notes?: string }> }
      >;
    };

    const addonEntry =
      data.addons?.['lichess-client@brizzad.github.io'] ??
      data.addons?.['lichessreview@local.dev'];
    const updates = addonEntry?.updates ?? [];
    if (updates.length === 0) return null;

    const latest = updates[updates.length - 1];
    if (
      latest &&
      isSafeTrustedUpdateUrl(latest.update_link, TRUSTED_DOWNLOAD_PREFIXES) &&
      compareSemver(latest.version, currentVersion) > 0
    ) {
      const info: AvailableUpdate = {
        version: latest.version,
        downloadUrl: latest.update_link,
        notes: latest.release_notes,
        checkedAt: Date.now(),
      };
      await chrome.storage.local.set({ availableUpdate: info });
      return info;
    }

    await chrome.storage.local.remove('availableUpdate');
    return null;
  } catch {
    return null;
  }
}
