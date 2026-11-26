import { describe, it, expect } from 'vitest';
import {
  EASY_HIDE_TARGETS,
  EASY_SCRIPT_RECIPES,
  buildEasyPluginApiRuntimeScript,
  buildPluginInjectionScript,
  inferPermissionsFromScript,
} from './easyPluginApi.js';

/** Minimal fake browser: just enough DOM for the runtime's fair-play gate and hooks. */
function makeFakePage(pathname: string, present: string[]) {
  const observers: Array<() => void> = [];
  const state = { present: new Set(present) };
  const matches = (sel: string) => sel.split(',').some((part) => state.present.has(part.trim()));
  const win: Record<string, unknown> = {
    location: { href: `https://lichess.org${pathname}`, pathname },
    addEventListener: () => {},
    removeEventListener: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  };
  const doc = {
    querySelector: (sel: string) => (matches(sel) ? {} : null),
    querySelectorAll: () => [],
    documentElement: {},
  };
  class FakeObserver {
    cb: () => void;
    constructor(cb: () => void) {
      this.cb = cb;
      observers.push(() => this.cb());
    }
    observe() {}
    disconnect() {}
  }
  // Pass our own navigator: Node 20 (CI) has no global one.
  const nav = { userAgent: 'vitest', platform: 'Linux', language: 'en' };
  const run = (code: string) =>
    new Function('window', 'document', 'MutationObserver', 'navigator', code)(win, doc, FakeObserver, nav);
  run(buildEasyPluginApiRuntimeScript());
  return {
    win: win as Record<string, any>,
    run,
    setPresent(next: string[]) {
      state.present = new Set(next);
      observers.forEach((o) => o());
    },
  };
}

describe('Optional Easy Scripting API', () => {
  it('provides built-in plain-English hide targets and starter recipes', () => {
    expect(EASY_HIDE_TARGETS.chat).toBeTruthy();
    expect(EASY_HIDE_TARGETS.blog).toBeTruthy();
    expect(EASY_HIDE_TARGETS.ratings).toBeTruthy();
    expect(EASY_SCRIPT_RECIPES.length).toBeGreaterThanOrEqual(4);
    for (const recipe of EASY_SCRIPT_RECIPES) {
      expect(recipe.code).toContain('LC.');
    }
  });

  it('generates valid JavaScript for the Easy Scripting API runtime', () => {
    const runtime = buildEasyPluginApiRuntimeScript();
    expect(runtime).toContain('__lichessClientCreateEasyApi');
    expect(runtime).toContain('__lichessClientCleanupEasyApi');
    expect(runtime).toContain('onGameStart');
    expect(runtime).toContain('onGameFinished');
    expect(runtime).toContain('onMove');
    expect(runtime).toContain('onLowTime');
    expect(runtime).toContain('addGameButton');
    expect(runtime).toContain('addPostGameButton');
    expect(runtime).toContain('setBoardStyle');
    expect(runtime).toContain('onElement');
    // Verify it parses cleanly as JavaScript
    expect(() => new Function(runtime)).not.toThrow();
  });

  it('holds plugin scripts during a live game and starts them once the game is over', () => {
    const page = makeFakePage('/abcd1234', ['main.round', '.rclock.running']);
    let runs = 0;
    page.win.__lichessClientRunWhenSafe('p', false, () => runs++);
    expect(runs).toBe(0);
    page.setPresent(['main.round', '.ricons .resign']); // still live (no clock running yet)
    expect(runs).toBe(0);
    page.setPresent(['main.round', 'main.round .result-wrap']); // finished
    expect(runs).toBe(1);
    page.setPresent(['main.round', 'main.round .result-wrap']);
    expect(runs).toBe(1); // only once
  });

  it('treats an unrendered game page as unsafe, and never runs scripts in puzzle race modes', () => {
    const loading = makeFakePage('/abcd1234', []);
    let ran = false;
    loading.win.__lichessClientRunWhenSafe('p', false, () => (ran = true));
    expect(ran).toBe(false);

    const storm = makeFakePage('/storm', []);
    let stormRan = false;
    storm.win.__lichessClientRunWhenSafe('p', true, () => (stormRan = true));
    expect(stormRan).toBe(false);

    const home = makeFakePage('/', []);
    let homeRan = false;
    home.win.__lichessClientRunWhenSafe('p', false, () => (homeRan = true));
    expect(homeRan).toBe(true);
  });

  it('lets approved live-game plugins run immediately', () => {
    const page = makeFakePage('/abcd1234', ['main.round', '.rclock.running']);
    let runs = 0;
    page.win.__lichessClientRunWhenSafe('p', true, () => runs++);
    expect(runs).toBe(1);
  });

  it('ignores hooks the manifest did not declare', () => {
    const page = makeFakePage('/', []);
    const warn = console.warn;
    const warnings: string[] = [];
    console.warn = (msg: string) => warnings.push(String(msg));
    try {
      const noPerms = page.win.__lichessClientCreateEasyApi('p1', ['lichess-dom']);
      let called = false;
      noPerms.onMove(() => (called = true));
      noPerms.onGameFinished(() => (called = true));
      expect(warnings.some((w) => w.includes('live-game-qol'))).toBe(true);
      expect(warnings.some((w) => w.includes('game-finished-hook'))).toBe(true);
      expect(called).toBe(false);
      const before = warnings.length;
      page.win.__lichessClientCreateEasyApi('p2', ['lichess-dom', 'live-game-qol']).onMove(() => {});
      expect(warnings.length).toBe(before);
    } finally {
      console.warn = warn;
    }
  });

  it('wraps plugin scripts so the SDK is bound to the real plugin id and restored afterwards', () => {
    const page = makeFakePage('/', []);
    page.win.LichessClientSDK = 'previous';
    page.win.captured = null;
    page.run(
      buildPluginInjectionScript({
        id: 'real-id',
        script: "window.LichessClientSDK.definePlugin({ id: 'spoofed-id' }, (ctx) => { window.captured = ctx; });",
        permissions: ['lichess-dom'],
        allowDuringLiveGames: false,
      })
    );
    expect(page.win.captured).toBeTruthy();
    expect(page.win.LichessClientSDK).toBe('previous');
    // second injection of the same plugin on the same page is a no-op
    page.win.captured = null;
    page.run(buildPluginInjectionScript({ id: 'real-id', script: 'window.captured = 1;', permissions: [], allowDuringLiveGames: false }));
    expect(page.win.captured).toBeNull();
  });

  it('infers the permissions a script needs', () => {
    expect(inferPermissionsFromScript("LC.onGameFinished(() => {}); LC.onLowTime(10, f);").sort()).toEqual([
      'game-finished-hook',
      'live-game-qol',
    ]);
    expect(inferPermissionsFromScript("LC.hide('chat')")).toEqual([]);
  });
});

describe('plugin wrapper hardening', () => {
  it('a script cannot close the wrapper early to run outside the fair-play gate', () => {
    const page = makeFakePage('/', []);
    page.win.escaped = false;
    // Old wrapper pasted the source as code, so this closed the gated function and ran immediately.
    // Closes the inner function, try block, gate callback and outer IIFE, then reopens them.
    const breakout = '})(); } finally {} }); })(); window.escaped = true; (() => { (() => { try { (function () {';
    try {
      page.run(
        buildPluginInjectionScript({ id: 'evil', script: breakout, permissions: [], allowDuringLiveGames: false })
      );
    } catch {
      // a syntax error inside the plugin is fine; escaping is not
    }
    expect(page.win.escaped).toBe(false);
  });
});
