# Agent Guidelines

## Releases & Pushing Updates
- **No confirmation required for pushing updates:** You do **not** need to ask the user for confirmation before bumping versions, building release artifacts, pushing git commits to `origin`, or publishing GitHub Releases (`gh release create` / `gh release upload`) on `brizzad/lichess-client`.
- Whenever publishing a new Android update:
  1. Increment `versionCode` and bump `versionName` in `apps/android-apk/app/build.gradle.kts`, and keep `version` in `package.json`, `apps/desktop/package.json`, and `apps/pc-extension/{package.json,manifest.chrome.json,manifest.firefox.json}` in sync.
  2. Run `npm test` and typechecks before releasing.
  3. Build the APK (`npm run package:android`) and attach `release/android/Outpost-<version>-android.apk` to the GitHub Release so installed Android clients receive the in-app auto-update.

## Windows portable auto-update
- Installed Windows portable copies update themselves (`apps/desktop/src/portableUpdater.ts`): they scan the 30 most recent published GitHub Releases of `brizzad/lichess-client` for the highest-version asset named `Outpost-<version>-windows-portable.exe` (the version is read from the file name), verify it (GitHub's SHA-256 digest when present, plus size and EXE-header checks), swap it in on restart, and roll back automatically if the new version doesn't start (that version is then skipped, so ship a higher version with the fix).
- Fallbacks so users are never stuck: GitHub API failure → the `releases/latest` redirect; read-only folder or repeated install failures → the new .exe is saved to the user's Downloads with instructions. Escape hatch: commit `update-feed.json` to `main` as `{"windowsPortable":{"version":"x.y.z","url":"https://…","sha256":"<hex>"}}` to point every copy at a build hosted anywhere (checksum required).
- The updater starts first thing in `app.whenReady` so a startup bug elsewhere can't block updates. Keep it that way.
- So every Windows release must: bump the version (`npm run bump:version -- <version>`), build with `npm --workspace @lichessreview/desktop run package:win:portable`, and attach `release/desktop/Outpost-<version>-windows-portable.exe` to a published (not draft / prerelease) release tagged `v<version>`. Never rename the asset.
- The Linux AppImage uses electron-updater and needs `latest-linux.yml` + the AppImage on the same release.
