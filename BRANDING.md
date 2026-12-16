# Names and branding

## Names

| Name | What it is |
|---|---|
| **Outpost** | The app: desktop (Linux and Windows), Android and the browser extension. In chess, an outpost is a strong square you build on. |
| **Outpost for Lichess** | The full name. Use it wherever someone might not know what Outpost is: store listings, the README title, release pages and social posts. |
| **Pawnshop** | A planned website that lists every community plugin and theme (mod) for Outpost. It's not built yet. Its Install buttons should use `outpost://install/<plugin-id>` links, which the desktop and Android apps open. |

In the app's own interface, "Outpost" is enough.

## Using the Lichess name

Outpost is an independent, unofficial project and isn't affiliated with lichess.org. "Lichess" appears only to say what Outpost works with ("for Lichess"), never as part of our own brand. Don't use the Lichess logo or make Outpost look official.

The project was called **Lichess Client** until v0.1.12. It was renamed because that name sounded like an official Lichess product.

## Old names kept on purpose

These identifiers still use the old name. Changing them would break existing installs, user data or published plugins, so leave them alone unless a migration is planned:

| Identifier | Why it stays |
|---|---|
| Desktop data folder `Lichess Client` (pinned in `apps/desktop/src/main.ts`) | Holds the login, plugins, themes and settings |
| Storage keys `lichessclient.*`, `lichess_client_*` | Users' saved reviews, profile and settings |
| Plugin API globals (`window.LichessClientSDK`, `window.__lichessClient*`) | Used by published plugins. `window.OutpostSDK` is the new name for the SDK and points to the same object; new docs and templates use it |
| URL scheme `lichessclient://` and the `.lcc` plugin file extension | Used by installed plugins and saved files |
| Firefox add-on ID `lichess-client@brizzad.github.io` | Changing it makes Firefox treat Outpost as a different add-on, so existing users would get no updates |
| Android `applicationId` `com.lichessreview.app` | Changing it makes Android treat Outpost as a different app, so existing users would get no updates |
| Electron `appId` `org.lichessclient.desktop` | Windows install and update identity |
| GitHub repo `brizzad/lichess-client` | Update checks, plugin registry and takedown list URLs. GitHub redirects after a rename, but update code should be moved to the new URLs first |
| Avatar service `lichess-client-avatars.brizzad.workers.dev` | The live Cloudflare Worker URL |
| CSS and DOM IDs (`lichessclient-*`, `lichessreview-*`) | Third-party themes target them |

Release file names did change: `LichessClient-<version>-*` became `Outpost-<version>-*`. The Android and desktop updaters don't depend on file names.
