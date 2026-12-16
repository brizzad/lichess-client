# Outpost Theme Packs Guide

Theme Packs let you customize **lichess.org** and **Outpost** (colors, fonts, board squares/images, custom chess pieces, and optional CSS) **without writing code**. They work on Linux, Windows, Browser Extensions, and Android, and are always Fair-Play safe (even during live games).

## Theme Pack vs. Theme Plugin — Which Should I Make?

| Feature | Theme Pack (`.zip`) | Theme Plugin (`manifest.json`) |
| --- | --- | --- |
| Coding required? | **No** — built visually in **Theme Studio** | Yes (CSS / HTML / JS) |
| Custom board & piece sets? | **Yes** — built-in per-piece uploader + self/opponent scoping | Manual CSS only |
| Stackable? | **Yes** — stack multiple packs like Minecraft Resource Packs | Each plugin applies independently |
| Works during live games? | **Yes** — always | CSS only (scripts pause during live games) |
| Sharing | Export `.zip` and share directly | Publish to Community Directory via GitHub review |

If you want custom colors, boards, pieces, or styling, start with a **Theme Pack**.

---

## 2-Minute Quick Start (Theme Studio)

1. Open Outpost and go to **Theme Studio** (from the left sidebar in **Plugins → Manage Plugins...** (`Ctrl+Shift+P`), or via **Outpost** in your top-right Lichess user menu).
2. In the **Live Preview** bar at the top, pick a starting point:
   - **Blank / Partial** — leave anything blank to inherit from lower packs in your stack.
   - **Dark Base** or **Light Base** — start from a complete color palette.
   - **Pieces Only** — override only chess pieces without touching colors or board squares.
3. Fill in **Pack Name** (Pack ID updates automatically), **Author**, and any colors, board squares, fonts, or piece images you want.
4. Click **Save & Add to Stack** to activate it immediately, or **Export `.zip` Pack** to share it.
5. Click **← Lichess** in the top header to see your theme live on `lichess.org`.

---

## How Stacking Works (Theme Manager)

Theme Manager works like **Minecraft Resource Packs**:

- Packs at the **top** of your **Active Theme Stack** (`#1`) have the highest priority.
- Anything a higher pack leaves unset falls through to the pack below it, all the way down to **Lichess Default** at the bottom.
- Example stack:
  1. `#1` **My Custom Pieces** (only sets `assets/pieces/*`)
  2. `#2` **Midnight Board** (only sets `assets/board.json`)
  3. `#3` **Amethyst Mist** (sets the full light UI palette)
  4. `BASE` **Lichess Default**
- Use the **▲ / ▼** buttons to reorder priority, or click **Edit** on any active or available pack to tweak it in Theme Studio.

---

## Editing a `.zip` Theme Pack by Hand

Every `.zip` exported by Theme Studio is a plain, human-readable archive:

```text
my-theme.zip
├── pack.json                  # Metadata: id, name, author, version, description, mode, borderRadiusPx, fontFamily
├── README.txt                 # Quick reminder of the pack layout
└── assets/
    ├── palette.json           # Optional partial or full UI color palette
    ├── board.json             # Optional square & highlight colors (lightSquare, darkSquare, lastMove, ...)
    ├── board.png              # Optional custom board image (.svg, .png, .webp, .jpg)
    ├── background.jpg         # Optional page background image (.svg, .png, .webp, .jpg)
    ├── custom.css             # Optional extra CSS (automatically sanitized)
    └── pieces/
        ├── meta.json          # Optional { "scope": "both" | "self" | "opponent" | "none" }
        └── wK.svg ... bP.svg  # Any subset of the 12 pieces (.svg, .png, .webp, .jpg, .gif)
```

- **Command-line tools** (from a clone of the Outpost repo): `npm run outpost -- new-theme my-theme` starts a pack folder, `npm run outpost -- check-theme my-theme` imports it exactly like Theme Manager and lists problems, and `npm run outpost -- pack-theme my-theme` zips it for import.
- **Piece keys:** `wK`, `wQ`, `wR`, `wB`, `wN`, `wP` (White) and `bK`, `bQ`, `bR`, `bB`, `bN`, `bP` (Black).
- **Mix and match:** Unzip any pack, delete any file you don't want (for example, delete `assets/palette.json` to keep only its board & pieces), re-zip the folder, and import it via **Theme Manager → + Import `.zip` Pack**. Single top-level wrapper folders inside the `.zip` are handled automatically.

---

## Built-In Safety Guardrails

Theme Packs are sanitized automatically when loaded:

- `@import`, `javascript:`, `expression()`, and unsafe `url(...)` rules are stripped. Only `https://` and safe `data:image/*` URLs are allowed (SVGs with `<script>` tags or event handlers are rejected).
- Protected Outpost UI controls (the Outpost menu button, post-game Game Review button, navigation headers, and board piece positioning) cannot be hidden or disabled by custom CSS.
- **Safe Mode:** If a custom theme ever makes a page hard to read, append `?safeMode=1` to a client page URL or click **Reset to Default** in Theme Manager.
