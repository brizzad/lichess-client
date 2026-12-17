/**
 * Easy Plugin API runtime (part 5 of 6): Inside `__lichessClientCreateEasyApi`: built-in Game Review hooks/arrows and declarative
 * plugin settings.
 * Concatenated in order by buildEasyPluginApiRuntimeScript() in ../easyPluginApi.ts.
 */
export function buildEasyRuntimeApiReviewSettingsSource(): string {
  return `    // Built-in Game Review modification registry (consumed live by ReviewApp on Linux, Windows & Android!)
    function ensureReviewRegistry() {
      window.__lichessClientReviewHooks = window.__lichessClientReviewHooks || {
        modifiers: new Map(),
        moveListeners: new Map(),
        loadListeners: new Map(),
        customArrows: new Map(),
        notifyChanged: null,
      };
      return window.__lichessClientReviewHooks;
    }

    function triggerReviewRefresh() {
      const reg = ensureReviewRegistry();
      if (typeof reg.notifyChanged === 'function') {
        try { reg.notifyChanged(); } catch {}
      }
    }

    function modifyReview(hooks) {
      if (!requirePermission('review-hook', 'modifyReview')) return noopRemove;
      const reg = ensureReviewRegistry();
      reg.modifiers.set(pluginId, hooks || {});
      triggerReviewRefresh();
      const remove = () => {
        reg.modifiers.delete(pluginId);
        triggerReviewRefresh();
      };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onReviewMove(handler) {
      if (!requirePermission('review-hook', 'onReviewMove')) return noopRemove;
      const reg = ensureReviewRegistry();
      if (!reg.moveListeners.has(pluginId)) reg.moveListeners.set(pluginId, []);
      reg.moveListeners.get(pluginId).push(handler);
      const remove = () => {
        const arr = reg.moveListeners.get(pluginId) || [];
        reg.moveListeners.set(pluginId, arr.filter((fn) => fn !== handler));
      };
      registerCleanup(pluginId, remove);
      return remove;
    }

    function onReviewLoaded(handler) {
      if (!requirePermission('review-hook', 'onReviewLoaded')) return noopRemove;
      const reg = ensureReviewRegistry();
      if (!reg.loadListeners.has(pluginId)) reg.loadListeners.set(pluginId, []);
      reg.loadListeners.get(pluginId).push(handler);
      const remove = () => {
        const arr = reg.loadListeners.get(pluginId) || [];
        reg.loadListeners.set(pluginId, arr.filter((fn) => fn !== handler));
      };
      registerCleanup(pluginId, remove);
      return remove;
    }

    let arrowCleanupRegistered = false;

    function drawArrow(orig, dest, brush) {
      if (!requirePermission('review-hook', 'drawArrow')) return noopRemove;
      const reg = ensureReviewRegistry();
      const list = reg.customArrows.get(pluginId) || [];
      list.push({ orig: String(orig), dest: dest ? String(dest) : undefined, brush: brush || 'blue' });
      reg.customArrows.set(pluginId, list);
      if (!arrowCleanupRegistered) {
        arrowCleanupRegistered = true;
        registerCleanup(pluginId, clearArrows);
      }
      triggerReviewRefresh();
    }

    function clearArrows() {
      const reg = ensureReviewRegistry();
      reg.customArrows.delete(pluginId);
      triggerReviewRefresh();
    }

    // Declarative plugin settings (auto-generates a native Settings modal + persists locally)
    let settingsSchema = [];
    const settingsListeners = [];
    const SETTINGS_KEY = '__settings__';

    function readSettingsValues() {
      const stored = load(SETTINGS_KEY, {});
      const base = stored && typeof stored === 'object' ? stored : {};
      const out = {};
      settingsSchema.forEach((f) => {
        if (!f || !f.key) return;
        out[f.key] = Object.prototype.hasOwnProperty.call(base, f.key) ? base[f.key] : f.default;
      });
      return out;
    }

    function writeSettingsValues(next) {
      save(SETTINGS_KEY, next);
      settingsListeners.forEach((fn) => {
        try { fn(next); } catch (err) { console.error('[EasyPlugin]', pluginId, err); }
      });
    }

    function openSettings(title) {
      if (!settingsSchema.length) return Promise.resolve(null);
      const current = readSettingsValues();
      const modalFields = settingsSchema.map((f) => ({
        ...f,
        value: current[f.key],
      }));
      return showCustomModal({
        title: title || (pluginId + ' Settings'),
        fields: modalFields,
        confirmLabel: 'Save Settings',
      }).then((res) => {
        if (!res) return null;
        writeSettingsValues(res);
        showToast('Settings saved!', { duration: 2200 });
        return res;
      });
    }

    function defineSettings(schema, opts) {
      settingsSchema = Array.isArray(schema) ? schema.filter((f) => f && typeof f.key === 'string') : [];
      const o = opts || {};
      if (o.showButton) {
        addButton(o.buttonLabel || 'Plugin Settings', () => { void openSettings(o.title); }, {
          position: o.position || 'bottom-left',
        });
      }
      if (o.shortcut) {
        onShortcut(o.shortcut, () => { void openSettings(o.title); });
      }
      return {
        get: (key) => readSettingsValues()[key],
        set: (key, value) => {
          const next = { ...readSettingsValues(), [key]: value };
          writeSettingsValues(next);
          return next;
        },
        all: readSettingsValues,
        open: () => openSettings(o.title),
        onChange: (fn) => {
          if (typeof fn !== 'function') return noopRemove;
          settingsListeners.push(fn);
          const remove = () => {
            const idx = settingsListeners.indexOf(fn);
            if (idx >= 0) settingsListeners.splice(idx, 1);
          };
          registerCleanup(pluginId, remove);
          return remove;
        },
      };
    }

`;
}
