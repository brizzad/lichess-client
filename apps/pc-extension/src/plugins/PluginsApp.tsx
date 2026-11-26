import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ALLOWED_PLUGIN_CATEGORIES,
  ALLOWED_PLUGIN_PERMISSIONS,
  EASY_HIDE_TARGETS,
  EASY_SCRIPT_RECIPES,
  GAME_REVIEW_PLUGIN_ID,
  PLUGIN_PERMISSION_META,
  buildPluginSubmissionIssueUrl,
  createDefaultBuiltinPlugins,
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
import { ThemeBrowser } from './ThemeBrowser';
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
type ThemeTab = 'browser' | 'studio';

const FALLBACK_STORAGE_KEY = 'lichessclient.gameReviewEnabled';
const CLIENT_SETTINGS_STORAGE_KEY = 'lichessclient.settings.v1';
const LOCAL_IMPORTED_PLUGINS_KEY = 'lichessclient.importedPlugins.v1';

interface LocalStoredPlugin {
  plugin: InstalledPlugin;
  files: Record<string, string>;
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
  // Sync active CSS/script injections to Android WebView if running inside the APK
  try {
    const active = items
      .filter((item) => item.plugin.enabled)
      .map((item) => {
        const entry = item.plugin.manifest.entry;
        return {
          id: item.plugin.manifest.id,
          css: entry?.css ? item.files[entry.css] : undefined,
          script: entry?.script ? item.files[entry.script] : undefined,
        };
      })
      .filter((x) => Boolean(x.css || x.script));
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
  const [themeTab, setThemeTab] = useState<ThemeTab>(() =>
    new URLSearchParams(window.location.search).get('tab') === 'theme-studio' ? 'studio' : 'browser'
  );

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

  const loadRegistry = async (includeRemote = true) => {
    setLoadingRegistry(true);
    try {
      if (bridge) {
        const reg = await bridge.getRegistry(includeRemote);
        setRegistry(reg);
      } else {
        const resp = await fetch(
          'https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/registry.json'
        );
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

  const handleInstallRegistry = async (entry: PluginRegistryEntry) => {
    if (!bridge) return;
    setBusyId(entry.manifest.id);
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
    const url = buildPluginSubmissionIssueUrl(submissionInput);
    if (bridge) {
      await bridge.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    setBanner({
      kind: 'success',
      text: 'Opened pre-filled Plugin Submission form on GitHub!',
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
                            disabled={isBusy}
                            onChange={(e) => handleToggle(plugin, e.target.checked)}
                          />
                          <span className="pl-switch-track">
                            <span className="pl-switch-thumb" />
                          </span>
                        </label>
                      </div>

                      <p className="pl-row-desc">{manifest.description}</p>

                      <div className="pl-chips">
                        {plugin.builtin && <span className="pl-badge pl-badge-builtin">Built-in</span>}
                        <span className="pl-badge">{manifest.category}</span>
                        {manifest.fairPlaySafe && <span className="pl-badge pl-badge-safe">Fair Play Safe</span>}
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
              <div className="pl-coming-soon">
                <span className="pl-badge pl-badge-warn">Coming Soon</span>
                <h2 style={{ margin: '4px 0 0 0', fontSize: 18, fontWeight: 400, color: 'var(--c-font-clearer)' }}>
                  Community Plugin Directory
                </h2>
                <p
                  style={{
                    margin: 0,
                    maxWidth: 460,
                    fontSize: 13.5,
                    color: 'var(--c-font-dim)',
                    lineHeight: 1.5,
                  }}
                >
                  The built-in Plugin Browser is coming soon so you can discover and install community plugins
                  with one click. In the meantime, import any <code>.lcc</code> or <code>manifest.json</code>{' '}
                  plugin file directly from your device.
                </p>
                <button
                  type="button"
                  className="pl-btn pl-btn-primary"
                  style={{ marginTop: 8 }}
                  onClick={handleImportLcc}
                  disabled={busyId === '__lcc__'}
                >
                  + Import Plugin File
                </button>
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
                    <label className="pl-perm-item">
                      <input
                        type="checkbox"
                        checked={subFairPlay}
                        onChange={(e) => setSubFairPlay(e.target.checked)}
                      />
                      <div>
                        <strong>Mark as Fair-Play Friendly (Optional Badge)</strong>
                        <span>
                          Check this if your plugin is purely visual, QoL, or post-game analysis. Plugins
                          have full access to Lichess pages and live-game QoL hooks; any cheat plugins
                          reported to the directory are removed by maintainers.
                        </span>
                      </div>
                    </label>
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
                    Submit to GitHub Directory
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
                  <option value="classic">Classic (Chess.com Default)</option>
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
