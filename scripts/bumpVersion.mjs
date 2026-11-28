import fs from 'node:fs';
import path from 'node:path';

const newVersion = process.argv[2]?.trim();
if (!newVersion || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(newVersion)) {
  console.error('Usage: node scripts/bumpVersion.mjs <semver>  (e.g. 0.1.13)');
  process.exit(1);
}

const repoRoot = path.resolve(import.meta.dirname, '..');

const jsonFiles = [
  'package.json',
  'apps/desktop/package.json',
  'apps/pc-extension/package.json',
  'apps/pc-extension/manifest.chrome.json',
  'apps/pc-extension/manifest.firefox.json',
];

for (const relPath of jsonFiles) {
  const fullPath = path.join(repoRoot, relPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const parsed = JSON.parse(raw);
  parsed.version = newVersion;
  fs.writeFileSync(fullPath, JSON.stringify(parsed, null, 2) + '\n', 'utf8');
}

const gradlePath = path.join(repoRoot, 'apps/android-apk/app/build.gradle.kts');
const gradleSrc = fs.readFileSync(gradlePath, 'utf8');
const codeMatch = gradleSrc.match(/versionCode\s*=\s*(\d+)/);
if (!codeMatch) {
  console.error('Could not find versionCode in apps/android-apk/app/build.gradle.kts');
  process.exit(1);
}
const nextCode = Number(codeMatch[1]) + 1;
const updatedGradle = gradleSrc
  .replace(/versionCode\s*=\s*\d+/, `versionCode = ${nextCode}`)
  .replace(/versionName\s*=\s*"[^"]+"/, `versionName = "${newVersion}"`);
fs.writeFileSync(gradlePath, updatedGradle, 'utf8');

console.log(`Bumped all manifests to v${newVersion} and Android versionCode to ${nextCode}.`);
