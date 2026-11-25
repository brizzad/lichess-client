# Lichess Client

A **100% free, standalone, extensible Lichess desktop & mobile client** with built-in Chess.com-style **Game Review**, **Stockfish 19**, **Lichess classic sound effects**, and **automatic updates**.

## Standalone Desktop App (Linux & Windows — Auto-Updating)

- **Linux:** `releases/linux/LichessClient-0.1.0-linux-x86_64.AppImage` (or run `releases/linux/Install-LichessClient.sh`)
- **Windows:** `releases/windows/LichessClient-0.1.0-windows-portable.exe` (1-click standalone executable)

It opens `lichess.org` in a native app window with persistent login. Finish any game (or open a past game) and click the green **Game Review** button to review right inside the same window — click **← Back to Lichess** (or press `Alt+B`) to return.

### Auto-Updates
Lichess Client checks GitHub Releases (`brizzad/lichess-client`) automatically on startup and every 4 hours (or manually via **Lichess Client → Check for Updates...**). Updates download silently in the background and install on restart without requiring manual reinstallation.

To build and publish a new release:
```bash
npm --workspace @lichessreview/desktop run package:all
node apps/pc-extension/scripts/packageRelease.mjs
node scripts/assembleReleases.mjs
gh release create v0.1.1 releases/github-release-assets/* --repo brizzad/lichess-client --title "Lichess Client v0.1.1" --generate-notes
```
