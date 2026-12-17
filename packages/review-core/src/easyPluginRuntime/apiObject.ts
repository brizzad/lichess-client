/**
 * Easy Plugin API runtime (part 6 of 6): Inside `__lichessClientCreateEasyApi`: the returned `api` object, host capabilities and the
 * bound Standard SDK facade; closes the factory and the IIFE.
 * Concatenated in order by buildEasyPluginApiRuntimeScript() in ../easyPluginApi.ts.
 */
export function buildEasyRuntimeApiObjectSource(): string {
  return `    const api = {
      pluginId,
      getPlatform,
      addCSS,
      overrideThemeVars,
      setBackground,
      setAccentColor,
      setBoardStyle,
      hide,
      zenMode,
      toast: showToast,
      showBanner,
      addButton,
      addPanel,
      addGameButton,
      addPostGameButton,
      onShortcut,
      onPage,
      onGameStart,
      onGameFinished,
      onMove,
      onLowTime,
      onElement,
      getGameInfo,
      fetchGame,
      every,
      after,
      playTone,
      speak,
      setSound: (event, clipOrUrl) => {
        const VALID_EVENTS = new Set([
          'move', 'capture', 'check', 'castle', 'promote',
          'checkmate', 'brilliant', 'blunder', 'notify', 'confirmation',
        ]);
        if (!VALID_EVENTS.has(String(event))) return () => {};
        const isSafeAudioUrl = (u) => {
          if (typeof u !== 'string') return false;
          const s = u.trim();
          if (!s || s.length > 1500000) return false;
          if (/^data:audio\\/(mpeg|mp3|ogg|wav|webm|flac|aac)(;base64)?,/i.test(s)) return true;
          try {
            const parsed = new URL(s);
            return parsed.protocol === 'https:';
          } catch {
            return false;
          }
        };
        let normalized = null;
        if (typeof clipOrUrl === 'string') {
          if (isSafeAudioUrl(clipOrUrl)) {
            normalized = { url: clipOrUrl.trim() };
          } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(clipOrUrl.trim())) {
            normalized = { synth: clipOrUrl.trim() };
          }
        } else if (clipOrUrl && typeof clipOrUrl === 'object') {
          const cleanClip = {};
          if (typeof clipOrUrl.url === 'string') {
            if (!isSafeAudioUrl(clipOrUrl.url)) return () => {};
            cleanClip.url = clipOrUrl.url.trim();
          }
          if (typeof clipOrUrl.synth === 'string') {
            cleanClip.synth = clipOrUrl.synth;
          }
          if (typeof clipOrUrl.volume === 'number' && Number.isFinite(clipOrUrl.volume)) {
            cleanClip.volume = Math.max(0, Math.min(2, clipOrUrl.volume));
          }
          if (cleanClip.url || cleanClip.synth) normalized = cleanClip;
        }
        if (!normalized) return () => {};
        if (!window.__lichessClientSoundOverrides) {
          window.__lichessClientSoundOverrides = new Map();
        }
        const entry = window.__lichessClientSoundOverrides.get(pluginId) || {};
        entry[event] = normalized;
        window.__lichessClientSoundOverrides.set(pluginId, entry);
        const undo = () => {
          const cur = window.__lichessClientSoundOverrides && window.__lichessClientSoundOverrides.get(pluginId);
          if (cur) {
            delete cur[event];
            if (Object.keys(cur).length === 0) {
              window.__lichessClientSoundOverrides.delete(pluginId);
            }
          }
        };
        registerCleanup(pluginId, undo);
        return undo;
      },
      setSoundPack: (clipsMap) => {
        if (!clipsMap || typeof clipsMap !== 'object') return () => {};
        const undos = [];
        for (const [ev, val] of Object.entries(clipsMap)) {
          undos.push(api.setSound(ev, val));
        }
        return () => undos.forEach((u) => { try { u(); } catch {} });
      },
      copyText,
      save,
      load,
      remove: removeKey,
      getStorageAll,
      prompt: showPromptModal,
      confirm: showConfirmModal,
      modal: showCustomModal,
      defineSettings,
      getSettings: readSettingsValues,
      getSetting: (key) => readSettingsValues()[key],
      openSettings,
      modifyReview,
      onReviewMove,
      onReviewLoaded,
      drawArrow,
      clearArrows,
    };

    // Host capabilities (internet, shared data, messaging, notifications, bundled assets).
    // The app enforces the manifest's permissions and hosts; these checks only explain mistakes.
    const hostApi = window.__outpostCreateHostApi(
      pluginId,
      Array.from(grantedPermissions),
      window.__outpostGetPluginHost(),
      (fn) => registerCleanup(pluginId, fn)
    );
    api.net = hostApi.net;
    api.data = hostApi.data;
    api.messages = hostApi.messages;
    api.notify = hostApi.notify;
    api.openUrl = hostApi.openUrl;
    api.assets = hostApi.assets;
    api.host = hostApi.host;

    // Standard Programming SDK facade, bound to THIS plugin (its id and permissions), never to
    // whatever id the plugin code claims. The injection wrapper exposes it as window.OutpostSDK (and the legacy window.LichessClientSDK)
    // only while this plugin's top-level code runs.
    api.sdk = {
      definePlugin: (manifest, setup) => {
        try {
          const id = pluginId;
          const pApi = api;
          const ctx = {
            manifest,
            platform: pApi.getPlatform(),
            ui: {
              addCSS: pApi.addCSS,
              overrideThemeVars: pApi.overrideThemeVars,
              setBackground: pApi.setBackground,
              setAccentColor: pApi.setAccentColor,
              setBoardStyle: pApi.setBoardStyle,
              hide: pApi.hide,
              zenMode: pApi.zenMode,
              toast: pApi.toast,
              showBanner: pApi.showBanner,
              addButton: pApi.addButton,
              addPanel: pApi.addPanel,
              addGameButton: pApi.addGameButton,
              addPostGameButton: pApi.addPostGameButton,
              prompt: pApi.prompt,
              confirm: pApi.confirm,
              modal: pApi.modal,
              onShortcut: pApi.onShortcut,
            },
            lichess: {
              onPage: pApi.onPage,
              onGameStart: pApi.onGameStart,
              onGameFinished: pApi.onGameFinished,
              onMove: pApi.onMove,
              onLowTime: pApi.onLowTime,
              onElement: pApi.onElement,
              getGameInfo: pApi.getGameInfo,
              fetchGame: pApi.fetchGame,
            },
            timers: {
              every: pApi.every,
              after: pApi.after,
            },
            settings: {
              define: pApi.defineSettings,
              get: pApi.getSetting,
              all: pApi.getSettings,
              open: pApi.openSettings,
            },
            review: {
              modify: pApi.modifyReview,
              onMove: pApi.onReviewMove,
              onLoaded: pApi.onReviewLoaded,
              drawArrow: pApi.drawArrow,
              clearArrows: pApi.clearArrows,
            },
            storage: {
              get: pApi.load,
              set: pApi.save,
              remove: pApi.remove,
              all: pApi.getStorageAll,
            },
            audio: {
              playTone: pApi.playTone,
              speak: pApi.speak,
              setSound: pApi.setSound,
              setSoundPack: pApi.setSoundPack,
            },
            clipboard: {
              copy: pApi.copyText,
            },
            net: pApi.net,
            data: pApi.data,
            messages: pApi.messages,
            notify: pApi.notify,
            openUrl: pApi.openUrl,
            assets: pApi.assets,
            host: pApi.host,
          };
          const teardown = typeof setup === 'function' ? setup(ctx) : undefined;
          if (typeof teardown === 'function') registerCleanup(id, teardown);
        } catch (err) {
          console.error('[OutpostSDK]', err);
        }
      },
    };

    return api;
  };
})();`;
}
