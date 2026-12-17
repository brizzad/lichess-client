import { EASY_HIDE_TARGETS } from './easyPluginRecipes.js';
import { buildEasyRuntimePageGateSource } from './easyPluginRuntime/pageGate.js';
import { buildEasyRuntimeUiPrimitivesSource } from './easyPluginRuntime/uiPrimitives.js';
import { buildEasyRuntimeApiPageUiSource } from './easyPluginRuntime/apiPageUi.js';
import { buildEasyRuntimeApiGameSource } from './easyPluginRuntime/apiGame.js';
import { buildEasyRuntimeApiReviewSettingsSource } from './easyPluginRuntime/apiReviewSettings.js';
import { buildEasyRuntimeApiObjectSource } from './easyPluginRuntime/apiObject.js';

export type { EasyScriptRecipe } from './easyPluginRecipes.js';
export { EASY_HIDE_TARGETS, EASY_SCRIPT_RECIPES } from './easyPluginRecipes.js';

/**
 * Generates the self-contained browser runtime script that exposes
 * `window.__lichessClientCreateEasyApi(pluginId)` and
 * `window.__lichessClientCleanupEasyApi(pluginId)` on lichess.org pages.
 *
 * Completely optional — standard plugins do not need to call it,
 * and Fair-Play guardrails are built into `onGameFinished` and `addPostGameButton`.
 */
export function buildEasyPluginApiRuntimeScript(): string {
  const hideMapJson = JSON.stringify(EASY_HIDE_TARGETS);

  return (
    buildEasyRuntimePageGateSource(hideMapJson) +
    buildEasyRuntimeUiPrimitivesSource() +
    buildEasyRuntimeApiPageUiSource() +
    buildEasyRuntimeApiGameSource() +
    buildEasyRuntimeApiReviewSettingsSource() +
    buildEasyRuntimeApiObjectSource()
  );
}

export interface PluginInjectionInput {
  id: string;
  script: string;
  permissions: readonly string[];
  /**
   * Only true for directory plugins that declared "live-game-qol", passed moderation, and whose
   * files still match the reviewed hashes. Everything else waits until no live game is on screen.
   */
  allowDuringLiveGames: boolean;
  /**
   * Set ONLY after the app checked, with a real JavaScript parser, that `script` on its own is a
   * complete function body for PLUGIN_SCRIPT_PARAMS (see isCompleteFunctionBody callers). Then the
   * source is embedded as code, which works on pages whose security policy forbids eval (most of
   * lichess.org). A complete function body can't close the wrapper early, so the gate still holds.
   * Without it the source is compiled from a string at run time, which those pages refuse.
   */
  sourceValidated?: boolean;
}

/** Parameter names plugin code is compiled with (validation must use the same list). */
export const PLUGIN_SCRIPT_PARAMS = ['Outpost', 'LC', 'LichessPlugin', 'window', 'document'] as const;

/**
 * Wraps a plugin script for injection into lichess.org (desktop and Android use the same wrapper).
 * The script runs once per page, with its own Easy API instance (bound to its id and declared
 * permissions), and only when the fair-play gate says the page is safe.
 * Requires buildEasyPluginApiRuntimeScript() to have run in the page first.
 */
export function buildPluginInjectionScript(input: PluginInjectionInput): string {
  const safeId = JSON.stringify(input.id);
  const perms = JSON.stringify(Array.from(input.permissions));
  const allowLive = input.allowDuringLiveGames ? 'true' : 'false';
  // The plugin source travels as a string literal and is compiled INSIDE the gate. Pasting it
  // into the wrapper as code would let a script close the wrapper early ("}); })(); …") and run
  // outside the fair-play gate. If a page ever forbids eval, plugins simply don't run (fail-safe).
  const source = jsStringLiteral(input.script);
  const params = PLUGIN_SCRIPT_PARAMS.join(', ');
  const run = input.sourceValidated
    ? `(function(${params}) {\n${input.script}\n}).call(window, LC, LC, LC, window, document);`
    : `new Function(${PLUGIN_SCRIPT_PARAMS.map((p) => `'${p}'`).join(', ')}, ${source})(LC, LC, LC, window, document);`;
  return `(() => {
  if (!window.__lichessClientRunWhenSafe) return;
  window.__lichessClientPluginsLoaded = window.__lichessClientPluginsLoaded || {};
  if (window.__lichessClientPluginsLoaded[${safeId}]) return;
  window.__lichessClientPluginsLoaded[${safeId}] = true;
  window.__lichessClientRunWhenSafe(${safeId}, ${allowLive}, () => {
    const LC = window.__lichessClientCreateEasyApi(${safeId}, ${perms});
    const previousSdk = window.LichessClientSDK;
    const previousOutpostSdk = window.OutpostSDK;
    window.LichessClientSDK = LC.sdk;
    window.OutpostSDK = LC.sdk;
    try {
      ${run}
    } catch (e) {
      console.warn('[Outpost] plugin failed', ${safeId}, e);
    } finally {
      window.LichessClientSDK = previousSdk;
      window.OutpostSDK = previousOutpostSdk;
    }
  });
})();`;
}

/** A JS string literal for arbitrary text (JSON escaping plus the two line separators). */
function jsStringLiteral(text: string): string {
  return JSON.stringify(text).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** Permissions a script needs, based on the Easy API / SDK hooks it calls. */
export function inferPermissionsFromScript(code: string): string[] {
  const out = new Set<string>();
  if (/\b(Outpost|LC|LichessPlugin)\.(onMove|onGameStart|onLowTime)\b|\bctx\.lichess\.(onMove|onGameStart|onLowTime)\b/.test(code)) {
    out.add('live-game-qol');
  }
  if (/\b(Outpost|LC|LichessPlugin)\.(onGameFinished|addPostGameButton|fetchGame)\b|\bctx\.lichess\.(onGameFinished|fetchGame)\b|\bctx\.ui\.addPostGameButton\b/.test(code)) {
    out.add('game-finished-hook');
  }
  if (/\b(Outpost|LC|LichessPlugin)\.(modifyReview|onReviewMove|onReviewLoaded|drawArrow|clearArrows)\b|\bctx\.review\./.test(code)) {
    out.add('review-hook');
  }
  return Array.from(out);
}
