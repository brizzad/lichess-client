/**
 * Types for the Outpost Easy Scripting API (`Outpost.*`, also available as `LC` and `LichessPlugin`).
 *
 * Copy this file next to your plugin's content.js and put this on the first line of content.js:
 *
 *     /// <reference path="outpost.d.ts" />
 *
 * VS Code and most editors then autocomplete every command and show its docs, even in plain JS.
 * `npm run outpost -- new-plugin` adds both for you. Full guide: plugins/EASY_SCRIPTING_API.md
 *
 * Full plugins (internet access, shared data, messaging, background scripts, bundled assets) use
 * the HostApi part: Outpost.net, .data, .messages, .notify, .openUrl, .assets. These also exist as
 * `window.Outpost` on the plugin's own pages and background page. Guide: plugins/PLUGIN_SDK.md
 */

declare namespace Outpost {
  /** Call it to undo what a command did (remove the CSS, button, listener…). */
  type Remove = () => void;

  type HideTarget =
    | 'chat'
    | 'blog'
    | 'spotlights'
    | 'lobby-feed'
    | 'ratings'
    | 'footer'
    | 'top-banner'
    | 'tournaments'
    | (string & {});

  type Corner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
  type PageKind = 'home' | 'game' | 'puzzle' | 'analysis' | 'profile' | 'any';
  type Tone = 'chime' | 'bell' | 'soft' | 'alert';
  type Brush = 'green' | 'blue' | 'red' | 'yellow';
  type SoundEvent =
    | 'move'
    | 'capture'
    | 'check'
    | 'castle'
    | 'promote'
    | 'checkmate'
    | 'brilliant'
    | 'blunder'
    | 'notify'
    | 'confirmation';

  interface GameRef {
    id: string;
    url: string;
  }

  interface FinishedGame extends GameRef {
    /** True right after the game ended, false when viewing an older game. */
    isJustFinished: boolean;
    myColor: 'white' | 'black' | null;
    me: string | null;
    opponent: string | null;
    result: 'win' | 'loss' | 'draw' | null;
    resultText: string;
  }

  interface GameInfo {
    id: string | null;
    url: string;
    isLive: boolean;
    isFinished: boolean;
    moveCount: number;
    myClockSec: number | null;
    myColor: 'white' | 'black' | null;
    me: string | null;
    opponent: string | null;
    result: 'win' | 'loss' | 'draw' | null;
    resultText: string;
  }

  interface MoveEvent {
    moveCount: number;
    lastSan: string;
    isLive: boolean;
    gameId: string | null;
  }

  interface Platform {
    os: 'linux' | 'windows' | 'macos' | 'android' | 'web';
    isMobile: boolean;
    isDesktop: boolean;
    isExtension: boolean;
  }

  interface Panel {
    setContent(content: string | string[]): void;
    setTitle(title: string): void;
    toggle(): void;
    remove(): void;
  }

  type SettingField =
    | { key: string; label: string; type: 'boolean'; default?: boolean; description?: string }
    | { key: string; label: string; type: 'number'; default?: number; min?: number; max?: number; step?: number; description?: string }
    | { key: string; label: string; type: 'text' | 'color'; default?: string; description?: string }
    | { key: string; label: string; type: 'select'; default?: string; options: Array<string | { value: string; label: string }>; description?: string };

  interface ModalField {
    key: string;
    label: string;
    type?: 'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'color';
    default?: unknown;
    options?: Array<string | { value: string; label: string }>;
  }

  interface ReviewMove {
    ply: number;
    moveNumber: number;
    color: 'w' | 'b';
    san: string;
    uci: string;
    classification: string;
    bestMoveSan: string;
    bestMoveUci: string;
    headline: string;
    explanation: string;
    evalText: string;
    fenBefore: string;
    fenAfter: string;
  }

  interface ReviewHooks {
    /** Rewrite the coach's note for a move. Return the fields to replace, or nothing to keep them. */
    modifyCoachNote?(ctx: ReviewMove): { headline?: string; explanation?: string } | void;
    /** Extra arrows for the current move. */
    addBoardArrows?(ctx: ReviewMove): Array<{ orig: string; dest?: string; brush?: Brush }> | void;
    /** An extra card in the review side panel. */
    addPanelSection?(ctx: ReviewMove): { title: string; lines: string[]; accentColor?: string } | null | void;
  }

