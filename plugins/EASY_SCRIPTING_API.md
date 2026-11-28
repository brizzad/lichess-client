# Lichess Client — Optional Easy Scripting API Guide

> **Note:** The Easy Scripting API is **100% optional**. If you already know HTML, CSS, or JavaScript, the standard plugin format in [`plugins/README.md`](./README.md) is still the recommended go-to for complex plugins. This guide is designed so **anyone — even with zero programming experience — can create a real Lichess Client plugin in under 5 minutes.**

---

## Why Use the Easy Scripting API?

Normally, modifying a website requires knowing CSS selectors, DOM observers, event cleanup, and browser storage. With Lichess Client's **Easy Scripting API** (`LC`), you just write 1-line plain-English commands like:

```js
LC.hide('chat');
LC.hide('blog');
LC.onGameFinished((game) => {
  LC.playTone('chime');
  LC.toast('Game finished! Check your biggest turning point.');
});
```

Everything you create with `LC` is **automatically cleaned up** the instant you toggle the plugin off — no page reload needed!

---

## 5-Minute Quick Start (No Code Editor Required!)

1. Open **Lichess Client**, press **`Ctrl+Shift+P`** (or click **Plugins → Submit a Plugin...**), and select **Create / Submit** in the left sidebar.
2. Check the box: **`Optional: Use Easy Scripting API (No Programming Experience Needed)`**.
3. Click any **Starter Recipe** (this automatically fills in a name, description, script, and the right permissions — or type your own).
4. Click **Create Local Starter Plugin** (or **Create & Install Locally** on Android/Web). No GitHub repo is required for local testing.
5. Click **← Lichess** — your plugin is already live! You can toggle it on or off anytime from **Installed Plugins** (`Ctrl+Shift+P`).

---

## Copy-Paste Recipes

### 1. Distraction-Free Focus Mode
Hides chat, blog posts, and spotlights, and dims the background:
```js
LC.setBackground('#121316');
LC.hide('chat');
LC.hide('blog');
LC.hide('spotlights');
LC.toast('Focus Mode is ON!', { duration: 2500 });
```

### 2. Gentle Chime & Review Reminder After Every Game
Only triggers **after** a game finishes (Fair-Play safe):
```js
LC.onGameFinished((game) => {
  LC.playTone('chime');
  LC.toast('Nice game! Take 30 seconds to review your key moment.', { duration: 5000 });
});
```

### 3. Mental Checklist Banner + Keyboard Shortcut
Pins a dismissible reminder bar and adds an `Alt+C` shortcut:
```js
LC.showBanner('Checklist: Checks · Captures · Threats · King Safety', {
  position: 'bottom',
  color: '#2c3d22',
});

LC.onShortcut('Alt+C', () => {
  LC.toast('Scan Checks, Captures, and Threats before moving!');
});
```

### 4. Post-Game 1-Sentence Takeaway Button
Adds a button **only on finished/past games** that pops up a clean note box and remembers your note locally:
```js
LC.addPostGameButton('Save Takeaway', async (game) => {
  const previous = LC.load('lastNote', '');
  const note = await LC.prompt('Game Takeaway', 'What did you learn from game ' + game.id + '?', previous);
  if (note) {
    LC.save('lastNote', note);
    LC.toast('Saved: ' + note, { duration: 4000 });
  }
});
```

### 5. Hide Ratings During Play (Anti-Tilt Mode)
Hides ratings and chat so you focus purely on the board:
```js
LC.zenMode({
  hideChat: true,
  hideRatings: true,
  hideBlog: true,
  dimSidebar: true,
});
```

---

## Complete Command Reference (`LC.*`)

`LC` (also available as `LichessPlugin`) is automatically provided inside your plugin's `content.js` script — you never need `import` statements.

### Appearance & Focus
| Command | What it does | Example |
| --- | --- | --- |
| `LC.setBackground(color)` | Changes the Lichess page background color | `LC.setBackground('#101418')` |
| `LC.setAccentColor(color)` | Tints buttons and highlights | `LC.setAccentColor('#81b64c')` |
| `LC.hide(target)` | Hides a part of Lichess by friendly name (see table below) or CSS selector | `LC.hide('chat')` |
| `LC.zenMode(options?)` | One-line focus preset (`hideChat`, `hideBlog`, `hideSpotlights`, `hideRatings`, `dimSidebar`) | `LC.zenMode({ hideRatings: true })` |
| `LC.addCSS(cssText)` | Adds any custom CSS snippet (auto-removed when toggled off) | `LC.addCSS('.site-title { opacity: 0.6; }')` |

