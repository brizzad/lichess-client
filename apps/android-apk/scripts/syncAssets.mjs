import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const apkRoot = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(apkRoot, '../..');
const extDistBase = path.join(repoRoot, 'apps/pc-extension/dist-base');
const assetsOut = path.join(apkRoot, 'app/src/main/assets/review');

execSync('npm run build:core && npm run build:ext', { cwd: repoRoot, stdio: 'inherit' });

fs.rmSync(assetsOut, { recursive: true, force: true });
fs.mkdirSync(assetsOut, { recursive: true });
fs.cpSync(extDistBase, assetsOut, { recursive: true });

// Ensure Android launcher icon is bundled from the extension/desktop icon
const iconSrc = path.join(repoRoot, 'apps/desktop/app-assets/icon-512.png');
const fallbackIconSrc = path.join(extDistBase, 'icon-128.png');
const mipmapDir = path.join(apkRoot, 'app/src/main/res/mipmap-xxxhdpi');
fs.mkdirSync(mipmapDir, { recursive: true });
fs.copyFileSync(fs.existsSync(iconSrc) ? iconSrc : fallbackIconSrc, path.join(mipmapDir, 'ic_launcher.png'));

console.log(`[android-apk] Bundled Review UI + Stockfish 19 WASM + Lichess sounds + launcher icon -> ${assetsOut}`);
