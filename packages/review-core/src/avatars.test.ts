import { describe, it, expect } from 'vitest';
import {
  buildLichessAvatarInjectorScript,
  decodeAvatarDataUrl,
  detectAvatarImageMime,
  isSafeAvatarServiceUrl,
  normalizeAvatarUsername,
} from './avatars.js';

describe('Avatar utilities', () => {
  it('normalizes valid Lichess usernames and rejects invalid ones', () => {
    expect(normalizeAvatarUsername('@DrNykterstein')).toBe('drnykterstein');
    expect(normalizeAvatarUsername('  Hikaru_99  ')).toBe('hikaru_99');
    expect(normalizeAvatarUsername('a')).toBeNull();
    expect(normalizeAvatarUsername('../evil')).toBeNull();
    expect(normalizeAvatarUsername('has spaces')).toBeNull();
  });

  it('validates avatar service URLs safely', () => {
    expect(isSafeAvatarServiceUrl('https://lichess-client-avatars.workers.dev')).toBe(true);
    expect(isSafeAvatarServiceUrl('http://127.0.0.1:8787')).toBe(true);
    expect(isSafeAvatarServiceUrl('http://localhost:8787')).toBe(true);
    expect(isSafeAvatarServiceUrl('http://evil.example.com')).toBe(false);
    expect(isSafeAvatarServiceUrl('javascript:alert(1)')).toBe(false);
  });

  it('detects PNG, JPEG, and WebP magic bytes and rejects SVG/text', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    const svg = new TextEncoder().encode('<svg onload=alert(1)>');

    expect(detectAvatarImageMime(png)).toBe('image/png');
    expect(detectAvatarImageMime(jpg)).toBe('image/jpeg');
    expect(detectAvatarImageMime(webp)).toBe('image/webp');
    expect(detectAvatarImageMime(svg)).toBeNull();
  });

  it('decodes valid avatar data URLs and rejects SVG or oversized payloads', () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const pngDataUrl = `data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`;
    const res = decodeAvatarDataUrl(pngDataUrl);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.mime).toBe('image/png');
      expect(res.bytes.byteLength).toBe(12);
    }

    const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`;
    expect(decodeAvatarDataUrl(svgDataUrl).ok).toBe(false);

    const fakePngDataUrl = `data:image/png;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
    expect(decodeAvatarDataUrl(fakePngDataUrl).ok).toBe(false);
  });

  it('builds a valid JS injector script with sanitized config', () => {
    const script = buildLichessAvatarInjectorScript({
      enabled: true,
      serviceUrl: 'https://lichess-client-avatars.workers.dev/',
      selfAvatar: {
        username: '@Magnus',
        url: 'https://lichess-client-avatars.workers.dev/v1/avatars/magnus?v=abc',
      },
    });
    expect(script).toContain('"serviceUrl":"https://lichess-client-avatars.workers.dev"');
    expect(script).toContain('"username":"magnus"');
    expect(() => new Function(script)).not.toThrow();

    // Unsafe URLs are stripped, and official chess titles (GM/IM) are never emitted as custom badges
    const unsafe = buildLichessAvatarInjectorScript({
      enabled: true,
      showBadges: true,
      serviceUrl: 'javascript:alert(1)',
      selfAvatar: {
        username: 'magnus',
        url: 'javascript:alert(1)',
        badges: ['GM', 'IM', 'DEV', 'YT', 'TW'],
      },
    });
    expect(unsafe).toContain('"serviceUrl":""');
    expect(unsafe).toContain('"badges":["DEV","YT","TW"]');
    expect(unsafe).not.toContain('"GM"');
    expect(() => new Function(unsafe)).not.toThrow();

    const hostPrefixSpoof = buildLichessAvatarInjectorScript({
      enabled: true,
      serviceUrl: 'https://lichess-client-avatars.brizzad.workers.dev',
      selfAvatar: {
        username: 'magnus',
        url: 'http://localhost.evil.com/avatar.png',
      },
    });
    expect(hostPrefixSpoof).not.toContain('localhost.evil.com');
  });
});