  /** A WebSocket-like connection through Outpost (desktop). Same events and readyState values. */
  interface Socket {
    readonly url: string;
    readonly readyState: 0 | 1 | 2 | 3;
    readonly protocol: string;
    binaryType: 'arraybuffer' | 'blob';
    onopen: ((event: { type: 'open' }) => void) | null;
    onmessage: ((event: { type: 'message'; data: string | ArrayBuffer | Blob }) => void) | null;
    onclose: ((event: { type: 'close'; code: number; reason: string; wasClean: boolean }) => void) | null;
    onerror: ((event: { type: 'error'; message: string }) => void) | null;
    addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void;
    removeEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void;
    /** Messages sent before the connection opens are queued. */
    send(data: string | ArrayBuffer | ArrayBufferView): void;
    close(code?: number, reason?: string): void;
  }

  interface FetchOptions extends Omit<RequestInit, 'body'> {
    body?: string | ArrayBuffer | ArrayBufferView | Blob | URLSearchParams;
    /** Shortcut: sends JSON and sets content-type. */
    json?: unknown;
    /** Milliseconds (default 30000, max 120000). */
    timeout?: number;
  }

  /**
   * What a full plugin can do beyond the page it runs in. Desktop app: everything. Android:
   * net.fetch, data and notify (as a toast). Calls are checked by the app against manifest.json.
   */
  interface HostApi {
    /** "desktop", "android" or "web", and what this platform supports. */
    readonly host: { platform: string; capabilities: string[] };
    net: {
      /**
       * fetch() to the servers in manifest.json "hosts" (needs "network"). Works where the page
       * itself may not connect (lichess.org only allows its own servers). Cookies are never sent.
       */
      fetch(url: string, options?: FetchOptions): Promise<Response>;
      /** A WebSocket to a declared host (ws:// only for localhost / IP addresses). Desktop. */
      socket(url: string, protocols?: string | string[]): Socket;
    };
    /** Saved on this device, private to this plugin, shared by its Lichess script, page and background. 5 MB. */
    data: {
      get<T = any>(key: string): Promise<T | null>;
      set(key: string, value: unknown): Promise<boolean>;
      remove(key: string): Promise<boolean>;
      all(): Promise<Record<string, unknown>>;
      onChange(listener: (key: string, value: unknown) => void): Remove;
    };
    /** Between this plugin's Lichess script, its pages and its background script (desktop). */
    messages: {
      send(message: any): Promise<boolean>;
      on(listener: (message: any, from: 'lichess' | 'review' | 'page' | 'background') => void): Remove;
    };
    /** A system notification (needs "notifications"). At most one every 3 seconds. */
    notify(title: string, body?: string): Promise<boolean>;
    /** Opens an https:// link in the system browser. */
    openUrl(url: string): Promise<boolean>;
    /** Files bundled with the plugin. */
    assets: {
      read(path: string): Promise<Uint8Array>;
      text(path: string): Promise<string>;
      json<T = unknown>(path: string): Promise<T>;
      /** A blob: URL for <img>, <audio> and CSS: works on lichess.org. Desktop. */
      blobUrl(path: string): Promise<string>;
      /** A direct URL, for the plugin's own pages and background page only. */
      url(path: string): string | null;
    };
  }

  interface Api extends HostApi {
    /** This plugin's id. */
    readonly pluginId: string;
    getPlatform(): Platform;

    // Appearance & focus (lichess-dom)
    addCSS(cssText: string): Remove;
    overrideThemeVars(vars: Record<string, string>): Remove;
    setBackground(color: string): Remove;
    setAccentColor(color: string): Remove;
    setBoardStyle(style: { border?: string; radius?: string; shadow?: string }): Remove;
    /** Hide part of Lichess by friendly name or CSS selector. */
    hide(target: HideTarget): Remove;
    zenMode(options?: {
      hideChat?: boolean;
      hideBlog?: boolean;
      hideSpotlights?: boolean;
      hideRatings?: boolean;
      dimSidebar?: boolean;
    }): Remove;

