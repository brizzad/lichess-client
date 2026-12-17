import React from 'react';
import {
  ALLOWED_PLUGIN_CATEGORIES,
  ALLOWED_PLUGIN_PERMISSIONS,
  EASY_HIDE_TARGETS,
  EASY_SCRIPTING_DOCS_URL,
  EASY_SCRIPT_RECIPES,
  PLUGIN_DOCS_URL,
  PLUGIN_PERMISSION_META,
  PLUGIN_RULES_URL,
  PLUGIN_SDK_DOCS_URL,
  buildPluginSubmissionIssueUrl,
  createLccPackage,
  inferPermissionsFromScript,
  slugifyPluginId,
  type InstalledPlugin,
  type LccAccount,
  type PluginCategory,
  type PluginPermission,
} from '@lichessreview/review-core';
import { IconCheck, IconCopy, IconDownload, IconSliders, IconUpload } from '../components/Icons';
import { Fold } from './Fold';
import { hashFiles, loadLocalStoredPlugins, saveLocalStoredPlugins } from './localPluginStore';
import type {
  ActiveSection,
  ActiveTab,
  DesktopPluginsBridge,
  OpenLinkHandler,
  SetBanner,
  ThemeTab,
} from './pluginsTypes';
import { buildStarterFiles, type SubmissionDerived, type SubmissionFormState } from './usePluginSubmission';

export interface SubmitTabProps {
  form: SubmissionFormState;
  derived: SubmissionDerived;
  bridge: DesktopPluginsBridge | undefined;
  isDesktop: boolean;
  lccAccount: LccAccount | null;
  signingInLcc: boolean;
  busyId: string | null;
  fileInputRef: React.MutableRefObject<HTMLInputElement | null>;
  onSignInLcc: () => void;
  openExternalLink: OpenLinkHandler;
  setBanner: SetBanner;
  setBusyId: (id: string | null) => void;
  setPlugins: React.Dispatch<React.SetStateAction<InstalledPlugin[]>>;
  setActiveSection: (section: ActiveSection) => void;
  setActiveTab: (tab: ActiveTab) => void;
  setThemeTab: (tab: ThemeTab) => void;
}

