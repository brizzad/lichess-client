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

1. Open **Lichess Client** and press **`Ctrl+Shift+P`** (or click **Plugins → Submit a Plugin...**).
2. Fill in a **Plugin Name** (e.g. `My Focus Mode`), **Author** (your name), and a short **Description**.
3. Check the box: **`Optional: Use Easy Scripting API (No Programming Experience Needed)`**.
4. Click any **1-Click Starter Recipe** (or paste one of the recipes below into the script box).
5. Click **Create & Install Local Starter Plugin**.
6. Click **← Back to Lichess** — your plugin is already live! You can toggle it on or off anytime from **Plugins → Manage Plugins...**.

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

### Notifications, Banners & Prompts
| Command | What it does | Example |
| --- | --- | --- |
| `LC.toast(message, options?)` | Shows a clean floating notification (`duration` in ms, `color`) | `LC.toast('Saved!', { duration: 3000 })` |
| `LC.showBanner(text, options?)` | Pins a dismissible reminder pill (`position: 'top' \| 'bottom'`, `color`) | `LC.showBanner('Check for back-rank mate!')` |
| `await LC.prompt(title, message, defaultValue?)` | Opens a styled popup text box and returns what the user typed (or `null` if cancelled) | `const ans = await LC.prompt('Note', 'Key lesson?')` |

### Buttons & Shortcuts
| Command | What it does | Example |
| --- | --- | --- |
| `LC.addButton(label, onClick, options?)` | Adds a floating button (`position: 'bottom-left' \| 'bottom-right' \| 'top-left' \| 'top-right'`, `color`) | `LC.addButton('Remind Me', () => LC.toast('Play solid!'))` |
| `LC.addPostGameButton(label, onClick, options?)` | Adds a button **only on finished/past games** (Fair-Play safe). `onClick` receives `{ id, url }`. | `LC.addPostGameButton('Log Lesson', (g) => LC.toast(g.id))` |
| `LC.onShortcut(combo, handler)` | Runs code when you press a key combo (`Alt+N`, `Ctrl+Shift+K`, etc.) | `LC.onShortcut('Alt+B', () => LC.toast('Breathe!'))` |

### Live-Game & Page Events
| Command | What it does | Example |
| --- | --- | --- |
| `LC.onGameStart(handler)` | Runs when a live game starts. Receives `{ id, url }`. | `LC.onGameStart(() => LC.zenMode({ hideRatings: true }))` |
| `LC.onMove(handler)` | Runs whenever a move is played on the board. Receives `{ moveCount, lastSan, isLive, gameId }`. | `LC.onMove(({ lastSan }) => console.log('Played', lastSan))` |
| `LC.onLowTime(seconds, handler)` | Runs when your clock drops below `seconds` during a live game. Receives `{ id, secondsLeft }`. | `LC.onLowTime(15, () => LC.playTone('alert'))` |
| `LC.onGameFinished(handler)` | Runs when a game finishes or when viewing a past game. Receives `{ id, url, isJustFinished }`. | `LC.onGameFinished((g) => LC.playTone('chime'))` |
| `LC.onPage(kind, handler)` | Runs on specific pages: `'home'`, `'game'`, `'puzzle'`, `'analysis'`, `'profile'`, or `'any'`. | `LC.onPage('puzzle', () => LC.toast('Take your time!'))` |
| `LC.onElement(selector, handler)` | Runs whenever a matching element appears on `lichess.org`. | `LC.onElement('.rclock', (el) => el.style.borderRadius = '8px')` |
| `LC.getGameInfo()` | Returns `{ id, url, isLive, isFinished, moveCount, myClockSec }`. | `const info = LC.getGameInfo()` |
| `LC.setBoardStyle({ border, radius, shadow })` | Customizes the board frame directly in-game. | `LC.setBoardStyle({ border: '3px solid #81b64c' })` |
| `LC.addGameButton(label, onClick, opts?)` | Adds a floating QoL button on any live or finished game page. | `LC.addGameButton('Zen', () => LC.zenMode())` |

### Sounds & Saving Data
| Command | What it does | Example |
| --- | --- | --- |
| `LC.playTone(kind?)` | Plays a gentle built-in chime: `'chime'`, `'bell'`, `'soft'`, or `'alert'` | `LC.playTone('chime')` |
| `LC.save(key, value)` | Saves any text, number, or list locally (private to your plugin) | `LC.save('streak', 5)` |
| `LC.load(key, defaultValue)` | Loads a previously saved value | `const n = LC.load('streak', 0)` |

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
