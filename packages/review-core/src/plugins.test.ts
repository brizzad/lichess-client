import { describe, it, expect } from 'vitest';
import {
  findRevocation,
  isLiveGameAllowed,
  parseRevocationList,
  BUILTIN_GAME_REVIEW_MANIFEST,
  GAME_REVIEW_PLUGIN_ID,
  buildPluginSubmissionIssueUrl,
  computeDefaultPluginEntry,
  createDefaultBuiltinPlugins,
  createLccPackage,
  escapeHtml,
  isSafeRelativePluginPath,
  isTrustedRegistryRawUrl,
  isValidPluginId,
  slugifyPluginId,
  validateLccPackage,
  validatePluginManifest,
} from './plugins.js';

describe('Plugin Manifest & Submission Helpers', () => {
  it('validates the built-in Game Review plugin manifest', () => {
    const result = validatePluginManifest(BUILTIN_GAME_REVIEW_MANIFEST);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.manifest?.id).toBe(GAME_REVIEW_PLUGIN_ID);
    expect(result.manifest?.builtin).toBe(true);
    expect(result.manifest?.defaultEnabled).toBe(true);
  });

  it('creates default builtin plugins with Game Review enabled by default', () => {
    const defaults = createDefaultBuiltinPlugins('2026-01-01T00:00:00.000Z');
    expect(defaults).toHaveLength(1);
    expect(defaults[0].manifest.id).toBe('game-review');
    expect(defaults[0].enabled).toBe(true);
    expect(defaults[0].builtin).toBe(true);
    expect(defaults[0].source).toBe('builtin');
  });

  it('rejects invalid plugin manifests, path traversal, and non-https URLs', () => {
    const res = validatePluginManifest({
      id: '../Evil',
      name: 'X',
      version: 'latest',
      author: '',
      description: 'short',
      category: 'invalid-cat',
      permissions: ['root-access'],
      homepage: 'http://insecure.example.com',
      repository: 'javascript:alert(1)',
      entry: { css: '../../etc/passwd' },
    });
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(7);
  });

  it('slugifies plugin names into valid plugin IDs', () => {
    const slug = slugifyPluginId('Zen Focus Theme!!');
    expect(slug).toBe('zen-focus-theme');
    expect(isValidPluginId(slug)).toBe(true);
  });

  it('validates safe relative plugin paths', () => {
    expect(isSafeRelativePluginPath('style.css')).toBe(true);
    expect(isSafeRelativePluginPath('assets/theme.css')).toBe(true);
    expect(isSafeRelativePluginPath('../secret.js')).toBe(false);
    expect(isSafeRelativePluginPath('/etc/passwd')).toBe(false);
    expect(isSafeRelativePluginPath('C:\\Windows\\system.ini')).toBe(false);
  });

  it('builds a pre-filled GitHub submission issue-form URL', () => {
    const url = buildPluginSubmissionIssueUrl({
      id: 'zen-focus-theme',
      name: 'Zen Focus Theme',
      repository: 'https://github.com/chessdev/zen-focus-theme',
      pluginPath: 'plugin',
    });
    const parsed = new URL(url);
    expect(url.startsWith('https://github.com/brizzad/lichess-client/issues/new?')).toBe(true);
    expect(parsed.searchParams.get('template')).toBe('plugin-submission.yml');
    expect(parsed.searchParams.get('plugin-id')).toBe('zen-focus-theme');
    expect(parsed.searchParams.get('repository')).toBe('https://github.com/chessdev/zen-focus-theme');
    expect(parsed.searchParams.get('plugin-path')).toBe('plugin');
    expect(parsed.searchParams.has('git-ref')).toBe(false);
  });

  it('matches revocations by id+version and by file hash, and parses revoked.json defensively', () => {
    const hash = 'a'.repeat(64);
    const list = parseRevocationList({
      schemaVersion: 1,
      revoked: [
        { id: 'bad-plugin', versions: ['1.0.0'], fileHashes: { 'content.js': hash }, caseId: 'LCM-1', reason: 'cheating' },
        { id: 'NOT VALID', caseId: 'x' },
        null,
      ],
    });
    expect(list).toHaveLength(1);
    expect(findRevocation({ id: 'bad-plugin', version: '1.0.0' }, {}, list)?.caseId).toBe('LCM-1');
    expect(findRevocation({ id: 'bad-plugin', version: '1.0.1' }, {}, list)).toBeNull();
    // A renamed copy of the same code is still caught by its hash
    expect(findRevocation({ id: 'renamed-copy', version: '9.9.9' }, { 'main.js': hash }, list)?.caseId).toBe('LCM-1');
    expect(parseRevocationList('garbage')).toEqual([]);
  });

  it('only lets moderated, untampered directory plugins with live-game-qol run during live games', () => {
    const manifest = validatePluginManifest({
      id: 'low-time-chime',
      name: 'Low Time Chime',
      version: '1.0.0',
      author: 'x',
      description: 'Plays a chime when your clock is low.',
      category: 'utility',
      permissions: ['lichess-dom', 'live-game-qol'],
      entry: { script: 'content.js' },
    }).manifest!;
    const reviewed = { 'content.js': 'b'.repeat(64), 'manifest.json': 'c'.repeat(64) };
    const base = { manifest, source: 'registry' as const, reviewedHashes: reviewed, installedHashes: { ...reviewed }, moderated: true };
    expect(isLiveGameAllowed(base)).toBe(true);
    expect(isLiveGameAllowed({ ...base, source: 'local' })).toBe(false);
    expect(isLiveGameAllowed({ ...base, moderated: false })).toBe(false);
    expect(isLiveGameAllowed({ ...base, installedHashes: { ...reviewed, 'content.js': 'd'.repeat(64) } })).toBe(false);
    expect(isLiveGameAllowed({ ...base, installedHashes: { ...reviewed, 'extra.js': 'e'.repeat(64) } })).toBe(false);
    expect(
      isLiveGameAllowed({ ...base, manifest: { ...manifest, permissions: ['lichess-dom'] } })
    ).toBe(false);
  });

  it('creates and validates .lcc plugin packages and rejects unsafe paths', () => {
    const manifestRes = validatePluginManifest({
      id: 'low-time-glow',
      name: 'Low Time Glow',
      version: '1.0.0',
      author: '@chessplayer',
      description: 'Flashes a red board glow when clock drops under 15 seconds.',
      category: 'utility',
      permissions: ['lichess-dom', 'live-game-qol'],
      entry: { script: 'content.js' },
    });
    expect(manifestRes.valid).toBe(true);
    const pkg = createLccPackage(
      manifestRes.manifest!,
      { 'content.js': "LC.onLowTime(15, () => LC.playTone('alert'));" },
      {
        lichessId: 'chessplayer',
        username: 'ChessPlayer',
        url: 'https://lichess.org/@/ChessPlayer',
        verifiedAt: '2026-01-01T00:00:00.000Z',
      }
    );
    const validPkg = validateLccPackage(pkg);
    expect(validPkg.valid).toBe(true);
    expect(validPkg.pkg?.publisher?.username).toBe('ChessPlayer');

    const badPkg = validateLccPackage({
      ...pkg,
      files: { '../escape.js': 'evil()' },
    });
    expect(badPkg.valid).toBe(false);

    const nullBytePkg = validateLccPackage({
      ...pkg,
      files: { 'content.js': 'ok\0evil' },
    });
    expect(nullBytePkg.valid).toBe(false);

    const validHash = 'a'.repeat(64);
    const pkgWithIntegrity = createLccPackage(
      manifestRes.manifest!,
      { 'content.js': "LC.onLowTime(15, () => LC.playTone('alert'));" },
      null,
      { 'content.js': validHash }
    );
    expect(validateLccPackage(pkgWithIntegrity).valid).toBe(true);

    const badIntegrityPkg = validateLccPackage({
      ...pkg,
      integrity: { algorithm: 'sha256', files: { 'content.js': 'not-a-sha256' } },
    });
    expect(badIntegrityPkg.valid).toBe(false);
  });

  it('restricts remote registry downloads to trusted raw GitHub URLs and escapes HTML', () => {
    expect(
      isTrustedRegistryRawUrl(
        'https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/examples/zen-focus-theme'
      )
    ).toBe(true);
    expect(isTrustedRegistryRawUrl('https://evil.example.com/plugin')).toBe(false);
    expect(isTrustedRegistryRawUrl('http://raw.githubusercontent.com/a/b/c')).toBe(false);
    expect(isTrustedRegistryRawUrl('https://user:pass@raw.githubusercontent.com/a/b/c')).toBe(false);
    expect(isTrustedRegistryRawUrl('https://raw.githubusercontent.com/only-two/segments')).toBe(false);

    expect(escapeHtml('<script>alert("xss" & \'1\')</script>')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;'
    );
  });

  it('computes default manifest entry points for review-hook, easy script, and custom-page plugins', () => {
    expect(computeDefaultPluginEntry(['review-hook', 'storage'], false)).toEqual({ script: 'content.js' });
    expect(computeDefaultPluginEntry(['lichess-dom'], false)).toEqual({ css: 'style.css', script: 'content.js' });
    expect(computeDefaultPluginEntry(['lichess-dom', 'game-finished-hook'], true)).toEqual({ script: 'content.js' });
    expect(computeDefaultPluginEntry(['custom-page', 'menu'], false)).toEqual({ page: 'index.html' });
    expect(computeDefaultPluginEntry(['storage'], false)).toBeUndefined();
  });

  it('hardens live-game integrity checks, revocation hash matching, and safe relative paths', () => {
    const manifest = {
      id: 'live-qol-test',
      name: 'Live QoL',
      version: '1.0.0',
      author: 'Tester',
      description: 'Test plugin',
      category: 'utility' as const,
      permissions: ['live-game-qol' as const],
      entry: { script: 'content.js' },
      fairPlaySafe: true as const,
    };

    // Deleting a reviewed file must not pass live-game integrity check
    expect(
      isLiveGameAllowed({
        manifest,
        source: 'registry',
        moderated: true,
        reviewedHashes: { 'manifest.json': 'aaa', 'content.js': 'bbb' },
        installedHashes: { 'content.js': 'bbb' },
      })
    ).toBe(false);

    // Prototype key in installedHashes must not throw
    expect(
      isLiveGameAllowed({
        manifest,
        source: 'registry',
        moderated: true,
        reviewedHashes: { 'content.js': 'bbb' },
        installedHashes: { toString: 'bbb' },
      })
    ).toBe(false);

    // Uppercase revoked file hash still matches lowercase installed hash
    const hit = findRevocation(
      { id: 'renamed-copy', version: '1.0.0' },
      { 'content.js': 'deadbeef' },
      [
        {
          id: 'original-bad',
          fileHashes: { 'content.js': 'DEADBEEF' },
          caseId: 'case-1',
          reason: 'Cheating',
          revokedAt: '2026-01-01T00:00:00Z',
        },
      ]
    );
    expect(hit?.caseId).toBe('case-1');

    // Reject untrimmed paths and prototype pollution segments
    expect(isSafeRelativePluginPath(' content.js')).toBe(false);
    expect(isSafeRelativePluginPath('__proto__/evil.js')).toBe(false);
    expect(isSafeRelativePluginPath('constructor/evil.js')).toBe(false);
    expect(isSafeRelativePluginPath('src/content.js')).toBe(true);
  });
});
