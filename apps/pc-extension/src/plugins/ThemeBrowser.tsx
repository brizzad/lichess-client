import React, { useMemo, useRef, useState } from 'react';
import {
  ALL_PIECE_KEYS,
  AMETHYST_MIST_THEME,
  LICHESS_DEFAULT_THEME,
  PIECE_KEY_META,
  THEME_DOCS_URL,
  packThemeToZip,
  sanitizeThemeCss,
  slugifyPluginId,
  unpackThemeFromZip,
  validateLichessTheme,
  type LichessTheme,
  type PieceKey,
  type PieceScope,
  type ThemePalette,
} from '@lichessreview/review-core';
import { IconCheck } from '../components/Icons';
import {
  getCatalogThemes,
  getInstalledThemes,
  loadThemeState,
  resolveActiveThemeStack,
  saveAndSyncThemeState,
  type PieceScopeSetting,
  type StoredThemeState,
} from '../theme/themeRuntime';

export type ThemeViewMode = 'manager' | 'browser' | 'studio';

interface ThemeBrowserProps {
  mode: ThemeViewMode;
  onSwitchMode: (mode: ThemeViewMode) => void;
  onBanner: (banner: { kind: 'info' | 'success' | 'error'; text: string }) => void;
}

const PALETTE_FIELDS: Array<{ key: keyof ThemePalette; label: string }> = [
  { key: 'bgPage', label: 'Page Background' },
  { key: 'bodyGradient', label: 'Top Header Gradient' },
  { key: 'bgSurface', label: 'Box / Card Surface' },
  { key: 'bgSurfaceAlt', label: 'Secondary Surface' },
  { key: 'bgInput', label: 'Input Background' },
  { key: 'border', label: 'Border' },
  { key: 'borderSubtle', label: 'Subtle Divider' },
  { key: 'text', label: 'Body Text' },
  { key: 'textBright', label: 'Heading / Bright Text' },
  { key: 'textMuted', label: 'Muted Text' },
  { key: 'primary', label: 'Primary Accent (Buttons/Links)' },
  { key: 'secondary', label: 'Positive / Toggle Green' },
  { key: 'accent', label: 'Active Tab / Rail Accent' },
  { key: 'danger', label: 'Danger / Alert' },
  { key: 'warn', label: 'Highlight / Gold' },
];

function cloneThemeForEditing(src: LichessTheme): LichessTheme {
  const isBuiltin = Boolean(src.builtin);
  return {
    ...src,
    format: 'lctheme',
    id: isBuiltin ? `${src.id}-custom` : src.id,
    name: isBuiltin ? `${src.name} (Custom)` : src.name,
    author: isBuiltin ? '' : src.author,
    builtin: false,
    palette: { ...(src.palette ?? {}) },
    board: src.board ? { ...src.board } : undefined,
    pieces: src.pieces
      ? { scope: src.pieces.scope, images: { ...src.pieces.images } }
      : { scope: 'both', images: {} },
  };
}

function createBlankThemeDraft(): LichessTheme {
  return {
    format: 'lctheme',
    id: 'my-theme-pack',
    name: 'My Theme Pack',
    author: '',
    version: '1.0.0',
    description: 'Custom Lichess Client theme pack.',
    mode: undefined,
    builtin: false,
    palette: {},
    borderRadiusPx: undefined,
    board: undefined,
    pieces: { scope: 'both', images: {} },
    customCss: '',
  };
}

