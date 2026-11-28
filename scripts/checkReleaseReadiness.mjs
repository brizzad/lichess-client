import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relPath), 'utf8'));
}

const rootPkg = readJson('package.json');
const desktopPkg = readJson('apps/desktop/package.json');
const extPkg = readJson('apps/pc-extension/package.json');
const chromeManifest = readJson('apps/pc-extension/manifest.chrome.json');
const firefoxManifest = readJson('apps/pc-extension/manifest.firefox.json');
const gradleSrc = fs.readFileSync(
  path.join(repoRoot, 'apps/android-apk/app/build.gradle.kts'),
  'utf8'
);

const versionNameMatch = gradleSrc.match(/versionName\s*=\s*"([^"]+)"/);
const versionCodeMatch = gradleSrc.match(/versionCode\s*=\s*(\d+)/);

const versions = {
  'package.json': rootPkg.version,
  'apps/desktop/package.json': desktopPkg.version,
  'apps/pc-extension/package.json': extPkg.version,
  'apps/pc-extension/manifest.chrome.json': chromeManifest.version,
  'apps/pc-extension/manifest.firefox.json': firefoxManifest.version,
  'apps/android-apk/app/build.gradle.kts (versionName)': versionNameMatch?.[1] ?? '(missing)',
};

const uniqueVersions = new Set(Object.values(versions));
let hasErrors = false;

console.log('=== Version Sync Check ===');
for (const [file, ver] of Object.entries(versions)) {
  console.log(`  ${ver.padEnd(10)} ${file}`);
}
if (uniqueVersions.size !== 1) {
  console.error('\nERROR: Versions are out of sync across manifests! Run `npm run bump:version -- <version>` to sync them.');
  hasErrors = true;
} else {
  console.log(`\nOK: All 6 manifests match v${rootPkg.version} (Android versionCode=${versionCodeMatch?.[1] ?? 'missing'}).`);
}

if (!versionCodeMatch || Number(versionCodeMatch[1]) < 1) {
  console.error('ERROR: Invalid or missing Android versionCode in apps/android-apk/app/build.gradle.kts.');
  hasErrors = true;
}

console.log('\n=== Public Release Advisories ===');
const hasKeystore = fs.existsSync(path.join(repoRoot, 'apps/android-apk/keystore.properties'));
console.log(
  hasKeystore
    ? '  [OK]   Android release keystore.properties found locally.'
    : '  [WARN] apps/android-apk/keystore.properties not found (local Android builds will use the debug key).'
);

const modWorkflow = fs.readFileSync(
  path.join(repoRoot, '.github/workflows/plugin-moderation.yml'),
  'utf8'
);
const modEnabled = /^\s*schedule:\s*$/m.test(modWorkflow);
console.log(
  modEnabled
    ? '  [OK]   Plugin moderation hourly schedule is enabled.'
    : '  [INFO] Plugin moderation hourly schedule is currently disabled (enable before public launch).'
);

if (hasErrors) {
  process.exit(1);
}
