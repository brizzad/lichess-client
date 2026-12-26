# Outpost for Lichess

**A free, open-source companion for Lichess: a personal chess coach that learns your habits, plus community themes and plugins.** Runs on Linux, Windows and Android, or as a browser extension.

> Outpost is an independent, unofficial project. It is not affiliated with or endorsed by lichess.org.

## What it does

### A coach that adapts to you
- **Post-game review** with local Stockfish 19: every move graded (Brilliant, Great, Best … Mistake, Blunder), accuracy, estimated performance and key moments.
- **Grading that fits your rating.** In *Reasonable for Elo* mode, a 900 player isn't marked down for missing a 5-move combination only a master would find. Expectations rise with your rating.
- **Explanations, not just numbers:** the coach explains what went wrong and what the better move does, with coach arrows (green = better move, blue = why, red = the refutation). You can retry a move, step through the best line, or turn on the spoken coach voice.
- **Clock-aware:** spots rushed mistakes, premove blunders, overthinking simple moves and time-trouble collapses, with separate advice for bullet.
- **Any game, not just Lichess:** paste a PGN (or open a `.pgn` file) from over-the-board play, a tournament or another site. Only finished games are reviewed.
- **Spotify mini player** (desktop, built-in mod): see what's playing in your own Spotify app on Lichess, with play/pause and skip (controls need Spotify Premium). It shrinks to a small button during your games. Turn it on in Plugins and link Spotify in Client Settings → Spotify.
- **Voice chat with your opponent** (desktop): when you both have Outpost, ask to talk during the game. Nothing connects until the other player accepts. It's off by default, refused for Lichess kid-mode accounts, and audio goes through a relay so nobody sees your IP. See [Voice chat](VOICE_CHAT.md).
- **Share it as a GIF:** turn a game into an animated GIF with each move's grade icon. Brilliant moves pulse blue.
- **In your language:** English, Español, Português, Français, Deutsch and Русский. The main screens are translated so far; the rest is shown in English. Corrections from native speakers are welcome in [`packages/review-core/src/i18n.ts`](packages/review-core/src/i18n.ts).

### A profile that builds over time
- Six skills tracked for each time control: opening, piece safety, tactics, middlegame, endgame and time management.
- Recurring habits (hanging pieces, walking into tactics, late castling, trouble converting wins and more), with each review compared to your own history.
- **Insights:** results by time of day and color, how your games end, accuracy by game phase, your opening repertoire, and trends over time.

### Play vs Coach
Offline practice against Stockfish at 800 to 2300, with coaching as you play. It runs entirely on your device and is separate from lichess.org.

### Themes and plugins
- **Theme packs** that stack like resource packs: board colors and images, custom piece sets (for you, your opponent or both), fonts and colors. They're shareable `.zip` files, and the Theme Studio builds them without code. See the [Theme Packs guide](plugins/THEMES.md).
- **Plugins:** hide distractions, add post-game buttons, sounds and reminders, custom pages, or change how the coach behaves. They can be written in plain-English one-liners (`Outpost.hide('chat')`) or in the full TypeScript SDK. See the [Easy Scripting guide](plugins/EASY_SCRIPTING_API.md) and the [SDK docs](plugins/PLUGIN_SDK.md).
- **Community directory:** every plugin is reviewed before publishing, and each file is pinned to the reviewed version. Plugins show download and like counts, and each creator has a page with all their plugins. See [Plugin rules](plugins/RULES.md).
- **One-click installs:** `outpost://install/<plugin-id>` links (for the upcoming Pawnshop website) open the desktop or Android app at that plugin and ask you to confirm. Only reviewed directory plugins can be installed this way.

## Fair play

Outpost is built to be safe to use on Lichess:

- Analysis only works on **finished** games. The review refuses games in progress.
- Plugin scripts **pause during live games** and competitive puzzle modes (Storm, Racer, Streak, rated puzzles), and start once the game is over. The only exceptions are directory plugins that passed review, including a maintainer check, and whose files still match the reviewed version.
- The main plugin rule is that a plugin must never give anyone an unfair advantage. Plugins are checked automatically and can be taken down remotely. See [plugins/RULES.md](plugins/RULES.md) and the [moderation guide](moderation/README.md).

