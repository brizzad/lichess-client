import React from 'react';
import {
  GAME_REVIEW_PLUGIN_ID,
  PLUGIN_PERMISSION_META,
  SPOTIFY_PLUGIN_ID,
  type InstalledPlugin,
} from '@lichessreview/review-core';
import { IconDownload, IconStar, IconUpload } from '../components/Icons';
import type { ActiveSection, DesktopBridge, DesktopPluginsBridge, ThemeTab } from './pluginsTypes';
import { sliderSwitch } from './sliderSwitch';

export interface InstalledTabProps {
  desktop: DesktopBridge | undefined;
  bridge: DesktopPluginsBridge | undefined;
  isDesktop: boolean;
  busyId: string | null;
  regularPlugins: InstalledPlugin[];
  themePlugins: InstalledPlugin[];
  onImportLcc: () => void;
  onInstallFolder: () => void;
  onToggle: (plugin: InstalledPlugin, nextEnabled: boolean) => Promise<void>;
  onExportLcc: (plugin: InstalledPlugin) => void;
  onUninstall: (plugin: InstalledPlugin) => void;
  setActiveSection: (section: ActiveSection) => void;
  setThemeTab: (tab: ThemeTab) => void;
}

/** "Installed Plugins" tab: the list of installed (non-theme) plugins with their toggles and actions. */
export const InstalledTab: React.FC<InstalledTabProps> = ({
  desktop,
  bridge,
  isDesktop,
  busyId,
  regularPlugins,
  themePlugins,
  onImportLcc: handleImportLcc,
  onInstallFolder: handleInstallFolder,
  onToggle: handleToggle,
  onExportLcc: handleExportLcc,
  onUninstall: handleUninstall,
  setActiveSection,
  setThemeTab,
}) => (
  <div>
    <div className="pl-box-top">
      <h1 className="pl-box-title">Installed Plugins</h1>
      <div className="pl-box-actions">
        <button
          type="button"
          className="pl-btn"
          onClick={handleImportLcc}
          disabled={busyId === '__lcc__'}
          title="Import a .lcc plugin file or manifest.json"
        >
          <IconUpload size={13} /> Import
        </button>
        {isDesktop && (
          <button
            type="button"
            className="pl-btn"
            onClick={handleInstallFolder}
            disabled={busyId === '__folder__'}
            title="Install an unpacked plugin folder"
          >
            Install folder
          </button>
        )}
      </div>
    </div>

    <div className="pl-list">
      {regularPlugins.map((plugin) => {
        const { manifest } = plugin;
        const isBusy = busyId === manifest.id;
        const canOpen =
          plugin.enabled && (manifest.id === GAME_REVIEW_PLUGIN_ID || Boolean(manifest.entry?.page));

        return (
          <article key={manifest.id} className={`pl-row ${plugin.enabled ? '' : 'disabled'}`}>
            <div className="pl-row-head">
              <div>
                <h3 className="pl-row-title">
                  {manifest.id === GAME_REVIEW_PLUGIN_ID && (
                    <IconStar size={14} style={{ color: 'var(--c-brag)' }} />
                  )}
                  {manifest.name}
                </h3>
                <div className="pl-row-meta" title={manifest.id}>
                  {plugin.builtin ? 'Built-in' : `by ${manifest.author}`} · v{manifest.version}
                  {!plugin.builtin && ` · ${manifest.category}`}
                </div>
              </div>
              {sliderSwitch(
                plugin.enabled,
                (next) => void handleToggle(plugin, next),
                isBusy || Boolean(plugin.revoked),
                plugin.enabled ? 'Disable plugin' : 'Enable plugin'
              )}
            </div>

            <p className="pl-row-desc">{manifest.description}</p>
            {plugin.revoked && (
              <p className="pl-row-desc pl-revoked-note">
                Removed by Outpost moderation ({plugin.revoked.caseId}): {plugin.revoked.reason}
              </p>
            )}

            {!plugin.builtin && (
              <div className="pl-chips">
                {plugin.source === 'registry' && <span className="pl-badge pl-badge-safe">Reviewed</span>}
                {plugin.source === 'local' && (
                  <span
                    className="pl-badge"
                    title="Installed from a file or folder, so it was not reviewed. Its scripts never run during live games."
                  >
                    Not reviewed
                  </span>
                )}
                {manifest.entry?.script && !plugin.liveGameAllowed && (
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
                {manifest.hosts && manifest.hosts.length > 0 && (
                  <span className="pl-badge pl-badge-warn" title="Outpost.net can only reach these servers.">
                    Talks to: {manifest.hosts.join(', ')}
                  </span>
                )}
              </div>
            )}

            {(canOpen || manifest.id === SPOTIFY_PLUGIN_ID || !plugin.builtin) && (
              <div className="pl-row-actions">
                <div className="pl-row-btns">
                  {canOpen && (
                    <button
                      type="button"
                      className="pl-btn pl-btn-primary"
                      onClick={() => {
                        if (manifest.id === GAME_REVIEW_PLUGIN_ID) {
                          if (desktop?.openReview) desktop.openReview();
                          else window.location.href = 'review.html';
                        } else {
                          bridge?.openPluginPage(manifest.id);
                        }
                      }}
                    >
                      Open
                    </button>
                  )}
                  {manifest.id === SPOTIFY_PLUGIN_ID && (
                    <button
                      type="button"
                      className="pl-btn"
                      onClick={() => {
                        setActiveSection('settings');
                        window.setTimeout(
                          () => document.getElementById('spotify-settings')?.scrollIntoView({ behavior: 'smooth' }),
                          50
                        );
                      }}
                    >
                      Set up
                    </button>
                  )}
                  {!plugin.builtin && isDesktop && (
                    <>
                      <button type="button" className="pl-btn pl-btn-subtle" onClick={() => bridge?.openFolder(manifest.id)}>
                        Open folder
                      </button>
                      {manifest.entry?.background && plugin.enabled && (
                        <button
                          type="button"
                          className="pl-btn pl-btn-subtle"
                          title="Open developer tools for this plugin's background script"
                          onClick={() => void bridge?.inspectBackground?.(manifest.id)}
                        >
                          Inspect
                        </button>
                      )}
                      <button
                        type="button"
                        className="pl-btn pl-btn-subtle"
                        disabled={isBusy}
                        onClick={() => handleExportLcc(plugin)}
                        title="Save as a shareable .lcc file"
                      >
                        <IconDownload size={12} /> Export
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
            )}
          </article>
        );
      })}
    </div>
    {themePlugins.length > 0 && (
      <p className="pl-dir-note pl-box-foot">
        {themePlugins.length} theme plugin{themePlugins.length === 1 ? '' : 's'} installed ·{' '}
        <button
          type="button"
          className="pl-link-btn"
          onClick={() => {
            setActiveSection('themes');
            setThemeTab('manager');
          }}
        >
          manage in Themes
        </button>
      </p>
    )}
  </div>
);
