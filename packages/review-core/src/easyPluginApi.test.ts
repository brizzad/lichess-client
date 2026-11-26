import { describe, it, expect } from 'vitest';
import {
  EASY_HIDE_TARGETS,
  EASY_SCRIPT_RECIPES,
  buildEasyPluginApiRuntimeScript,
} from './easyPluginApi.js';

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
});
