import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const androidRoot = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(androidRoot, '../..');
const extDistBase = path.join(repoRoot, 'apps/pc-extension/dist-base');
const outDir = path.join(androidRoot, 'assets/review');

// Ensure core + responsive Review UI + Stockfish 19 WASM + Lichess classic sounds are built
execSync('npm run build:core && npm run build:ext', { cwd: repoRoot, stdio: 'inherit' });

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.cpSync(extDistBase, outDir, { recursive: true });

console.log(`[android] Synced embedded Game Review assets -> ${outDir}`);