#### Built-in Friendly Names for `LC.hide(...)`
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
| `LC.toast(message, options?)` | Shows a clean floating notification (`duration` in ms, `color`) | `LC.toast('Saved!', { duration: 3000 })` |
| `LC.showBanner(text, options?)` | Pins a dismissible reminder pill (`position: 'top' \| 'bottom'`, `color`) | `LC.showBanner('Check for back-rank mate!')` |
| `LC.addPanel(title, content, options?)` | Adds a collapsible floating card (`position`, `width`, `collapsible`, `collapsed`, `color`). Returns `{ setContent, setTitle, toggle, remove }`. | `LC.addPanel('Checklist', ['Checks', 'Captures', 'Threats'])` |
| `await LC.prompt(title, message, defaultValue?)` | Opens a styled popup text box and returns what the user typed (or `null` if cancelled) | `const ans = await LC.prompt('Note', 'Key lesson?')` |
| `await LC.confirm(title, message, options?)` | Opens a confirmation dialog (`confirmLabel`, `cancelLabel`, `danger`) and returns `true`/`false` | `if (await LC.confirm('Reset', 'Clear saved notes?')) ...` |
| `await LC.modal(options)` | Opens a multi-field form modal (`title`, `message`, `fields: [{ key, label, type, default, options }]`) | `const res = await LC.modal({ title: 'Log', fields: [...] })` |

### Buttons, Shortcuts & Auto-Cleaned Timers
| Command | What it does | Example |
| --- | --- | --- |
| `LC.addButton(label, onClick, options?)` | Adds a button in a non-overlapping corner tray (`position: 'bottom-left' \| 'bottom-right' \| 'top-left' \| 'top-right'`, `color`) | `LC.addButton('Remind Me', () => LC.toast('Play solid!'))` |
| `LC.addPostGameButton(label, onClick, options?)` | Adds a button **only on finished/past games** (Fair-Play safe). `onClick` receives `{ id, url }`. | `LC.addPostGameButton('Log Lesson', (g) => LC.toast(g.id))` |
| `LC.onShortcut(combo, handler)` | Runs code when you press a key combo (`Alt+N`, `Ctrl+Shift+K`, etc.) | `LC.onShortcut('Alt+B', () => LC.toast('Breathe!'))` |
| `LC.every(ms, handler)` | Runs a repeating timer that stops automatically when the plugin is toggled off | `LC.every(5000, () => console.log('tick'))` |
| `LC.after(ms, handler)` | Runs a one-shot timer that cancels automatically when the plugin is toggled off | `LC.after(2000, () => LC.toast('Ready!'))` |

### Declarative Plugin Settings
| Command | What it does | Example |
| --- | --- | --- |
| `LC.defineSettings(schema, opts?)` | Declares user-configurable settings (`boolean`, `number`, `text`, `color`, `select`), persists them locally, and generates a native Settings modal (`opts: { showButton, shortcut, title }`) | `const cfg = LC.defineSettings([{ key: 'sound', label: 'Chime', type: 'boolean', default: true }], { showButton: true })` |
| `LC.getSetting(key)` / `LC.getSettings()` | Reads a setting value (or all values) with defaults applied | `if (LC.getSetting('sound')) LC.playTone('chime')` |
| `await LC.openSettings(title?)` | Opens the auto-generated Settings modal for your plugin | `LC.addButton('Settings', () => LC.openSettings())` |

