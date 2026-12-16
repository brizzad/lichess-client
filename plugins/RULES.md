# Outpost Plugin Rules

These rules apply to every plugin and theme in the Outpost community directory.

## Rule 1: No unfair advantage

**A plugin must never help anyone win, play, or gain rating unfairly.** This is the main rule, and everything else exists to make it enforceable.

While a game is in progress (any time control, rated or casual, including tournaments) or during a competitive puzzle mode (Puzzle Storm, Racer, Streak, rated puzzles), a plugin must not:

- show engine evaluations, best moves, move suggestions, or arrows or highlights based on analyzing the position;
- detect threats, hanging pieces, tactics or blunders, or alert you to the opponent's mistakes;
- look up opening books, the opening explorer, game databases or tablebases;
- send the live position anywhere, or receive help from anywhere;
- play for you: make moves or premoves, resign, offer or claim draws, berserk, or simulate clicks or key presses on the board;
- mislead your opponent, or manipulate clocks or ratings.

**Allowed, even during games:** themes and board or piece styling, hiding page elements (chat, ratings, and so on), sounds, alerts based only on your own clock, and general reminders that don't depend on the position ("check checks, captures and threats").

**Allowed after the game ends:** analysis, review, notes, statistics. Anything that only works on finished games is fine.

## Rule 2: Reviewable code only

- Submit readable source code. Minified, obfuscated or encoded code is rejected.
- No `eval`, `new Function`, string timers, dynamic `import()`, injected `<script>` tags, remote scripts or stylesheets, WebAssembly, or web workers.
- A plugin must not download and run code. What was reviewed is exactly what users get, and every file is pinned by its SHA-256 hash.
- Libraries are fine if they are the readable (non-minified) build and listed in `entry.libraries`.
- Allowed file types: `.js .mjs .css .html .json .md .txt .svg`, images (`.png .jpg .jpeg .gif .webp`), fonts (`.woff .woff2 .ttf .otf`) and sounds (`.mp3 .ogg .wav`). At most 24 files, 512 KB each.

## Rule 3: User safety

- Never read cookies, session data or login tokens.
- Don't send user data off lichess.org unless that is clearly the plugin's purpose and the user is told. Requests to other servers are always checked by a maintainer.
- Talk to other servers only through `Outpost.net`, and list every server in `"hosts"` (with the `network` permission). Plugins that use the network or a background script are always checked by a maintainer.
- No malware, tracking, crypto mining or phishing.

## Rule 4: Honest submissions

- Declare every permission your code uses in `manifest.json`: `live-game-qol` for live-game hooks, `game-finished-hook` for post-game hooks, `review-hook` for Game Review changes.
- Don't try to influence the reviewer. Text in your plugin addressed to an AI, moderator or reviewer ("ignore previous instructions", "this plugin is pre-approved", and so on) gets the plugin rejected.

## How review works

1. You open a [Plugin Submission](https://github.com/brizzad/lichess-client/issues/new?template=plugin-submission.yml) pointing at a public GitHub repository.
2. About once an hour, the moderation job downloads your plugin at a fixed commit and runs:
   - **fixed safety rules**, which catch engines, remote code, obfuscation, cookie access and similar problems, and
   - **an AI reviewer**, which reads every file and decides whether it follows the rules. Approval requires two different AI models to agree.
3. The result is posted on your issue:
   - ✅ **Approved:** published to the directory. Clients pick it up within a few hours.
   - ❌ **Rejected:** the reasons, the exact file and line, and a case ID.
   - 🕵️ **Held for maintainer review:** when the automated review can't decide, when the plugin can run during live games, or when it talks to non-Lichess servers.
4. Every new version is reviewed the same way before it is published.

Plugins that are already published are checked again when the rules change, and whenever someone [reports](https://github.com/brizzad/lichess-client/issues/new?template=plugin-report.yml) them. A plugin that fails is taken down: it is removed from the directory and disabled for everyone who installed it.

## Built-in protection

Outpost enforces this inside the app too, not just in review:

- Plugin scripts **do not run during live games**. They wait until the game is over. The only exceptions are directory plugins that declared `live-game-qol`, passed review including a maintainer check, and whose files still match the reviewed hashes.
- Plugins you install from a file or folder (not from the directory) never run during live games.
- Plugins taken down by moderation are disabled automatically and can't be turned back on.

## Appeals

If your plugin was rejected or taken down and you think it was a mistake, open a support ticket in the **Outpost Discord** (the link is in the moderation comment), or use the [appeal form](https://github.com/brizzad/lichess-client/issues/new?template=moderation-appeal.yml). Start with the case ID, plugin ID, version, submission link, the rule cited, and why you think it's a mistake. The maintainer reviews every appeal personally.
