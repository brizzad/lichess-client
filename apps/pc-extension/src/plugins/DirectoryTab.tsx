import React from 'react';
import {
  ALLOWED_PLUGIN_CATEGORIES,
  LCC_BADGE_CATALOG,
  PLUGIN_PERMISSION_META,
  PLUGIN_REPORT_URL,
  PLUGIN_RULES_URL,
  buildCreatorProfiles,
  creatorOf,
  formatCount,
  type CreatorIdentity,
  type DirectorySort,
  type InstalledPlugin,
  type LccAccount,
  type PluginCategory,
  type PluginRegistry,
  type PluginRegistryEntry,
  type PluginStatsMap,
} from '@lichessreview/review-core';
import { IconDownload, IconHeart, IconRefresh, IconSearch, IconStar } from '../components/Icons';
import type { useI18n } from '../i18n/useI18n';
import type { CommunityBridge, OpenLinkHandler } from './pluginsTypes';

export interface DirectoryTabProps {
  tr: ReturnType<typeof useI18n>['t'];
  registry: PluginRegistry | null;
  loadingRegistry: boolean;
  onRefresh: () => void;
  plugins: InstalledPlugin[];
  busyId: string | null;
  dirView: 'plugins' | 'creators';
  setDirView: (view: 'plugins' | 'creators') => void;
  dirSort: DirectorySort;
  setDirSort: (sort: DirectorySort) => void;
  creatorFilter: string | null;
  setCreatorFilter: (key: string | null) => void;
  browserSearch: string;
  setBrowserSearch: (search: string) => void;
  browserCategory: PluginCategory | 'all';
  setBrowserCategory: (category: PluginCategory | 'all') => void;
  installRequest: string | null;
  setInstallRequest: (id: string | null) => void;
  creators: ReturnType<typeof buildCreatorProfiles>;
  creatorIdentities: Record<string, CreatorIdentity>;
  filteredBrowserPlugins: PluginRegistryEntry[];
  stats: PluginStatsMap;
  myLikes: Set<string>;
  communityBridge: CommunityBridge | undefined;
  lccAccount: LccAccount | null;
  onInstallRegistry: (entry: PluginRegistryEntry) => Promise<void>;
  onToggleLike: (pluginId: string) => Promise<void>;
  openExternalLink: OpenLinkHandler;
}

