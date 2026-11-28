import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

/**
 * Packages standalone release archives (`.xpi` for Firefox, `.zip` for Chrome)
 * and generates Firefox `updates.json` + Chrome `updates.xml` auto-update manifests.
 */
const extRoot = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(extRoot, '../..');
const releaseDir = path.join(repoRoot, 'release');
fs.mkdirSync(releaseDir, { recursive: true });

const pkg = JSON.parse(fs.readFileSync(path.join(extRoot, 'package.json'), 'utf8'));
const version = pkg.version;
const baseUrl =
  process.env.UPDATE_BASE_URL ??
  'https://github.com/brizzad/lichess-client/releases/latest/download';

// Build both browser targets first
execSync('node scripts/build.mjs all', { cwd: extRoot, stdio: 'inherit' });

const firefoxXpi = path.join(releaseDir, `lichess-client-${version}-firefox.xpi`);
const chromeZip = path.join(releaseDir, `lichess-client-${version}-chrome.zip`);

execSync(`cd "${path.join(extRoot, 'dist-firefox')}" && zip -qr "${firefoxXpi}" .`);
execSync(`cd "${path.join(extRoot, 'dist-chrome')}" && zip -qr "${chromeZip}" .`);

// Firefox native self-hosted auto-update manifest
const updatesJson = {
  addons: {
    'lichess-client@brizzad.github.io': {
      updates: [
        {
          version,
          update_link: `${baseUrl}/lichess-client-${version}-firefox.xpi`,
          applications: {
            gecko: { strict_min_version: '121.0' },
          },
        },
      ],
    },
  },
};
fs.writeFileSync(path.join(releaseDir, 'updates.json'), JSON.stringify(updatesJson, null, 2));

// Chrome self-hosted auto-update XML template
const updatesXml = `<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='lichess-client-extension-id'>
    <updatecheck codebase='${baseUrl}/lichess-client-${version}-chrome.crx' version='${version}' />
  </app>
</gupdate>
`;
fs.writeFileSync(path.join(releaseDir, 'updates.xml'), updatesXml);

console.log(`[package-release] Generated:\n  ${firefoxXpi}\n  ${chromeZip}\n  ${path.join(releaseDir, 'updates.json')}\n  ${path.join(releaseDir, 'updates.xml')}`);
