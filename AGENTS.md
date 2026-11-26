# Agent Guidelines

## Releases & Pushing Updates
- **No confirmation required for pushing updates:** You do **not** need to ask the user for confirmation before bumping versions, building release artifacts, pushing git commits to `origin`, or publishing GitHub Releases (`gh release create` / `gh release upload`) on `brizzad/lichess-client`.
- Whenever publishing a new Android update:
  1. Increment `versionCode` and bump `versionName` in `apps/android-apk/app/build.gradle.kts`, and keep `version` in `package.json`, `apps/desktop/package.json`, and `apps/pc-extension/{package.json,manifest.chrome.json,manifest.firefox.json}` in sync.
  2. Run `npm test` and typechecks before releasing.
  3. Build the APK (`npm run package:android`) and attach `release/android/LichessClient-<version>-android.apk` to the GitHub Release so installed Android clients receive the in-app auto-update.
