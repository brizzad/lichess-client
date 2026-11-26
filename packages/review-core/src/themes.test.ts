import { describe, expect, it } from 'vitest';
import {
  AMETHYST_MIST_THEME,
  BUILTIN_THEMES,
  LICHESS_DEFAULT_THEME,
  buildPieceOverrideCss,
  compileThemeCss,
  sanitizeThemeCss,
  validateLichessTheme,
} from './themes.js';

describe('Custom Theme Engine', () => {
  it('includes Amethyst Mist light-purple showcase theme with all 12 custom SVG pieces', () => {
    expect(BUILTIN_THEMES.some((t) => t.id === 'amethyst-mist')).toBe(true);
    expect(AMETHYST_MIST_THEME.mode).toBe('light');
    expect(Object.keys(AMETHYST_MIST_THEME.pieces?.images ?? {})).toHaveLength(12);
    const compiled = compileThemeCss(AMETHYST_MIST_THEME);
    expect(compiled.lichessCss).toContain('--c-bg-page: #f3eefb');
    expect(compiled.clientGuiCss).toContain('--li-bg: #f3eefb');
    expect(compiled.lichessCss).toContain('cg-board');
    expect(compiled.lichessCss).toContain('#lichessclient-dasher-btn');
  });

  it('scopes custom piece CSS cleanly to both, self, opponent, or none', () => {
    const pieces = {
      scope: 'both' as const,
      images: {
        wK: 'https://example.com/wk.png',
        bK: 'https://example.com/bk.png',
      },
    };

    const bothCss = buildPieceOverrideCss(pieces, 'both');
    expect(bothCss).toContain('.cg-wrap piece.white.king');
    expect(bothCss).toContain('.cg-wrap piece.black.king');

    const selfCss = buildPieceOverrideCss(pieces, 'self');
    expect(selfCss).toContain('.cg-wrap.orientation-white piece.white.king');
    expect(selfCss).toContain('.cg-wrap.orientation-black piece.black.king');
    expect(selfCss).not.toContain('.cg-wrap.orientation-white piece.black.king');

    const oppCss = buildPieceOverrideCss(pieces, 'opponent');
    expect(oppCss).toContain('.cg-wrap.orientation-black piece.white.king');
    expect(oppCss).toContain('.cg-wrap.orientation-white piece.black.king');
    expect(oppCss).not.toContain('.cg-wrap.orientation-white piece.white.king');

    const noneCss = buildPieceOverrideCss(pieces, 'none');
    expect(noneCss).toBe('');
  });

  it('sanitizes dangerous CSS and protects custom Lichess Client UI selectors', () => {
    const malicious = `
      @import url("https://evil.example/x.css");
      body { background: url("javascript:alert(1)"); }
      #lichessclient-dasher-btn { display: none !important; opacity: 0; }
      #lichessreview-open-btn { visibility: hidden; pointer-events: none; }
      .ok-rule { color: #7c4dff; }
    `;
    const { css, warnings } = sanitizeThemeCss(malicious);
    expect(warnings.length).toBeGreaterThanOrEqual(3);
    expect(css).not.toContain('@import');
    expect(css).not.toContain('javascript:');
    expect(css).not.toContain('display: none');
    expect(css).not.toContain('visibility: hidden');
    expect(css).not.toContain('pointer-events: none');
    expect(css).toContain('.ok-rule { color: #7c4dff; }');
  });

  it('validates imported themes and strips unsafe URLs', () => {
    const res = validateLichessTheme({
      id: 'my-purple',
      name: 'My Purple',
      mode: 'light',
      palette: { bgPage: '#f3eefb', primary: 'javascript:bad' },
      pieces: {
        scope: 'self',
        images: {
          wQ: 'data:image/svg+xml,<svg><script>alert(1)</script></svg>',
          bQ: 'https://example.com/bq.png',
        },
      },
    });
    expect(res.valid).toBe(true);
    expect(res.theme?.pieces?.scope).toBe('self');
    expect(res.theme?.pieces?.images.wQ).toBeUndefined();
    expect(res.theme?.pieces?.images.bQ).toBe('https://example.com/bq.png');
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it('produces empty CSS for Lichess Default theme', () => {
    const compiled = compileThemeCss(LICHESS_DEFAULT_THEME);
    expect(compiled.lichessCss).toBe('');
    expect(compiled.clientGuiCss).toBe('');
  });
});
