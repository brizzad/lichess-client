# Outpost — Optional Easy Scripting API Guide

> **Note:** The Easy Scripting API is **100% optional**. If you already know HTML, CSS, or JavaScript, the standard plugin format in [`plugins/README.md`](./README.md) is still the recommended go-to for complex plugins. This guide is designed so **anyone — even with zero programming experience — can create a real Outpost plugin in under 5 minutes.**

> **Autocomplete in your editor:** copy [`outpost.d.ts`](./outpost.d.ts) next to your `content.js` and add `/// <reference path="outpost.d.ts" />` as its first line. `npm run outpost -- new-plugin my-plugin` sets this up for you.

---

## Why Use the Easy Scripting API?

Normally, modifying a website requires knowing CSS selectors, DOM observers, event cleanup, and browser storage. With Outpost's **Easy Scripting API** (`Outpost`), you just write 1-line plain-English commands like:

```js
Outpost.hide('chat');
Outpost.hide('blog');
Outpost.onGameFinished((game) => {
  Outpost.playTone('chime');
  Outpost.toast('Game finished! Check your biggest turning point.');
});
```

Everything you create with `Outpost` is **automatically cleaned up** the instant you toggle the plugin off — no page reload needed!

---

## 5-Minute Quick Start (No Code Editor Required!)

1. Open **Outpost**, press **`Ctrl+Shift+P`** (or click **Plugins → Submit a Plugin...**), and select **Create / Submit** in the left sidebar.
2. Check the box: **`Optional: Use Easy Scripting API (No Programming Experience Needed)`**.
3. Click any **Starter Recipe** (this automatically fills in a name, description, script, and the right permissions — or type your own).
4. Click **Create Local Starter Plugin** (or **Create & Install Locally** on Android/Web). No GitHub repo is required for local testing.
5. Click **← Lichess** — your plugin is already live! You can toggle it on or off anytime from **Installed Plugins** (`Ctrl+Shift+P`).

---

## Copy-Paste Recipes

### 1. Distraction-Free Focus Mode
Hides chat, blog posts, and spotlights, and dims the background:
```js
Outpost.setBackground('#121316');
Outpost.hide('chat');
Outpost.hide('blog');
Outpost.hide('spotlights');
Outpost.toast('Focus Mode is ON!', { duration: 2500 });
```

### 2. Gentle Chime & Review Reminder After Every Game
Only triggers **after** a game finishes (Fair-Play safe):
```js
Outpost.onGameFinished((game) => {
  Outpost.playTone('chime');
  Outpost.toast('Nice game! Take 30 seconds to review your key moment.', { duration: 5000 });
});
```

### 3. Mental Checklist Banner + Keyboard Shortcut
Pins a dismissible reminder bar and adds an `Alt+C` shortcut:
```js
Outpost.showBanner('Checklist: Checks · Captures · Threats · King Safety', {
  position: 'bottom',
  color: '#2c3d22',
});

Outpost.onShortcut('Alt+C', () => {
  Outpost.toast('Scan Checks, Captures, and Threats before moving!');
});
```

### 4. Post-Game 1-Sentence Takeaway Button
Adds a button **only on finished/past games** that pops up a clean note box and remembers your note locally:
```js
Outpost.addPostGameButton('Save Takeaway', async (game) => {
  const previous = Outpost.load('lastNote', '');
  const note = await Outpost.prompt('Game Takeaway', 'What did you learn from game ' + game.id + '?', previous);
  if (note) {
    Outpost.save('lastNote', note);
    Outpost.toast('Saved: ' + note, { duration: 4000 });
  }
});
```

### 5. Hide Ratings During Play (Anti-Tilt Mode)
Hides ratings and chat so you focus purely on the board:
```js
Outpost.zenMode({
  hideChat: true,
  hideRatings: true,
  hideBlog: true,
  dimSidebar: true,
});
```

---

## Complete Command Reference (`Outpost.*`)

`Outpost` is automatically provided inside your plugin's `content.js` script — you never need `import` statements. The older names `LC` and `LichessPlugin` point to the same object and keep working, so existing scripts need no changes.

### Appearance & Focus
| Command | What it does | Example |
| --- | --- | --- |
| `Outpost.setBackground(color)` | Changes the Lichess page background color | `Outpost.setBackground('#101418')` |
| `Outpost.setAccentColor(color)` | Tints buttons and highlights | `Outpost.setAccentColor('#81b64c')` |
| `Outpost.hide(target)` | Hides a part of Lichess by friendly name (see table below) or CSS selector | `Outpost.hide('chat')` |
| `Outpost.zenMode(options?)` | One-line focus preset (`hideChat`, `hideBlog`, `hideSpotlights`, `hideRatings`, `dimSidebar`) | `Outpost.zenMode({ hideRatings: true })` |
| `Outpost.addCSS(cssText)` | Adds any custom CSS snippet (auto-removed when toggled off) | `Outpost.addCSS('.site-title { opacity: 0.6; }')` |

