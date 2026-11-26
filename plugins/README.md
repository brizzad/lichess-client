# Lichess Client Plugins

Lichess Client supports extensible, Fair-Play-safe plugins. **Game Review** itself is installed as a built-in default plugin (`game-review`) that you can toggle on or off anytime from **Plugins → Manage Plugins...** (`Ctrl+Shift+P`).

> **New to programming?** Check out the optional **[Easy Scripting API Guide](./EASY_SCRIPTING_API.md)** — you can create a working plugin in 3–6 lines of plain-English commands (or with 1-click recipes inside the app). Standard HTML/CSS/JS plugins documented below remain the go-to for full-featured plugins.

## Plugin Structure

A plugin is a folder containing a `manifest.json` file plus any optional assets (`style.css`, `content.js`, `index.html`):

```json
{
  "id": "zen-focus-theme",
  "name": "Zen Focus Theme",
  "version": "1.0.0",
  "author": "your-handle",
  "description": "Clean distraction-free styling for Lichess boards and sidebars.",
  "category": "theme",
  "permissions": ["lichess-dom"],
  "entry": {
    "css": "style.css"
  },
  "repository": "https://github.com/you/zen-focus-theme",
  "fairPlaySafe": true
}
```

### Supported Permissions
- `lichess-dom`: Inject `entry.css` and/or `entry.script` on `https://lichess.org` pages (including live games).
- `live-game-qol`: Use live-game QoL hooks (`LC.onGameStart`, `LC.onMove`, `LC.onLowTime`, `LC.addGameButton`, `LC.setBoardStyle`).
- `game-finished-hook`: React to finished/archived games.
- `custom-page`: Provide an in-app UI page (`entry.page`, served at `lichessclient://plugin/<id>/<page>`).
- `storage`: Persist local settings/notes on the user's device.
- `menu`: Appear in the Lichess Client **Plugins** menu.

## LCC Accounts & `.lcc` Plugin Packages

- **LCC Account (Verified via Lichess OAuth2 PKCE):** Sign in with your Lichess account inside **Plugins** (`Sign in to LCC (Lichess)`). Your author identity (`@your_lichess_username`) is verified directly against Lichess so nobody can impersonate another player.
- **`.lcc` Plugin Files:** Any installed user plugin can be exported as a single shareable `.lcc` file (**Export `.lcc`**) and imported in 1 click by any user via **Plugin Browser → + Import `.lcc` File**.

## Developing & Testing Locally

1. Open **Plugins → Submit a Plugin** (`Ctrl+Shift+P`) inside Lichess Client.
2. Fill in your plugin metadata and click **Create & Install Local Starter Plugin**, or load an existing local folder via **Plugins → Install Plugin from Folder...**.
3. Click **Open Folder** on your installed plugin card to edit its files directly.

## Submitting Your Plugin to the Community Directory

1. Host your plugin folder (including `manifest.json`) in a public GitHub repository.
2. Open **Plugins → Submit a Plugin** inside Lichess Client (or open a **Plugin Submission** issue on `brizzad/lichess-client`).
3. Verify your plugin is **Fair Play Safe** (never provides engine moves, evaluations, opening hints, or automation during live games).
4. Once reviewed, your plugin is added to [`plugins/registry.json`](./registry.json) and becomes 1-click installable in Lichess Client's **Community Directory**.
