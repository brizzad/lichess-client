import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const apkRoot = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(apkRoot, '../..');
const extDistBase = path.join(repoRoot, 'apps/pc-extension/dist-base');
const canonicalIconsDir = path.join(repoRoot, 'assets/icons');
const assetsOut = path.join(apkRoot, 'app/src/main/assets/review');
const resDir = path.join(apkRoot, 'app/src/main/res');

execSync('npm run build:core && npm run build:ext', { cwd: repoRoot, stdio: 'inherit' });

fs.rmSync(assetsOut, { recursive: true, force: true });
fs.mkdirSync(assetsOut, { recursive: true });
fs.cpSync(extDistBase, assetsOut, { recursive: true });

// The plugin runtime (fair-play gate + Easy API) is packaged in the APK and loaded by Kotlin.
// The web page never supplies it, so page code can't swap in a gate that always says "safe".
const core = await import(pathToFileURL(path.join(repoRoot, 'packages/review-core/dist/index.js')).href);
fs.writeFileSync(path.join(assetsOut, 'plugin-runtime.js'), core.buildEasyPluginApiRuntimeScript());
fs.writeFileSync(
  path.join(assetsOut, 'avatar-runtime.js'),
  core.buildLichessAvatarInjectorScript({
    enabled: true,
    serviceUrl: core.DEFAULT_AVATAR_SERVICE_URL,
  })
);

// Ensure Android launcher icons use the official Lichess mobile app logo across all densities
const densityMap = [
  ['mipmap-mdpi', 'icon-48.png'],
  ['mipmap-hdpi', 'icon-128.png'],
  ['mipmap-xhdpi', 'icon-128.png'],
  ['mipmap-xxhdpi', 'icon-192.png'],
  ['mipmap-xxxhdpi', 'icon-512.png'],
];

for (const [folder, file] of densityMap) {
  const src = path.join(canonicalIconsDir, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing canonical Lichess mobile icon: ${src}`);
  }
  const dir = path.join(resDir, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(src, path.join(dir, 'ic_launcher.png'));
}

console.log(
  `[android-apk] Bundled Review UI + Stockfish 19 WASM + Lichess sounds + Lichess mobile launcher icons -> ${assetsOut}`
);
