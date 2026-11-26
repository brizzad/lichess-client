import React, { useMemo, useRef, useState } from 'react';
import {
  ALL_PIECE_KEYS,
  AMETHYST_MIST_THEME,
  DEFAULT_THEME_ID,
  LICHESS_DEFAULT_THEME,
  PIECE_KEY_META,
  sanitizeThemeCss,
  slugifyPluginId,
  validateLichessTheme,
  type LichessTheme,
  type PieceKey,
  type PieceScope,
  type ThemePalette,
} from '@lichessreview/review-core';
import { IconCheck } from '../components/Icons';
import {
  getAllThemes,
  loadThemeState,
  saveAndSyncThemeState,
  type PieceScopeSetting,
  type StoredThemeState,
} from '../theme/themeRuntime';

interface ThemeBrowserProps {
  mode: 'browser' | 'studio';
  onSwitchMode: (mode: 'browser' | 'studio') => void;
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
    builtin: false,
    palette: { ...src.palette },
    board: src.board ? { ...src.board } : { lightSquare: '#f0d9b5', darkSquare: '#b58863' },
    pieces: src.pieces
      ? { scope: src.pieces.scope, images: { ...src.pieces.images } }
      : { scope: 'both', images: {} },
  };
}

function downloadJsonFile(filename: string, obj: unknown): void {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const ThemeBrowser: React.FC<ThemeBrowserProps> = ({ mode, onSwitchMode, onBanner }) => {
  const [state, setState] = useState<StoredThemeState>(() => loadThemeState());
  const [filter, setFilter] = useState<'all' | 'light' | 'dark' | 'pieces' | 'custom'>('all');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<LichessTheme>(() => cloneThemeForEditing(AMETHYST_MIST_THEME));
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const allThemes = useMemo(() => getAllThemes(state), [state]);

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

  const applyTheme = (theme: LichessTheme) => {
    commitState(
      { ...state, activeThemeId: theme.id },
      `Applied "${theme.name}" across Lichess and Lichess Client.`
    );
  };

  const resetToDefault = () => {
    commitState(
      { ...state, activeThemeId: DEFAULT_THEME_ID, pieceScopeOverride: 'theme' },
      'Reset to official Lichess Default theme.'
    );
  };

  const updatePieceScopeOverride = (nextScope: PieceScopeSetting) => {
    commitState(
      { ...state, pieceScopeOverride: nextScope },
      nextScope === 'theme'
        ? 'Piece scope set to theme default.'
        : nextScope === 'none'
        ? 'Custom piece images disabled.'
        : `Custom pieces now apply to: ${
            nextScope === 'self' ? 'your pieces only' : nextScope === 'opponent' ? "opponent's pieces only" : 'both sides'
          }.`
    );
  };

  const handleImportThemeFile = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const res = validateLichessTheme(parsed);
        if (!res.valid || !res.theme) {
          onBanner({
            kind: 'error',
            text: `Invalid theme file: ${res.errors[0] || 'validation failed.'}`,
          });
          return;
        }
        const imported: LichessTheme = { ...res.theme, builtin: false };
        const existing = state.customThemes.filter((t) => t.id !== imported.id);
        const next: StoredThemeState = {
          ...state,
          activeThemeId: imported.id,
          customThemes: [...existing, imported],
        };
        commitState(next, `Imported and applied theme "${imported.name}".`);
      } catch {
        onBanner({ kind: 'error', text: `"${file.name}" is not a valid .lctheme JSON file.` });
      }
    };
    reader.readAsText(file);
  };

  const handleDeleteCustomTheme = (theme: LichessTheme) => {
    if (theme.builtin) return;
    if (!window.confirm(`Delete custom theme "${theme.name}"?`)) return;
    const nextCustom = state.customThemes.filter((t) => t.id !== theme.id);
    const nextActive = state.activeThemeId === theme.id ? DEFAULT_THEME_ID : state.activeThemeId;
    commitState(
      { ...state, activeThemeId: nextActive, customThemes: nextCustom },
      `Deleted theme "${theme.name}".`
    );
  };

  const filteredThemes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allThemes.filter((t) => {
      if (filter === 'light' && t.mode !== 'light') return false;
      if (filter === 'dark' && t.mode !== 'dark') return false;
      if (filter === 'pieces' && Object.keys(t.pieces?.images ?? {}).length === 0) return false;
      if (filter === 'custom' && t.builtin) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.author.toLowerCase().includes(q) ||
        (t.tags ?? []).some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [allThemes, filter, search]);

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

  const handleSaveDraftTheme = () => {
    const check = validateLichessTheme({ ...draft, builtin: false });
    if (!check.valid || !check.theme) {
      onBanner({ kind: 'error', text: check.errors[0] || 'Please fix theme fields before saving.' });
      return;
    }
    const savedTheme: LichessTheme = { ...check.theme, builtin: false };
    const existing = state.customThemes.filter((t) => t.id !== savedTheme.id);
    commitState(
      {
        ...state,
        activeThemeId: savedTheme.id,
        customThemes: [...existing, savedTheme],
      },
      `Saved and applied custom theme "${savedTheme.name}".`
    );
    onSwitchMode('browser');
  };

  if (mode === 'studio') {
    const pieceScope: PieceScope = draft.pieces?.scope ?? 'both';
    return (
      <div>
        <div className="pl-box-top">
          <div>
            <h1 className="pl-box-title">Theme Studio</h1>
            <p className="pl-box-subtitle">
              Customize colors, board squares, custom piece images (for you, your opponent, or both), and raw CSS for Lichess &amp; Lichess Client.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="pl-btn" onClick={() => onSwitchMode('browser')}>
              ← Back to Theme Browser
            </button>
            <button
              type="button"
              className="pl-btn"
              onClick={() => downloadJsonFile(`${draft.id || 'custom-theme'}.lctheme.json`, draft)}
            >
              Export .lctheme
            </button>
            <button type="button" className="pl-btn pl-btn-primary" onClick={handleSaveDraftTheme}>
              Save &amp; Apply Theme
            </button>
          </div>
        </div>

        <div className="pl-box-body" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Basic metadata */}
          <section>
            <h2 className="th-section-heading">Theme Identity</h2>
            <div className="pl-form-grid">
              <div className="pl-field">
                <label className="pl-label">Theme Name *</label>
                <input
                  className="pl-input"
                  value={draft.name}
                  onChange={(e) => {
                    const name = e.target.value;
                    setDraft((prev) => ({
                      ...prev,
                      name,
                      id: prev.id || slugifyPluginId(name),
                    }));
                  }}
                  placeholder="e.g. Lavender Twilight"
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Theme ID (slug) *</label>
                <input
                  className="pl-input"
                  value={draft.id}
                  onChange={(e) => setDraft((prev) => ({ ...prev, id: e.target.value.toLowerCase() }))}
                  placeholder="e.g. lavender-twilight"
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Color Mode</label>
                <select
                  className="pl-select"
                  value={draft.mode}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, mode: e.target.value === 'light' ? 'light' : 'dark' }))
                  }
                >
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
              <div className="pl-field full">
                <label className="pl-label">Description</label>
                <input
                  className="pl-input"
                  value={draft.description}
                  onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="Describe your theme..."
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Custom Font Family (optional)</label>
                <input
                  className="pl-input"
                  value={draft.fontFamily ?? ''}
                  onChange={(e) => setDraft((prev) => ({ ...prev, fontFamily: e.target.value }))}
                  placeholder="e.g. Inter, 'Noto Sans'"
                />
              </div>
              <div className="pl-field">
                <label className="pl-label">Background Image URL (optional, https://)</label>
                <input
                  className="pl-input"
                  value={draft.backgroundImageUrl ?? ''}
                  onChange={(e) => setDraft((prev) => ({ ...prev, backgroundImageUrl: e.target.value }))}
                  placeholder="https://..."
                />
              </div>
            </div>
          </section>

          {/* Palette */}
          <section>
            <h2 className="th-section-heading">Site &amp; Client GUI Palette</h2>
            <div className="th-color-grid">
              {PALETTE_FIELDS.map(({ key, label }) => {
                const val = draft.palette[key];
                const hexVal = /^#[0-9a-fA-F]{6}$/.test(val) ? val : '#6f3ce8';
                return (
                  <label key={key} className="th-color-item">
                    <input
                      type="color"
                      value={hexVal}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          palette: { ...prev.palette, [key]: e.target.value },
                        }))
                      }
                    />
                    <div className="th-color-meta">
                      <span>{label}</span>
                      <code>{val}</code>
                    </div>
                  </label>
                );
              })}
            </div>
          </section>

          {/* Board */}
          <section>
            <h2 className="th-section-heading">Chessboard Squares &amp; Highlights</h2>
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
                  />
                </div>
              </div>
              <div className="pl-field">
                <label className="pl-label">Last Move Highlight (CSS color / rgba)</label>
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
                <label className="pl-label">Custom Board Image URL (overrides squares)</label>
                <input
                  className="pl-input"
                  value={draft.board?.boardImageUrl ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      board: { ...(prev.board ?? {}), boardImageUrl: e.target.value },
                    }))
                  }
                  placeholder="https://... or leave empty for colors"
                />
              </div>
            </div>
          </section>

          {/* Custom Pieces */}
          <section>
            <div className="pl-toolbar" style={{ marginBottom: 10 }}>
              <div>
                <h2 className="th-section-heading" style={{ marginBottom: 2 }}>
                  Custom Piece Images
                </h2>
                <div style={{ fontSize: 12.5, color: 'var(--c-font-dim)' }}>
                  Upload PNG/SVG/WebP images or paste HTTPS URLs for any piece, and choose who they apply to.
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
                  Clear All Pieces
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
                        style={{ padding: '4px 7px', fontSize: 11.5, marginTop: 4 }}
                        value={img.startsWith('data:') ? '(embedded image)' : img}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            pieces: {
                              scope: prev.pieces?.scope ?? 'both',
                              images: { ...(prev.pieces?.images ?? {}), [pk]: e.target.value },
                            },
                          }))
                        }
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

          {/* Advanced Custom CSS */}
          <section>
            <h2 className="th-section-heading">Advanced Custom CSS (Optional)</h2>
            <p style={{ margin: '0 0 8px 0', fontSize: 12.5, color: 'var(--c-font-dim)' }}>
              Style any element on <code>lichess.org</code> or custom Lichess Client GUIs. A built-in
              safety sanitizer and feature-protection guardrail automatically prevent themes from hiding
              or breaking custom Lichess Client buttons and controls.
            </p>
            <textarea
              className="pl-textarea"
              style={{
                minHeight: 130,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                fontSize: 12,
              }}
              value={draft.customCss ?? ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, customCss: e.target.value }))}
              placeholder="/* Any safe CSS rules for lichess.org and Lichess Client */"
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

  return (
    <div>
      <div className="pl-box-top">
        <div>
          <h1 className="pl-box-title">Theme Browser</h1>
          <p className="pl-box-subtitle">
            Restyle lichess.org, custom Lichess Client GUIs, chessboards, and piece sets — completely separate from plugins, with automatic feature-protection guardrails.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            ref={importInputRef}
            type="file"
            accept=".lctheme,.json,application/json"
            style={{ display: 'none' }}
            onChange={handleImportThemeFile}
          />
          <button type="button" className="pl-btn" onClick={() => importInputRef.current?.click()}>
            Import .lctheme
          </button>
          <button
            type="button"
            className="pl-btn pl-btn-primary"
            onClick={() => {
              setDraft(cloneThemeForEditing(AMETHYST_MIST_THEME));
              onSwitchMode('studio');
            }}
          >
            + Create Theme
          </button>
          {state.activeThemeId !== DEFAULT_THEME_ID && (
            <button type="button" className="pl-btn" onClick={resetToDefault}>
              Reset Default
            </button>
          )}
        </div>
      </div>

      {/* Filter & Piece Scope Bar */}
      <div className="th-toolbar">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {(
            [
              ['all', 'All'],
              ['light', 'Light'],
              ['dark', 'Dark'],
              ['pieces', 'Custom Pieces'],
              ['custom', 'My Themes'],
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

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-font-dim)' }}>
            <span>Custom Pieces:</span>
            <select
              className="pl-select"
              style={{ width: 'auto', padding: '5px 8px', fontSize: 12 }}
              value={state.pieceScopeOverride}
              onChange={(e) => updatePieceScopeOverride(e.target.value as PieceScopeSetting)}
            >
              <option value="theme">Theme Default</option>
              <option value="both">Both You &amp; Opponent</option>
              <option value="self">Only Your Pieces</option>
              <option value="opponent">Only Opponent&apos;s Pieces</option>
              <option value="none">Off (Standard Pieces)</option>
            </select>
          </label>

          <input
            className="pl-input"
            style={{ width: 170, padding: '5px 9px', fontSize: 12.5 }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search themes..."
          />
        </div>
      </div>

      <div className="pl-box-body">
        <div className="th-grid">
          {filteredThemes.map((theme) => {
            const isActive = state.activeThemeId === theme.id;
            const pieceCount = Object.keys(theme.pieces?.images ?? {}).length;
            const lightSq = theme.board?.lightSquare ?? '#f0d9b5';
            const darkSq = theme.board?.darkSquare ?? '#b58863';
            const sampleWK = theme.pieces?.images?.wK;
            const sampleBQ = theme.pieces?.images?.bQ;

            return (
              <article key={theme.id} className={`th-card ${isActive ? 'active' : ''}`}>
                {/* Visual Mini-Preview */}
                <div
                  className="th-preview"
                  style={{
                    background: `linear-gradient(135deg, ${theme.palette.bodyGradient}, ${theme.palette.bgPage})`,
                    borderBottom: `1px solid ${theme.palette.borderSubtle}`,
                  }}
                >
                  <div
                    className="th-preview-mock"
                    style={{
                      background: theme.palette.bgSurface,
                      borderColor: theme.palette.border,
                      color: theme.palette.textBright,
                    }}
                  >
                    <div
                      className="th-preview-accent-bar"
                      style={{ background: theme.palette.accent }}
                    />
                    <div style={{ padding: '8px 10px', flex: 1 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: theme.palette.textBright }}>
                        lichess<span style={{ color: theme.palette.textMuted }}>.client</span>
                      </div>
                      <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
                        <span className="th-swatch" style={{ background: theme.palette.primary }} />
                        <span className="th-swatch" style={{ background: theme.palette.secondary }} />
                        <span className="th-swatch" style={{ background: theme.palette.accent }} />
                        <span className="th-swatch" style={{ background: theme.palette.text }} />
                      </div>
                    </div>
                  </div>

                  {/* Mini 2x2 Board + Piece Preview */}
                  <div className="th-preview-board" style={{ borderColor: theme.palette.border }}>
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

                {/* Card Body */}
                <div className="th-card-body">
                  <div className="pl-row-head">
                    <div>
                      <h3 className="pl-row-title">{theme.name}</h3>
                      <div className="pl-row-meta">
                        v{theme.version} · by {theme.author}
                      </div>
                    </div>
                    {isActive && (
                      <span className="pl-badge pl-badge-builtin">
                        <IconCheck size={11} /> Active
                      </span>
                    )}
                  </div>

                  <p className="pl-row-desc">{theme.description}</p>

                  <div className="pl-chips">
                    <span className="pl-badge">{theme.mode === 'light' ? 'Light' : 'Dark'}</span>
                    {theme.builtin && <span className="pl-badge pl-badge-safe">Official</span>}
                    {pieceCount > 0 && (
                      <span className="pl-badge pl-badge-warn">{pieceCount} Custom Pieces</span>
                    )}
                    {theme.board && <span className="pl-badge">Custom Board</span>}
                  </div>

                  <div className="pl-row-actions">
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className={`pl-btn ${isActive ? 'pl-btn-green' : 'pl-btn-primary'}`}
                        onClick={() => applyTheme(theme)}
                      >
                        {isActive ? 'Active' : 'Apply Theme'}
                      </button>
                      <button
                        type="button"
                        className="pl-btn"
                        onClick={() => {
                          setDraft(cloneThemeForEditing(theme));
                          onSwitchMode('studio');
                        }}
                      >
                        Customize
                      </button>
                      <button
                        type="button"
                        className="pl-btn"
                        onClick={() => downloadJsonFile(`${theme.id}.lctheme.json`, theme)}
                      >
                        Export
                      </button>
                    </div>
                    {!theme.builtin && (
                      <button
                        type="button"
                        className="pl-btn pl-btn-danger"
                        onClick={() => handleDeleteCustomTheme(theme)}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {filteredThemes.length === 0 && (
          <div className="pl-coming-soon">
            <p style={{ margin: 0, color: 'var(--c-font-dim)' }}>
              No themes match your current filter. Try clearing the search or creating a new theme in Theme Studio.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