#### Built-in Friendly Names for `Outpost.hide(...)`
| Friendly Name | What it hides |
| --- | --- |
| `'chat'` | Game chat box and spectators list |
| `'blog'` | Lichess blog cards on the home page |
| `'spotlights'` | Featured spotlights & streams |
| `'lobby-feed'` | Home page activity feed / timeline |
| `'ratings'` | Player Elo ratings (great for anti-tilt!) |
| `'footer'` | Bottom page footer |
| `'top-banner'` | Site announcement banner |
| `'tournaments'` | Home page tournaments & simuls box |

### Notifications, Banners, Panels & Modals
| Command | What it does | Example |
| --- | --- | --- |
| `Outpost.toast(message, options?)` | Shows a clean floating notification (`duration` in ms, `color`) | `Outpost.toast('Saved!', { duration: 3000 })` |
| `Outpost.showBanner(text, options?)` | Pins a dismissible reminder pill (`position: 'top' \| 'bottom'`, `color`) | `Outpost.showBanner('Check for back-rank mate!')` |
| `Outpost.addPanel(title, content, options?)` | Adds a collapsible floating card (`position`, `width`, `collapsible`, `collapsed`, `color`). Returns `{ setContent, setTitle, toggle, remove }`. | `Outpost.addPanel('Checklist', ['Checks', 'Captures', 'Threats'])` |
| `await Outpost.prompt(title, message, defaultValue?)` | Opens a styled popup text box and returns what the user typed (or `null` if cancelled) | `const ans = await Outpost.prompt('Note', 'Key lesson?')` |
| `await Outpost.confirm(title, message, options?)` | Opens a confirmation dialog (`confirmLabel`, `cancelLabel`, `danger`) and returns `true`/`false` | `if (await Outpost.confirm('Reset', 'Clear saved notes?')) ...` |
| `await Outpost.modal(options)` | Opens a multi-field form modal (`title`, `message`, `fields: [{ key, label, type, default, options }]`) | `const res = await Outpost.modal({ title: 'Log', fields: [...] })` |

### Buttons, Shortcuts & Auto-Cleaned Timers
| Command | What it does | Example |
| --- | --- | --- |
| `Outpost.addButton(label, onClick, options?)` | Adds a button in a non-overlapping corner tray (`position: 'bottom-left' \| 'bottom-right' \| 'top-left' \| 'top-right'`, `color`) | `Outpost.addButton('Remind Me', () => Outpost.toast('Play solid!'))` |
| `Outpost.addPostGameButton(label, onClick, options?)` | Adds a button **only on finished/past games** (Fair-Play safe). `onClick` receives `{ id, url }`. | `Outpost.addPostGameButton('Log Lesson', (g) => Outpost.toast(g.id))` |
| `Outpost.onShortcut(combo, handler)` | Runs code when you press a key combo (`Alt+N`, `Ctrl+Shift+K`, etc.) | `Outpost.onShortcut('Alt+B', () => Outpost.toast('Breathe!'))` |
| `Outpost.every(ms, handler)` | Runs a repeating timer that stops automatically when the plugin is toggled off | `Outpost.every(5000, () => console.log('tick'))` |
| `Outpost.after(ms, handler)` | Runs a one-shot timer that cancels automatically when the plugin is toggled off | `Outpost.after(2000, () => Outpost.toast('Ready!'))` |

### Declarative Plugin Settings
| Command | What it does | Example |
| --- | --- | --- |
| `Outpost.defineSettings(schema, opts?)` | Declares user-configurable settings (`boolean`, `number`, `text`, `color`, `select`), persists them locally, and generates a native Settings modal (`opts: { showButton, shortcut, title }`) | `const cfg = Outpost.defineSettings([{ key: 'sound', label: 'Chime', type: 'boolean', default: true }], { showButton: true })` |
| `Outpost.getSetting(key)` / `Outpost.getSettings()` | Reads a setting value (or all values) with defaults applied | `if (Outpost.getSetting('sound')) Outpost.playTone('chime')` |
| `await Outpost.openSettings(title?)` | Opens the auto-generated Settings modal for your plugin | `Outpost.addButton('Settings', () => Outpost.openSettings())` |