    // Notifications, banners, panels & dialogs
    toast(message: string, options?: { duration?: number; color?: string }): void;
    showBanner(text: string, options?: { position?: 'top' | 'bottom'; color?: string }): Remove;
    addPanel(
      title: string,
      content: string | string[],
      options?: { position?: Corner; width?: number; collapsible?: boolean; collapsed?: boolean; color?: string }
    ): Panel;
    prompt(title: string, message: string, defaultValue?: string): Promise<string | null>;
    confirm(
      title: string,
      message: string,
      options?: { confirmLabel?: string; cancelLabel?: string; danger?: boolean }
    ): Promise<boolean>;
    modal(options: { title: string; message?: string; fields: ModalField[] }): Promise<Record<string, unknown> | null>;

    // Buttons, shortcuts & timers
    addButton(label: string, onClick: () => void, options?: { position?: Corner; color?: string }): Remove;
    /** Only shown on finished or past games. */
    addPostGameButton(label: string, onClick: (game: GameRef) => void, options?: { color?: string }): Remove;
    addGameButton(label: string, onClick: () => void, options?: { color?: string }): Remove;
    /** e.g. 'Alt+N', 'Ctrl+Shift+K' */
    onShortcut(combo: string, handler: (event: KeyboardEvent) => void): Remove;
    /** Repeating timer, stopped automatically when the plugin is turned off. */
    every(ms: number, handler: () => void): Remove;
    /** One-shot timer, cancelled automatically when the plugin is turned off. */
    after(ms: number, handler: () => void): Remove;

    // Settings (storage)
    defineSettings<T extends Record<string, unknown> = Record<string, unknown>>(
      schema: SettingField[],
      options?: { showButton?: boolean; shortcut?: string; title?: string }
    ): {
      get<K extends keyof T>(key: K): T[K];
      set<K extends keyof T>(key: K, value: T[K]): void;
      all(): T;
      open(): Promise<void>;
      onChange(fn: (values: T) => void): Remove;
    };
    getSetting<T = unknown>(key: string): T;
    getSettings<T extends Record<string, unknown> = Record<string, unknown>>(): T;
    openSettings(title?: string): Promise<void>;

    // Game & page events
    /** Needs live-game-qol. */
    onGameStart(handler: (game: GameRef) => void): Remove;
    /** Needs live-game-qol to fire during live games. */
    onMove(handler: (move: MoveEvent) => void): Remove;
    /** Needs live-game-qol. */
    onLowTime(seconds: number, handler: (info: { id: string; secondsLeft: number }) => void): Remove;
    /** Needs game-finished-hook. */
    onGameFinished(handler: (game: FinishedGame) => void): Remove;
    /** Finished games only. Needs game-finished-hook. */
    fetchGame(gameId?: string): Promise<Record<string, unknown> | null>;
    onPage(kind: PageKind, handler: () => void): Remove;
    onElement(selector: string, handler: (el: HTMLElement) => void): Remove;
    getGameInfo(): GameInfo;

    // Sounds, speech, clipboard & data
    playTone(kind?: Tone): void;
    speak(text: string): void;
    /** A synth name or an https:// / data:audio URL. */
    setSound(event: SoundEvent, clipOrUrl: string | { url?: string; synth?: string; volume?: number }): Remove;
    setSoundPack(pack: Partial<Record<SoundEvent, string | { url?: string; synth?: string; volume?: number }>>): Remove;
    copyText(text: string): Promise<boolean>;
    save(key: string, value: unknown): void;
    load<T = unknown>(key: string, defaultValue?: T): T;
    remove(key: string): void;
    getStorageAll(): Record<string, unknown>;

    // Game Review (review-hook)
    modifyReview(hooks: ReviewHooks): Remove;
    onReviewMove(handler: (move: ReviewMove) => void): Remove;
    onReviewLoaded(
      handler: (game: {
        gameId: string;
        white: string;
        black: string;
        accuracyWhite: number;
        accuracyBlack: number;
        moveCount: number;
      }) => void
    ): Remove;
    drawArrow(orig: string, dest?: string, brush?: Brush): void;
    clearArrows(): void;
  }
}

declare const Outpost: Outpost.Api;

/** The programming SDK: `OutpostSDK.definePlugin(meta, (ctx) => { ... })`. */
declare const OutpostSDK: {
  definePlugin(
    meta: Record<string, unknown>,
    setup: (ctx: Outpost.HostApi & { manifest: Record<string, unknown>; platform: Outpost.Platform; [area: string]: any }) => void | (() => void)
  ): void;
};
/** Older name for `Outpost`. */
declare const LC: Outpost.Api;
/** Older name for `Outpost`. */
declare const LichessPlugin: Outpost.Api;
