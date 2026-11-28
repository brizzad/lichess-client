import { describe, expect, it } from 'vitest';
import {
  AMETHYST_MIST_THEME,
  BUILTIN_THEMES,
  LICHESS_DEFAULT_THEME,
  OBSIDIAN_VIOLET_THEME,
  buildPieceOverrideCss,
  compileThemeCss,
  compileThemeStack,
  isSafeThemeImageUrl,
  mergeThemeStack,
  sanitizeThemeCss,
  validateLichessTheme,
  type LichessTheme,
} from './themes.js';
import { buildZipArchive, extractZipArchive, packThemeToZip, unpackThemeFromZip } from './themePackZip.js';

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

  it('merges a Minecraft-style theme stack with top priority winning and lower packs filling gaps', () => {
    const topPieceOnlyPack: LichessTheme = {
      id: 'gold-queen-only',
      name: 'Gold Queen Only',
      author: 'User',
      version: '1.0.0',
      description: 'Only replaces the white queen',
      palette: {},
      pieces: {
        scope: 'both',
        images: {
          wQ: 'https://example.com/gold-wq.png',
        },
      },
    };

    // Stack: top = gold-queen-only, middle = obsidian-violet (dark palette & board, no pieces), bottom = amethyst-mist (12 pieces)
    const merged = mergeThemeStack([topPieceOnlyPack, OBSIDIAN_VIOLET_THEME, AMETHYST_MIST_THEME]);
    expect(merged).not.toBeNull();
    // Palette comes from Obsidian Violet (higher than Amethyst Mist; top pack had empty palette)
    expect(merged!.palette.bgPage).toBe(OBSIDIAN_VIOLET_THEME.palette.bgPage);
    expect(merged!.mode).toBe('dark');
    // White Queen comes from top pack, while White King falls through to Amethyst Mist!
    expect(merged!.pieces?.images.wQ).toBe('https://example.com/gold-wq.png');
    expect(merged!.pieces?.images.wK).toBe(AMETHYST_MIST_THEME.pieces?.images.wK);

    const compiled = compileThemeStack([topPieceOnlyPack, OBSIDIAN_VIOLET_THEME, AMETHYST_MIST_THEME]);
    expect(compiled.lichessCss).toContain('gold-wq.png');
    expect(compiled.lichessCss).toContain(OBSIDIAN_VIOLET_THEME.palette.bgPage!);
  });

  it('packs and unpacks Minecraft-style .zip theme packs and respects deleted files', async () => {
    const zipBytes = packThemeToZip(AMETHYST_MIST_THEME);
    const extracted = await extractZipArchive(zipBytes);
    expect(extracted.has('pack.json')).toBe(true);
    expect(extracted.has('assets/palette.json')).toBe(true);
    expect(extracted.has('assets/board.json')).toBe(true);
    expect(extracted.has('assets/pieces/wK.svg')).toBe(true);
    expect(extracted.has('assets/pieces/wP.svg')).toBe(true);

    // Simulate a user opening the .zip and deleting assets/palette.json and assets/pieces/wP.svg!
    const modifiedEntries = Array.from(extracted.entries())
      .filter(([path]) => path !== 'assets/palette.json' && path !== 'assets/pieces/wP.svg')
      .map(([path, bytes]) => ({ path, bytes }));
    const editedZip = buildZipArchive(modifiedEntries);

    const unpacked = await unpackThemeFromZip(editedZip, 'amethyst-mist.zip');
    expect(unpacked.valid).toBe(true);
    expect(Object.keys(unpacked.theme!.palette)).toHaveLength(0);
    expect(unpacked.theme!.pieces?.images.wP).toBeUndefined();
    expect(unpacked.theme!.pieces?.images.wK).toBeTruthy();
    expect(unpacked.theme!.board?.lightSquare).toBe('#f2eaff');
  });

  it('blocks base64 SVG XSS, CSS comment breakout, and respects higher-pack board colors over lower boardImageUrl', () => {
    const xssSvgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString(
      'base64'
    );
    expect(isSafeThemeImageUrl(`data:image/svg+xml;base64,${xssSvgB64}`)).toBe(false);

    const safeSvgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>').toString(
      'base64'
    );
    expect(isSafeThemeImageUrl(`data:image/svg+xml;base64,${safeSvgB64}`)).toBe(true);

    const breakoutTheme: LichessTheme = {
      ...AMETHYST_MIST_THEME,
      name: 'Evil */ body { display: none; } /*',
    };
    const compiled = compileThemeCss(breakoutTheme);
    expect(compiled.lichessCss).not.toContain('*/ body { display: none; }');

    const lowerImagePack: LichessTheme = {
      ...LICHESS_DEFAULT_THEME,
      id: 'lower-img',
      name: 'Lower Image',
      board: { boardImageUrl: 'https://example.com/board.png' },
    };
    const higherColorPack: LichessTheme = {
      ...LICHESS_DEFAULT_THEME,
      id: 'higher-color',
      name: 'Higher Color',
      board: { lightSquare: '#f0d9b5', darkSquare: '#b58863' },
    };
    const merged = mergeThemeStack([higherColorPack, lowerImagePack]);
    expect(merged?.board?.boardImageUrl).toBeUndefined();
    expect(merged?.board?.lightSquare).toBe('#f0d9b5');
  });
});
