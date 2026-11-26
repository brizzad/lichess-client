# Lichess Client

A **100% free, standalone, extensible Lichess desktop & mobile client** with built-in Chess.com-style **Game Review**, **Stockfish 19**, **Lichess classic sound effects**, and **automatic updates**.

## Standalone Desktop App (Linux & Windows — Auto-Updating)

- **Linux:** `releases/linux/LichessClient-0.1.0-linux-x86_64.AppImage` (or run `releases/linux/Install-LichessClient.sh`)
- **Windows:** `releases/windows/LichessClient-0.1.0-windows-portable.exe` (1-click standalone executable)

It opens `lichess.org` in a native app window with persistent login. Finish any game (or open a past game) and click the green **Game Review** button to review right inside the same window — click **← Back to Lichess** (or press `Alt+B`) to return.

### Plugins & Toggleable Game Review
Lichess Client includes an extensible **Plugins** system (**Plugins → Manage Plugins...** or `Ctrl+Shift+P`):
- **Game Review** is installed by default as a built-in plugin and can be toggled on or off anytime.
- **Community Directory**: Browse and install Fair-Play-safe community plugins (themes, study tools, custom pages) or install local plugin folders.
- **Submit a Plugin**: Use the built-in **Submit a Plugin** form (or see [`plugins/README.md`](plugins/README.md)) to validate your `manifest.json`, scaffold a starter plugin locally, and submit it to the community directory.
- **Optional Easy Scripting API**: Non-programmers can build plugins in just a few plain-English lines (e.g. `LC.hide('chat')`, `LC.onGameFinished(...)`) using the optional **[Easy Scripting API Guide](plugins/EASY_SCRIPTING_API.md)** or the in-app recipe builder.

### Auto-Updates
Lichess Client checks GitHub Releases (`brizzad/lichess-client`) automatically on startup and every 4 hours (or manually via **Lichess Client → Check for Updates...**). Updates download silently in the background and install on restart without requiring manual reinstallation.

To build and publish a new release:
```bash
npm --workspace @lichessreview/desktop run package:all
node apps/pc-extension/scripts/packageRelease.mjs
node scripts/assembleReleases.mjs
gh release create v0.1.1 releases/github-release-assets/* --repo brizzad/lichess-client --title "Lichess Client v0.1.1" --generate-notes
```