### Live-Game & Page Events
| Command | What it does | Example |
| --- | --- | --- |
| `Outpost.onGameStart(handler)` | Runs when a live game starts. Receives `{ id, url }`. | `Outpost.onGameStart(() => Outpost.zenMode({ hideRatings: true }))` |
| `Outpost.onMove(handler)` | Runs whenever a move is played on the board. Receives `{ moveCount, lastSan, isLive, gameId }`. | `Outpost.onMove(({ lastSan }) => console.log('Played', lastSan))` |
| `Outpost.onLowTime(seconds, handler)` | Runs when your clock drops below `seconds` during a live game. Receives `{ id, secondsLeft }`. | `Outpost.onLowTime(15, () => Outpost.playTone('alert'))` |
| `Outpost.onGameFinished(handler)` | Runs when a game finishes or when viewing a past game. Receives `{ id, url, isJustFinished, myColor, me, opponent, result, resultText }`. | `Outpost.onGameFinished((g) => Outpost.toast(g.result === 'win' ? 'Nice win!' : 'Review time!'))` |
| `await Outpost.fetchGame(gameId?)` | Fetches finished game JSON (PGN, clocks, opening, players) from Lichess. Requires `game-finished-hook` and refuses during live games. | `const data = await Outpost.fetchGame(game.id)` |
| `Outpost.onPage(kind, handler)` | Runs on specific pages: `'home'`, `'game'`, `'puzzle'`, `'analysis'`, `'profile'`, or `'any'`. | `Outpost.onPage('puzzle', () => Outpost.toast('Take your time!'))` |
| `Outpost.onElement(selector, handler)` | Runs whenever a matching element appears on `lichess.org`. | `Outpost.onElement('.rclock', (el) => el.style.borderRadius = '8px')` |
| `Outpost.getGameInfo()` | Returns `{ id, url, isLive, isFinished, moveCount, myClockSec, myColor, me, opponent, result, resultText }`. | `const info = Outpost.getGameInfo()` |
| `Outpost.setBoardStyle({ border, radius, shadow })` | Customizes the board frame directly in-game. | `Outpost.setBoardStyle({ border: '3px solid #81b64c' })` |
| `Outpost.addGameButton(label, onClick, opts?)` | Adds a floating QoL button on any live or finished game page. | `Outpost.addGameButton('Zen', () => Outpost.zenMode())` |

### Sounds, Speech, Clipboard & Saving Data
| Command | What it does | Example |
| --- | --- | --- |
| `Outpost.playTone(kind?)` | Plays a gentle built-in chime: `'chime'`, `'bell'`, `'soft'`, or `'alert'` | `Outpost.playTone('chime')` |
| `Outpost.speak(text)` | Speaks a short message using the browser's speech synthesis | `Outpost.speak('Time to review!')` |
| `await Outpost.copyText(text)` | Copies text to the clipboard (returns `true` on success) | `await Outpost.copyText(game.url)` |
| `Outpost.save(key, value)` | Saves any text, number, or list locally (private to your plugin) | `Outpost.save('streak', 5)` |
| `Outpost.load(key, defaultValue)` | Loads a previously saved value | `const n = Outpost.load('streak', 0)` |
| `Outpost.remove(key)` | Deletes a saved key | `Outpost.remove('streak')` |

### Customizing Built-in Game Review (requires `review-hook` permission)
| Command | What it does | Example |
| --- | --- | --- |
| `Outpost.modifyReview(hooks)` | Customize coach notes (`modifyCoachNote`), board arrows (`addBoardArrows`), or add a custom card (`addPanelSection`) | See the **Customize Built-in Game Review Coach** recipe in the app |
| `Outpost.onReviewMove(handler)` | Runs whenever the user steps to a move in Game Review | `Outpost.onReviewMove((m) => console.log(m.san))` |
| `Outpost.onReviewLoaded(handler)` | Runs when a game finishes loading in Game Review | `Outpost.onReviewLoaded((g) => Outpost.toast(g.white + ' vs ' + g.black))` |
| `Outpost.drawArrow(orig, dest?, brush?)` | Draws a custom arrow/highlight on the Game Review board (`'green'`, `'blue'`, `'red'`, `'yellow'`) | `Outpost.drawArrow('e2', 'e4', 'green')` |
| `Outpost.clearArrows()` | Clears custom plugin arrows on the Game Review board | `Outpost.clearArrows()` |
| `Outpost.overrideThemeVars(vars)` | Overrides CSS theme variables cleanly (auto-removed when disabled) | `Outpost.overrideThemeVars({ '--li-green': '#76b947' })` |

---

## Fair Play Rules (Important!)

Outpost follows [Lichess Fair Play](https://lichess.org/page/fair-play). The full rules are in [RULES.md](./RULES.md).
- **Allowed:** themes, hiding distractions, chimes, post-game reminders, study notes, shortcuts, and post-game analysis tools.
- **Not allowed:** anything that suggests moves, evaluates positions, looks up openings, or plays for you **during a game**.
- **Built-in protection:** your script waits until the game is over before it starts. Only reviewed directory plugins with the `live-game-qol` permission run during live games.
- **Permissions are enforced:** `Outpost.onGameStart`, `Outpost.onMove` and `Outpost.onLowTime` need `live-game-qol`, and `Outpost.onGameFinished` and `Outpost.addPostGameButton` need `game-finished-hook`. The **Create Local Starter Plugin** button adds these for you.

---

## Sharing Your Plugin with the Community

Once you've tested your plugin locally:
1. Click **Open Folder** on your plugin card in **Plugins → Manage Plugins...** to view your `manifest.json` and `content.js`.
2. Upload those files to a public GitHub repository.
3. Open **Plugins → Create / Submit** inside Outpost, paste your repository URL, and click **Submit for Review**. The automated reviewer posts its decision on your submission within about an hour.
