import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GAME_REVIEW_PLUGIN_ID,
  PLUGIN_REGISTRY_URL,
  createDefaultBuiltinPlugins,
  buildCreatorProfiles,
  creatorOf,
  fetchCreatorIdentities,
  fetchPluginStats,
  isInstallCountingEnabled,
  recordPluginInstall,
  sortDirectoryEntries,
  type CreatorIdentity,
  type DirectorySort,
  type PluginStatsMap,
  type AvatarSettings,
  type InstalledPlugin,
  type LccAccount,
  type PluginCategory,
  type PluginRegistry,
  type PluginRegistryEntry,
  type StaffProfile,
} from '@lichessreview/review-core';
import { IconX } from '../components/Icons';
import { ThemeBrowser } from './ThemeBrowser';
import { ReportCenterPanel, StaffModerationPanel } from './StaffModerationPanel';
import { applySavedThemeOnClientPage } from '../theme/themeRuntime';
import { useI18n } from '../i18n/useI18n';
import type { ActiveSection, ActiveTab, Banner, ThemeTab } from './pluginsTypes';
import {
  FALLBACK_STORAGE_KEY,
  findRevokedLocalPlugins,
  installRegistryEntryLocally,
  loadLocalStoredPlugins,
  readImportedPluginFile,
  saveLocalStoredPlugins,
} from './localPluginStore';
import {
  DEFAULT_CLIENT_SETTINGS,
  clientSettingsFromChromeSync,
  loadClientSettingsFromLocalStorage,
  persistClientSettings,
  type ClientSettings,
} from './clientSettings';
import {
  readInitialAvatarSettings,
  readInitialInstallRequest,
  readInitialNotice,
  readInitialSection,
  readInitialTab,
  readInitialThemeTab,
} from './initialPageState';
import { useSubmissionDerived, useSubmissionFormState } from './usePluginSubmission';
import { PluginsHeader } from './PluginsHeader';
import { PluginsNav } from './PluginsNav';
import { InstalledTab } from './InstalledTab';
import { DirectoryTab } from './DirectoryTab';
import { SubmitTab } from './SubmitTab';
import { ClientSettingsSection } from './ClientSettingsSection';

