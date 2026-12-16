# Outpost Plugins

Outpost supports extensible, Fair-Play-safe plugins. **Game Review** itself is installed as a built-in default plugin (`game-review`) that you can toggle on or off anytime from **Plugins → Manage Plugins...** (`Ctrl+Shift+P`).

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
- `live-game-qol`: Use the live-game hooks (`Outpost.onGameStart`, `Outpost.onMove`, `Outpost.onLowTime`) and run during live games. Only takes effect for directory plugins that passed moderation, including a maintainer check. Local and `.lcc` copies still pause during games.
- `game-finished-hook`: React to finished games (`Outpost.onGameFinished`, `Outpost.addPostGameButton`).
- `review-hook`: Change the built-in Game Review (coach notes, arrows, panels).
- `custom-page`: Provide an in-app UI page (`entry.page`, served at `lichessclient://plugin/<id>/<page>`).
- `storage`: Persist local settings/notes on the user's device.
- `menu`: Appear in the Outpost **Plugins** menu.
- `network`: Use `Outpost.net.fetch` and `Outpost.net.socket` to reach the servers listed in `"hosts"`. Lichess pages can't connect to other servers themselves, so this is the way to talk to your own API, Twitch, Discord webhooks, or a local tool such as OBS.
- `background`: Run `entry.background` all the time while Outpost is open (desktop app).
- `notifications`: Show system notifications with `Outpost.notify`.

Full plugins (internet, background scripts, shared data, messaging, bundled libraries and assets) are described in [PLUGIN_SDK.md](./PLUGIN_SDK.md#full-plugins).

## LCC Accounts & `.lcc` Plugin Packages

- **LCC Account (Lichess sign-in):** Sign in with your Lichess account inside **Plugins** to put `@your_lichess_username` on plugins you create and export.
- **`.lcc` Plugin Files:** Any installed user plugin can be exported as a single shareable `.lcc` file (**Export `.lcc`**) and imported by any user via **Plugin Browser → + Import File**.
- `.lcc` files are **not reviewed**, and the author name inside them is not signed, so anyone could edit it. Imported plugins are marked "Not reviewed", and their scripts never run during live games. Plugins taken down by moderation are blocked even as renamed copies (matched by file hash).

Calls to hooks your manifest didn't declare are ignored, with a console warning.

## Developing & Testing Locally

1. Open **Plugins → Manage Plugins...** (`Ctrl+Shift+P`) inside Outpost and switch to **Create / Submit** in the left sidebar (or click **Plugins → Submit a Plugin...** from the top menu bar).
2. Fill in your plugin name, description, and permissions (no GitHub repo or Lichess sign-in is needed for local testing yet) and click **Create Local Starter Plugin** — or load an existing local folder via **Plugins → Install Plugin from Folder...**.
3. On **Installed Plugins**, click **Open Folder** on your plugin card to edit `manifest.json`, `content.js`, `style.css`, or `index.html` in your favorite editor.
4. **Testing & reloading edits:** In the desktop app, saving any file in a local plugin's folder reloads the page it runs on (Lichess, Game Review or the plugin's own page). It never reloads Lichess while you're playing a game. In the browser extension, reload the page yourself (`Ctrl+R`). Local plugins always pause during live games (Fair-Play protection), so test them on the Lichess home page, finished games, or Game Review.

## Developer tools

From a clone of the Outpost repository (`npm install && npm run build:core` once):

| Command | What it does |
|---|---|
| `npm run outpost -- new-plugin <folder> [--type easy\|css\|page\|full] [--name "My Plugin"]` | Starts a plugin: `manifest.json`, starter code, a README, and (for `easy` and `full`) `outpost.d.ts` for editor autocomplete. `full` adds a background script, a page and network hosts (see [Full plugins](./PLUGIN_SDK.md#full-plugins)) |
| `npm run outpost -- check-plugin <folder>` | Validates `manifest.json` the way the app does and runs the directory's fixed safety rules (the same ones the moderation bot uses, without the AI review). Exits non-zero on blocking problems, so it works in CI |
| `npm run outpost -- new-theme <folder>` | Starts a theme pack folder (see [THEMES.md](./THEMES.md)) |
| `npm run outpost -- check-theme <folder\|pack.zip>` | Imports a theme pack exactly like Theme Manager and lists problems |
| `npm run outpost -- pack-theme <folder> [out.zip]` | Zips a theme pack folder, after checking it |

**Editor support:**
- Add `"$schema": "https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/manifest.schema.json"` to `manifest.json` for autocomplete and error checking ([manifest.schema.json](./manifest.schema.json)).
- Copy [outpost.d.ts](./outpost.d.ts) next to `content.js` and put `/// <reference path="outpost.d.ts" />` on its first line. Every `Outpost.*` command then autocompletes with its docs, even in plain JavaScript. `.d.ts` files are allowed in submitted plugins because they never run.

## Submitting Your Plugin to the Community Directory

Read the **[Plugin Rules](./RULES.md)** first. The main rule is that a plugin must never give anyone an unfair advantage.

1. Host your plugin folder (including `manifest.json`) in a public GitHub repository. Use readable source code, not minified.
2. Click **Submit for Review** in **Plugins → Create / Submit**, or open a [Plugin Submission](https://github.com/brizzad/lichess-client/issues/new?template=plugin-submission.yml) issue.
3. Within about an hour, automated moderation (fixed safety rules plus an AI reviewer) posts the result on your issue:
   - **Approved:** published to [`plugins/registry.json`](./registry.json) with every file pinned by SHA-256, and installable from the **Plugin Browser**.
   - **Rejected:** the reasons, file and line, plus a case ID for appeals (Outpost Discord ticket or the [appeal form](https://github.com/brizzad/lichess-client/issues/new?template=moderation-appeal.yml)).
   - **Held for maintainer review:** for live-game plugins, plugins that contact non-Lichess servers, or anything the automated review couldn't decide.
4. To update, bump `version` and submit again. Every version is reviewed.

### Credit, downloads and likes

The directory shows each plugin's download and like counts and links to a page for its creator, with all their plugins and their totals. Creators whose plugins pass 1,000 downloads in total get a **Popular creator** badge.

To link your creator page to your Lichess profile (and show your Outpost profile picture and badges), set `author` in `manifest.json` to your Lichess username with an `@`, for example `"author": "@your_lichess_name"`. Signing in with Lichess in **Plugins** does this for you.

### Install links

Each directory plugin can be installed with a link: `outpost://install/<plugin-id>`. Opening it in the desktop or Android app shows the plugin and asks the user to confirm. Only reviewed directory plugins can be installed this way. Pawnshop, the planned website for every Outpost mod, will use these links on its Install buttons.
