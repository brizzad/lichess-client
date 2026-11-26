import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ALLOWED_PLUGIN_CATEGORIES,
  ALLOWED_PLUGIN_PERMISSIONS,
  EASY_HIDE_TARGETS,
  EASY_SCRIPT_RECIPES,
  GAME_REVIEW_PLUGIN_ID,
  PLUGIN_PERMISSION_META,
  PLUGIN_REGISTRY_URL,
  PLUGIN_REPORT_URL,
  PLUGIN_REVOCATIONS_URL,
  PLUGIN_RULES_URL,
  buildEasyPluginApiRuntimeScript,
  buildPluginInjectionScript,
  buildPluginSubmissionIssueUrl,
  createDefaultBuiltinPlugins,
  findRevocation,
  isLiveGameAllowed,
  parseRevocationList,
  slugifyPluginId,
  validateLccPackage,
  validatePluginManifest,
  type ExplanationStyle,
  type InstalledPlugin,
  type LccAccount,
  type PluginCategory,
  type PluginPermission,
  type PluginRegistry,
  type PluginRegistryEntry,
  type PluginSubmissionInput,
  type ReviewMode,
} from '@lichessreview/review-core';
import { IconCheck, IconCopy, IconKnight, IconRefresh, IconSliders, IconStar } from '../components/Icons';
import { ThemeBrowser, type ThemeViewMode } from './ThemeBrowser';
import { applySavedThemeOnClientPage } from '../theme/themeRuntime';

interface DesktopBridge {
  backToLichess?: () => void;
  openReview?: (gameId?: string) => void;
  openPlugins?: (tab?: 'installed' | 'directory' | 'submit' | 'settings') => void;
  openPluginPage?: (pluginId: string) => void;
}

interface DesktopPluginsBridge {
  list: () => Promise<InstalledPlugin[]>;
  isEnabled: (id: string) => Promise<boolean>;
  toggle: (id: string, enabled: boolean) => Promise<InstalledPlugin[]>;
  installFromFolder: () => Promise<{ ok: boolean; canceled?: boolean; error?: string; plugins: InstalledPlugin[] }>;
  importLcc: () => Promise<{ ok: boolean; canceled?: boolean; error?: string; plugins: InstalledPlugin[] }>;
  exportLcc: (id: string) => Promise<{ ok: boolean; canceled?: boolean; path?: string; error?: string }>;
  getLccAccount: () => Promise<LccAccount | null>;
  signInWithLichess: () => Promise<{ ok: boolean; account?: LccAccount; error?: string }>;
  signOutLcc: () => Promise<{ ok: boolean }>;
  installFromRegistry: (
    entry: PluginRegistryEntry
  ) => Promise<{ ok: boolean; plugin?: InstalledPlugin; error?: string; plugins: InstalledPlugin[] }>;
  scaffoldPlugin: (
    input: PluginSubmissionInput
  ) => Promise<{ ok: boolean; plugin?: InstalledPlugin; error?: string; plugins: InstalledPlugin[] }>;
  uninstall: (id: string) => Promise<{ ok: boolean; error?: string; plugins: InstalledPlugin[] }>;
  openFolder: (id: string) => Promise<boolean>;
  getRegistry: (includeRemote?: boolean) => Promise<PluginRegistry>;
  openExternal: (url: string) => Promise<boolean>;
  openPluginPage: (pluginId: string) => void;
  onPluginsChanged?: (cb: (plugins: InstalledPlugin[]) => void) => () => void;
}

declare global {
  interface Window {
    lichessReviewDesktop?: DesktopBridge;
    lichessClientPlugins?: DesktopPluginsBridge;
  }
}

type ActiveSection = 'plugins' | 'themes' | 'settings';
type ActiveTab = 'installed' | 'directory' | 'submit';
type ThemeTab = ThemeViewMode;

const FALLBACK_STORAGE_KEY = 'lichessclient.gameReviewEnabled';
const CLIENT_SETTINGS_STORAGE_KEY = 'lichessclient.settings.v1';
const LOCAL_IMPORTED_PLUGINS_KEY = 'lichessclient.importedPlugins.v1';

interface LocalStoredPlugin {
  plugin: InstalledPlugin;
  files: Record<string, string>;
  /** Hashes moderation reviewed (directory installs only). */
  reviewedHashes?: Record<string, string>;
  moderated?: boolean;
}

const RUNTIME_INJECTION_ID = '__lc_runtime__';

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashFiles(files: Record<string, string>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [p, content] of Object.entries(files)) out[p] = await sha256Hex(content);
  return out;
}

function loadLocalStoredPlugins(): LocalStoredPlugin[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_IMPORTED_PLUGINS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is LocalStoredPlugin =>
        Boolean(item) &&
        Boolean(item.plugin?.manifest?.id) &&
        typeof item.files === 'object' &&
        item.files !== null
    );
  } catch {
    return [];
  }
}

