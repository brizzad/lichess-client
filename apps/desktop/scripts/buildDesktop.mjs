import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { build as esbuild } from 'esbuild';

const desktopRoot = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(desktopRoot, '../..');
const extDistBase = path.join(repoRoot, 'apps/pc-extension/dist-base');
const pluginsCatalogSrc = path.join(repoRoot, 'plugins');
const canonicalIconsDir = path.join(repoRoot, 'assets/icons');
const appAssetsDir = path.join(desktopRoot, 'app-assets');
const reviewAssetsOut = path.join(appAssetsDir, 'review');
const pluginsCatalogOut = path.join(appAssetsDir, 'plugins-catalog');

// 1. Ensure review-core and pc-extension dist-base (UI + Stockfish 19 WASM + Lichess sounds) are built
execSync('npm run build:core && npm run build:ext', { cwd: repoRoot, stdio: 'inherit' });

// 2. Copy built Review + Plugins UI + Stockfish 19 WASM + Lichess sounds into apps/desktop/app-assets/review
fs.rmSync(reviewAssetsOut, { recursive: true, force: true });
fs.mkdirSync(appAssetsDir, { recursive: true });
fs.cpSync(extDistBase, reviewAssetsOut, { recursive: true });

// 2a. Copy official Lichess mobile app logo icons (PNG for Linux/window + ICO for Windows)
const icon512Src = path.join(canonicalIconsDir, 'icon-512.png');
const iconIcoSrc = path.join(canonicalIconsDir, 'icon.ico');
if (!fs.existsSync(icon512Src) || !fs.existsSync(iconIcoSrc)) {
  throw new Error(`Missing canonical Lichess mobile icons in ${canonicalIconsDir}`);
}
fs.copyFileSync(icon512Src, path.join(appAssetsDir, 'icon-512.png'));
fs.copyFileSync(iconIcoSrc, path.join(appAssetsDir, 'icon.ico'));

// 2b. Copy bundled community plugin catalog & examples into apps/desktop/app-assets/plugins-catalog
fs.rmSync(pluginsCatalogOut, { recursive: true, force: true });
if (fs.existsSync(pluginsCatalogSrc)) {
  fs.cpSync(pluginsCatalogSrc, pluginsCatalogOut, {
    recursive: true,
    // The moderation decision log is for maintainers/transparency, not for shipping in the app.
    filter: (src) => !src.includes(`${path.sep}moderation-log`),
  });
}

// 3. Bundle Electron main & preload scripts with esbuild (CJS for Electron)
const distDir = path.join(desktopRoot, 'dist');
fs.mkdirSync(distDir, { recursive: true });

await esbuild({
  entryPoints: [path.join(desktopRoot, 'src/main.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  external: ['electron'],
  outfile: path.join(distDir, 'main.js'),
});

await esbuild({
  entryPoints: [path.join(desktopRoot, 'src/preload-lichess.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  external: ['electron'],
  outfile: path.join(distDir, 'preload-lichess.js'),
});

await esbuild({
  entryPoints: [path.join(desktopRoot, 'src/preload-voice.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  external: ['electron'],
  outfile: path.join(distDir, 'preload-voice.js'),
});

console.log('[desktop] Built Electron main + preload + embedded Game Review assets + Lichess mobile logo');
