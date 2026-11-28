# Lichess Client Plugins

Lichess Client supports extensible, Fair-Play-safe plugins. **Game Review** itself is installed as a built-in default plugin (`game-review`) that you can toggle on or off anytime from **Plugins → Manage Plugins...** (`Ctrl+Shift+P`).

> **Just want custom colors, board, or chess pieces?** Use **Theme Studio** instead — no coding required! See the **[Theme Packs Guide](./THEMES.md)**.
>
> **New to programming?** Check out the optional **[Easy Scripting API Guide](./EASY_SCRIPTING_API.md)** — you can create a working plugin in 3–6 lines of plain-English commands (or with 1-click recipes inside the app). Standard HTML/CSS/JS plugins documented below (and the **[TypeScript SDK](./PLUGIN_SDK.md)**) remain the go-to for full-featured plugins.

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
- `lichess-dom`: Inject `entry.css` and/or `entry.script` on `https://lichess.org` pages. CSS applies everywhere. **Scripts pause during live games and competitive puzzle modes, and start when the game is over.**
- `live-game-qol`: Use the live-game hooks (`LC.onGameStart`, `LC.onMove`, `LC.onLowTime`) and run during live games. Only takes effect for directory plugins that passed moderation, including a maintainer check. Local and `.lcc` copies still pause during games.
- `game-finished-hook`: React to finished games (`LC.onGameFinished`, `LC.addPostGameButton`).
- `review-hook`: Change the built-in Game Review (coach notes, arrows, panels).
- `custom-page`: Provide an in-app UI page (`entry.page`, served at `lichessclient://plugin/<id>/<page>`).
- `storage`: Persist local settings/notes on the user's device.
- `menu`: Appear in the Lichess Client **Plugins** menu.

## LCC Accounts & `.lcc` Plugin Packages

- **LCC Account (Lichess sign-in):** Sign in with your Lichess account inside **Plugins** to put `@your_lichess_username` on plugins you create and export.
- **`.lcc` Plugin Files:** Any installed user plugin can be exported as a single shareable `.lcc` file (**Export `.lcc`**) and imported by any user via **Plugin Browser → + Import File**.
- `.lcc` files are **not reviewed**, and the author name inside them is not signed, so anyone could edit it. Imported plugins are marked "Not reviewed", and their scripts never run during live games. Plugins taken down by moderation are blocked even as renamed copies (matched by file hash).

Calls to hooks your manifest didn't declare are ignored, with a console warning.

## Developing & Testing Locally

1. Open **Plugins → Manage Plugins...** (`Ctrl+Shift+P`) inside Lichess Client and switch to **Create / Submit** in the left sidebar (or click **Plugins → Submit a Plugin...** from the top menu bar).
2. Fill in your plugin name, description, and permissions (no GitHub repo or Lichess sign-in is needed for local testing yet) and click **Create Local Starter Plugin** — or load an existing local folder via **Plugins → Install Plugin from Folder...**.
3. On **Installed Plugins**, click **Open Folder** on your plugin card to edit `manifest.json`, `content.js`, `style.css`, or `index.html` in your favorite editor.
4. **Testing & reloading edits:** After saving a file in your plugin folder, click **← Lichess** and reload the page (`Ctrl+R`) — or toggle your plugin off and back on — to load your updated code. Note that local plugins always pause during live games (Fair-Play protection); test them on the Lichess home page, finished games, or Game Review.

## Submitting Your Plugin to the Community Directory

Read the **[Plugin Rules](./RULES.md)** first. The main rule is that a plugin must never give anyone an unfair advantage.

1. Host your plugin folder (including `manifest.json`) in a public GitHub repository. Use readable source code, not minified.
2. Click **Submit for Review** in **Plugins → Create / Submit**, or open a [Plugin Submission](https://github.com/brizzad/lichess-client/issues/new?template=plugin-submission.yml) issue.
3. Within about an hour, automated moderation (fixed safety rules plus an AI reviewer) posts the result on your issue:
   - **Approved:** published to [`plugins/registry.json`](./registry.json) with every file pinned by SHA-256, and installable from the **Plugin Browser**.
   - **Rejected:** the reasons, file and line, plus a case ID for appeals (Lichess Client Discord ticket or the [appeal form](https://github.com/brizzad/lichess-client/issues/new?template=moderation-appeal.yml)).
   - **Held for maintainer review:** for live-game plugins, plugins that contact non-Lichess servers, or anything the automated review couldn't decide.
4. To update, bump `version` and submit again. Every version is reviewed.
