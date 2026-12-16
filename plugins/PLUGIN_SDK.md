# Outpost Plugin SDK (`@lichessreview/plugin-sdk`)

Build cross-platform plugins in standard **TypeScript or JavaScript** that run identically on **Linux, Windows, Browser Extensions, and Android mobile** — including modifying the **built-in Game Review plugin**!

## Quick Start

Install or import `@lichessreview/plugin-sdk` (or use the built-in global `OutpostSDK` without a bundler):

```ts
import { definePlugin } from '@lichessreview/plugin-sdk';

definePlugin(
  {
    id: 'my-review-enhancer',
    name: 'My Review Enhancer',
    version: '1.0.0',
  },
  (ctx) => {
    // Platform-aware (linux | windows | macos | android | web)
    if (ctx.platform.isMobile) {
      ctx.ui.overrideThemeVars({ '--li-green': '#76b947' });
    }

    // Modify the built-in Game Review plugin (requires "review-hook" permission)
    ctx.review.modify({
      modifyCoachNote(move) {
        if (move.classification === 'blunder') {
          return {
            explanation: `${move.explanation} — Tip: scan checks & captures before moving.`,
          };
        }
      },
      addBoardArrows(move) {
        if (move.classification === 'brilliant') {
          return [{ orig: move.uci.slice(2, 4), brush: 'yellow' }];
        }
      },
      addPanelSection(move) {
        return {
          title: 'Personal Study Note',
          lines: [`Reviewed ply ${move.ply}: ${move.san} (Best: ${move.bestMoveSan})`],
        };
      },
    });

    // React when a game review finishes loading
    ctx.review.onLoaded((game) => {
      ctx.ui.toast(`Loaded ${game.white} vs ${game.black} (${game.moveCount} plies)`);
    });
  }
);
```

## Manifest Permissions
Declare `"review-hook"` in `manifest.json` to run your plugin inside the built-in Game Review screen:

```json
{
  "id": "my-review-enhancer",
  "name": "My Review Enhancer",
  "version": "1.0.0",
  "author": "your-name",
  "description": "Customizes built-in Game Review coach notes and adds board arrows.",
  "category": "analysis",
  "permissions": ["review-hook", "storage"],
  "entry": {
    "script": "content.js"
  },
  "fairPlaySafe": true
}
```

## Full plugins

The Easy Scripting API is deliberately simple. A full plugin can also reach the internet, run all the time, share data between its parts, and bundle libraries and assets. Start one with `npm run outpost -- new-plugin my-plugin --type full`.

```json
{
  "id": "stream-overlay",
  "name": "Stream Overlay",
  "version": "1.0.0",
  "author": "your-name",
  "description": "Sends finished games to my OBS overlay and a stats server.",
  "category": "utility",
  "permissions": ["lichess-dom", "game-finished-hook", "network", "background", "notifications", "custom-page"],
  "hosts": ["api.mystats.example", "localhost:4455"],
  "entry": {
    "libraries": ["lib/chart.umd.js"],
    "script": "content.js",
    "background": "background.js",
    "page": "index.html"
  },
  "fairPlaySafe": true
}
```

| Part | Where it runs | What it gets |
|---|---|---|
| `entry.script` | lichess.org (paused during live games) | the page's DOM, `Outpost.*`, and the host APIs below |
| `entry.background` | a hidden page, all the time while Outpost is open (desktop) | `window.Outpost` host APIs |
| `entry.page` | its own tab inside Outpost | `window.Outpost` host APIs, plus web fonts, https images and embeds (and WebAssembly, `eval` and workers for local plugins only, see below) |
| `entry.libraries` | before `script` and `background`, in the same scope | e.g. a UMD build of a library you bundle |

A plugin page's own tab permits WebAssembly, `eval` and workers, so local and `.lcc` plugins can use them there. The community directory doesn't accept them in any file, pages included ([Rule 2](./RULES.md#rule-2-reviewable-code-only)), and embeds are always checked by a maintainer. Leave them out of plugins you plan to submit.

### Host APIs

These work in all three parts (also as `ctx.net`, `ctx.data`, … in `OutpostSDK.definePlugin`). The app checks every call against `manifest.json`.

```js
// Internet ("network" + "hosts"). Returns a normal Response. No cookies are sent.
const res = await Outpost.net.fetch('https://api.mystats.example/games', { method: 'POST', json: { id } });

// WebSockets (desktop). Same events as WebSocket; ws:// only for localhost and IP addresses.
const obs = Outpost.net.socket('ws://localhost:4455');
obs.onmessage = (e) => console.log(e.data);

// Data: private to this plugin, shared by its script, page and background, 5 MB.
await Outpost.data.set('games', 12);
Outpost.data.onChange((key, value) => {});

// Messages between the plugin's parts (desktop).
Outpost.messages.send({ type: 'game-finished', id });
Outpost.messages.on((message, from) => {}); // from: 'lichess' | 'review' | 'page' | 'background'

Outpost.notify('Game logged', '12 today'); // "notifications"
Outpost.openUrl('https://example.com/report'); // system browser

// Bundled files. blobUrl works for <img>/<audio> on lichess.org, which blocks other image sources.
img.src = await Outpost.assets.blobUrl('img/badge.png');
const table = await Outpost.assets.json('data/openings.json');
// Fonts: new FontFace('My Font', await Outpost.assets.read('fonts/my.woff2'))
```

Rules the app enforces:
- `hosts` entries are host names: `api.example.com`, `*.example.com`, `localhost:4455`, `192.168.1.20:8080`. Public servers must use https/wss. Redirects to servers that aren't listed are refused.
- Requests are limited to 4 MB up and 16 MB down, 30 s by default, and at most 8 open sockets per plugin. Cookies, `Origin` and `Referer` are never sent.
- Plugin scripts on lichess.org share one JavaScript world, so they can interfere with each other. Only install plugins you trust; directory plugins are reviewed.
- Fair play is unchanged: scripts on lichess.org still pause during live games unless the plugin is a reviewed `live-game-qol` plugin.

| | Desktop | Android | Browser extension |
|---|---|---|---|
| `net.fetch`, `data`, `notify` (toast), `openUrl` | ✓ | ✓ | community scripts don't run |
| `net.socket`, `messages`, `assets`, background, plugin pages | ✓ | not yet | |

### Debugging

- Run Outpost from a terminal (`npm run build:desktop && npm --workspace @lichessreview/desktop start`, or launch the installed app from a terminal) to see `[plugin <id>]` lines: background `console.log` output and every refused call with the reason.
- **Plugins → Installed → Inspect background** opens the background page's developer tools.
- Saving a file in a local plugin folder reloads Lichess, the plugin page and the background page.
- `npm run outpost -- check-plugin <folder>` runs the same checks as the directory's automated review.
- A content script with a syntax error doesn't run, and the terminal shows the error.

## No-Bundler Usage & Local Testing

You don't need a bundler if you write plain JavaScript: `window.OutpostSDK.definePlugin(manifest, (ctx) => { ... })` is injected automatically into every plugin script. The old name, `window.LichessClientSDK`, points to the same object and keeps working, so existing plugins need no changes.

1. In Outpost, open **Plugins → Manage Plugins...** (`Ctrl+Shift+P`) → **Create / Submit**.
2. Check **Modify Built-in Game Review** (`review-hook`) and click **Create Local Starter Plugin** — this scaffolds a working `manifest.json` and `content.js`.
3. Click **Open Folder** on your plugin in **Installed Plugins** to edit `content.js`, then reload Game Review (`Ctrl+R`) to test your changes.