function saveLocalStoredPlugins(items: LocalStoredPlugin[]): void {
  try {
    window.localStorage.setItem(LOCAL_IMPORTED_PLUGINS_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
  // Sync active CSS/script injections to Android WebView if running inside the APK.
  // Scripts get the same fair-play gate and per-plugin API as on desktop.
  try {
    const active: Array<{ id: string; version?: string; css?: string; script?: string }> = items
      .filter((item) => item.plugin.enabled && !item.plugin.revoked)
      .map((item) => {
        const { manifest } = item.plugin;
        const entry = manifest.entry;
        const rawScript = entry?.script ? item.files[entry.script] : undefined;
        return {
          id: manifest.id,
          version: manifest.version,
          css: entry?.css ? item.files[entry.css] : undefined,
          script: rawScript
            ? buildPluginInjectionScript({
                id: manifest.id,
                script: rawScript,
                permissions: manifest.permissions,
                allowDuringLiveGames: Boolean(item.plugin.liveGameAllowed),
              })
            : undefined,
        };
      })
      .filter((x) => Boolean(x.css || x.script));
    if (active.some((x) => x.script)) {
      active.unshift({ id: RUNTIME_INJECTION_ID, script: buildEasyPluginApiRuntimeScript() });
    }
    window.LichessClientPluginsAndroid?.syncActiveInjections?.(JSON.stringify(active));
  } catch {
    // ignore bridge errors
  }
}

interface ClientSettings {
  reviewMode: ReviewMode;
  explanationStyle: ExplanationStyle;
  autoOpenReview: boolean;
}

const DEFAULT_CLIENT_SETTINGS: ClientSettings = {
  reviewMode: 'classic',
  explanationStyle: 'detailed',
  autoOpenReview: false,
};

function readInitialSection(): ActiveSection {
  const params = new URLSearchParams(window.location.search);
  const s = params.get('section');
  const t = params.get('tab');
  if (s === 'settings' || t === 'settings') return 'settings';
  if (s === 'themes' || t === 'themes' || t === 'theme-studio') return 'themes';
  return 'plugins';
}

function readInitialTab(): ActiveTab {
  const params = new URLSearchParams(window.location.search);
  const t = params.get('tab');
  if (t === 'directory' || t === 'submit' || t === 'installed') return t;
  return 'installed';
}

function readInitialNotice(): string | null {
  const params = new URLSearchParams(window.location.search);
  const n = params.get('notice');
  if (n === 'game-review-disabled') {
    return 'The Game Review plugin is currently disabled. Toggle it back on below to use Game Review.';
  }
  return null;
}

export const PluginsApp: React.FC = () => {
  const desktop = typeof window !== 'undefined' ? window.lichessReviewDesktop : undefined;
  const bridge = typeof window !== 'undefined' ? window.lichessClientPlugins : undefined;
  const isDesktop = Boolean(bridge);

  const [activeSection, setActiveSection] = useState<ActiveSection>(readInitialSection);
  const [activeTab, setActiveTab] = useState<ActiveTab>(readInitialTab);
  const [themeTab, setThemeTab] = useState<ThemeTab>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'theme-studio') return 'studio';
    if (t === 'theme-browser') return 'browser';
    return 'manager';
  });

  useEffect(() => {
    applySavedThemeOnClientPage();
  }, []);
  const [clientSettings, setClientSettings] = useState<ClientSettings>(DEFAULT_CLIENT_SETTINGS);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [plugins, setPlugins] = useState<InstalledPlugin[]>(() => createDefaultBuiltinPlugins());
  const [lccAccount, setLccAccount] = useState<LccAccount | null>(null);
  const [signingInLcc, setSigningInLcc] = useState(false);
  const [registry, setRegistry] = useState<PluginRegistry | null>(null);
  const [loadingRegistry, setLoadingRegistry] = useState(false);
  const [browserSearch, setBrowserSearch] = useState('');
  const [browserCategory, setBrowserCategory] = useState<PluginCategory | 'all'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(() => {
    const initial = readInitialNotice();
    return initial ? { kind: 'info', text: initial } : null;
  });

  // Submission form state
  const [subName, setSubName] = useState('');
  const [subId, setSubId] = useState('');
  const [idTouched, setIdTouched] = useState(false);
  const [subVersion, setSubVersion] = useState('1.0.0');
  const [subAuthor, setSubAuthor] = useState('');
  const [subCategory, setSubCategory] = useState<PluginCategory>('utility');
  const [subDescription, setSubDescription] = useState('');
  const [subRepo, setSubRepo] = useState('');
  const [subHomepage, setSubHomepage] = useState('');
  const [subPermissions, setSubPermissions] = useState<PluginPermission[]>(['lichess-dom']);
  const [subFairPlay, setSubFairPlay] = useState(true);
  const [subPluginPath, setSubPluginPath] = useState('');
  const [subGitRef, setSubGitRef] = useState('');
  const [useEasyScript, setUseEasyScript] = useState(false);
  const [easyScriptCode, setEasyScriptCode] = useState(EASY_SCRIPT_RECIPES[0].code);
  const [copiedManifest, setCopiedManifest] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pluginFileImportRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (bridge) {
      bridge
        .list()
        .then(setPlugins)
        .catch(() => {});
      bridge
        .getLccAccount()
        .then((acct) => {
          setLccAccount(acct);
          if (acct) setSubAuthor(`@${acct.username}`);
        })
        .catch(() => {});
      const unsub = bridge.onPluginsChanged?.((updated) => {
        if (Array.isArray(updated)) setPlugins(updated);
      });
      return () => {
        unsub?.();
      };
    }

    // Browser extension / mobile / web fallback: built-in Game Review + file-imported local plugins
    const localStored = loadLocalStoredPlugins();
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      chrome.storage.sync.get(['gameReviewEnabled'], (res) => {
        const enabled = res.gameReviewEnabled !== false;
        const builtins = createDefaultBuiltinPlugins().map((p) =>
          p.manifest.id === GAME_REVIEW_PLUGIN_ID ? { ...p, enabled } : p
        );
        setPlugins([...builtins, ...localStored.map((x) => x.plugin)]);
      });
    } else {
      const saved = window.localStorage.getItem(FALLBACK_STORAGE_KEY);
      const enabled = saved !== 'false';
      const builtins = createDefaultBuiltinPlugins().map((p) =>
        p.manifest.id === GAME_REVIEW_PLUGIN_ID ? { ...p, enabled } : p
      );
      setPlugins([...builtins, ...localStored.map((x) => x.plugin)]);
      saveLocalStoredPlugins(localStored);
    }
  }, [bridge]);

  // Browser extension / Android: apply the moderation takedown list to locally stored plugins.
  useEffect(() => {
    if (bridge) return;
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(PLUGIN_REVOCATIONS_URL, { cache: 'no-store' });
        if (!resp.ok) return;
        const revocations = parseRevocationList(await resp.json());
        if (revocations.length === 0) return;
        const items = loadLocalStoredPlugins();
        const disabled: string[] = [];
        for (const item of items) {
          if (item.plugin.revoked) continue;
          const hit = findRevocation(item.plugin.manifest, await hashFiles(item.files), revocations);
          if (hit) {
            item.plugin = { ...item.plugin, enabled: false, revoked: { caseId: hit.caseId, reason: hit.reason } };
            disabled.push(item.plugin.manifest.name);
          }
        }
        if (cancelled || disabled.length === 0) return;
        saveLocalStoredPlugins(items);
        setPlugins((prev) => [...prev.filter((p) => p.builtin), ...items.map((x) => x.plugin)]);
        setBanner({
          kind: 'error',
          text: `Disabled by Lichess Client moderation: ${disabled.join(', ')}. See the Installed tab for details.`,
        });
      } catch {
        // offline: try again next time
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  const loadRegistry = async (includeRemote = true) => {
    setLoadingRegistry(true);
    try {
      if (bridge) {
        const reg = await bridge.getRegistry(includeRemote);
        setRegistry(reg);
      } else {
        const resp = await fetch(PLUGIN_REGISTRY_URL, { cache: 'no-store' });
        if (resp.ok) {
          setRegistry((await resp.json()) as PluginRegistry);
        }
      }
    } catch {
      setBanner({
        kind: 'error',
        text: 'Could not refresh the remote plugin directory. Showing bundled plugins if available.',
      });
    } finally {
      setLoadingRegistry(false);
    }
  };

  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      chrome.storage.sync.get(['mode', 'explanationStyle', 'autoOpen'], (res) => {
        setClientSettings({
          reviewMode:
            res.mode === 'classic' || res.mode === 'elo-auto' || res.mode === 'elo-manual'
              ? res.mode
              : DEFAULT_CLIENT_SETTINGS.reviewMode,
          explanationStyle:
            res.explanationStyle === 'detailed' || res.explanationStyle === 'simple'
              ? res.explanationStyle
              : DEFAULT_CLIENT_SETTINGS.explanationStyle,
          autoOpenReview: Boolean(res.autoOpen),
        });
      });
    } else {
      try {
        const raw = window.localStorage.getItem(CLIENT_SETTINGS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<ClientSettings>;
          setClientSettings({
            reviewMode:
              parsed.reviewMode === 'classic' ||
              parsed.reviewMode === 'elo-auto' ||
              parsed.reviewMode === 'elo-manual'
                ? parsed.reviewMode
                : DEFAULT_CLIENT_SETTINGS.reviewMode,
            explanationStyle:
              parsed.explanationStyle === 'detailed' || parsed.explanationStyle === 'simple'
                ? parsed.explanationStyle
                : DEFAULT_CLIENT_SETTINGS.explanationStyle,
            autoOpenReview: Boolean(parsed.autoOpenReview),
          });
        }
      } catch {
        // ignore invalid localStorage data
      }
    }
  }, []);

  const updateClientSettings = (patch: Partial<ClientSettings>) => {
    setClientSettings((prev) => {
      const next = { ...prev, ...patch };
      if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
        chrome.storage.sync.set({
          mode: next.reviewMode,
          explanationStyle: next.explanationStyle,
          autoOpen: next.autoOpenReview,
        });
      } else {
        try {
          window.localStorage.setItem(CLIENT_SETTINGS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
      }
      return next;
    });
    setSettingsSaved(true);
    window.setTimeout(() => setSettingsSaved(false), 1600);
  };

  useEffect(() => {
    if (activeSection === 'plugins' && activeTab === 'directory' && !registry) {
      void loadRegistry(true);
    }
  }, [activeSection, activeTab, registry]);

  const installedIds = useMemo(() => new Set(plugins.map((p) => p.manifest.id)), [plugins]);

  const handleToggle = async (plugin: InstalledPlugin, nextEnabled: boolean) => {
    if (nextEnabled && plugin.revoked) {
      setBanner({
        kind: 'error',
        text: `"${plugin.manifest.name}" was removed by Lichess Client moderation (case ${plugin.revoked.caseId}) and can't be turned back on.`,
      });
      return;
    }
    setBusyId(plugin.manifest.id);
    try {
      if (bridge) {
        const updated = await bridge.toggle(plugin.manifest.id, nextEnabled);
        setPlugins(updated);
      } else {
        setPlugins((prev) =>
          prev.map((p) => (p.manifest.id === plugin.manifest.id ? { ...p, enabled: nextEnabled } : p))
        );
        if (plugin.manifest.id === GAME_REVIEW_PLUGIN_ID) {
          if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
            chrome.storage.sync.set({ gameReviewEnabled: nextEnabled });
          } else {
            window.localStorage.setItem(FALLBACK_STORAGE_KEY, String(nextEnabled));
          }
        } else {
          const updatedLocal = loadLocalStoredPlugins().map((item) =>
            item.plugin.manifest.id === plugin.manifest.id
              ? { ...item, plugin: { ...item.plugin, enabled: nextEnabled } }
              : item
          );
          saveLocalStoredPlugins(updatedLocal);
        }
      }
      setBanner({
        kind: 'success',
        text: `${plugin.manifest.name} ${nextEnabled ? 'enabled' : 'disabled'}.`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to toggle plugin.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleInstallFolder = async () => {
    if (!bridge) return;
    setBusyId('__folder__');
    try {
      const res = await bridge.installFromFolder();
      setPlugins(res.plugins);
      if (res.ok) {
        setBanner({ kind: 'success', text: 'Local plugin installed and enabled!' });
      } else if (!res.canceled && res.error) {
        setBanner({ kind: 'error', text: res.error });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleImportLcc = async () => {
    if (!bridge) {
      pluginFileImportRef.current?.click();
      return;
    }
    setBusyId('__lcc__');
    try {
      const res = await bridge.importLcc();
      setPlugins(res.plugins);
      if (res.ok) {
        setBanner({ kind: 'success', text: 'Imported .lcc plugin package and enabled it!' });
        setActiveTab('installed');
      } else if (!res.canceled && res.error) {
        setBanner({ kind: 'error', text: res.error });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleImportPluginFileWeb = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Record<string, unknown>;
        let installedPlugin: InstalledPlugin;
        let files: Record<string, string> = {};

        if (parsed.format === 'lcc-plugin') {
          const check = validateLccPackage(parsed);
          if (!check.valid || !check.pkg) {
            setBanner({
              kind: 'error',
              text: `Invalid .lcc plugin file: ${check.errors[0] || 'validation failed.'}`,
            });
            return;
          }
          if (check.pkg.manifest.id === GAME_REVIEW_PLUGIN_ID) {
            setBanner({
              kind: 'error',
              text: `"${GAME_REVIEW_PLUGIN_ID}" is reserved for the built-in Game Review plugin.`,
            });
            return;
          }
          files = check.pkg.files;
          installedPlugin = {
            manifest: check.pkg.manifest,
            enabled: true,
            builtin: false,
            installedAt: new Date().toISOString(),
            source: 'local',
          };
        } else {
          const check = validatePluginManifest(parsed);
          if (!check.valid || !check.manifest) {
            setBanner({
              kind: 'error',
              text: `Could not import "${file.name}": ${check.errors[0] || 'expected a .lcc plugin file or manifest.json.'}`,
            });
            return;
          }
          if (check.manifest.id === GAME_REVIEW_PLUGIN_ID) {
            setBanner({
              kind: 'error',
              text: `"${GAME_REVIEW_PLUGIN_ID}" is reserved for the built-in Game Review plugin.`,
            });
            return;
          }
          installedPlugin = {
            manifest: check.manifest,
            enabled: true,
            builtin: false,
            installedAt: new Date().toISOString(),
            source: 'local',
          };
        }

        const existing = loadLocalStoredPlugins().filter(
          (item) => item.plugin.manifest.id !== installedPlugin.manifest.id
        );
        const nextLocal = [...existing, { plugin: installedPlugin, files }];
        saveLocalStoredPlugins(nextLocal);

        setPlugins((prev) => {
          const builtins = prev.filter((p) => p.builtin);
          return [...builtins, ...nextLocal.map((x) => x.plugin)];
        });
        setActiveSection('plugins');
        setActiveTab('installed');
        setBanner({
          kind: 'success',
          text: `Imported "${installedPlugin.manifest.name}" v${installedPlugin.manifest.version} and enabled it!`,
        });
      } catch {
        setBanner({
          kind: 'error',
          text: `"${file.name}" is not a valid .lcc or JSON plugin file.`,
        });
      }
    };
    reader.readAsText(file);
  };

  const handleExportLcc = async (plugin: InstalledPlugin) => {
    if (!bridge || plugin.builtin) return;
    if (!lccAccount) {
      setBanner({
        kind: 'info',
        text: 'Sign in to your LCC account with Lichess first so your exported .lcc file is tied to your verified Lichess username.',
      });
      return;
    }
    setBusyId(plugin.manifest.id);
    try {
      const res = await bridge.exportLcc(plugin.manifest.id);
      if (res.ok && res.path) {
        setBanner({ kind: 'success', text: `Exported .lcc plugin package to ${res.path}` });
      } else if (!res.canceled && res.error) {
        setBanner({ kind: 'error', text: res.error });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSignInLcc = async () => {
    if (!bridge) return;
    setSigningInLcc(true);
    try {
      const res = await bridge.signInWithLichess();
      if (res.ok && res.account) {
        setLccAccount(res.account);
        setSubAuthor(`@${res.account.username}`);
        setBanner({
          kind: 'success',
          text: `Signed in to LCC as @${res.account.username} (verified via Lichess)!`,
        });
      } else if (res.error) {
        setBanner({ kind: 'error', text: res.error });
      }
    } finally {
      setSigningInLcc(false);
    }
  };

  const handleSignOutLcc = async () => {
    if (!bridge) return;
    await bridge.signOutLcc();
    setLccAccount(null);
    setSubAuthor('');
    setBanner({ kind: 'info', text: 'Signed out of your LCC account.' });
  };

  const filteredBrowserPlugins = useMemo(() => {
    const list = registry?.plugins ?? [];
    const q = browserSearch.trim().toLowerCase();
    return list.filter((entry) => {
      const m = entry.manifest;
      if (browserCategory !== 'all' && m.category !== browserCategory) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.author.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q)
      );
    });
  }, [registry, browserSearch, browserCategory]);

  /** Browser extension / Android install: download, verify every file against its moderation hash, store. */
  const installRegistryEntryWeb = async (entry: PluginRegistryEntry) => {
    const check = validatePluginManifest(entry.manifest);
    if (!check.valid || !check.manifest) throw new Error('This directory entry has an invalid manifest.');
    const pinned = entry.fileHashes ?? {};
    const files = entry.files ?? [];
    if (!entry.rawBaseUrl || files.length === 0 || files.some((f) => !pinned[f])) {
      throw new Error('This plugin is not pinned to reviewed file hashes, so it cannot be installed.');
    }
    if (!entry.moderation?.caseId) throw new Error('This plugin has no moderation record, so it cannot be installed.');
    const base = entry.rawBaseUrl.endsWith('/') ? entry.rawBaseUrl : `${entry.rawBaseUrl}/`;
    if (!base.startsWith('https://raw.githubusercontent.com/')) throw new Error('Untrusted download location.');
    const textFile = /\.(json|js|mjs|css|html|htm|md|txt|svg)$/i;
    const downloaded: Record<string, string> = {};
    for (const rel of files) {
      if (!textFile.test(rel)) {
        throw new Error(`"${rel}" is a binary asset; this plugin can only be installed in the desktop app.`);
      }
      const resp = await fetch(new URL(rel, base).toString(), { cache: 'no-store' });
      if (!resp.ok) throw new Error(`Could not download ${rel} (HTTP ${resp.status}).`);
      const text = await resp.text();
      if ((await sha256Hex(text)) !== pinned[rel].toLowerCase()) {
        throw new Error(`"${rel}" differs from the reviewed version; installation stopped.`);
      }
      downloaded[rel] = text;
    }
    const reviewedHashes = Object.fromEntries(files.map((f) => [f, pinned[f].toLowerCase()]));
    const installedHashes = await hashFiles(downloaded);
    const plugin: InstalledPlugin = {
      manifest: check.manifest,
      enabled: true,
      builtin: false,
      installedAt: new Date().toISOString(),
      source: 'registry',
      liveGameAllowed: isLiveGameAllowed({
        manifest: check.manifest,
        source: 'registry',
        reviewedHashes,
        installedHashes,
        moderated: true,
      }),
    };
    const nextLocal = [
      ...loadLocalStoredPlugins().filter((item) => item.plugin.manifest.id !== plugin.manifest.id),
      { plugin, files: downloaded, reviewedHashes, moderated: true },
    ];
    saveLocalStoredPlugins(nextLocal);
    setPlugins((prev) => [...prev.filter((p) => p.builtin), ...nextLocal.map((x) => x.plugin)]);
  };

  const handleInstallRegistry = async (entry: PluginRegistryEntry) => {
    setBusyId(entry.manifest.id);
    if (!bridge) {
      try {
        await installRegistryEntryWeb(entry);
        setBanner({ kind: 'success', text: `Installed "${entry.manifest.name}" v${entry.manifest.version}.` });
      } catch (err) {
        setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Install failed.' });
      } finally {
        setBusyId(null);
      }
      return;
    }
    try {
      const res = await bridge.installFromRegistry(entry);
      setPlugins(res.plugins);
      if (res.ok) {
        setBanner({
          kind: 'success',
          text: `Installed "${entry.manifest.name}" v${entry.manifest.version}.`,
        });
      } else if (res.error) {
        setBanner({ kind: 'error', text: res.error });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleUninstall = async (plugin: InstalledPlugin) => {
    if (plugin.builtin) return;
    if (!window.confirm(`Uninstall "${plugin.manifest.name}"?`)) return;
    setBusyId(plugin.manifest.id);
    try {
      if (bridge) {
        const res = await bridge.uninstall(plugin.manifest.id);
        setPlugins(res.plugins);
        if (res.ok) {
          setBanner({ kind: 'info', text: `Uninstalled "${plugin.manifest.name}".` });
        } else if (res.error) {
          setBanner({ kind: 'error', text: res.error });
        }
      } else {
        const nextLocal = loadLocalStoredPlugins().filter(
          (item) => item.plugin.manifest.id !== plugin.manifest.id
        );
        saveLocalStoredPlugins(nextLocal);
        setPlugins((prev) => prev.filter((p) => p.manifest.id !== plugin.manifest.id));
        setBanner({ kind: 'info', text: `Uninstalled "${plugin.manifest.name}".` });
      }
    } finally {
      setBusyId(null);
    }
  };

  const submissionEntry = useMemo(() => {
    const e: { css?: string; script?: string; page?: string } = {};
    if (subPermissions.includes('lichess-dom')) {
      e.css = 'style.css';
      e.script = 'content.js';
    }
    if (subPermissions.includes('custom-page')) {
      e.page = 'index.html';
    }
    return Object.keys(e).length > 0 ? e : undefined;
  }, [subPermissions]);

  const effectiveAuthor = lccAccount ? `@${lccAccount.username}` : subAuthor.trim();

  const submissionInput: PluginSubmissionInput = useMemo(
    () => ({
      id: subId.trim(),
      name: subName.trim(),
      version: subVersion.trim(),
      author: effectiveAuthor,
      description: subDescription.trim(),
      category: subCategory,
      permissions: subPermissions,
      repository: subRepo.trim(),
      homepage: subHomepage.trim() || undefined,
      fairPlaySafe: subFairPlay,
      entry: submissionEntry,
      ...(useEasyScript && easyScriptCode.trim() ? { easyScriptCode } : {}),
    }),
    [
      subId,
      subName,
      subVersion,
      effectiveAuthor,
      subDescription,
      subCategory,
      subPermissions,
      subRepo,
      subHomepage,
      subFairPlay,
      submissionEntry,
      useEasyScript,
      easyScriptCode,
    ]
  );

  const submissionValidation = useMemo(() => {
    const base = validatePluginManifest(submissionInput);
    const errors = [...base.errors];
    if (isDesktop && !lccAccount) {
      errors.unshift('You must sign in to your LCC account with Lichess before submitting a plugin.');
    }
    if (submissionInput.id === GAME_REVIEW_PLUGIN_ID) {
      errors.push(`"${GAME_REVIEW_PLUGIN_ID}" is reserved for the built-in Game Review plugin.`);
    }
    if (!submissionInput.repository) {
      errors.push('repository URL is required for community plugin submissions.');
    } else if (!/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/?$/.test(submissionInput.repository)) {
      errors.push('repository must be a public GitHub repository (https://github.com/owner/repo).');
    }
    return { valid: errors.length === 0, errors, manifest: base.manifest };
  }, [submissionInput, isDesktop, lccAccount]);

  const generatedManifestJson = useMemo(() => {
    const obj = submissionValidation.manifest ?? {
      ...submissionInput,
    };
    return JSON.stringify(obj, null, 2);
  }, [submissionValidation, submissionInput]);

  const togglePermission = (perm: PluginPermission) => {
    setSubPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const handleLoadLocalManifest = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Record<string, unknown>;
        if (typeof parsed.name === 'string') setSubName(parsed.name);
        if (typeof parsed.id === 'string') {
          setSubId(parsed.id);
          setIdTouched(true);
        }
        if (typeof parsed.version === 'string') setSubVersion(parsed.version);
        if (typeof parsed.author === 'string') setSubAuthor(parsed.author);
        if (typeof parsed.description === 'string') setSubDescription(parsed.description);
        if (
          typeof parsed.category === 'string' &&
          ALLOWED_PLUGIN_CATEGORIES.includes(parsed.category as PluginCategory)
        ) {
          setSubCategory(parsed.category as PluginCategory);
        }
        if (typeof parsed.repository === 'string') setSubRepo(parsed.repository);
        if (typeof parsed.homepage === 'string') setSubHomepage(parsed.homepage);
        if (Array.isArray(parsed.permissions)) {
          setSubPermissions(
            parsed.permissions.filter((p): p is PluginPermission =>
              ALLOWED_PLUGIN_PERMISSIONS.includes(p as PluginPermission)
            )
          );
        }
        if (typeof parsed.fairPlaySafe === 'boolean') setSubFairPlay(parsed.fairPlaySafe);
        setBanner({ kind: 'success', text: `Loaded metadata from ${file.name}.` });
      } catch {
        setBanner({ kind: 'error', text: 'Selected file is not valid JSON.' });
      }
    };
    reader.readAsText(file);
    ev.target.value = '';
  };

  const handleSubmitToGitHub = async () => {
    if (!submissionValidation.valid) {
      setBanner({ kind: 'error', text: submissionValidation.errors[0] || 'Please fix form errors first.' });
      return;
    }
    const url = buildPluginSubmissionIssueUrl({
      id: submissionInput.id,
      name: submissionInput.name,
      repository: submissionInput.repository,
      pluginPath: subPluginPath,
      gitRef: subGitRef,
    });
    if (bridge) {
      await bridge.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    setBanner({
      kind: 'success',
      text: 'Opened the pre-filled submission form on GitHub. Your plugin is reviewed automatically within about an hour.',
    });
  };

  const handleScaffoldLocal = async () => {
    if (!bridge) return;
    const localValidation = validatePluginManifest({
      ...submissionInput,
      repository: submissionInput.repository || undefined,
    });
    if (!localValidation.valid) {
      setBanner({
        kind: 'error',
        text: localValidation.errors[0] || 'Please complete required fields before creating a starter plugin.',
      });
      return;
    }
    setBusyId('__scaffold__');
    try {
      const res = await bridge.scaffoldPlugin(submissionInput);
      setPlugins(res.plugins);
      if (res.ok && res.plugin) {
        setBanner({
          kind: 'success',
          text: `Created & installed local starter plugin "${res.plugin.manifest.name}"! Open its folder from Installed to edit it.`,
        });
        setActiveTab('installed');
      } else if (res.error) {
        setBanner({ kind: 'error', text: res.error });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyManifest = async () => {
    try {
      await navigator.clipboard.writeText(generatedManifestJson);
      setCopiedManifest(true);
      setTimeout(() => setCopiedManifest(false), 1800);
    } catch {
      setBanner({ kind: 'error', text: 'Could not copy to clipboard.' });
    }
  };

  return (
    <div>
      <header className="pl-header">
        <div className="pl-header-left">
          <span className="pl-brand">
            <IconKnight size={24} />
            <span>
              lichess<span className="pl-brand-tld">.client</span>
            </span>
          </span>
          {desktop?.backToLichess && (
            <button
              type="button"
              className="pl-header-link"
              onClick={() => desktop.backToLichess?.()}
              title="Return to Lichess (Alt+B)"
            >
              ← Lichess
            </button>
          )}
        </div>

        <div className="pl-header-right">
          {isDesktop && (
            lccAccount ? (
              <span className="pl-badge pl-badge-builtin" title={`Verified via Lichess (${lccAccount.url})`}>
                @{lccAccount.username}
                <button
                  type="button"
                  onClick={handleSignOutLcc}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'inherit',
                    cursor: 'pointer',
                    marginLeft: 4,
                    fontSize: 10.5,
                    textDecoration: 'underline',
                    padding: 0,
                  }}
                >
                  Sign out
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="pl-btn"
                disabled={signingInLcc}
                onClick={handleSignInLcc}
              >
                {signingInLcc ? 'Connecting...' : 'Sign in with Lichess'}
              </button>
            )
          )}

          <input
            ref={pluginFileImportRef}
            type="file"
            accept=".lcc,.json,application/json,*/*"
            style={{ display: 'none' }}
            onChange={handleImportPluginFileWeb}
          />
          <button
            type="button"
            className="pl-btn pl-btn-primary"
            onClick={handleImportLcc}
            disabled={busyId === '__lcc__'}
            title="Import plugin from file (.lcc or manifest.json)"
          >
            + Import Plugin
          </button>
          {isDesktop && (
            <button
              type="button"
              className="pl-btn"
              onClick={handleInstallFolder}
              disabled={busyId === '__folder__'}
            >
              Install Folder
            </button>
          )}
        </div>
      </header>

      <div className="pl-shell">
        <nav className="pl-subnav" aria-label="Lichess Client Navigation">
          <button
            type="button"
            className={`pl-subnav-item ${activeSection === 'plugins' && activeTab === 'installed' ? 'active' : ''}`}
            onClick={() => {
              setActiveSection('plugins');
              setActiveTab('installed');
            }}
          >
            <span>Installed Plugins</span>
            <span className="pl-subnav-count">{plugins.length}</span>
          </button>
          <button
            type="button"
            className={`pl-subnav-item ${activeSection === 'plugins' && activeTab === 'directory' ? 'active' : ''}`}
            onClick={() => {
              setActiveSection('plugins');
              setActiveTab('directory');
            }}
          >
            <span>Plugin Browser</span>
          </button>
          <button
            type="button"
            className={`pl-subnav-item ${activeSection === 'plugins' && activeTab === 'submit' ? 'active' : ''}`}
            onClick={() => {
              setActiveSection('plugins');
              setActiveTab('submit');
            }}
          >
            <span>Create / Submit</span>
          </button>
          <div className="pl-subnav-sep" />
          <button
            type="button"
            className={`pl-subnav-item ${activeSection === 'themes' && themeTab === 'manager' ? 'active' : ''}`}
            onClick={() => {
              setActiveSection('themes');
              setThemeTab('manager');
            }}
          >
            <span>Theme Manager</span>
          </button>
          <button
            type="button"
            className={`pl-subnav-item ${activeSection === 'themes' && themeTab === 'browser' ? 'active' : ''}`}
            onClick={() => {
              setActiveSection('themes');
              setThemeTab('browser');
            }}
          >
            <span>Theme Browser</span>
          </button>
          <button
            type="button"
            className={`pl-subnav-item ${activeSection === 'themes' && themeTab === 'studio' ? 'active' : ''}`}
            onClick={() => {
              setActiveSection('themes');
              setThemeTab('studio');
            }}
          >
            <span>Theme Studio</span>
          </button>
          <div className="pl-subnav-sep" />
          <button
            type="button"
            className={`pl-subnav-item ${activeSection === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveSection('settings')}
          >
            <span>Client Settings</span>
          </button>
        </nav>

        <main className="pl-box">
          {banner && (
            <div style={{ padding: '14px 20px 0 20px' }}>
              <div className={`pl-banner pl-banner-${banner.kind}`} style={{ marginBottom: 0 }}>
                <span>{banner.text}</span>
                <button
                  type="button"
                  className="pl-btn pl-btn-subtle"
                  onClick={() => setBanner(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {activeSection === 'plugins' && activeTab === 'installed' && (
            <div>
              <div className="pl-box-top">
                <div>
                  <h1 className="pl-box-title">Installed Plugins</h1>
                  <p className="pl-box-subtitle">
                    Built-in and locally imported plugins. Toggle Game Review or any community plugin on or off anytime.
                  </p>
                </div>
              </div>

              <div className="pl-list">
                {plugins.map((plugin) => {
                  const { manifest } = plugin;
                  const isBusy = busyId === manifest.id;
                  const canOpen =
                    plugin.enabled &&
                    (manifest.id === GAME_REVIEW_PLUGIN_ID || Boolean(manifest.entry?.page));

                  return (
                    <article
                      key={manifest.id}
                      className={`pl-row ${plugin.enabled ? '' : 'disabled'}`}
                    >
                      <div className="pl-row-head">
                        <div>
                          <h3 className="pl-row-title">
                            {manifest.id === GAME_REVIEW_PLUGIN_ID && (
                              <IconStar size={14} style={{ color: 'var(--c-brag)' }} />
                            )}
                            {manifest.name}
                          </h3>
                          <div className="pl-row-meta">
                            v{manifest.version} · by {manifest.author} · <code>{manifest.id}</code>
                          </div>
                        </div>

                        <label className="pl-switch" title={plugin.enabled ? 'Disable plugin' : 'Enable plugin'}>
                          <input
                            type="checkbox"
                            checked={plugin.enabled}
                            disabled={isBusy || Boolean(plugin.revoked)}
                            onChange={(e) => handleToggle(plugin, e.target.checked)}
                          />
                          <span className="pl-switch-track">
                            <span className="pl-switch-thumb" />
                          </span>
                        </label>
                      </div>

                      <p className="pl-row-desc">{manifest.description}</p>
                      {plugin.revoked && (
                        <p className="pl-row-desc pl-revoked-note">
                          This plugin was removed from the directory by Lichess Client moderation and has been turned
                          off: {plugin.revoked.reason}
                        </p>
                      )}

                      <div className="pl-chips">
                        {plugin.revoked && (
                          <span className="pl-badge pl-badge-danger" title={plugin.revoked.reason}>
                            Removed by moderation · {plugin.revoked.caseId}
                          </span>
                        )}
                        {plugin.builtin && <span className="pl-badge pl-badge-builtin">Built-in</span>}
                        <span className="pl-badge">{manifest.category}</span>
                        {plugin.source === 'registry' && <span className="pl-badge pl-badge-safe">Reviewed</span>}
                        {plugin.source === 'local' && (
                          <span className="pl-badge" title="Installed from a file or folder, so it was not reviewed. Its scripts never run during live games.">
                            Not reviewed
                          </span>
                        )}
                        {!plugin.builtin && manifest.entry?.script && !plugin.liveGameAllowed && (
                          <span className="pl-badge" title="Fair-play protection: this plugin's script starts after the game ends.">
                            Paused during live games
                          </span>
                        )}
                        {manifest.permissions.map((perm) => (
                          <span
                            key={perm}
                            className={`pl-badge ${PLUGIN_PERMISSION_META[perm]?.elevated ? 'pl-badge-warn' : ''}`}
                            title={PLUGIN_PERMISSION_META[perm]?.description}
                          >
                            {perm}
                          </span>
                        ))}
                      </div>

                      <div className="pl-row-actions">
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {canOpen && (
                            <button
                              type="button"
                              className="pl-btn pl-btn-primary"
                              onClick={() => {
                                if (manifest.id === GAME_REVIEW_PLUGIN_ID) {
                                  if (desktop?.openReview) {
                                    desktop.openReview();
                                  } else {
                                    window.location.href = 'review.html';
                                  }
                                } else {
                                  bridge?.openPluginPage(manifest.id);
                                }
                              }}
                            >
                              Open
                            </button>
                          )}
                          {!plugin.builtin && isDesktop && (
                            <>
                              <button
                                type="button"
                                className="pl-btn"
                                onClick={() => bridge?.openFolder(manifest.id)}
                              >
                                Open Folder
                              </button>
                              <button
                                type="button"
                                className="pl-btn"
                                disabled={isBusy}
                                onClick={() => handleExportLcc(plugin)}
                                title="Package this plugin into a shareable .lcc file tied to your LCC account"
                              >
                                Export .lcc
                              </button>
                            </>
                          )}
                        </div>

                        {!plugin.builtin && (
                          <button
                            type="button"
                            className="pl-btn pl-btn-danger"
                            disabled={isBusy}
                            onClick={() => handleUninstall(plugin)}
                          >
                            Uninstall
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {activeSection === 'plugins' && activeTab === 'directory' && (
            <div>
              <div className="pl-box-top">
                <div>
                  <h1 className="pl-box-title">Plugin Browser</h1>
                  <p className="pl-box-subtitle">
                    Discover and install community-created Lichess Client plugins.
                  </p>
                </div>
              </div>
              <div className="pl-box-body">
                <div className="pl-dir-toolbar">
                  <input
                    className="pl-input"
                    value={browserSearch}
                    onChange={(e) => setBrowserSearch(e.target.value)}
                    placeholder="Search plugins"
                  />
                  <select
                    className="pl-input"
                    value={browserCategory}
                    onChange={(e) => setBrowserCategory(e.target.value as PluginCategory | 'all')}
                  >
                    <option value="all">All categories</option>
                    {ALLOWED_PLUGIN_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="pl-btn" onClick={() => void loadRegistry(true)} disabled={loadingRegistry}>
                    <IconRefresh size={13} /> {loadingRegistry ? 'Loading…' : 'Refresh'}
                  </button>
                  <button type="button" className="pl-btn" onClick={handleImportLcc} disabled={busyId === '__lcc__'}>
                    + Import File
                  </button>
                </div>

                <p className="pl-dir-note">
                  Every plugin here passed moderation: fixed safety rules plus an AI review, and a maintainer check
                  for anything that runs during live games. Each file is pinned to the reviewed version.{' '}
                  <a
                    href={PLUGIN_RULES_URL}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => {
                      if (bridge) {
                        e.preventDefault();
                        void bridge.openExternal(PLUGIN_RULES_URL);
                      }
                    }}
                  >
                    Plugin rules
                  </a>
                </p>

                {!registry && loadingRegistry && <p className="pl-dir-note">Loading the directory…</p>}
                {registry && filteredBrowserPlugins.length === 0 && (
                  <p className="pl-dir-note">No plugins match your search yet.</p>
                )}

                <div className="pl-list">
                  {filteredBrowserPlugins.map((entry) => {
                    const m = entry.manifest;
                    const installed = plugins.find((p) => p.manifest.id === m.id);
                    const isBusy = busyId === m.id;
                    const hasUpdate = Boolean(installed && installed.manifest.version !== m.version);
                    const reportUrl = `${PLUGIN_REPORT_URL}&plugin-id=${encodeURIComponent(m.id)}`;
                    return (
                      <article key={m.id} className="pl-row">
                        <div className="pl-row-head">
                          <div>
                            <h3 className="pl-row-title">
                              {entry.featured && <IconStar size={14} style={{ color: 'var(--c-brag)' }} />}
                              {m.name}
                            </h3>
                            <div className="pl-row-meta">
                              v{m.version} · by {entry.submittedBy ? `@${entry.submittedBy}` : m.author} · <code>{m.id}</code>
                            </div>
                          </div>
                          <button
                            type="button"
                            className={`pl-btn ${installed && !hasUpdate ? '' : 'pl-btn-primary'}`}
                            disabled={isBusy || (Boolean(installed) && !hasUpdate)}
                            onClick={() => void handleInstallRegistry(entry)}
                          >
                            {isBusy ? 'Installing…' : installed ? (hasUpdate ? 'Update' : 'Installed') : 'Install'}
                          </button>
                        </div>
                        <p className="pl-row-desc">{m.description}</p>
                        <div className="pl-chips">
                          <span className="pl-badge">{m.category}</span>
                          {(entry.moderation || entry.bundlePath) && (
                            <span
                              className="pl-badge pl-badge-safe"
                              title={entry.moderation ? `Moderation case ${entry.moderation.caseId}` : 'Made by Lichess Client'}
                            >
                              {entry.moderation ? 'Reviewed' : 'Official'}
                            </span>
                          )}
                          {m.permissions.includes('live-game-qol') && (
                            <span className="pl-badge pl-badge-warn" title={PLUGIN_PERMISSION_META['live-game-qol'].description}>
                              Runs during live games
                            </span>
                          )}
                          {m.permissions
                            .filter((perm) => perm !== 'live-game-qol')
                            .map((perm) => (
                              <span key={perm} className="pl-badge" title={PLUGIN_PERMISSION_META[perm]?.description}>
                                {perm}
                              </span>
                            ))}
                        </div>
                        <div className="pl-row-actions">
                          <span />
                          <a
                            className="pl-link-dim"
                            href={reportUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => {
                              if (bridge) {
                                e.preventDefault();
                                void bridge.openExternal(reportUrl);
                              }
                            }}
                          >
                            Report this plugin
                          </a>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {activeSection === 'plugins' && activeTab === 'submit' && (
            <div>
              <div className="pl-box-top">
                <div>
                  <h1 className="pl-box-title">Create / Submit Plugin</h1>
                  <p className="pl-box-subtitle">
                    Build a theme, post-game tool, training utility, or custom page and submit it to the directory.
                  </p>
                </div>
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={handleLoadLocalManifest}
                  />
                  <button
                    type="button"
                    className="pl-btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Load manifest.json
                  </button>
                </div>
              </div>

              <div className="pl-box-body">
                <div className="pl-form-grid">
                  <div className="pl-field">
                    <label className="pl-label">Plugin Name *</label>
                    <input
                      className="pl-input"
                      value={subName}
                      onChange={(e) => {
                        const next = e.target.value;
                        setSubName(next);
                        if (!idTouched) setSubId(slugifyPluginId(next));
                      }}
                      placeholder="e.g. Zen Focus Theme"
                    />
                  </div>

                  <div className="pl-field">
                    <label className="pl-label">Plugin ID (slug) *</label>
                    <input
                      className="pl-input"
                      value={subId}
                      onChange={(e) => {
                        setIdTouched(true);
                        setSubId(e.target.value.toLowerCase());
                      }}
                      placeholder="e.g. zen-focus-theme"
                    />
                  </div>

                  <div className="pl-field">
                    <label className="pl-label">Version (semver) *</label>
                    <input
                      className="pl-input"
                      value={subVersion}
                      onChange={(e) => setSubVersion(e.target.value)}
                      placeholder="1.0.0"
                    />
                  </div>

                  <div className="pl-field">
                    <label className="pl-label">
                      Author (Verified Lichess Account) *
                    </label>
                    {isDesktop ? (
                      lccAccount ? (
                        <input
                          className="pl-input"
                          value={`@${lccAccount.username}`}
                          readOnly
                          title="Automatically tied to your signed-in Lichess account"
                          style={{ opacity: 0.85, cursor: 'not-allowed' }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="pl-btn pl-btn-primary"
                          disabled={signingInLcc}
                          onClick={handleSignInLcc}
                        >
                          {signingInLcc ? 'Connecting to Lichess...' : 'Sign in with Lichess'}
                        </button>
                      )
                    ) : (
                      <input
                        className="pl-input"
                        value={subAuthor}
                        onChange={(e) => setSubAuthor(e.target.value)}
                        placeholder="e.g. @yourhandle"
                      />
                    )}
                  </div>

                  <div className="pl-field">
                    <label className="pl-label">Category *</label>
                    <select
                      className="pl-select"
                      value={subCategory}
                      onChange={(e) => setSubCategory(e.target.value as PluginCategory)}
                    >
                      {ALLOWED_PLUGIN_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat.charAt(0).toUpperCase() + cat.slice(1)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="pl-field">
                    <label className="pl-label">GitHub Repository URL (https://) *</label>
                    <input
                      className="pl-input"
                      value={subRepo}
                      onChange={(e) => setSubRepo(e.target.value)}
                      placeholder="https://github.com/you/your-lichess-plugin"
                    />
                  </div>

                  <div className="pl-field">
                    <label className="pl-label">Plugin folder in repository (optional)</label>
                    <input
                      className="pl-input"
                      value={subPluginPath}
                      onChange={(e) => setSubPluginPath(e.target.value)}
                      placeholder="empty = repository root"
                    />
                  </div>

                  <div className="pl-field">
                    <label className="pl-label">Branch, tag or commit (optional)</label>
                    <input
                      className="pl-input"
                      value={subGitRef}
                      onChange={(e) => setSubGitRef(e.target.value)}
                      placeholder="default branch"
                    />
                  </div>

                  <div className="pl-field full">
                    <label className="pl-label">Homepage / Docs URL (optional, https://)</label>
                    <input
                      className="pl-input"
                      value={subHomepage}
                      onChange={(e) => setSubHomepage(e.target.value)}
                      placeholder="https://github.com/you/your-lichess-plugin#readme"
                    />
                  </div>

                  <div className="pl-field full">
                    <label className="pl-label">Description (10–280 chars) *</label>
                    <textarea
                      className="pl-textarea"
                      value={subDescription}
                      onChange={(e) => setSubDescription(e.target.value)}
                      placeholder="Describe what your plugin adds to Lichess Client..."
                    />
                  </div>

                  <div className="pl-field full">
                    <label className="pl-label">Permissions</label>
                    <div className="pl-perm-list">
                      {ALLOWED_PLUGIN_PERMISSIONS.map((perm) => (
                        <label key={perm} className="pl-perm-item">
                          <input
                            type="checkbox"
                            checked={subPermissions.includes(perm)}
                            onChange={() => togglePermission(perm)}
                          />
                          <div>
                            <strong>{PLUGIN_PERMISSION_META[perm].label}</strong>
                            <span>{PLUGIN_PERMISSION_META[perm].description}</span>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="pl-field full">
                    <label className="pl-perm-item" style={{ borderColor: 'rgba(54, 146, 231, 0.4)' }}>
                      <input
                        type="checkbox"
                        checked={useEasyScript}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setUseEasyScript(next);
                          if (next && !subPermissions.includes('lichess-dom')) {
                            setSubPermissions((prev) => [...prev, 'lichess-dom']);
                          }
                        }}
                      />
                      <div>
                        <strong>Optional: Use Easy Scripting API (No Programming Experience Needed)</strong>
                        <span>
                          Pick a plain-English recipe or write a few <code>LC.*</code> lines (like{' '}
                          <code>LC.hide(&apos;chat&apos;)</code> or <code>LC.onGameFinished(...)</code>).
                          Standard HTML/CSS/JS plugins remain the default if you leave this unchecked.
                        </span>
                      </div>
                    </label>

                    {useEasyScript && (
                      <div
                        style={{
                          marginTop: 10,
                          padding: 14,
                          borderRadius: 3,
                          border: '1px solid var(--c-border-page)',
                          background: 'var(--c-bg-input)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                        }}
                      >
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--c-font-clearer)' }}>
                          Starter Recipes (click to load):
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {EASY_SCRIPT_RECIPES.map((recipe) => (
                            <button
                              key={recipe.id}
                              type="button"
                              className="pl-btn"
                              style={{ fontSize: 11.5, padding: '5px 9px', textTransform: 'none' }}
                              title={recipe.description}
                              onClick={() => {
                                setEasyScriptCode(recipe.code);
                                if (!subName.trim()) {
                                  setSubName(recipe.title);
                                  setSubId(slugifyPluginId(recipe.title));
                                }
                                if (!subDescription.trim()) {
                                  setSubDescription(recipe.description);
                                }
                                setSubCategory(recipe.category);
                              }}
                            >
                              {recipe.title}
                            </button>
                          ))}
                        </div>

                        <label className="pl-label">Your Easy Script (saved to content.js)</label>
                        <textarea
                          className="pl-textarea"
                          style={{
                            minHeight: 150,
                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                            fontSize: 12.5,
                          }}
                          value={easyScriptCode}
                          onChange={(e) => setEasyScriptCode(e.target.value)}
                        />

                        <div style={{ fontSize: 11.5, color: 'var(--c-font-dim)', lineHeight: 1.55 }}>
                          <strong>Quick Reference:</strong>{' '}
                          <code>LC.hide(&apos;chat&apos;)</code> (targets:{' '}
                          {Object.keys(EASY_HIDE_TARGETS).join(', ')}) ·{' '}
                          <code>LC.setBackground(&apos;#121316&apos;)</code> ·{' '}
                          <code>LC.setBoardStyle(&#123; border &#125;)</code> ·{' '}
                          <code>LC.zenMode()</code> ·{' '}
                          <code>LC.toast(&apos;Hello!&apos;)</code> ·{' '}
                          <code>LC.showBanner(&apos;Checklist&apos;)</code> ·{' '}
                          <code>LC.addButton(&apos;Label&apos;, fn)</code> ·{' '}
                          <code>LC.addGameButton(&apos;Label&apos;, fn)</code> ·{' '}
                          <code>LC.addPostGameButton(&apos;Label&apos;, fn)</code> ·{' '}
                          <code>LC.onGameStart(fn)</code> ·{' '}
                          <code>LC.onGameFinished(fn)</code> ·{' '}
                          <code>LC.onMove(fn)</code> ·{' '}
                          <code>LC.onLowTime(15, fn)</code> ·{' '}
                          <code>LC.onElement(sel, fn)</code> ·{' '}
                          <code>LC.getGameInfo()</code> ·{' '}
                          <code>LC.onShortcut(&apos;Alt+C&apos;, fn)</code> ·{' '}
                          <code>LC.playTone(&apos;chime&apos;)</code> ·{' '}
                          <code>LC.save(k, v)</code> / <code>LC.load(k, def)</code> ·{' '}
                          <code>await LC.prompt(title, msg)</code>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="pl-field full">
                    <div className="pl-review-note">
                      <strong>How review works</strong>
                      <span>
                        After you submit, your plugin is checked automatically within about an hour: first by fixed
                        safety rules, then by an AI reviewer. The main rule: <em>a plugin must never give anyone an
                        unfair advantage</em>. Plugins that run during live games are also checked by a maintainer.
                        If you think a decision is wrong, the result comment tells you how to appeal.{' '}
                        <a
                          href={PLUGIN_RULES_URL}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => {
                            if (bridge) {
                              e.preventDefault();
                              void bridge.openExternal(PLUGIN_RULES_URL);
                            }
                          }}
                        >
                          Read the plugin rules
                        </a>
                      </span>
                    </div>
                  </div>
                </div>

                {submissionValidation.errors.length > 0 && (
                  <div
                    className="pl-banner pl-banner-error"
                    style={{ marginTop: 14, flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}
                  >
                    <strong>Before submitting:</strong>
                    {submissionValidation.errors.map((err) => (
                      <div key={err}>• {err}</div>
                    ))}
                  </div>
                )}

                <div style={{ marginTop: 16 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: 6,
                    }}
                  >
                    <span className="pl-label">Generated manifest.json Preview</span>
                    <button type="button" className="pl-btn" onClick={handleCopyManifest}>
                      {copiedManifest ? <IconCheck size={13} /> : <IconCopy size={13} />}
                      {copiedManifest ? 'Copied' : 'Copy JSON'}
                    </button>
                  </div>
                  <pre className="pl-code">{generatedManifestJson}</pre>
                </div>

                <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="pl-btn pl-btn-primary"
                    disabled={!submissionValidation.valid}
                    onClick={handleSubmitToGitHub}
                  >
                    Submit for Review
                  </button>

                  {isDesktop && (
                    <button
                      type="button"
                      className="pl-btn"
                      disabled={busyId === '__scaffold__'}
                      onClick={handleScaffoldLocal}
                      title="Creates a local starter folder in your Plugins directory and installs it so you can develop & test immediately"
                    >
                      <IconSliders size={13} />
                      {busyId === '__scaffold__' ? 'Creating...' : 'Create Local Starter Plugin'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeSection === 'themes' && (
            <ThemeBrowser
              mode={themeTab}
              onSwitchMode={setThemeTab}
              onBanner={setBanner}
            />
          )}

          {activeSection === 'settings' && (
            <div>
              <div className="pl-box-top">
                <div>
                  <h1 className="pl-box-title">Client Settings</h1>
                  <p className="pl-box-subtitle">
                    Configure Lichess Client behavior and Game Review defaults.
                  </p>
                </div>
                {settingsSaved && (
                  <span className="pl-badge pl-badge-builtin">
                    <IconCheck size={12} /> Saved
                  </span>
                )}
              </div>

              <div className="pl-setting-row">
                <div className="pl-setting-info">
                  <div className="pl-setting-title">Default Coach &amp; Grading Mode</div>
                  <div className="pl-setting-desc">
                    Choose how the built-in Game Review plugin grades moves and explains mistakes.
                  </div>
                </div>
                <select
                  className="pl-select"
                  style={{ maxWidth: 260 }}
                  value={clientSettings.reviewMode}
                  onChange={(e) => updateClientSettings({ reviewMode: e.target.value as ReviewMode })}
                >
                  <option value="classic">Classic (strict engine grading)</option>
                  <option value="elo-auto">Reasonable for Elo — Auto-Adapt</option>
                  <option value="elo-manual">Reasonable for Elo — Manual Elo</option>
                </select>
              </div>

              <div className="pl-setting-row">
                <div className="pl-setting-info">
                  <div className="pl-setting-title">Coach Explanation Style</div>
                  <div className="pl-setting-desc">
                    Switch between in-depth tactical explanations and concise beginner-friendly notes.
                  </div>
                </div>
                <select
                  className="pl-select"
                  style={{ maxWidth: 260 }}
                  value={clientSettings.explanationStyle}
                  onChange={(e) =>
                    updateClientSettings({ explanationStyle: e.target.value as ExplanationStyle })
                  }
                >
                  <option value="detailed">Detailed (In-Depth Coach)</option>
                  <option value="simple">Simple (Short Beginner-Friendly)</option>
                </select>
              </div>

              {!isDesktop && typeof chrome !== 'undefined' && chrome.storage?.sync && (
                <div className="pl-setting-row">
                  <div className="pl-setting-info">
                    <div className="pl-setting-title">Auto-open Game Review</div>
                    <div className="pl-setting-desc">
                      Automatically open Game Review in a new tab right when a Lichess game finishes.
                    </div>
                  </div>
                  <label className="pl-switch">
                    <input
                      type="checkbox"
                      checked={clientSettings.autoOpenReview}
                      onChange={(e) => updateClientSettings({ autoOpenReview: e.target.checked })}
                    />
                    <span className="pl-switch-track">
                      <span className="pl-switch-thumb" />
                    </span>
                  </label>
                </div>
              )}

              <div className="pl-setting-row">
                <div className="pl-setting-info">
                  <div className="pl-setting-title">Plugins</div>
                  <div className="pl-setting-desc">
                    {plugins.length} plugin{plugins.length === 1 ? '' : 's'} installed. Import a{' '}
                    <code>.lcc</code> or <code>manifest.json</code> plugin file from your device.
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="pl-btn pl-btn-primary"
                    onClick={handleImportLcc}
                    disabled={busyId === '__lcc__'}
                  >
                    + Import Plugin
                  </button>
                  <button
                    type="button"
                    className="pl-btn"
                    onClick={() => {
                      setActiveSection('plugins');
                      setActiveTab('installed');
                    }}
                  >
                    Manage Plugins
                  </button>
                </div>
              </div>

              <div className="pl-setting-row">
                <div className="pl-setting-info">
                  <div className="pl-setting-title">Lichess Integration</div>
                  <div className="pl-setting-desc">
                    Lichess Client integrates a native <strong style={{ color: 'var(--c-font-clearer)' }}>Lichess Client</strong>{' '}
                    entry inside your top-right Lichess user menu and embeds{' '}
                    <strong style={{ color: 'var(--c-font-clearer)' }}>Game Review</strong> directly into the post-game action bar.
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