### Live-Game & Page Events
| Command | What it does | Example |
| --- | --- | --- |
| `LC.onGameStart(handler)` | Runs when a live game starts. Receives `{ id, url }`. | `LC.onGameStart(() => LC.zenMode({ hideRatings: true }))` |
| `LC.onMove(handler)` | Runs whenever a move is played on the board. Receives `{ moveCount, lastSan, isLive, gameId }`. | `LC.onMove(({ lastSan }) => console.log('Played', lastSan))` |
| `LC.onLowTime(seconds, handler)` | Runs when your clock drops below `seconds` during a live game. Receives `{ id, secondsLeft }`. | `LC.onLowTime(15, () => LC.playTone('alert'))` |
| `LC.onGameFinished(handler)` | Runs when a game finishes or when viewing a past game. Receives `{ id, url, isJustFinished, myColor, me, opponent, result, resultText }`. | `LC.onGameFinished((g) => LC.toast(g.result === 'win' ? 'Nice win!' : 'Review time!'))` |
| `await LC.fetchGame(gameId?)` | Fetches finished game JSON (PGN, clocks, opening, players) from Lichess. Requires `game-finished-hook` and refuses during live games. | `const data = await LC.fetchGame(game.id)` |
| `LC.onPage(kind, handler)` | Runs on specific pages: `'home'`, `'game'`, `'puzzle'`, `'analysis'`, `'profile'`, or `'any'`. | `LC.onPage('puzzle', () => LC.toast('Take your time!'))` |
| `LC.onElement(selector, handler)` | Runs whenever a matching element appears on `lichess.org`. | `LC.onElement('.rclock', (el) => el.style.borderRadius = '8px')` |
| `LC.getGameInfo()` | Returns `{ id, url, isLive, isFinished, moveCount, myClockSec, myColor, me, opponent, result, resultText }`. | `const info = LC.getGameInfo()` |
| `LC.setBoardStyle({ border, radius, shadow })` | Customizes the board frame directly in-game. | `LC.setBoardStyle({ border: '3px solid #81b64c' })` |
| `LC.addGameButton(label, onClick, opts?)` | Adds a floating QoL button on any live or finished game page. | `LC.addGameButton('Zen', () => LC.zenMode())` |

### Sounds, Speech, Clipboard & Saving Data
| Command | What it does | Example |
| --- | --- | --- |
| `LC.playTone(kind?)` | Plays a gentle built-in chime: `'chime'`, `'bell'`, `'soft'`, or `'alert'` | `LC.playTone('chime')` |
| `LC.speak(text)` | Speaks a short message using the browser's speech synthesis | `LC.speak('Time to review!')` |
| `await LC.copyText(text)` | Copies text to the clipboard (returns `true` on success) | `await LC.copyText(game.url)` |
| `LC.save(key, value)` | Saves any text, number, or list locally (private to your plugin) | `LC.save('streak', 5)` |
| `LC.load(key, defaultValue)` | Loads a previously saved value | `const n = LC.load('streak', 0)` |
| `LC.remove(key)` | Deletes a saved key | `LC.remove('streak')` |

### Customizing Built-in Game Review (requires `review-hook` permission)
| Command | What it does | Example |
| --- | --- | --- |
| `LC.modifyReview(hooks)` | Customize coach notes (`modifyCoachNote`), board arrows (`addBoardArrows`), or add a custom card (`addPanelSection`) | See the **Customize Built-in Game Review Coach** recipe in the app |
| `LC.onReviewMove(handler)` | Runs whenever the user steps to a move in Game Review | `LC.onReviewMove((m) => console.log(m.san))` |
| `LC.onReviewLoaded(handler)` | Runs when a game finishes loading in Game Review | `LC.onReviewLoaded((g) => LC.toast(g.white + ' vs ' + g.black))` |
| `LC.drawArrow(orig, dest?, brush?)` | Draws a custom arrow/highlight on the Game Review board (`'green'`, `'blue'`, `'red'`, `'yellow'`) | `LC.drawArrow('e2', 'e4', 'green')` |
| `LC.clearArrows()` | Clears custom plugin arrows on the Game Review board | `LC.clearArrows()` |
| `LC.overrideThemeVars(vars)` | Overrides CSS theme variables cleanly (auto-removed when disabled) | `LC.overrideThemeVars({ '--li-green': '#76b947' })` |

---

## Fair Play Rules (Important!)

Lichess Client follows [Lichess Fair Play](https://lichess.org/page/fair-play). The full rules are in [RULES.md](./RULES.md).
- **Allowed:** themes, hiding distractions, chimes, post-game reminders, study notes, shortcuts, and post-game analysis tools.
- **Not allowed:** anything that suggests moves, evaluates positions, looks up openings, or plays for you **during a game**.
- **Built-in protection:** your script waits until the game is over before it starts. Only reviewed directory plugins with the `live-game-qol` permission run during live games.
- **Permissions are enforced:** `LC.onGameStart`, `LC.onMove` and `LC.onLowTime` need `live-game-qol`, and `LC.onGameFinished` and `LC.addPostGameButton` need `game-finished-hook`. The **Create Local Starter Plugin** button adds these for you.

---

## Sharing Your Plugin with the Community

Once you've tested your plugin locally:
1. Click **Open Folder** on your plugin card in **Plugins → Manage Plugins...** to view your `manifest.json` and `content.js`.
2. Upload those files to a public GitHub repository.
3. Open **Plugins → Create / Submit** inside Lichess Client, paste your repository URL, and click **Submit for Review**. The automated reviewer posts its decision on your submission within about an hour.
