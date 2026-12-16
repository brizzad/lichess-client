import { describe, expect, it, vi } from 'vitest';
import {
  buildCreatorProfiles,
  buildInstallLink,
  formatCount,
  parseInstallLink,
  POPULAR_CREATOR_DOWNLOADS,
  recordPluginInstall,
  sanitizeStatsMap,
  sortDirectoryEntries,
} from './pluginCommunity.js';
import type { PluginRegistryEntry } from './plugins.js';

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

function entry(id: string, extra: Partial<PluginRegistryEntry> & { author?: string } = {}): PluginRegistryEntry {
  const { author, ...rest } = extra;
  return {
    manifest: {
      id,
      name: id.replace(/-/g, ' '),
      version: '1.0.0',
      author: author ?? 'Someone',
      description: 'd',
      category: 'utility',
      permissions: [],
      fairPlaySafe: true,
    },
    moderation: { caseId: `case-${id}` },
    ...rest,
  };
}

describe('install links', () => {
  it('round-trips and accepts both link shapes', () => {
    expect(buildInstallLink('zen-focus-theme')).toBe('outpost://install/zen-focus-theme');
    expect(parseInstallLink('outpost://install/zen-focus-theme')).toBe('zen-focus-theme');
    expect(parseInstallLink('outpost://install?id=Zen-Focus-Theme')).toBe('zen-focus-theme');
    expect(parseInstallLink('OUTPOST://install/zen-focus-theme/')).toBe('zen-focus-theme');
  });

  it('rejects other schemes, routes and invalid ids', () => {
    expect(parseInstallLink('https://install/zen-focus-theme')).toBeNull();
    expect(parseInstallLink('outpost://uninstall/zen-focus-theme')).toBeNull();
    expect(parseInstallLink('outpost://install/../../etc')).toBeNull();
    expect(parseInstallLink('outpost://install/a')).toBeNull();
    expect(parseInstallLink('outpost://install/%E0%A4%A')).toBeNull();
    expect(parseInstallLink('')).toBeNull();
  });
});

describe('download counting', () => {
  it('counts each plugin once per device and sends only an anonymous id', async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    expect(await recordPluginInstall('my-plugin', { storage, fetchImpl, serviceUrl: 'https://svc.test/' })).toBe(true);
    expect(await recordPluginInstall('my-plugin', { storage, fetchImpl })).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://svc.test/v1/plugins/my-plugin/install');
    expect(JSON.parse(String(init.body))).toEqual({ installId: expect.stringMatching(/^[a-f0-9]{32}$/) });
  });

  it('does nothing when the user turned counting off, and never throws', async () => {
    const storage = memoryStorage();
    storage.setItem('outpost.shareInstallCounts.v1', 'false');
    const fetchImpl = vi.fn(async () => new Response('{}'));
    expect(await recordPluginInstall('my-plugin', { storage, fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    storage.setItem('outpost.shareInstallCounts.v1', 'true');
    const failing = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await recordPluginInstall('my-plugin', { storage, fetchImpl: failing })).toBe(false);
  });
});

describe('stats helpers', () => {
  it('sanitizes the stats response', () => {
    expect(
      sanitizeStatsMap({ stats: { 'good-id': { downloads: 12.7, likes: -3 }, 'Bad Id': { downloads: 5 }, x: 1 } })
    ).toEqual({ 'good-id': { downloads: 12, likes: 0 } });
  });

  it('sorts by downloads, likes and featured', () => {
    const list = [entry('alpha-one'), entry('beta-two', { featured: true }), entry('gamma-three')];
    const stats = { 'alpha-one': { downloads: 5, likes: 9 }, 'gamma-three': { downloads: 50, likes: 1 } };
    expect(sortDirectoryEntries(list, stats, 'popular').map((e) => e.manifest.id)).toEqual(['gamma-three', 'alpha-one', 'beta-two']);
    expect(sortDirectoryEntries(list, stats, 'liked')[0].manifest.id).toBe('alpha-one');
    expect(sortDirectoryEntries(list, stats, 'featured')[0].manifest.id).toBe('beta-two');
  });

  it('formats counts', () => {
    expect(formatCount(999)).toBe('999');
    expect(formatCount(1234)).toBe('1.2k');
    expect(formatCount(25_000)).toBe('25k');
    expect(formatCount(2_000_000)).toBe('2M');
  });
});

describe('creator profiles', () => {
  it('groups plugins by creator, totals stats and marks popular creators', () => {
    const list = [
      entry('first-plugin', { author: '@ChessFan', submittedBy: 'chessfan-gh' }),
      entry('second-plugin', { author: '@chessfan' }),
      entry('third-plugin', { author: 'Jane', source: { repository: 'https://github.com/jane/plugins', commit: 'abc' } }),
      entry('fourth-plugin', { author: 'Outpost', bundlePath: 'examples/x', moderation: { caseId: 'first-party' } }),
    ];
    const stats = {
      'first-plugin': { downloads: POPULAR_CREATOR_DOWNLOADS - 10, likes: 4 },
      'second-plugin': { downloads: 20, likes: 1 },
      'third-plugin': { downloads: 3, likes: 0 },
      'fourth-plugin': { downloads: 99_999, likes: 50 },
    };
    const creators = buildCreatorProfiles(list, stats);
    const fan = creators.find((c) => c.key === 'lichess:chessfan');
    expect(fan).toMatchObject({
      pluginIds: ['first-plugin', 'second-plugin'],
      totalDownloads: POPULAR_CREATOR_DOWNLOADS + 10,
      totalLikes: 5,
      popular: true,
      url: 'https://lichess.org/@/ChessFan',
    });
    expect(creators.find((c) => c.key === 'github:jane')).toMatchObject({ url: 'https://github.com/jane', popular: false });
    expect(creators.find((c) => c.key === 'official')).toMatchObject({ official: true, popular: false });
  });
});