## Install

Download the latest version from [Releases](https://github.com/brizzad/lichess-client/releases/latest):

| Platform | File | Notes |
|---|---|---|
| Linux | `Outpost-<version>-linux-x86_64.AppImage` | Make it executable and run it. Updates automatically. |
| Windows | `Outpost-<version>-windows-portable.exe` | No install needed. Keep it in a folder you own (Desktop, Downloads, …) and it updates itself. Not code-signed yet, so Windows SmartScreen may warn the first time. Choose "More info → Run anyway". |
| Android | `Outpost-<version>-android.apk` | Allow installs from your browser, then open the APK. Updates are offered in the app. |
| Chrome / Firefox | `outpost-<version>-chrome.zip` / `-firefox.xpi` | Review and themes in your normal browser. |

Desktop and Android open lichess.org in an app window and keep you logged in. After a game, click **Game Review**.

## Privacy

- All analysis runs **on your device**. Games, reviews and your profile are stored locally.
- Outpost keeps a **stats log** on your device, for long-term stats like a yearly recap: every finished game you play (result, ratings, opening, time control and so on), an analysis summary of each game you review (accuracy, estimated rating, clock use and more), and puzzle and Play vs Coach results. To count games you don't review, Game Review fetches your new games from lichess.org at most every 15 minutes while it's open. The log is never uploaded. Export or delete it under **Game Review → My Profile & Games → Stats log**. After deleting it, only new games are logged, unless you use Grab All Games to add your history back.
- The app contacts **lichess.org** (your games, and optional sign-in), **GitHub** (updates, plugin directory, takedown list), and — when Profile Pictures & Badges are enabled — the **Outpost Avatar Service** (`lichess-client-avatars.brizzad.workers.dev`) to batch-fetch avatars/badges for usernames visible on the page or upload your own avatar (verified via Lichess OAuth). You can disable avatars/badges at any time in **Client Settings → Profile Picture**.
- When you install a directory plugin, the app adds one to that plugin's public download count. It sends only a random ID created on your device (so one device counts once), never your username, and the service stores only a hash of it. Turn it off in **Client Settings → Count my plugin installs**.
- Liking a plugin needs the Lichess sign-in in the desktop app; the service stores which plugins each account liked.
- Voice chat (off by default) uses the same service to check that you're a player in the game and to set up the call. Audio goes through Cloudflare's TURN relay and is never recorded. Signing in asks Lichess for two read-only permissions it uses: kid-mode status and the players you follow. See [Voice chat](VOICE_CHAT.md).
- The Spotify mini player (off by default) talks only to Spotify, using a Spotify app you create yourself. The sign-in is stored encrypted on your computer.
- No analytics, tracking or accounts of our own.

## Plugin and theme authors

1. Build a plugin with **Plugins → Create / Submit** (it can scaffold a starter for you), with `npm run outpost -- new-plugin <folder>`, or by hand. In the desktop app, local plugins reload as you save. Check it with `npm run outpost -- check-plugin <folder>`. See [plugins/README.md](plugins/README.md#developer-tools) for the developer tools, editor types and manifest schema.
2. Put it in a public GitHub repository.
3. Submit it with **Submit for Review** in the app, or the [submission form](https://github.com/brizzad/lichess-client/issues/new?template=plugin-submission.yml). Submissions are reviewed before being added to the community directory.

## Building from source

Requires Node.js 20+.

```bash
npm ci
npm test                       # unit tests (review engine + moderation)
npm run build                  # core, SDK, daemon, extension
npm run build:desktop          # Electron app
npm run package:desktop:linux  # AppImage
npm run package:android        # APK (needs JDK 17 + Android SDK, see package.json)
```

Release steps are in [AGENTS.md](AGENTS.md).

## License

GPL-3.0-or-later. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Includes Stockfish (GPL-3.0).
