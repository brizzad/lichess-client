/**
 * @lichessreview/plugin-sdk
 * Standard typed programming library for building cross-platform Outpost plugins
 * compatible with Linux, Windows, Browser Extensions, and Android mobile.
 */

export type PlatformOS = 'linux' | 'windows' | 'macos' | 'android' | 'web';

export interface PlatformInfo {
  os: PlatformOS;
  isMobile: boolean;
  isDesktop: boolean;
  isExtension: boolean;
}

export interface ReviewMoveHookContext {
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

export interface ReviewLoadedContext {
  gameId: string;
  white: string;
  black: string;
  accuracyWhite: number;
  accuracyBlack: number;
  moveCount: number;
  speed?: string;
}

export interface ReviewArrow {
  orig: string;
  dest?: string;
  brush: 'green' | 'blue' | 'red' | 'yellow';
}

export interface ReviewPanelSection {
  title: string;
  lines: string[];
  accentColor?: string;
}

export interface ReviewModifierHooks {
  /** Override or append to the built-in Coach headline, explanation, or accent color */
  modifyCoachNote?: (
    ctx: ReviewMoveHookContext
  ) => { headline?: string; explanation?: string; badgeColor?: string } | void;
  /** Add custom arrows or square highlights to the built-in Game Review board */
  addBoardArrows?: (ctx: ReviewMoveHookContext) => ReviewArrow[] | void;
  /** Add a custom text card to the built-in Game Review Coach panel */
  addPanelSection?: (ctx: ReviewMoveHookContext) => ReviewPanelSection | null | void;
}

export interface PluginDefinitionManifest {
  id: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
}

export interface PluginModalField {
  key: string;
  label: string;
  type?: 'text' | 'textarea' | 'number' | 'boolean' | 'checkbox' | 'color' | 'select';
  default?: string | number | boolean;
  value?: string | number | boolean;
  description?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<string | { value: string; label: string }>;
}

export interface PluginPanelHandle {
  element: HTMLElement;
  body: HTMLElement;
  setContent: (next: string | string[] | Node) => void;
  setTitle: (nextTitle: string) => void;
  toggle: () => void;
  remove: () => void;
}

export interface PluginSettingsHandle {
  get: <T = unknown>(key: string) => T;
  set: (key: string, value: unknown) => Record<string, unknown>;
  all: () => Record<string, unknown>;
  open: () => Promise<Record<string, unknown> | null>;
  onChange: (handler: (values: Record<string, unknown>) => void) => () => void;
}

export interface LichessGameInfo {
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
  resultText: string | null;
}

export interface PluginContext {
  manifest: PluginDefinitionManifest;
  platform: PlatformInfo;
  ui: {
    addCSS: (css: string) => () => void;
    overrideThemeVars: (vars: Record<string, string>) => () => void;
    setBackground: (color: string) => () => void;
    setAccentColor: (color: string) => () => void;
    setBoardStyle: (opts: { border?: string; radius?: string; shadow?: string }) => () => void;
    hide: (targetOrSelector: string) => () => void;
    zenMode: (opts?: {
      hideChat?: boolean;
      hideBlog?: boolean;
      hideSpotlights?: boolean;
      hideRatings?: boolean;
      dimSidebar?: boolean;
    }) => () => void;
    toast: (message: string, opts?: { duration?: number; color?: string }) => () => void;
    showBanner: (text: string, opts?: { position?: 'top' | 'bottom'; color?: string }) => () => void;
    addButton: (
      label: string,
      onClick: () => void,
      opts?: { position?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'; color?: string }
    ) => () => void;
    addPanel: (
      title: string,
      content: string | string[] | Node,
      opts?: {
        position?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
        width?: number;
        collapsible?: boolean;
        collapsed?: boolean;
        color?: string;
      }
    ) => PluginPanelHandle;
    addGameButton: (
      label: string,
      onClick: (info: LichessGameInfo) => void,
      opts?: { position?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'; color?: string }
    ) => () => void;
    addPostGameButton: (
      label: string,
      onClick: (game: { id: string; url: string }) => void,
      opts?: { position?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'; color?: string }
    ) => () => void;
    prompt: (title: string, message: string, defaultValue?: string) => Promise<string | null>;
    confirm: (
      title: string,
      message: string,
      opts?: { confirmLabel?: string; cancelLabel?: string; danger?: boolean }
    ) => Promise<boolean>;
    modal: (opts: {
      title: string;
      message?: string;
      body?: string | Node;
      fields?: PluginModalField[];
      confirmLabel?: string;
      cancelLabel?: string;
    }) => Promise<Record<string, unknown> | boolean | null>;
    onShortcut: (combo: string, handler: (e: KeyboardEvent) => void) => () => void;
  };
  lichess: {
    onPage: (kind: string, handler: (info: { page: string; url: string; gameId: string | null }) => void) => () => void;
    onGameStart: (handler: (game: { id: string; url: string }) => void) => () => void;
    onGameFinished: (
      handler: (game: {
        id: string;
        url: string;
        isJustFinished: boolean;
        myColor: 'white' | 'black' | null;
        me: string | null;
        opponent: string | null;
        result: 'win' | 'loss' | 'draw' | null;
        resultText: string | null;
      }) => void
    ) => () => void;
    onMove: (
      handler: (info: { moveCount: number; lastSan: string; isLive: boolean; gameId: string | null }) => void
    ) => () => void;
    onLowTime: (thresholdSeconds: number, handler: (info: { id: string; secondsLeft: number }) => void) => () => void;
    onElement: (selector: string, handler: (el: Element) => void) => () => void;
    getGameInfo: () => LichessGameInfo;
    fetchGame: (gameId?: string) => Promise<Record<string, unknown> | null>;
  };
  /** Auto-cleaned timers (cleared automatically when the plugin is toggled off) */
  timers: {
    every: (ms: number, handler: () => void) => () => void;
    after: (ms: number, handler: () => void) => () => void;
  };
  /** Declarative plugin settings with auto-generated modal & local persistence */
  settings: {
    define: (
      schema: PluginModalField[],
      opts?: { title?: string; showButton?: boolean; buttonLabel?: string; position?: string; shortcut?: string }
    ) => PluginSettingsHandle;
    get: <T = unknown>(key: string) => T;
    all: () => Record<string, unknown>;
    open: (title?: string) => Promise<Record<string, unknown> | null>;
  };
  /** Hooks for modifying the built-in Game Review plugin */
  review: {
    modify: (hooks: ReviewModifierHooks) => () => void;
    onMove: (handler: (ctx: ReviewMoveHookContext) => void) => () => void;
    onLoaded: (handler: (ctx: ReviewLoadedContext) => void) => () => void;
    drawArrow: (orig: string, dest?: string, brush?: 'green' | 'blue' | 'red' | 'yellow') => void;
    clearArrows: () => void;
  };
  storage: {
    get: <T = unknown>(key: string, fallback?: T) => T;
    set: (key: string, value: unknown) => void;
    remove: (key: string) => void;
    all: () => Record<string, unknown>;
  };
  audio: {
    playTone: (kind?: 'chime' | 'bell' | 'alert' | 'soft') => void;
    speak: (text: string) => void;
    /** Override a chess sound event ('move' | 'capture' | 'check' | 'castle' | 'promote' | 'checkmate' | 'brilliant' | 'blunder' | 'notify' | 'confirmation') with an https:// / data:audio/* URL or built-in synth preset. */
    setSound: (
      event: string,
      clipOrUrl: string | { url?: string; synth?: string; gain?: number }
    ) => () => void;
    /** Override multiple chess sound events at once (auto-cleaned on plugin disable). */
    setSoundPack: (
      clips: Record<string, string | { url?: string; synth?: string; gain?: number }>
    ) => () => void;
  };
  clipboard: {
    copy: (text: string) => Promise<boolean>;
  };
}

export type PluginSetupFn = (ctx: PluginContext) => void | (() => void);

/** The runtime object the app injects as window.OutpostSDK. */
export interface OutpostRuntimeSDK {
  definePlugin: (manifest: PluginDefinitionManifest, setup: PluginSetupFn) => void;
}

declare global {
  interface Window {
    OutpostSDK?: OutpostRuntimeSDK;
    /** The same object as OutpostSDK, under the app's old name. Kept so older plugins keep working. */
    LichessClientSDK?: OutpostRuntimeSDK;
  }
}

/**
 * Registers a standard typed plugin with the Outpost runtime.
 * Works identically on Linux, Windows, Browser Extensions, and Android mobile.
 */
export function definePlugin(manifest: PluginDefinitionManifest, setup: PluginSetupFn): void {
  const runtime = typeof window !== 'undefined' ? window.OutpostSDK ?? window.LichessClientSDK : undefined;
  if (runtime?.definePlugin) {
    runtime.definePlugin(manifest, setup);
  } else {
    console.warn('[OutpostSDK] Runtime not detected. Load this plugin inside Outpost.');
  }
}