/** "Create a plugin" tab: the submission form, local scaffolding and the GitHub submission link. */
export const SubmitTab: React.FC<SubmitTabProps> = ({
  form,
  derived,
  bridge,
  isDesktop,
  lccAccount,
  signingInLcc,
  busyId,
  fileInputRef,
  onSignInLcc,
  openExternalLink,
  setBanner,
  setBusyId,
  setPlugins,
  setActiveSection,
  setActiveTab,
  setThemeTab,
}) => {
  const {
    subName,
    setSubName,
    subId,
    setSubId,
    idTouched,
    setIdTouched,
    subVersion,
    setSubVersion,
    subAuthor,
    setSubAuthor,
    subCategory,
    setSubCategory,
    subDescription,
    setSubDescription,
    subRepo,
    setSubRepo,
    subHomepage,
    setSubHomepage,
    subHosts,
    setSubHosts,
    subPermissions,
    setSubPermissions,
    setSubFairPlay,
    subPluginPath,
    setSubPluginPath,
    subGitRef,
    setSubGitRef,
    useEasyScript,
    setUseEasyScript,
    easyScriptCode,
    setEasyScriptCode,
    copiedManifest,
    setCopiedManifest,
  } = form;
  const {
    submissionInput,
    localStarterValidation,
    submissionOnlyErrors,
    submissionValidation,
    generatedManifestJson,
  } = derived;

  const openDocUrl = (e: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    if (bridge) {
      e.preventDefault();
      void bridge.openExternal(url);
    }
  };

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
    if (!localStarterValidation.valid || !localStarterValidation.manifest) {
      setBanner({
        kind: 'error',
        text: localStarterValidation.errors[0] || 'Please complete required fields before creating a starter plugin.',
      });
      return;
    }

    if (!bridge) {
      // Non-desktop (Android / Browser Extension / Web): install directly into local storage
      const manifest = localStarterValidation.manifest;
      const files = buildStarterFiles(manifest, useEasyScript, easyScriptCode);
      const installedPlugin: InstalledPlugin = {
        manifest,
        enabled: true,
        builtin: false,
        installedAt: new Date().toISOString(),
        source: 'local',
      };
      const existing = loadLocalStoredPlugins().filter(
        (item) => item.plugin.manifest.id !== installedPlugin.manifest.id
      );
      const nextLocal = [...existing, { plugin: installedPlugin, files }];
      saveLocalStoredPlugins(nextLocal);
      setPlugins((prev) => [...prev.filter((p) => p.builtin), ...nextLocal.map((x) => x.plugin)]);
      setActiveTab('installed');
      setBanner({
        kind: 'success',
        text: `Created & installed "${manifest.name}" locally!`,
      });
      return;
    }

    setBusyId('__scaffold__');
    try {
      const res = await bridge.scaffoldPlugin({
        ...submissionInput,
        author: submissionInput.author || 'local-dev',
      });
      setPlugins(res.plugins);
      if (res.ok && res.plugin) {
        setBanner({
          kind: 'success',
          text: `Created & installed "${res.plugin.manifest.name}"! Click Open Folder to edit its files, then reload Lichess (Ctrl+R) to see your changes.`,
        });
        setActiveTab('installed');
      } else if (res.error) {
        setBanner({ kind: 'error', text: res.error });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadStarterLcc = async () => {
    if (!localStarterValidation.valid || !localStarterValidation.manifest) {
      setBanner({
        kind: 'error',
        text: localStarterValidation.errors[0] || 'Please complete required fields first.',
      });
      return;
    }
    const manifest = localStarterValidation.manifest;
    const files = buildStarterFiles(manifest, useEasyScript, easyScriptCode);
    const hashes = await hashFiles(files);
    const pkg = createLccPackage(manifest, files, lccAccount, hashes);
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${manifest.id}-${manifest.version}.lcc`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setBanner({
      kind: 'success',
      text: `Downloaded "${manifest.id}-${manifest.version}.lcc". You can share or import it via + Import Plugin.`,
    });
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
      <div className="pl-box-top">
        <h1 className="pl-box-title">Create a plugin</h1>
        <div className="pl-box-actions">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleLoadLocalManifest}
          />
          <button type="button" className="pl-btn" onClick={() => fileInputRef.current?.click()}>
            <IconUpload size={13} /> Load manifest.json
          </button>
        </div>
      </div>

      <div className="pl-box-body">
        <p className="pl-dir-note">
          Create it locally to test, then submit it for review.{' '}
          <a href={PLUGIN_DOCS_URL} target="_blank" rel="noreferrer" onClick={(e) => openDocUrl(e, PLUGIN_DOCS_URL)}>
            Guide
          </a>{' '}
          ·{' '}
          <a
            href={EASY_SCRIPTING_DOCS_URL}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => openDocUrl(e, EASY_SCRIPTING_DOCS_URL)}
          >
            Easy Scripting
          </a>{' '}
          ·{' '}
          <a href={PLUGIN_SDK_DOCS_URL} target="_blank" rel="noreferrer" onClick={(e) => openDocUrl(e, PLUGIN_SDK_DOCS_URL)}>
            SDK
          </a>{' '}
          ·{' '}
          <a href={PLUGIN_RULES_URL} target="_blank" rel="noreferrer" onClick={(e) => openDocUrl(e, PLUGIN_RULES_URL)}>
            Rules
          </a>
          <br />
          Only want colours, a board or pieces?{' '}
          <button
            type="button"
            className="pl-link-btn"
            onClick={() => {
              setActiveSection('themes');
              setThemeTab('studio');
            }}
          >
            Create a theme instead
          </button>
        </p>

        <div className="pl-form-grid">
          <div className="pl-field">
            <label className="pl-label">Name</label>
            <input
              className="pl-input"
              value={subName}
              onChange={(e) => {
                const next = e.target.value;
                setSubName(next);
                if (!idTouched) setSubId(slugifyPluginId(next));
              }}
              placeholder="e.g. Move Timer"
            />
          </div>

          <div className="pl-field">
            <label className="pl-label">ID</label>
            <input
              className="pl-input"
              value={subId}
              onChange={(e) => {
                setIdTouched(true);
                setSubId(e.target.value.toLowerCase());
              }}
              placeholder="e.g. move-timer"
            />
          </div>

          <div className="pl-field">
            <label className="pl-label">Version</label>
            <input
              className="pl-input"
              value={subVersion}
              onChange={(e) => setSubVersion(e.target.value)}
              placeholder="1.0.0"
            />
          </div>

          <div className="pl-field">
            <label className="pl-label">Author</label>
            {isDesktop ? (
              lccAccount ? (
                <input
                  className="pl-input"
                  value={`@${lccAccount.username}`}
                  readOnly
                  title="Tied to your signed-in Lichess account"
                  style={{ opacity: 0.85, cursor: 'not-allowed' }}
                />
              ) : (
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="pl-input"
                    value={subAuthor}
                    onChange={(e) => setSubAuthor(e.target.value)}
                    placeholder="@yourhandle"
                  />
                  <button
                    type="button"
                    className="pl-btn"
                    style={{ whiteSpace: 'nowrap' }}
                    disabled={signingInLcc}
                    onClick={onSignInLcc}
                    title="Needed to export .lcc files or submit to the directory"
                  >
                    {signingInLcc ? 'Connecting…' : 'Sign in'}
                  </button>
                </div>
              )
            ) : (
              <input
                className="pl-input"
                value={subAuthor}
                onChange={(e) => setSubAuthor(e.target.value)}
                placeholder="@yourhandle"
              />
            )}
          </div>

          <div className="pl-field">
            <label className="pl-label">Category</label>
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
            <label className="pl-label">GitHub repository</label>
            <input
              className="pl-input"
              value={subRepo}
              onChange={(e) => setSubRepo(e.target.value)}
              placeholder="https://github.com/you/your-plugin"
            />
          </div>

          <div className="pl-field full">
            <label className="pl-label">Description</label>
            <textarea
              className="pl-textarea"
              value={subDescription}
              onChange={(e) => setSubDescription(e.target.value)}
              placeholder="What does your plugin do? (10–280 characters)"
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

          {subPermissions.includes('network') && (
            <div className="pl-field full">
              <label className="pl-label">Servers your plugin talks to</label>
              <input
                className="pl-input"
                value={subHosts}
                onChange={(e) => setSubHosts(e.target.value)}
                placeholder="api.example.com, *.twitch.tv, localhost:4455"
                spellCheck={false}
              />
              <span className="pl-setting-desc">
                Host names only. Plain http:// only works for localhost and IP addresses.
              </span>
            </div>
          )}
        </div>

        <div className="th-folds" style={{ marginTop: 16 }}>
          <Fold title="Easy Script" hint="Simple LC.* commands, no build step" defaultOpen={useEasyScript}>
            <label className="pl-check">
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
              Use Easy Script for this plugin
            </label>

            {useEasyScript && (
              <div className="pl-easy">
                <div className="pl-label">Start from a recipe</div>
                <div className="pl-row-btns">
                  {EASY_SCRIPT_RECIPES.map((recipe) => (
                    <button
                      key={recipe.id}
                      type="button"
                      className="pl-btn pl-btn-subtle pl-btn-outline"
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
                        const inferred = inferPermissionsFromScript(recipe.code) as PluginPermission[];
                        const nextPerms = new Set<PluginPermission>(inferred);
                        if (!inferred.includes('review-hook')) {
                          nextPerms.add('lichess-dom');
                        }
                        if (/\b(Outpost|LC)\.(save|load)\b/.test(recipe.code)) {
                          nextPerms.add('storage');
                        }
                        setSubPermissions(Array.from(nextPerms));
                      }}
                    >
                      {recipe.title}
                    </button>
                  ))}
                </div>

                <label className="pl-label">Script</label>
                <textarea
                  className="pl-textarea pl-mono"
                  style={{ minHeight: 150 }}
                  value={easyScriptCode}
                  onChange={(e) => setEasyScriptCode(e.target.value)}
                />

                <Fold title="Command reference">
                  <div className="pl-setting-desc" style={{ lineHeight: 1.7 }}>
                    <code>LC.hide(&apos;chat&apos;)</code> (targets: {Object.keys(EASY_HIDE_TARGETS).join(', ')}) ·{' '}
                    <code>LC.setBackground(&apos;#121316&apos;)</code> ·{' '}
                    <code>LC.setBoardStyle(&#123; border &#125;)</code> · <code>LC.zenMode()</code> ·{' '}
                    <code>LC.toast(&apos;Hello!&apos;)</code> · <code>LC.showBanner(&apos;Checklist&apos;)</code> ·{' '}
                    <code>LC.addButton(&apos;Label&apos;, fn)</code> ·{' '}
                    <code>LC.addPanel(&apos;Title&apos;, lines)</code> ·{' '}
                    <code>LC.addGameButton(&apos;Label&apos;, fn)</code> ·{' '}
                    <code>LC.addPostGameButton(&apos;Label&apos;, fn)</code> ·{' '}
                    <code>LC.defineSettings(schema, opts)</code> · <code>LC.onGameStart(fn)</code> ·{' '}
                    <code>LC.onGameFinished(fn)</code> · <code>await LC.fetchGame(id)</code> ·{' '}
                    <code>LC.onMove(fn)</code> · <code>LC.onLowTime(15, fn)</code> ·{' '}
                    <code>LC.every(ms, fn)</code> / <code>LC.after(ms, fn)</code> ·{' '}
                    <code>LC.onElement(sel, fn)</code> · <code>LC.getGameInfo()</code> ·{' '}
                    <code>LC.onShortcut(&apos;Alt+C&apos;, fn)</code> · <code>LC.playTone(&apos;chime&apos;)</code> ·{' '}
                    <code>LC.save(k, v)</code> / <code>LC.load(k, def)</code> ·{' '}
                    <code>await LC.prompt(title, msg)</code> / <code>LC.confirm(...)</code> /{' '}
                    <code>LC.modal(...)</code>
                  </div>
                </Fold>
              </div>
            )}
          </Fold>

          <Fold title="Publishing options" hint="Folder, branch, homepage">
            <div className="pl-form-grid">
              <div className="pl-field">
                <label className="pl-label">Folder in repository</label>
                <input
                  className="pl-input"
                  value={subPluginPath}
                  onChange={(e) => setSubPluginPath(e.target.value)}
                  placeholder="repository root"
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Branch, tag or commit</label>
                <input
                  className="pl-input"
                  value={subGitRef}
                  onChange={(e) => setSubGitRef(e.target.value)}
                  placeholder="default branch"
                />
              </div>
              <div className="pl-field full">
                <label className="pl-label">Homepage</label>
                <input
                  className="pl-input"
                  value={subHomepage}
                  onChange={(e) => setSubHomepage(e.target.value)}
                  placeholder="https://github.com/you/your-plugin#readme"
                />
              </div>
            </div>
          </Fold>

          <Fold title="manifest.json preview">
            <div className="th-fold-tools">
              <button type="button" className="pl-btn pl-btn-subtle" onClick={handleCopyManifest}>
                {copiedManifest ? <IconCheck size={13} /> : <IconCopy size={13} />}
                {copiedManifest ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="pl-code">{generatedManifestJson}</pre>
          </Fold>
        </div>

        {localStarterValidation.errors.length > 0 ? (
          <div className="pl-banner pl-banner-error pl-banner-list">
            <strong>To create your plugin:</strong>
            <ul>
              {localStarterValidation.errors.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          </div>
        ) : submissionOnlyErrors.length > 0 ? (
          <div className="pl-banner pl-banner-info pl-banner-list">
            <strong>Ready to create and test. To submit, also add:</strong>
            <ul>
              {submissionOnlyErrors.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="pl-form-actions">
          <button
            type="button"
            className={`pl-btn ${submissionValidation.valid ? '' : 'pl-btn-primary'}`}
            disabled={busyId === '__scaffold__' || !localStarterValidation.valid}
            onClick={() => void handleScaffoldLocal()}
            title="Create and install this plugin locally so you can test it"
          >
            <IconSliders size={13} />
            {busyId === '__scaffold__' ? 'Creating…' : 'Create & test locally'}
          </button>

          {!isDesktop && (
            <button
              type="button"
              className="pl-btn"
              disabled={!localStarterValidation.valid}
              onClick={() => void handleDownloadStarterLcc()}
              title="Download as a shareable .lcc file"
            >
              <IconDownload size={13} /> Download .lcc
            </button>
          )}

          <button
            type="button"
            className={`pl-btn ${submissionValidation.valid ? 'pl-btn-primary' : ''}`}
            disabled={!submissionValidation.valid}
            onClick={handleSubmitToGitHub}
          >
            Submit for review
          </button>
        </div>
        <p className="pl-dir-note" style={{ marginTop: 10 }}>
          Submissions are checked automatically within about an hour. Plugins must never give an unfair
          advantage.{' '}
          <a href={PLUGIN_RULES_URL} target="_blank" rel="noreferrer" onClick={(e) => openExternalLink(e, PLUGIN_RULES_URL)}>
            Rules
          </a>
        </p>
      </div>
    </div>
  );
};
