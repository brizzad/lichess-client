# Lichess Client Plugin SDK (`@lichessreview/plugin-sdk`)

Build cross-platform plugins in standard **TypeScript or JavaScript** that run identically on **Linux, Windows, Browser Extensions, and Android mobile** — including modifying the **built-in Game Review plugin**!

## Quick Start

Install or import `@lichessreview/plugin-sdk` (or use the built-in global `LichessClientSDK` without a bundler):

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