export const PluginsApp: React.FC = () => {
  const desktop = typeof window !== 'undefined' ? window.lichessReviewDesktop : undefined;
  const bridge = typeof window !== 'undefined' ? window.lichessClientPlugins : undefined;
  const staffBridge = typeof window !== 'undefined' ? window.lichessClientStaff : undefined;
  const isDesktop = Boolean(bridge);

  const [activeSection, setActiveSection] = useState<ActiveSection>(readInitialSection);
  const [activeTab, setActiveTab] = useState<ActiveTab>(readInitialTab);
  const [themeTab, setThemeTab] = useState<ThemeTab>(readInitialThemeTab);

  useEffect(() => {
    applySavedThemeOnClientPage();
  }, []);
  const [clientSettings, setClientSettings] = useState<ClientSettings>(DEFAULT_CLIENT_SETTINGS);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [plugins, setPlugins] = useState<InstalledPlugin[]>(() => createDefaultBuiltinPlugins());
  const [lccAccount, setLccAccount] = useState<LccAccount | null>(null);
  const [staffProfile, setStaffProfile] = useState<StaffProfile | null>(null);
  const [signingInLcc, setSigningInLcc] = useState(false);

  const refreshStaffProfile = React.useCallback(() => {
    if (!staffBridge || !lccAccount) {
      setStaffProfile(null);
      return;
    }
    staffBridge
      .getProfile()
      .then((res) => {
        if (res.ok && res.data) {
          setStaffProfile(res.data);
        } else {
          setStaffProfile(null);
        }
      })
      .catch(() => setStaffProfile(null));
  }, [staffBridge, lccAccount]);

  useEffect(() => {
    refreshStaffProfile();
  }, [refreshStaffProfile]);
  const [avatarSettings, setAvatarSettings] = useState<AvatarSettings>(readInitialAvatarSettings);
  const { t: tr, language, setLanguage } = useI18n();
  const communityBridge = typeof window !== 'undefined' ? window.outpostCommunity : undefined;
  const [stats, setStats] = useState<PluginStatsMap>({});
  const [myLikes, setMyLikes] = useState<Set<string>>(new Set());
  const [dirSort, setDirSort] = useState<DirectorySort>('featured');
  const [dirView, setDirView] = useState<'plugins' | 'creators'>('plugins');
  const [creatorFilter, setCreatorFilter] = useState<string | null>(null);
  const [creatorIdentities, setCreatorIdentities] = useState<Record<string, CreatorIdentity>>({});
  const [installRequest, setInstallRequest] = useState<string | null>(readInitialInstallRequest);
  const [countInstalls, setCountInstalls] = useState<boolean>(() => isInstallCountingEnabled());
  const [registry, setRegistry] = useState<PluginRegistry | null>(null);
  const [loadingRegistry, setLoadingRegistry] = useState(false);
  const [browserSearch, setBrowserSearch] = useState('');
  const [browserCategory, setBrowserCategory] = useState<PluginCategory | 'all'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<Banner | null>(() => {
    const initial = readInitialNotice();
    return initial ? { kind: 'info', text: initial } : null;
  });

  // Submission form state
  const submissionForm = useSubmissionFormState();
  const { setSubAuthor } = submissionForm;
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
      bridge
        .getAvatarSettings?.()
        .then((cfg) => {
          if (cfg) setAvatarSettings(cfg);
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
        const result = await findRevokedLocalPlugins();
        if (!result) return;
        const { items, disabled } = result;
        if (cancelled || disabled.length === 0) return;
        saveLocalStoredPlugins(items);
        setPlugins((prev) => [...prev.filter((p) => p.builtin), ...items.map((x) => x.plugin)]);
        setBanner({
          kind: 'error',
          text: `Disabled by Outpost moderation: ${disabled.join(', ')}. See the Installed tab for details.`,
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
        setClientSettings(clientSettingsFromChromeSync(res));
      });
    } else {
      const stored = loadClientSettingsFromLocalStorage();
      if (stored) setClientSettings(stored);
    }
  }, []);

  const updateClientSettings = (patch: Partial<ClientSettings>) => {
    setClientSettings((prev) => {
      const next = { ...prev, ...patch };
      persistClientSettings(next);
      return next;
    });
    setSettingsSaved(true);
    window.setTimeout(() => setSettingsSaved(false), 1600);
  };

  useEffect(() => {
    const wantsRegistry =
      (activeSection === 'plugins' && activeTab === 'directory') || (activeSection === 'themes' && themeTab === 'browser');
    if (wantsRegistry && !registry && !loadingRegistry) {
      void loadRegistry(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection, activeTab, themeTab, registry]);

  // Download and like counts for the directory.
  useEffect(() => {
    if (activeSection !== 'plugins' || activeTab !== 'directory') return;
    let cancelled = false;
    fetchPluginStats()
      .then((next) => {
        if (!cancelled) setStats(next);
      })
      .catch(() => {
        // counts are optional
      });
    return () => {
      cancelled = true;
    };
  }, [activeSection, activeTab]);

  // Which plugins the signed-in user has liked (desktop only).
  useEffect(() => {
    if (!communityBridge || !lccAccount) {
      setMyLikes(new Set());
      return;
    }
    communityBridge
      .getMyLikes()
      .then((res) => {
        if (res.ok && res.data) setMyLikes(new Set(res.data.liked));
      })
      .catch(() => {});
  }, [communityBridge, lccAccount]);

  const directoryEntries = useMemo(
    () => (registry?.plugins ?? []).filter((e) => e.manifest.category !== 'theme'),
    [registry]
  );
  const creators = useMemo(() => buildCreatorProfiles(directoryEntries, stats), [directoryEntries, stats]);

  // Profile pictures and badges for creators with a Lichess username.
  useEffect(() => {
    const names = creators.map((c) => c.lichessUsername).filter((n): n is string => Boolean(n));
    if (names.length === 0) return;
    fetchCreatorIdentities(names)
      .then(setCreatorIdentities)
      .catch(() => {});
  }, [creators]);

  const handleToggleLike = async (pluginId: string) => {
    if (!communityBridge || !lccAccount) {
      setBanner({ kind: 'info', text: tr('dir.signInToLike') });
      return;
    }
    const liked = !myLikes.has(pluginId);
    const apply = (on: boolean, delta: number) => {
      setMyLikes((prev) => {
        const next = new Set(prev);
        if (on) next.add(pluginId);
        else next.delete(pluginId);
        return next;
      });
      setStats((prev) => {
        const cur = prev[pluginId] ?? { downloads: 0, likes: 0 };
        return { ...prev, [pluginId]: { ...cur, likes: Math.max(0, cur.likes + delta) } };
      });
    };
    apply(liked, liked ? 1 : -1);
    const res = await communityBridge.setLike(pluginId, liked).catch(() => ({ ok: false, error: 'Network error.' }));
    if (!res.ok) {
      apply(!liked, liked ? -1 : 1);
      setBanner({ kind: 'error', text: res.error ?? 'Could not save your like.' });
    }
  };

  const countInstall = (pluginId: string) => {
    void recordPluginInstall(pluginId).then((counted) => {
      if (!counted) return;
      setStats((prev) => {
        const cur = prev[pluginId] ?? { downloads: 0, likes: 0 };
        return { ...prev, [pluginId]: { ...cur, downloads: cur.downloads + 1 } };
      });
    });
  };

  const installedIds = useMemo(() => new Set(plugins.map((p) => p.manifest.id)), [plugins]);
  // Theme-category plugins live under Themes, not in the plugin lists.
  const regularPlugins = useMemo(() => plugins.filter((p) => p.manifest.category !== 'theme'), [plugins]);
  const themePlugins = useMemo(() => plugins.filter((p) => p.manifest.category === 'theme'), [plugins]);
  const themeRegistryEntries = useMemo(
    () => (registry?.plugins ?? []).filter((e) => e.manifest.category === 'theme'),
    [registry]
  );

  const handleToggle = async (plugin: InstalledPlugin, nextEnabled: boolean) => {
    if (nextEnabled && plugin.revoked) {
      setBanner({
        kind: 'error',
        text: `"${plugin.manifest.name}" was removed by Outpost moderation (case ${plugin.revoked.caseId}) and can't be turned back on.`,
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
    reader.onload = async () => {
      try {
        const result = await readImportedPluginFile(String(reader.result), file.name);
        if ('error' in result) {
          setBanner({ kind: 'error', text: result.error });
          return;
        }
        const installedPlugin = result.plugin;
        const files = result.files;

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
    const list = sortDirectoryEntries(directoryEntries, stats, dirSort);
    const q = browserSearch.trim().toLowerCase();
    return list.filter((entry) => {
      if (creatorFilter && creatorOf(entry).key !== creatorFilter) return false;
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
  }, [directoryEntries, browserSearch, browserCategory, stats, dirSort, creatorFilter]);

  /** Browser extension / Android install: download, verify every file against its moderation hash, store. */
  const installRegistryEntryWeb = async (entry: PluginRegistryEntry) => {
    const nextLocal = await installRegistryEntryLocally(entry);
    setPlugins((prev) => [...prev.filter((p) => p.builtin), ...nextLocal.map((x) => x.plugin)]);
  };

  const handleInstallRegistry = async (entry: PluginRegistryEntry) => {
    setBusyId(entry.manifest.id);
    if (!bridge) {
      try {
        await installRegistryEntryWeb(entry);
        countInstall(entry.manifest.id);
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
        countInstall(entry.manifest.id);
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

  const submission = useSubmissionDerived(submissionForm, lccAccount, isDesktop);

  const openExternalLink = (e: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    if (bridge) {
      e.preventDefault();
      void bridge.openExternal(url);
    }
  };

  const goPlugins = (tab: ActiveTab) => {
    setActiveSection('plugins');
    setActiveTab(tab);
  };

  return (
    <div>
      <input
        ref={pluginFileImportRef}
        type="file"
        accept=".lcc,.json,application/json,*/*"
        style={{ display: 'none' }}
        onChange={handleImportPluginFileWeb}
      />
      <PluginsHeader
        desktop={desktop}
        isDesktop={isDesktop}
        lccAccount={lccAccount}
        signingInLcc={signingInLcc}
        onSignInLcc={handleSignInLcc}
        onSignOutLcc={handleSignOutLcc}
        setActiveSection={setActiveSection}
      />

      <div className="pl-shell">
        <PluginsNav
          activeSection={activeSection}
          activeTab={activeTab}
          regularPluginCount={regularPlugins.length}
          staffProfile={staffProfile}
          goPlugins={goPlugins}
          setActiveSection={setActiveSection}
        />

        <main className="pl-box">
          {banner && (
            <div style={{ padding: '14px 20px 0 20px' }}>
              <div className={`pl-banner pl-banner-${banner.kind}`} style={{ marginBottom: 0 }}>
                <span>{banner.text}</span>
                <button
                  type="button"
                  className="pl-btn pl-btn-subtle pl-btn-icon"
                  onClick={() => setBanner(null)}
                  title="Dismiss"
                  aria-label="Dismiss"
                >
                  <IconX size={13} />
                </button>
              </div>
            </div>
          )}

          {activeSection === 'report' && (
            <ReportCenterPanel
              lccAccount={lccAccount}
              staffBridge={staffBridge}
              onSignIn={handleSignInLcc}
              onBanner={setBanner}
            />
          )}

          {activeSection === 'staff' && staffProfile && staffProfile.role !== 'user' && staffBridge && (
            <StaffModerationPanel
              profile={staffProfile}
              staffBridge={staffBridge}
              onProfileRefresh={refreshStaffProfile}
              onBanner={setBanner}
            />
          )}

          {activeSection === 'plugins' && activeTab === 'installed' && (
            <InstalledTab
              desktop={desktop}
              bridge={bridge}
              isDesktop={isDesktop}
              busyId={busyId}
              regularPlugins={regularPlugins}
              themePlugins={themePlugins}
              onImportLcc={handleImportLcc}
              onInstallFolder={handleInstallFolder}
              onToggle={handleToggle}
              onExportLcc={handleExportLcc}
              onUninstall={handleUninstall}
              setActiveSection={setActiveSection}
              setThemeTab={setThemeTab}
            />
          )}

          {activeSection === 'plugins' && activeTab === 'directory' && (
            <DirectoryTab
              tr={tr}
              registry={registry}
              loadingRegistry={loadingRegistry}
              onRefresh={() => void loadRegistry(true)}
              plugins={plugins}
              busyId={busyId}
              dirView={dirView}
              setDirView={setDirView}
              dirSort={dirSort}
              setDirSort={setDirSort}
              creatorFilter={creatorFilter}
              setCreatorFilter={setCreatorFilter}
              browserSearch={browserSearch}
              setBrowserSearch={setBrowserSearch}
              browserCategory={browserCategory}
              setBrowserCategory={setBrowserCategory}
              installRequest={installRequest}
              setInstallRequest={setInstallRequest}
              creators={creators}
              creatorIdentities={creatorIdentities}
              filteredBrowserPlugins={filteredBrowserPlugins}
              stats={stats}
              myLikes={myLikes}
              communityBridge={communityBridge}
              lccAccount={lccAccount}
              onInstallRegistry={handleInstallRegistry}
              onToggleLike={handleToggleLike}
              openExternalLink={openExternalLink}
            />
          )}

          {activeSection === 'plugins' && activeTab === 'submit' && (
            <SubmitTab
              form={submissionForm}
              derived={submission}
              bridge={bridge}
              isDesktop={isDesktop}
              lccAccount={lccAccount}
              signingInLcc={signingInLcc}
              busyId={busyId}
              fileInputRef={fileInputRef}
              onSignInLcc={handleSignInLcc}
              openExternalLink={openExternalLink}
              setBanner={setBanner}
              setBusyId={setBusyId}
              setPlugins={setPlugins}
              setActiveSection={setActiveSection}
              setActiveTab={setActiveTab}
              setThemeTab={setThemeTab}
            />
          )}

          {activeSection === 'themes' && (
            <ThemeBrowser
              mode={themeTab}
              onSwitchMode={setThemeTab}
              onBanner={setBanner}
              community={{
                installed: themePlugins,
                entries: themeRegistryEntries,
                loading: loadingRegistry,
                busyId,
                onToggle: (p, enabled) => void handleToggle(p, enabled),
                onUninstall: (p) => void handleUninstall(p),
                onInstall: (entry) => void handleInstallRegistry(entry),
              }}
            />
          )}

          {activeSection === 'settings' && (
            <ClientSettingsSection
              tr={tr}
              language={language}
              setLanguage={setLanguage}
              bridge={bridge}
              isDesktop={isDesktop}
              settingsSaved={settingsSaved}
              clientSettings={clientSettings}
              updateClientSettings={updateClientSettings}
              countInstalls={countInstalls}
              setCountInstalls={setCountInstalls}
              lccAccount={lccAccount}
              setLccAccount={setLccAccount}
              signingInLcc={signingInLcc}
              onSignInLcc={handleSignInLcc}
              avatarSettings={avatarSettings}
              setAvatarSettings={setAvatarSettings}
              setBanner={setBanner}
            />
          )}
        </main>
      </div>
    </div>
  );
};
