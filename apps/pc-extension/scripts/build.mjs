import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execSync } from 'node:child_process';
import { build as esbuild } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(root, '../..');
const targetArg = process.argv[2] ?? 'all';
const targets = targetArg === 'all' ? ['chrome', 'firefox'] : [targetArg];

/**
 * Generates a crisp chess-board green/cream/star PNG icon with zero external deps.
 */
function generateIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.46;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      if (dist > radius) {
        // Transparent outside rounded badge
        rgba[idx + 3] = 0;
        continue;
      }

      // 2x2 chessboard quadrant pattern inside badge
      const qx = x < cx ? 0 : 1;
      const qy = y < cy ? 0 : 1;
      const isLight = (qx + qy) % 2 === 0;

      // Center diamond/star highlight
      const manhattan = Math.abs(dx) + Math.abs(dy);
      if (manhattan < size * 0.22) {
        // Bright gold star center
        rgba[idx] = 247;
        rgba[idx + 1] = 198;
        rgba[idx + 2] = 49;
        rgba[idx + 3] = 255;
      } else if (isLight) {
        // Chess.com-style green
        rgba[idx] = 129;
        rgba[idx + 1] = 182;
        rgba[idx + 2] = 76;
        rgba[idx + 3] = 255;
      } else {
        // Deep charcoal
        rgba[idx] = 48;
        rgba[idx + 1] = 46;
        rgba[idx + 2] = 43;
        rgba[idx + 3] = 255;
      }
    }
  }

  // Encode valid PNG
  const rawScanlines = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    rawScanlines[y * (1 + size * 4)] = 0; // filter type 0
    rgba.copy(rawScanlines, y * (1 + size * 4) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const compressed = zlib.deflateSync(rawScanlines);

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 1. Build React UI pages (review.html, popup.html) via Vite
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

// 4. Generate extension PNG icons
for (const sz of [16, 48, 128]) {
  fs.writeFileSync(path.join(baseDir, `icon-${sz}.png`), generateIconPng(sz));
}
fs.copyFileSync(path.join(baseDir, 'icon-128.png'), path.join(baseDir, 'icon.png'));

// 5. Emit standalone dist-chrome/ and/or dist-firefox/
for (const browser of targets) {
  const outDir = path.join(root, `dist-${browser}`);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.cpSync(baseDir, outDir, { recursive: true });

  const manifestSrc = path.join(root, `manifest.${browser}.json`);
  fs.copyFileSync(manifestSrc, path.join(outDir, 'manifest.json'));
  console.log(`[pc-extension] Built standalone ${outDir} (with Stockfish 19 WASM + icons)`);
}