/** "Plugin Browser" tab: the reviewed community directory, by plugin or by creator. */
export const DirectoryTab: React.FC<DirectoryTabProps> = ({
  tr,
  registry,
  loadingRegistry,
  onRefresh,
  plugins,
  busyId,
  dirView,
  setDirView,
  dirSort,
  setDirSort,
  creatorFilter,
  setCreatorFilter,
  browserSearch,
  setBrowserSearch,
  browserCategory,
  setBrowserCategory,
  installRequest,
  setInstallRequest,
  creators,
  creatorIdentities,
  filteredBrowserPlugins,
  stats,
  myLikes,
  communityBridge,
  lccAccount,
  onInstallRegistry: handleInstallRegistry,
  onToggleLike: handleToggleLike,
  openExternalLink,
}) => (
  <div>
    <div className="pl-box-top">
      <h1 className="pl-box-title">Plugin Browser</h1>
      <button
        type="button"
        className="pl-btn pl-btn-icon"
        onClick={onRefresh}
        disabled={loadingRegistry}
        title={loadingRegistry ? 'Loading…' : 'Refresh'}
        aria-label="Refresh"
      >
        <IconRefresh size={14} />
      </button>
    </div>
    <div className="pl-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={dirView === 'plugins'}
        className={`pl-tab ${dirView === 'plugins' ? 'active' : ''}`}
        onClick={() => setDirView('plugins')}
      >
        {tr('dir.plugins')}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={dirView === 'creators'}
        className={`pl-tab ${dirView === 'creators' ? 'active' : ''}`}
        onClick={() => {
          setDirView('creators');
          setCreatorFilter(null);
        }}
      >
        {tr('dir.creators')}
      </button>
    </div>
    <div className="pl-box-body">
      {dirView === 'plugins' && (
        <div className="pl-dir-toolbar">
          <div className="pl-search">
            <IconSearch size={14} />
            <input
              className="pl-input"
              value={browserSearch}
              onChange={(e) => setBrowserSearch(e.target.value)}
              placeholder="Search plugins"
            />
          </div>
          <select
            className="pl-select pl-select-auto"
            value={browserCategory}
            onChange={(e) => setBrowserCategory(e.target.value as PluginCategory | 'all')}
            aria-label="Category"
          >
            <option value="all">All categories</option>
            {ALLOWED_PLUGIN_CATEGORIES.filter((c) => c !== 'theme').map((c) => (
              <option key={c} value={c}>
                {c.charAt(0).toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
          <select
            className="pl-select pl-select-auto"
            value={dirSort}
            onChange={(e) => setDirSort(e.target.value as DirectorySort)}
            aria-label={tr('dir.sort')}
          >
            <option value="featured">{tr('dir.sortFeatured')}</option>
            <option value="popular">{tr('dir.sortPopular')}</option>
            <option value="liked">{tr('dir.sortLiked')}</option>
            <option value="name">{tr('dir.sortName')}</option>
          </select>
        </div>
      )}

      <p className="pl-dir-note">
        Every plugin here is reviewed and pinned to the reviewed version.{' '}
        <a href={PLUGIN_RULES_URL} target="_blank" rel="noreferrer" onClick={(e) => openExternalLink(e, PLUGIN_RULES_URL)}>
          Plugin rules
        </a>
      </p>

      {installRequest && registry && (() => {
        const entry = registry.plugins.find((e) => e.manifest.id === installRequest);
        const installed = entry ? plugins.find((p) => p.manifest.id === entry.manifest.id) : undefined;
        return (
          <div className="pl-install-prompt" role="alertdialog" aria-label={tr('dir.installPromptTitle')}>
            <h3>{tr('dir.installPromptTitle')}</h3>
            <p>
              {entry
                ? tr('dir.installPromptBody', { name: entry.manifest.name, author: creatorOf(entry).displayName })
                : tr('dir.installPromptMissing', { id: installRequest })}
            </p>
            {entry && <p className="pl-row-desc">{entry.manifest.description}</p>}
            <div className="pl-row-actions">
              <button type="button" className="pl-btn" onClick={() => setInstallRequest(null)}>
                {tr('dir.cancel')}
              </button>
              {entry && (
                <button
                  type="button"
                  className="pl-btn pl-btn-primary"
                  disabled={
                    busyId === entry.manifest.id ||
                    (Boolean(installed) && installed?.manifest.version === entry.manifest.version)
                  }
                  onClick={() => {
                    setInstallRequest(null);
                    void handleInstallRegistry(entry);
                  }}
                >
                  {tr('dir.install')}
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {dirView === 'creators' && (
        <div className="pl-list pl-list-boxed">
          {creators.map((c) => {
            const identity = c.lichessUsername ? creatorIdentities[c.lichessUsername.toLowerCase()] : undefined;
            return (
              <article key={c.key} className="pl-row pl-creator-row">
                <div className="pl-row-head">
                  <div className="pl-creator-id">
                    {identity?.avatarUrl ? (
                      <img className="pl-creator-avatar" src={identity.avatarUrl} alt="" />
                    ) : (
                      <span className="pl-creator-avatar pl-creator-initial">
                        {c.displayName.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <div>
                      <h3 className="pl-row-title">
                        {c.displayName}
                        {c.official && <span className="pl-badge pl-badge-safe">{tr('dir.official')}</span>}
                        {c.popular && (
                          <span className="pl-badge pl-badge-popular">
                            <IconStar size={10} /> {tr('dir.popularCreator')}
                          </span>
                        )}
                        {identity?.badges.map((b) => (
                          <span
                            key={b}
                            className="pl-badge"
                            title={LCC_BADGE_CATALOG[b].description}
                            style={{
                              background: LCC_BADGE_CATALOG[b].bg,
                              color: LCC_BADGE_CATALOG[b].fg,
                              borderColor: LCC_BADGE_CATALOG[b].border,
                            }}
                          >
                            {LCC_BADGE_CATALOG[b].label}
                          </span>
                        ))}
                      </h3>
                      <div className="pl-row-meta">
                        {tr('dir.creatorPlugins', { count: c.pluginIds.length })} ·{' '}
                        {tr('dir.downloads', { count: formatCount(c.totalDownloads) })} ·{' '}
                        {tr('dir.likes', { count: formatCount(c.totalLikes) })}
                      </div>
                    </div>
                  </div>
                  <div className="pl-row-btns">
                    {c.url && (
                      <a
                        className="pl-btn pl-btn-subtle"
                        href={c.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => openExternalLink(e, c.url!)}
                      >
                        {tr('dir.profile')}
                      </a>
                    )}
                    <button
                      type="button"
                      className="pl-btn"
                      onClick={() => {
                        setCreatorFilter(c.key);
                        setDirView('plugins');
                      }}
                    >
                      {tr('dir.viewCreator', { name: c.displayName })}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {dirView === 'plugins' && creatorFilter && (
        <p className="pl-dir-note">
          <button
            type="button"
            className="pl-link-btn"
            onClick={() => {
              setCreatorFilter(null);
              setDirView('creators');
            }}
          >
            {tr('dir.allCreators')}
          </button>{' '}
          · {creators.find((c) => c.key === creatorFilter)?.displayName}
        </p>
      )}

      {!registry && loadingRegistry && <p className="pl-dir-note">Loading the directory…</p>}
      {registry && dirView === 'plugins' && filteredBrowserPlugins.length === 0 && (
        <p className="pl-dir-note">No plugins match your search.</p>
      )}

      {dirView === 'plugins' && (
        <div className="pl-list pl-list-boxed">
          {filteredBrowserPlugins.map((entry) => {
            const m = entry.manifest;
            const installed = plugins.find((p) => p.manifest.id === m.id);
            const isBusy = busyId === m.id;
            const hasUpdate = Boolean(installed && installed.manifest.version !== m.version);
            const reportUrl = `${PLUGIN_REPORT_URL}&plugin-id=${encodeURIComponent(m.id)}`;
            const creator = creatorOf(entry);
            const creatorProfile = creators.find((c) => c.key === creator.key);
            const s = stats[m.id] ?? { downloads: 0, likes: 0 };
            const liked = myLikes.has(m.id);
            const reviewed = Boolean(entry.moderation || entry.bundlePath);
            return (
              <article key={m.id} className="pl-row">
                <div className="pl-row-head">
                  <div>
                    <h3 className="pl-row-title">
                      {entry.featured && <IconStar size={14} style={{ color: 'var(--c-brag)' }} />}
                      {m.name}
                    </h3>
                    <div className="pl-row-meta" title={m.id}>
                      {tr('dir.by')}{' '}
                      <button
                        type="button"
                        className="pl-link-btn"
                        onClick={() => {
                          setCreatorFilter(creator.key);
                          setDirView('plugins');
                        }}
                        title={tr('dir.viewCreator', { name: creator.displayName })}
                      >
                        {creator.displayName}
                      </button>
                      {creatorProfile?.popular && (
                        <span className="pl-popular" title={tr('dir.popularCreator')}>
                          <IconStar size={11} />
                        </span>
                      )}{' '}
                      · {m.category}
                      {reviewed && (
                        <span
                          title={entry.moderation ? `Moderation case ${entry.moderation.caseId}` : 'Made by Outpost'}
                        >
                          {' '}
                          · {entry.moderation ? 'Reviewed' : 'Official'}
                        </span>
                      )}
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
                {(m.permissions.length > 0) && (
                  <div className="pl-chips">
                    {m.permissions.includes('live-game-qol') && (
                      <span
                        className="pl-badge pl-badge-warn"
                        title={PLUGIN_PERMISSION_META['live-game-qol'].description}
                      >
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
                )}
                <div className="pl-row-stats">
                  <span title={tr('dir.downloads', { count: s.downloads })}>
                    <IconDownload size={12} /> {formatCount(s.downloads)}
                  </span>
                  <button
                    type="button"
                    className={`pl-like ${liked ? 'liked' : ''}`}
                    aria-pressed={liked}
                    onClick={() => void handleToggleLike(m.id)}
                    title={
                      communityBridge && lccAccount
                        ? liked
                          ? tr('dir.liked')
                          : tr('dir.like')
                        : tr('dir.signInToLike')
                    }
                  >
                    <IconHeart size={12} filled={liked} /> {formatCount(s.likes)}
                  </button>
                  <span style={{ flex: 1 }} />
                  <a
                    className="pl-link-dim"
                    href={reportUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => openExternalLink(e, reportUrl)}
                  >
                    Report
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  </div>
);
