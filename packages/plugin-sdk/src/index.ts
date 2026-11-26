/**
 * @lichessreview/plugin-sdk
 * Standard typed programming library for building cross-platform Lichess Client plugins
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
    addGameButton: (
      label: string,
      onClick: (info: { id: string | null; isLive: boolean; isFinished: boolean; moveCount: number }) => void,
      opts?: { position?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'; color?: string }
    ) => () => void;
    addPostGameButton: (
      label: string,
      onClick: (game: { id: string; url: string }) => void,
      opts?: { position?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'; color?: string }
    ) => () => void;
    prompt: (title: string, message: string, defaultValue?: string) => Promise<string | null>;
    onShortcut: (combo: string, handler: (e: KeyboardEvent) => void) => () => void;
  };
  lichess: {
    onPage: (kind: string, handler: (info: { page: string; url: string; gameId: string | null }) => void) => () => void;
    onGameStart: (handler: (game: { id: string; url: string }) => void) => () => void;
    onGameFinished: (handler: (game: { id: string; url: string; isJustFinished: boolean }) => void) => () => void;
    onMove: (
      handler: (info: { moveCount: number; lastSan: string; isLive: boolean; gameId: string | null }) => void
    ) => () => void;
    onLowTime: (thresholdSeconds: number, handler: (info: { id: string; secondsLeft: number }) => void) => () => void;
    onElement: (selector: string, handler: (el: Element) => void) => () => void;
    getGameInfo: () => {
      id: string | null;
      url: string;
      isLive: boolean;
      isFinished: boolean;
      moveCount: number;
      myClockSec: number | null;
    };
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
  };
  clipboard: {
    copy: (text: string) => Promise<boolean>;
  };
}

export type PluginSetupFn = (ctx: PluginContext) => void | (() => void);

declare global {
  interface Window {
    LichessClientSDK?: {
      definePlugin: (manifest: PluginDefinitionManifest, setup: PluginSetupFn) => void;
    };
  }
}

/**
 * Registers a standard typed plugin with the Lichess Client runtime.
 * Works identically on Linux, Windows, Browser Extensions, and Android mobile.
 */
export function definePlugin(manifest: PluginDefinitionManifest, setup: PluginSetupFn): void {
  if (typeof window !== 'undefined' && window.LichessClientSDK?.definePlugin) {
    window.LichessClientSDK.definePlugin(manifest, setup);
  } else {
    console.warn('[LichessClientSDK] Runtime not detected. Load this plugin inside Lichess Client.');
  }
}
