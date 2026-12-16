import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const version = pkg.version;

const outRoot = path.join(repoRoot, 'releases');
const winOut = path.join(outRoot, 'windows');
const linuxOut = path.join(outRoot, 'linux');
const androidOut = path.join(outRoot, 'android');
const extOut = path.join(outRoot, 'browser-extensions');
const updaterOut = path.join(outRoot, 'github-release-assets');

// Clean and recreate releases/ so only ready-to-share artifacts exist
fs.rmSync(outRoot, { recursive: true, force: true });
for (const dir of [winOut, linuxOut, androidOut, extOut, updaterOut]) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyRequired(srcRel, destDir, destName) {
  const src = path.join(repoRoot, srcRel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing build artifact: ${srcRel}`);
  }
  const dest = path.join(destDir, destName ?? path.basename(src));
  fs.copyFileSync(src, dest);
  return dest;
}

function copyOptional(srcRel, destDir, destName) {
  const src = path.join(repoRoot, srcRel);
  if (!fs.existsSync(src)) return null;
  const dest = path.join(destDir, destName ?? path.basename(src));
  fs.copyFileSync(src, dest);
  return dest;
}

// 1. Windows installers (NSIS auto-updating setup + optional 1-click portable executable)
const winSetup =
  copyOptional(`release/desktop/Outpost-${version}-windows-setup.exe`, winOut) ??
  copyRequired(`release/desktop/Outpost-${version}-windows-portable.exe`, winOut);
const winPortable =
  path.basename(winSetup).includes('portable')
    ? null
    : copyOptional(`release/desktop/Outpost-${version}-windows-portable.exe`, winOut);

// 2. Linux 1-click AppImage (supports automatic in-place updates via electron-updater) + launcher installer
const linuxAppImage = copyRequired(
  `release/desktop/Outpost-${version}-linux-x86_64.AppImage`,
  linuxOut
);
fs.chmodSync(linuxAppImage, 0o755);

const linuxInstallerPath = path.join(linuxOut, 'Install-Outpost.sh');
const linuxInstaller = `#!/usr/bin/env bash
set -euo pipefail

# 1-Click Installer for Outpost on Linux
# Copies the AppImage to ~/.local/bin, installs the app menu launcher icon, and starts Outpost.
# Auto-updates are built in and will update the AppImage automatically when new releases are published.

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
APPIMAGE_NAME="Outpost-${version}-linux-x86_64.AppImage"
SRC_APPIMAGE="\${SCRIPT_DIR}/\${APPIMAGE_NAME}"

if [[ ! -f "\${SRC_APPIMAGE}" ]]; then
  echo "Error: Could not find \${APPIMAGE_NAME} next to this script." >&2
  exit 1
fi

INSTALL_DIR="\${HOME}/.local/bin"
APPS_DIR="\${HOME}/.local/share/applications"
ICONS_DIR="\${HOME}/.local/share/icons/hicolor/512x512/apps"
TARGET_APPIMAGE="\${INSTALL_DIR}/Outpost.AppImage"
DESKTOP_FILE="\${APPS_DIR}/outpost.desktop"

# Remove the launcher, icon and AppImage from before the rename to Outpost.
rm -f "\${INSTALL_DIR}/LichessClient.AppImage" "\${APPS_DIR}/lichess-client.desktop" "\${ICONS_DIR}/lichess-client.png"

mkdir -p "\${INSTALL_DIR}" "\${APPS_DIR}" "\${ICONS_DIR}"
cp -f "\${SRC_APPIMAGE}" "\${TARGET_APPIMAGE}"
chmod +x "\${TARGET_APPIMAGE}"

# Detect whether FUSE2 is available; fall back cleanly to --appimage-extract-and-run if not
EXEC_ARGS=("\${TARGET_APPIMAGE}")
EXEC_CMD="\\"\${TARGET_APPIMAGE}\\""
if ! ldconfig -p 2>/dev/null | grep -q 'libfuse\\.so\\.2' && [[ ! -e /usr/lib/libfuse.so.2 && ! -e /lib/x86_64-linux-gnu/libfuse.so.2 ]]; then
  EXEC_ARGS+=("--appimage-extract-and-run")
  EXEC_CMD="\\"\${TARGET_APPIMAGE}\\" --appimage-extract-and-run"
fi

# Extract embedded Lichess mobile logo icon (prefer 512x512 icon)
TMP_EXTRACT="$(mktemp -d)"
trap 'rm -rf "\${TMP_EXTRACT}"' EXIT
if (cd "\${TMP_EXTRACT}" && "\${TARGET_APPIMAGE}" --appimage-extract '*.png' >/dev/null 2>&1); then
  ICON_FOUND="$(find "\${TMP_EXTRACT}/squashfs-root" -maxdepth 4 -name 'icon-512.png' -o -name 'outpost.png' | head -n 1 || true)"
  if [[ -z "\${ICON_FOUND}" ]]; then
    ICON_FOUND="$(find "\${TMP_EXTRACT}/squashfs-root" -maxdepth 4 -name '*.png' | head -n 1 || true)"
  fi
  if [[ -n "\${ICON_FOUND}" ]]; then
    cp -f "\${ICON_FOUND}" "\${ICONS_DIR}/outpost.png"
  fi
fi

cat > "\${DESKTOP_FILE}" <<EOF
[Desktop Entry]
Name=Outpost
Comment=Outpost for Lichess with built-in Game Review, Stockfish 19, and auto-updates
Exec=\${EXEC_CMD} %U
Icon=outpost
Terminal=false
Type=Application
Categories=Game;BoardGame;
StartupWMClass=Outpost
MimeType=x-scheme-handler/outpost;
EOF

chmod +x "\${DESKTOP_FILE}"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "\${APPS_DIR}" >/dev/null 2>&1 || true
# Let Pawnshop's one-click install links (outpost://install/...) open Outpost.
command -v xdg-mime >/dev/null 2>&1 && xdg-mime default outpost.desktop x-scheme-handler/outpost >/dev/null 2>&1 || true

echo "Outpost installed! Launching now..."
nohup "\${EXEC_ARGS[@]}" >/dev/null 2>&1 &
disown || true
`;
fs.writeFileSync(linuxInstallerPath, linuxInstaller, { mode: 0o755 });

// 3. Android 1-tap APK (optional if not freshly rebuilt)
const androidApk =
  copyOptional(`release/android/Outpost-${version}-android.apk`, androidOut) ??
  copyOptional(`release/android/LichessReview-${version}-android.apk`, androidOut, `Outpost-${version}-android.apk`);

// 4. Optional browser extensions
const firefoxXpi = copyOptional(`release/outpost-${version}-firefox.xpi`, extOut);
const chromeZip = copyOptional(`release/outpost-${version}-chrome.zip`, extOut);

// 5. GitHub Release upload bundle (everything electron-updater needs for automatic updates)
const updaterFiles = [
  copyOptional(`release/desktop/Outpost-${version}-linux-x86_64.AppImage`, updaterOut),
  copyOptional(`release/desktop/Outpost-${version}-linux-x86_64.AppImage.blockmap`, updaterOut),
  copyOptional(`release/desktop/latest-linux.yml`, updaterOut),
  copyOptional(`release/desktop/Outpost-${version}-windows-setup.exe`, updaterOut),
  copyOptional(`release/desktop/Outpost-${version}-windows-setup.exe.blockmap`, updaterOut),
  copyOptional(`release/desktop/Outpost-${version}-windows-portable.exe`, updaterOut),
  copyOptional(`release/desktop/latest.yml`, updaterOut),
  androidApk ? copyOptional(path.relative(repoRoot, androidApk), updaterOut) : null,
  firefoxXpi ? copyOptional(path.relative(repoRoot, firefoxXpi), updaterOut) : null,
  chromeZip ? copyOptional(path.relative(repoRoot, chromeZip), updaterOut) : null,
].filter(Boolean);

// 6. Friend-friendly README
const readme = `# Outpost v${version} — Ready-to-Share Releases

Free, standalone **Outpost** with built-in **Game Review**, **Stockfish 19**, **Lichess classic sound effects**, and **automatic updates**.

---

## Windows (1-Click Portable)

Send **\`windows/Outpost-${version}-windows-portable.exe\`**:
1. **Double-click** \`Outpost-${version}-windows-portable.exe\` — no installer, no admin password, launches immediately.

---

## Linux (1-Click Setup + Auto-Update)

Send the \`linux/\` folder (or just the \`.AppImage\` file):
- **Fastest (1 file):** Double-click \`linux/Outpost-${version}-linux-x86_64.AppImage\` (or run \`chmod +x Outpost-${version}-linux-x86_64.AppImage && ./Outpost-${version}-linux-x86_64.AppImage\`).
- **Add to App Menu / Launcher (1 click):** Run \`./linux/Install-Outpost.sh\` — installs to \`~/.local/bin\`, adds **Outpost** to your app menu, and launches it.
- Future updates download automatically in the background and update the AppImage on restart.

---

## Publishing a New Update (for Maintainers)

1. Bump \`version\` in \`package.json\` and \`apps/desktop/package.json\`.
2. Build all releases: \`npm run package:releases\` (or \`npm --workspace @lichessreview/desktop run package:all && node scripts/assembleReleases.mjs\`).
3. Upload everything in \`releases/github-release-assets/\` to a GitHub Release on \`brizzad/lichess-client\`:
   \`\`\`bash
   gh release create v0.1.1 releases/github-release-assets/* --repo brizzad/lichess-client --title "Outpost v0.1.1" --generate-notes
   \`\`\`
4. All installed Linux & Windows users automatically receive and install the update without reinstalling!
`;
fs.writeFileSync(path.join(outRoot, 'README.md'), readme);

// 7. Generate SHA256SUMS.txt
const filesToHash = [
  winSetup,
  winPortable,
  linuxAppImage,
  linuxInstallerPath,
  androidApk,
  firefoxXpi,
  chromeZip,
].filter(Boolean);

const checksumLines = filesToHash.map((filePath) => {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  const rel = path.relative(outRoot, filePath).split(path.sep).join('/');
  return `${hash}  ${rel}`;
});
fs.writeFileSync(path.join(outRoot, 'SHA256SUMS.txt'), checksumLines.join('\n') + '\n');

console.log(`[releases] Assembled Outpost v${version} releases in ${outRoot}:`);
for (const f of filesToHash) {
  const sizeMb = (fs.statSync(f).size / (1024 * 1024)).toFixed(2);
  console.log(`  - ${path.relative(outRoot, f)} (${sizeMb} MB)`);
}
console.log(`[releases] GitHub auto-update assets (${updaterFiles.length} files) in ${updaterOut}`);