function downloadThemeZip(theme: LichessTheme): void {
  const zipBytes = packThemeToZip(theme);
  const blob = new Blob([new Uint8Array(zipBytes)], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${theme.id || 'lichess-theme-pack'}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function describePackLayers(theme: LichessTheme): string[] {
  const layers: string[] = [];
  const palKeys = Object.keys(theme.palette ?? {}).length;
  if (palKeys > 0) layers.push(palKeys >= 12 ? 'Full Palette' : `${palKeys} Colors`);
  if (theme.board && Object.keys(theme.board).length > 0) layers.push('Board');
  const pieceCount = Object.keys(theme.pieces?.images ?? {}).length;
  if (pieceCount > 0) layers.push(`${pieceCount} Piece${pieceCount === 1 ? '' : 's'}`);
  if (theme.backgroundImageUrl) layers.push('Background');
  if (theme.customCss && theme.customCss.trim()) layers.push('Custom CSS');
  return layers;
}

export const ThemeBrowser: React.FC<ThemeBrowserProps> = ({ mode, onSwitchMode, onBanner }) => {
  const [state, setState] = useState<StoredThemeState>(() => loadThemeState());
  const [filter, setFilter] = useState<'all' | 'light' | 'dark' | 'pieces'>('all');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<LichessTheme>(() => cloneThemeForEditing(AMETHYST_MIST_THEME));
  const [idTouched, setIdTouched] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const openInStudio = (theme: LichessTheme, lockId: boolean) => {
    setDraft(cloneThemeForEditing(theme));
    setIdTouched(lockId);
    onSwitchMode('studio');
  };

  const openThemeDocs = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const bridge = typeof window !== 'undefined' ? window.lichessClientPlugins : undefined;
    if (bridge?.openExternal) {
      e.preventDefault();
      void bridge.openExternal(THEME_DOCS_URL);
    }
  };

  const activeStack = useMemo(() => resolveActiveThemeStack(state), [state]);
  const installedThemes = useMemo(() => getInstalledThemes(state), [state]);
  const catalogThemes = useMemo(() => getCatalogThemes(), []);
  const activeIdSet = useMemo(() => new Set(state.activeThemeIds), [state.activeThemeIds]);
  const installedIdSet = useMemo(() => new Set(installedThemes.map((t) => t.id)), [installedThemes]);

  const availableInactivePacks = useMemo(
    () => installedThemes.filter((t) => !activeIdSet.has(t.id)),
    [installedThemes, activeIdSet]
  );

  const commitState = (next: StoredThemeState, notice?: string) => {
    setState(next);
    const compiled = saveAndSyncThemeState(next);
    if (compiled.warnings.length > 0) {
      onBanner({
        kind: 'info',
        text: `${notice ? `${notice} ` : ''}Theme safety note: ${compiled.warnings[0]}`,
      });
    } else if (notice) {
      onBanner({ kind: 'success', text: notice });
    }
  };

  // Stack operations (Minecraft Resource Pack hierarchy: index 0 = top / highest priority)
  const activatePack = (theme: LichessTheme) => {
    const nextInstalledCatalog =
      theme.builtin && !state.installedCatalogIds.includes(theme.id)
        ? [...state.installedCatalogIds, theme.id]
        : state.installedCatalogIds;
    const nextActive = [theme.id, ...state.activeThemeIds.filter((id) => id !== theme.id)];
    commitState(
      {
        ...state,
        installedCatalogIds: nextInstalledCatalog,
        activeThemeIds: nextActive,
      },
      `Activated "${theme.name}" at the top of your Theme Stack (highest priority).`
    );
  };

  const installCatalogPack = (theme: LichessTheme, alsoActivate: boolean) => {
    const nextInstalled = state.installedCatalogIds.includes(theme.id)
      ? state.installedCatalogIds
      : [...state.installedCatalogIds, theme.id];
    const nextActive = alsoActivate
      ? [theme.id, ...state.activeThemeIds.filter((id) => id !== theme.id)]
      : state.activeThemeIds;
    commitState(
      {
        ...state,
        installedCatalogIds: nextInstalled,
        activeThemeIds: nextActive,
      },
      alsoActivate
        ? `Installed & activated "${theme.name}" at the top of your Theme Stack.`
        : `Added "${theme.name}" to your Theme Manager.`
    );
  };

  const deactivatePack = (themeId: string, themeName: string) => {
    commitState(
      {
        ...state,
        activeThemeIds: state.activeThemeIds.filter((id) => id !== themeId),
      },
      `Removed "${themeName}" from active stack.`
    );
  };

  const movePackInStack = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= state.activeThemeIds.length) return;
    const next = [...state.activeThemeIds];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    commitState({ ...state, activeThemeIds: next });
  };

  const clearStackToDefault = () => {
    commitState(
      { ...state, activeThemeIds: [], pieceScopeOverride: 'theme' },
      'Cleared active theme stack — restored official Lichess Default.'
    );
  };

  const updatePieceScopeOverride = (nextScope: PieceScopeSetting) => {
    commitState(
      { ...state, pieceScopeOverride: nextScope },
      nextScope === 'theme'
        ? 'Piece scope set to pack default.'
        : nextScope === 'none'
        ? 'Custom piece images disabled.'
        : `Custom pieces now apply to: ${
            nextScope === 'self'
              ? 'your pieces only'
              : nextScope === 'opponent'
              ? "opponent's pieces only"
              : 'both sides'
          }.`
    );
  };

  const handleImportPackFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const lower = file.name.toLowerCase();
      let res;
      if (lower.endsWith('.zip') || file.type === 'application/zip') {
        const buf = await file.arrayBuffer();
        res = await unpackThemeFromZip(new Uint8Array(buf), file.name);
      } else {
        const text = await file.text();
        res = validateLichessTheme(JSON.parse(text), { allowPartialPalette: true });
      }
      if (!res.valid || !res.theme) {
        onBanner({
          kind: 'error',
          text: `Invalid theme pack: ${res.errors[0] || 'validation failed.'}`,
        });
        return;
      }
      const imported: LichessTheme = { ...res.theme, builtin: false };
      const existing = state.customThemes.filter((t) => t.id !== imported.id);
      const nextActive = [imported.id, ...state.activeThemeIds.filter((id) => id !== imported.id)];
      const kindLabel = lower.endsWith('.zip') || file.type === 'application/zip' ? '.zip pack' : 'theme file';
      commitState(
        {
          ...state,
          activeThemeIds: nextActive,
          customThemes: [...existing, imported],
        },
        `Imported "${imported.name}" (${kindLabel}) and placed it at the top of your Theme Stack.`
      );
      onSwitchMode('manager');
    } catch {
      onBanner({ kind: 'error', text: `Could not read "${file.name}". Expected a .zip theme pack or .lctheme JSON.` });
    }
  };

  const handleRemoveInstalledPack = (theme: LichessTheme) => {
    if (!window.confirm(`Remove "${theme.name}" from your Theme Manager?`)) return;
    const nextActive = state.activeThemeIds.filter((id) => id !== theme.id);
    const nextCustom = theme.builtin
      ? state.customThemes
      : state.customThemes.filter((t) => t.id !== theme.id);
    const nextCatalog = theme.builtin
      ? state.installedCatalogIds.filter((id) => id !== theme.id)
      : state.installedCatalogIds;
    commitState(
      {
        ...state,
        activeThemeIds: nextActive,
        customThemes: nextCustom,
        installedCatalogIds: nextCatalog,
      },
      `Removed "${theme.name}" from Theme Manager.`
    );
  };

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalogThemes.filter((t) => {
      if (filter === 'light' && t.mode !== 'light') return false;
      if (filter === 'dark' && t.mode !== 'dark') return false;
      if (filter === 'pieces' && Object.keys(t.pieces?.images ?? {}).length === 0) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.author.toLowerCase().includes(q) ||
        (t.tags ?? []).some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [catalogThemes, filter, search]);

  const draftCssDiagnostics = useMemo(() => sanitizeThemeCss(draft.customCss ?? ''), [draft.customCss]);

  const handlePieceFileUpload = (pieceKey: PieceKey, ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (file.size > 260_000) {
      onBanner({ kind: 'error', text: 'Piece image must be under 260 KB (SVG/PNG/WebP recommended).' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setDraft((prev) => ({
        ...prev,
        pieces: {
          scope: prev.pieces?.scope ?? 'both',
          images: { ...(prev.pieces?.images ?? {}), [pieceKey]: dataUrl },
        },
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleExportDraftZip = () => {
    const check = validateLichessTheme({ ...draft, builtin: false }, { allowPartialPalette: true });
    if (!check.valid || !check.theme) {
      onBanner({ kind: 'error', text: check.errors[0] || 'Please fix theme fields before exporting.' });
      return;
    }
    downloadThemeZip(check.theme);
    onBanner({
      kind: 'success',
      text: `Exported "${check.theme.id}.zip". Share it or unzip it to tweak individual files!`,
    });
  };

  const handleSaveDraftTheme = () => {
    const check = validateLichessTheme({ ...draft, builtin: false }, { allowPartialPalette: true });
    if (!check.valid || !check.theme) {
      onBanner({ kind: 'error', text: check.errors[0] || 'Please fix theme fields before saving.' });
      return;
    }
    const savedTheme: LichessTheme = { ...check.theme, builtin: false };
    const existing = state.customThemes.filter((t) => t.id !== savedTheme.id);
    const nextActive = [savedTheme.id, ...state.activeThemeIds.filter((id) => id !== savedTheme.id)];
    commitState(
      {
        ...state,
        activeThemeIds: nextActive,
        customThemes: [...existing, savedTheme],
      },
      `Saved "${savedTheme.name}" and added it to the top of your Theme Stack.`
    );
    onSwitchMode('manager');
  };

  const renderPreviewStrip = (theme: LichessTheme) => {
    const pal = { ...(LICHESS_DEFAULT_THEME.palette as ThemePalette), ...(theme.palette ?? {}) };
    const lightSq = theme.board?.lightSquare ?? '#f0d9b5';
    const darkSq = theme.board?.darkSquare ?? '#b58863';
    const sampleWK = theme.pieces?.images?.wK;
    const sampleBQ = theme.pieces?.images?.bQ;

    return (
      <div
        className="th-preview"
        style={{
          background: `linear-gradient(135deg, ${pal.bodyGradient}, ${pal.bgPage})`,
          borderBottom: `1px solid ${pal.borderSubtle}`,
        }}
      >
        <div
          className="th-preview-mock"
          style={{
            background: pal.bgSurface,
            borderColor: pal.border,
            color: pal.textBright,
          }}
        >
          <div className="th-preview-accent-bar" style={{ background: pal.accent }} />
          <div style={{ padding: '8px 10px', flex: 1 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: pal.textBright }}>
              lichess<span style={{ color: pal.textMuted }}>.client</span>
            </div>
            <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
              <span className="th-swatch" style={{ background: pal.primary }} />
              <span className="th-swatch" style={{ background: pal.secondary }} />
              <span className="th-swatch" style={{ background: pal.accent }} />
              <span className="th-swatch" style={{ background: pal.text }} />
            </div>
          </div>
        </div>

        <div className="th-preview-board" style={{ borderColor: pal.border }}>
          <div className="th-sq" style={{ background: lightSq }}>
            {sampleBQ && <img src={sampleBQ} alt="Black Queen" />}
          </div>
          <div className="th-sq" style={{ background: darkSq }} />
          <div className="th-sq" style={{ background: darkSq }} />
          <div className="th-sq" style={{ background: lightSq }}>
            {sampleWK && <img src={sampleWK} alt="White King" />}
          </div>
        </div>
      </div>
    );
  };

  // ===== 1. THEME MANAGER (Minecraft Resource Pack Stack Hierarchy) =====
  if (mode === 'manager') {
    return (
      <div>
        <div className="pl-box-top">
          <div>
            <h1 className="pl-box-title">Theme Manager</h1>
            <p className="pl-box-subtitle">
              Stack multiple <code>.zip</code> Theme Packs just like Minecraft Resource Packs. Higher packs
              take priority; lower packs fill in anything higher packs leave untouched.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              ref={importInputRef}
              type="file"
              accept=".zip,.lctheme,.json,application/zip,application/json"
              style={{ display: 'none' }}
              onChange={(ev) => void handleImportPackFile(ev)}
            />
            <button
              type="button"
              className="pl-btn pl-btn-primary"
              onClick={() => importInputRef.current?.click()}
            >
              + Import .zip Pack
            </button>
            <button
              type="button"
              className="pl-btn"
              onClick={() => {
                setDraft(createBlankThemeDraft());
                setIdTouched(false);
                onSwitchMode('studio');
              }}
            >
              + Create Pack
            </button>
            <button type="button" className="pl-btn" onClick={() => onSwitchMode('browser')}>
              Browse Themes
            </button>
            {activeStack.length > 0 && (
              <button type="button" className="pl-btn" onClick={clearStackToDefault}>
                Reset to Default
              </button>
            )}
          </div>
        </div>

        <div className="th-toolbar">
          <div style={{ fontSize: 12.5, color: 'var(--c-font-dim)' }}>
            Tip: Export any pack as a <code>.zip</code>, delete any file inside <code>assets/</code> you
            dislike (e.g. a single piece SVG or <code>palette.json</code>), and re-import it.{' '}
            <a href={THEME_DOCS_URL} target="_blank" rel="noreferrer" onClick={openThemeDocs}>
              Theme Packs Guide
            </a>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-font-dim)' }}>
            <span>Custom Pieces:</span>
            <select
              className="pl-select"
              style={{ width: 'auto', padding: '5px 8px', fontSize: 12 }}
              value={state.pieceScopeOverride}
              onChange={(e) => updatePieceScopeOverride(e.target.value as PieceScopeSetting)}
            >
              <option value="theme">Pack Default</option>
              <option value="both">Both You &amp; Opponent</option>
              <option value="self">Only Your Pieces</option>
              <option value="opponent">Only Opponent&apos;s Pieces</option>
              <option value="none">Off (Standard Pieces)</option>
            </select>
          </label>
        </div>

        <div className="pl-box-body">
          <div className="th-manager-split">
            {/* LEFT/TOP: ACTIVE THEME STACK (Highest Priority First) */}
            <section className="th-stack-col">
              <div className="th-stack-col-head">
                <div>
                  <h2 className="th-section-heading" style={{ margin: 0 }}>
                    Active Theme Stack ({activeStack.length})
                  </h2>
                  <div style={{ fontSize: 11.5, color: 'var(--c-font-dim)', marginTop: 2 }}>
                    Top pack has highest priority · Lichess Default sits at the bottom
                  </div>
                </div>
              </div>

              <div className="th-stack-list">
                {activeStack.map((pack, idx) => {
                  const layers = describePackLayers(pack);
                  return (
                    <div key={pack.id} className="th-stack-item active">
                      <div className="th-stack-order">
                        <span className="th-priority-num">#{idx + 1}</span>
                        <div className="th-order-btns">
                          <button
                            type="button"
                            className="th-order-btn"
                            disabled={idx === 0}
                            title="Move up (higher priority)"
                            onClick={() => movePackInStack(idx, -1)}
                          >
                            ▲
                          </button>
                          <button
                            type="button"
                            className="th-order-btn"
                            disabled={idx === activeStack.length - 1}
                            title="Move down (lower priority)"
                            onClick={() => movePackInStack(idx, 1)}
                          >
                            ▼
                          </button>
                        </div>
                      </div>

                      <div className="th-stack-info">
                        <div className="th-stack-title">
                          <strong>{pack.name}</strong>
                          {idx === 0 && <span className="pl-badge pl-badge-builtin">Top Priority</span>}
                        </div>
                        <div className="pl-chips" style={{ marginTop: 4 }}>
                          {layers.map((l) => (
                            <span key={l} className="pl-badge">
                              {l}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="th-stack-actions">
                        <button
                          type="button"
                          className="pl-btn"
                          style={{ padding: '4px 8px', fontSize: 11 }}
                          title="Open in Theme Studio to customize"
                          onClick={() => openInStudio(pack, !pack.builtin)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="pl-btn"
                          style={{ padding: '4px 8px', fontSize: 11 }}
                          title="Download editable Minecraft-style .zip pack"
                          onClick={() => downloadThemeZip(pack)}
                        >
                          .zip
                        </button>
                        <button
                          type="button"
                          className="pl-btn pl-btn-danger"
                          style={{ padding: '4px 8px', fontSize: 11 }}
                          title="Deactivate pack"
                          onClick={() => deactivatePack(pack.id, pack.name)}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* Base Lichess Default Layer (always at bottom, just like Minecraft's Default pack) */}
                <div className="th-stack-item base">
                  <div className="th-stack-order">
                    <span className="th-priority-num">BASE</span>
                  </div>
                  <div className="th-stack-info">
                    <div className="th-stack-title">
                      <strong>Lichess Default</strong>
                      <span className="pl-badge">Built-in Base</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--c-font-dim)', marginTop: 2 }}>
                      Provides standard Lichess dark UI, board, and pieces for anything not overridden above.
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* RIGHT/BOTTOM: AVAILABLE INSTALLED PACKS */}
            <section className="th-stack-col">
              <div className="th-stack-col-head">
                <div>
                  <h2 className="th-section-heading" style={{ margin: 0 }}>
                    Available Packs ({availableInactivePacks.length})
                  </h2>
                  <div style={{ fontSize: 11.5, color: 'var(--c-font-dim)', marginTop: 2 }}>
                    Installed packs ready to activate, edit, or export as .zip
                  </div>
                </div>
              </div>

              {availableInactivePacks.length === 0 ? (
                <div className="pl-coming-soon" style={{ padding: '26px 16px' }}>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--c-font-dim)' }}>
                    {installedThemes.length === 0
                      ? 'No theme packs installed yet. Visit the Theme Browser to grab Amethyst Mist or import a .zip pack.'
                      : 'All your installed packs are currently active in the stack!'}
                  </p>
                  <button
                    type="button"
                    className="pl-btn pl-btn-primary"
                    onClick={() => onSwitchMode('browser')}
                  >
                    Open Theme Browser
                  </button>
                </div>
              ) : (
                <div className="th-stack-list">
                  {availableInactivePacks.map((pack) => {
                    const layers = describePackLayers(pack);
                    return (
                      <div key={pack.id} className="th-stack-item">
                        <div className="th-stack-info">
                          <div className="th-stack-title">
                            <strong>{pack.name}</strong>
                            <span className="pl-badge">{pack.mode === 'light' ? 'Light' : 'Dark'}</span>
                          </div>
                          <div className="pl-chips" style={{ marginTop: 4 }}>
                            {layers.map((l) => (
                              <span key={l} className="pl-badge">
                                {l}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="th-stack-actions">
                          <button
                            type="button"
                            className="pl-btn pl-btn-primary"
                            style={{ padding: '4px 9px', fontSize: 11 }}
                            onClick={() => activatePack(pack)}
                          >
                            + Activate
                          </button>
                          <button
                            type="button"
                            className="pl-btn"
                            style={{ padding: '4px 8px', fontSize: 11 }}
                            onClick={() => openInStudio(pack, !pack.builtin)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="pl-btn"
                            style={{ padding: '4px 8px', fontSize: 11 }}
                            title="Export as editable .zip pack"
                            onClick={() => downloadThemeZip(pack)}
                          >
                            .zip
                          </button>
                          <button
                            type="button"
                            className="pl-btn pl-btn-danger"
                            style={{ padding: '4px 8px', fontSize: 11 }}
                            onClick={() => handleRemoveInstalledPack(pack)}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    );
  }

  // ===== 2. THEME STUDIO (Create / Edit & Export .zip Pack) =====
  if (mode === 'studio') {
    const pieceScope: PieceScope = draft.pieces?.scope ?? 'both';
    const draftLayers = describePackLayers(draft);
    return (
      <div>
        <div className="pl-box-top">
          <div>
            <h1 className="pl-box-title">Theme Studio</h1>
            <p className="pl-box-subtitle">
              Create or customize a Theme Pack — no coding required. Leave any section blank to inherit from lower packs in your Theme Manager stack.{' '}
              <a href={THEME_DOCS_URL} target="_blank" rel="noreferrer" onClick={openThemeDocs}>
                Theme Packs Guide
              </a>
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="pl-btn" onClick={() => onSwitchMode('manager')}>
              ← Theme Manager
            </button>
            <button type="button" className="pl-btn" onClick={handleExportDraftZip}>
              Export .zip Pack
            </button>
            <button type="button" className="pl-btn pl-btn-primary" onClick={handleSaveDraftTheme}>
              Save &amp; Add to Stack
            </button>
          </div>
        </div>

        <div className="pl-box-body" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Live Preview & Starter Presets */}
          <section
            style={{
              border: '1px solid var(--c-border-page)',
              borderRadius: 4,
              overflow: 'hidden',
              background: 'var(--c-bg-mid)',
            }}
          >
            {renderPreviewStrip(draft)}
            <div
              style={{
                padding: '10px 14px',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-font-clearer)' }}>
                  Live Preview:
                </span>
                {draftLayers.length > 0 ? (
                  draftLayers.map((l) => (
                    <span key={l} className="pl-badge">
                      {l}
                    </span>
                  ))
                ) : (
                  <span style={{ fontSize: 12, color: 'var(--c-font-dim)' }}>
                    Empty pack (inherits everything from lower packs)
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11.5, color: 'var(--c-font-dim)' }}>Start from:</span>
                <button
                  type="button"
                  className="pl-btn"
                  style={{ padding: '4px 8px', fontSize: 11, textTransform: 'none' }}
                  onClick={() => {
                    setDraft(createBlankThemeDraft());
                    setIdTouched(false);
                  }}
                >
                  Blank / Partial
                </button>
                <button
                  type="button"
                  className="pl-btn"
                  style={{ padding: '4px 8px', fontSize: 11, textTransform: 'none' }}
                  onClick={() => {
                    setDraft(cloneThemeForEditing(LICHESS_DEFAULT_THEME));
                    setIdTouched(false);
                  }}
                >
                  Dark Base
                </button>
                <button
                  type="button"
                  className="pl-btn"
                  style={{ padding: '4px 8px', fontSize: 11, textTransform: 'none' }}
                  onClick={() => {
                    setDraft(cloneThemeForEditing(AMETHYST_MIST_THEME));
                    setIdTouched(false);
                  }}
                >
                  Light Base
                </button>
                <button
                  type="button"
                  className="pl-btn"
                  style={{ padding: '4px 8px', fontSize: 11, textTransform: 'none' }}
                  onClick={() => {
                    setDraft({
                      ...createBlankThemeDraft(),
                      id: 'my-piece-pack',
                      name: 'My Piece Pack',
                      description: 'Custom chess piece set (inherits site & board colors from lower packs).',
                      pieces: { scope: 'both', images: { ...(AMETHYST_MIST_THEME.pieces?.images ?? {}) } },
                    });
                    setIdTouched(false);
                  }}
                >
                  Pieces Only
                </button>
              </div>
            </div>
          </section>

          <section>
            <h2 className="th-section-heading">Pack Metadata (pack.json)</h2>
            <div className="pl-form-grid">
              <div className="pl-field">
                <label className="pl-label">Pack Name *</label>
                <input
                  className="pl-input"
                  value={draft.name}
                  onChange={(e) => {
                    const name = e.target.value;
                    setDraft((prev) => ({
                      ...prev,
                      name,
                      id: idTouched ? prev.id : slugifyPluginId(name),
                    }));
                  }}
                  placeholder="e.g. Lavender Twilight"
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Pack ID (slug) *</label>
                <input
                  className="pl-input"
                  value={draft.id}
                  onChange={(e) => {
                    setIdTouched(true);
                    setDraft((prev) => ({ ...prev, id: e.target.value.toLowerCase() }));
                  }}
                  placeholder="e.g. lavender-twilight"
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Author</label>
                <input
                  className="pl-input"
                  value={draft.author}
                  onChange={(e) => setDraft((prev) => ({ ...prev, author: e.target.value }))}
                  placeholder="e.g. @yourhandle"
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Version</label>
                <input
                  className="pl-input"
                  value={draft.version}
                  onChange={(e) => setDraft((prev) => ({ ...prev, version: e.target.value }))}
                  placeholder="1.0.0"
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Color Mode</label>
                <select
                  className="pl-select"
                  value={draft.mode ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      mode:
                        e.target.value === 'light'
                          ? 'light'
                          : e.target.value === 'dark'
                          ? 'dark'
                          : undefined,
                    }))
                  }
                >
                  <option value="">Inherit from lower pack</option>
                  <option value="light">Light Theme</option>
                  <option value="dark">Dark Theme</option>
                </select>
              </div>
              <div className="pl-field">
                <label className="pl-label">Corner Radius ({draft.borderRadiusPx ?? 3}px)</label>
                <input
                  type="range"
                  min={0}
                  max={12}
                  value={draft.borderRadiusPx ?? 3}
                  onChange={(e) => setDraft((prev) => ({ ...prev, borderRadiusPx: Number(e.target.value) }))}
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Font Family (optional)</label>
                <input
                  className="pl-input"
                  value={draft.fontFamily ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, fontFamily: e.target.value || undefined }))
                  }
                  placeholder="e.g. Inter, Georgia, 'JetBrains Mono'"
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Page Background Image URL (optional)</label>
                <input
                  className="pl-input"
                  value={draft.backgroundImageUrl ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      backgroundImageUrl: e.target.value || undefined,
                    }))
                  }
                  placeholder="https://... or leave empty"
                />
              </div>
              <div className="pl-field full">
                <label className="pl-label">Description</label>
                <input
                  className="pl-input"
                  value={draft.description}
                  onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="Describe what this pack modifies..."
                />
              </div>
            </div>
          </section>

          <section>
            <div className="pl-toolbar" style={{ marginBottom: 10 }}>
              <h2 className="th-section-heading" style={{ margin: 0 }}>
                Site &amp; Client GUI Palette (assets/palette.json)
              </h2>
              <button
                type="button"
                className="pl-btn"
                style={{ padding: '4px 9px', fontSize: 11.5 }}
                onClick={() => setDraft((prev) => ({ ...prev, palette: {} }))}
              >
                Clear Palette (Inherit Lower Pack)
              </button>
            </div>
            <div className="th-color-grid">
              {PALETTE_FIELDS.map(({ key, label }) => {
                const val = draft.palette?.[key] ?? '';
                const hexVal = /^#[0-9a-fA-F]{6}$/.test(val) ? val : '#6f3ce8';
                return (
                  <label key={key} className="th-color-item">
                    <input
                      type="color"
                      value={hexVal}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          palette: { ...(prev.palette ?? {}), [key]: e.target.value },
                        }))
                      }
                    />
                    <div className="th-color-meta">
                      <span>{label}</span>
                      <code>{val || 'inherit'}</code>
                    </div>
                  </label>
                );
              })}
            </div>
          </section>

          <section>
            <div className="pl-toolbar" style={{ marginBottom: 10 }}>
              <h2 className="th-section-heading" style={{ margin: 0 }}>
                Chessboard (assets/board.json)
              </h2>
              <button
                type="button"
                className="pl-btn"
                style={{ padding: '4px 9px', fontSize: 11.5 }}
                onClick={() => setDraft((prev) => ({ ...prev, board: undefined }))}
              >
                Clear Board (Inherit Lower Pack)
              </button>
            </div>
            <div className="pl-form-grid">
              <div className="pl-field">
                <label className="pl-label">Light Squares</label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(draft.board?.lightSquare ?? '') ? draft.board!.lightSquare : '#f2eaff'}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        board: { ...(prev.board ?? {}), lightSquare: e.target.value },
                      }))
                    }
                  />
                  <input
                    className="pl-input"
                    value={draft.board?.lightSquare ?? ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        board: { ...(prev.board ?? {}), lightSquare: e.target.value },
                      }))
                    }
                    placeholder="inherit"
                  />
                </div>
              </div>
              <div className="pl-field">
                <label className="pl-label">Dark Squares</label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(draft.board?.darkSquare ?? '') ? draft.board!.darkSquare : '#8e6ec8'}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        board: { ...(prev.board ?? {}), darkSquare: e.target.value },
                      }))
                    }
                  />
                  <input
                    className="pl-input"
                    value={draft.board?.darkSquare ?? ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        board: { ...(prev.board ?? {}), darkSquare: e.target.value },
                      }))
                    }
                    placeholder="inherit"
                  />
                </div>
              </div>
              <div className="pl-field">
                <label className="pl-label">Last Move Highlight</label>
                <input
                  className="pl-input"
                  value={draft.board?.lastMove ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      board: { ...(prev.board ?? {}), lastMove: e.target.value },
                    }))
                  }
                  placeholder="rgba(155, 63, 224, 0.34)"
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Custom Board Image URL</label>
                <input
                  className="pl-input"
                  value={draft.board?.boardImageUrl ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      board: { ...(prev.board ?? {}), boardImageUrl: e.target.value },
                    }))
                  }
                  placeholder="https://... or leave empty"
                />
              </div>
            </div>
          </section>

          <section>
            <div className="pl-toolbar" style={{ marginBottom: 10 }}>
              <div>
                <h2 className="th-section-heading" style={{ marginBottom: 2 }}>
                  Custom Piece Images (assets/pieces/*)
                </h2>
                <div style={{ fontSize: 12.5, color: 'var(--c-font-dim)' }}>
                  Only pieces you set here override lower packs. Leave any piece blank to inherit.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <select
                  className="pl-select"
                  style={{ width: 'auto' }}
                  value={pieceScope}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      pieces: {
                        scope: e.target.value as PieceScope,
                        images: { ...(prev.pieces?.images ?? {}) },
                      },
                    }))
                  }
                >
                  <option value="both">Apply to: Both You &amp; Opponent</option>
                  <option value="self">Apply to: Only Your Pieces</option>
                  <option value="opponent">Apply to: Only Opponent&apos;s Pieces</option>
                  <option value="none">Disable Custom Pieces</option>
                </select>
                <button
                  type="button"
                  className="pl-btn"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      pieces: {
                        scope: prev.pieces?.scope ?? 'both',
                        images: { ...(AMETHYST_MIST_THEME.pieces?.images ?? {}) },
                      },
                    }))
                  }
                >
                  Load Amethyst SVG Pieces
                </button>
                <button
                  type="button"
                  className="pl-btn"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      pieces: { scope: prev.pieces?.scope ?? 'both', images: {} },
                    }))
                  }
                >
                  Clear All
                </button>
              </div>
            </div>

            <div className="th-piece-grid">
              {ALL_PIECE_KEYS.map((pk) => {
                const img = draft.pieces?.images?.[pk] ?? '';
                const meta = PIECE_KEY_META[pk];
                return (
                  <div key={pk} className="th-piece-card">
                    <div className="th-piece-preview">
                      {img ? <img src={img} alt={meta.label} /> : <span>{pk}</span>}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--c-font-clearer)' }}>
                        {meta.label}
                      </div>
                      <input
                        className="pl-input"
                        style={{
                          padding: '4px 7px',
                          fontSize: 11.5,
                          marginTop: 4,
                          ...(img.startsWith('data:') ? { opacity: 0.8, cursor: 'default' } : {}),
                        }}
                        value={img.startsWith('data:') ? '(embedded image — click Upload or Clear)' : img}
                        readOnly={img.startsWith('data:')}
                        title={
                          img.startsWith('data:')
                            ? 'Uploaded image is embedded in this pack. Click Upload to replace or Clear to remove.'
                            : 'Paste an https:// image URL or click Upload'
                        }
                        onChange={(e) => {
                          if (img.startsWith('data:')) return;
                          setDraft((prev) => ({
                            ...prev,
                            pieces: {
                              scope: prev.pieces?.scope ?? 'both',
                              images: { ...(prev.pieces?.images ?? {}), [pk]: e.target.value },
                            },
                          }));
                        }}
                        placeholder="https://... or upload"
                      />
                      <div style={{ display: 'flex', gap: 6, marginTop: 5 }}>
                        <label className="pl-btn" style={{ padding: '3px 8px', fontSize: 11 }}>
                          Upload
                          <input
                            type="file"
                            accept="image/png,image/svg+xml,image/webp,image/jpeg,image/gif"
                            style={{ display: 'none' }}
                            onChange={(ev) => handlePieceFileUpload(pk, ev)}
                          />
                        </label>
                        {img && (
                          <button
                            type="button"
                            className="pl-btn pl-btn-subtle"
                            style={{ padding: '3px 7px', fontSize: 11 }}
                            onClick={() =>
                              setDraft((prev) => {
                                const nextImgs = { ...(prev.pieces?.images ?? {}) };
                                delete nextImgs[pk];
                                return {
                                  ...prev,
                                  pieces: { scope: prev.pieces?.scope ?? 'both', images: nextImgs },
                                };
                              })
                            }
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section>
            <h2 className="th-section-heading">Advanced Custom CSS (assets/custom.css)</h2>
            <p style={{ margin: '0 0 8px 0', fontSize: 12.5, color: 'var(--c-font-dim)' }}>
              A built-in sanitizer and feature-protection guardrail automatically prevent packs from breaking or hiding custom Lichess Client controls.
            </p>
            <textarea
              className="pl-textarea"
              style={{
                minHeight: 120,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                fontSize: 12,
              }}
              value={draft.customCss ?? ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, customCss: e.target.value }))}
              placeholder="/* Optional CSS rules layered onto lichess.org & Lichess Client */"
            />
            {draftCssDiagnostics.warnings.length > 0 && (
              <div className="pl-banner pl-banner-info" style={{ marginTop: 8, marginBottom: 0 }}>
                <div>
                  <strong>Safety Guardrail Active:</strong> {draftCssDiagnostics.warnings.join(' · ')}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  // ===== 3. THEME BROWSER (Separate from Plugin Browser & Theme Manager) =====
  return (
    <div>
      <div className="pl-box-top">
        <div>
          <h1 className="pl-box-title">Theme Browser</h1>
          <p className="pl-box-subtitle">
            Browse official and community <code>.zip</code> Theme Packs. Install packs into your Theme Manager to stack and combine them, or download any <code>.zip</code> to customize its files.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="pl-btn" onClick={() => onSwitchMode('manager')}>
            Theme Manager ({activeStack.length} Active)
          </button>
          <button
            type="button"
            className="pl-btn pl-btn-primary"
            onClick={() => openInStudio(AMETHYST_MIST_THEME, false)}
          >
            + Create Pack
          </button>
        </div>
      </div>

      <div className="th-toolbar">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {(
            [
              ['all', 'All Packs'],
              ['light', 'Light'],
              ['dark', 'Dark'],
              ['pieces', 'Custom Pieces'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`pl-btn ${filter === id ? 'pl-btn-primary' : ''}`}
              style={{ padding: '5px 10px', fontSize: 11.5 }}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <input
          className="pl-input"
          style={{ width: 190, padding: '5px 9px', fontSize: 12.5 }}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search theme packs..."
        />
      </div>

      <div className="pl-box-body">
        <div className="th-grid">
          {filteredCatalog.map((theme) => {
            const isActive = activeIdSet.has(theme.id);
            const isInstalled = installedIdSet.has(theme.id);
            const layers = describePackLayers(theme);

            return (
              <article key={theme.id} className={`th-card ${isActive ? 'active' : ''}`}>
                {renderPreviewStrip(theme)}

                <div className="th-card-body">
                  <div className="pl-row-head">
                    <div>
                      <h3 className="pl-row-title">{theme.name}</h3>
                      <div className="pl-row-meta">
                        v{theme.version} · by {theme.author}
                      </div>
                    </div>
                    {isActive ? (
                      <span className="pl-badge pl-badge-builtin">
                        <IconCheck size={11} /> Active
                      </span>
                    ) : isInstalled ? (
                      <span className="pl-badge pl-badge-safe">Installed</span>
                    ) : null}
                  </div>

                  <p className="pl-row-desc">{theme.description}</p>

                  <div className="pl-chips">
                    <span className="pl-badge">{theme.mode === 'light' ? 'Light' : 'Dark'}</span>
                    {layers.map((l) => (
                      <span key={l} className="pl-badge">
                        {l}
                      </span>
                    ))}
                  </div>

                  <div className="pl-row-actions">
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {isActive ? (
                        <button
                          type="button"
                          className="pl-btn pl-btn-green"
                          onClick={() => onSwitchMode('manager')}
                        >
                          Manage Stack
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="pl-btn pl-btn-primary"
                          onClick={() => installCatalogPack(theme, true)}
                        >
                          Install &amp; Activate
                        </button>
                      )}
                      {!isInstalled && (
                        <button
                          type="button"
                          className="pl-btn"
                          onClick={() => installCatalogPack(theme, false)}
                        >
                          Add to Manager
                        </button>
                      )}
                      <button
                        type="button"
                        className="pl-btn"
                        title="Download Minecraft-style editable .zip theme pack"
                        onClick={() => downloadThemeZip(theme)}
                      >
                        Download .zip
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
};
