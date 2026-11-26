import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { build as esbuild } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(root, '../..');
const canonicalIconsDir = path.join(repoRoot, 'assets/icons');
const targetArg = process.argv[2] ?? 'all';
const targets = targetArg === 'all' ? ['chrome', 'firefox'] : [targetArg];

// 1. Build React UI pages (review.html, popup.html, plugins.html) via Vite
execSync('npx vite build', { cwd: root, stdio: 'inherit' });

const baseDir = path.join(root, 'dist-base');

// 2. Bundle background & content scripts with esbuild (self-contained for MV3)
await esbuild({
  entryPoints: [path.join(root, 'src/background/watcher.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: path.join(baseDir, 'background.js'),
});

await esbuild({
  entryPoints: [path.join(root, 'src/content/lichessInject.ts')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  outfile: path.join(baseDir, 'content.js'),
});

// 3. Copy Stockfish 19 Lite Single-Threaded WASM into dist-base/engine/
const stockfishBinDir = path.join(repoRoot, 'node_modules/stockfish/bin');
const engineOutDir = path.join(baseDir, 'engine');
fs.mkdirSync(engineOutDir, { recursive: true });
fs.copyFileSync(
  path.join(stockfishBinDir, 'stockfish-19-lite-single.js'),
  path.join(engineOutDir, 'stockfish-19-lite-single.js')
);
fs.copyFileSync(
  path.join(stockfishBinDir, 'stockfish-19-lite-single.wasm'),
  path.join(engineOutDir, 'stockfish-19-lite-single.wasm')
);

// 4. Copy official Lichess mobile app logo icons into dist-base/
for (const sz of [16, 48, 128]) {
  const src = path.join(canonicalIconsDir, `icon-${sz}.png`);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing canonical Lichess mobile icon: ${src}`);
  }
  fs.copyFileSync(src, path.join(baseDir, `icon-${sz}.png`));
}
fs.copyFileSync(path.join(baseDir, 'icon-128.png'), path.join(baseDir, 'icon.png'));

// 5. Emit standalone dist-chrome/ and/or dist-firefox/
for (const browser of targets) {
  const outDir = path.join(root, `dist-${browser}`);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.cpSync(baseDir, outDir, { recursive: true });

  const manifestSrc = path.join(root, `manifest.${browser}.json`);
  fs.copyFileSync(manifestSrc, path.join(outDir, 'manifest.json'));
  console.log(`[pc-extension] Built standalone ${outDir} (with Stockfish 19 WASM + Lichess mobile logo)`);
}
