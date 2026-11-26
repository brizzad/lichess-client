import { describe, it, expect } from 'vitest';
import {
  BUILTIN_GAME_REVIEW_MANIFEST,
  GAME_REVIEW_PLUGIN_ID,
  buildPluginSubmissionIssueUrl,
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

  it('builds a GitHub submission issue URL with embedded manifest JSON', () => {
    const url = buildPluginSubmissionIssueUrl({
      id: 'zen-focus-theme',
      name: 'Zen Focus Theme',
      version: '1.0.0',
      author: 'chessdev',
      description: 'Clean distraction-free styling for Lichess boards and sidebars.',
      category: 'theme',
      permissions: ['lichess-dom'],
      repository: 'https://github.com/chessdev/zen-focus-theme',
      fairPlaySafe: true,
      entry: { css: 'style.css' },
    });
    expect(url.startsWith('https://github.com/brizzad/lichess-client/issues/new?')).toBe(true);
    expect(url).toContain('plugin-submission.yml');
    expect(url).toContain('zen-focus-theme');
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
});
