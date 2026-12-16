import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ALL_PIECE_KEYS,
  ALL_SOUND_KEYS,
  AMETHYST_MIST_THEME,
  ANIME_MEME_SOUND_PACK,
  HEAVY_THUDS_SOUND_PACK,
  LICHESS_DEFAULT_THEME,
  PIECE_KEY_META,
  RETRO_8BIT_SOUND_PACK,
  SOUND_KEY_META,
  SOUND_SYNTH_META,
  THEME_DOCS_URL,
  detachSoundPackFromTheme,
  mergeSoundStack,
  packThemeToZip,
  sanitizeThemeCss,
  slugifyPluginId,
  themeHasSoundMod,
  themeHasVisualMod,
  unpackThemeFromZip,
  validateLichessTheme,
  type InstalledPlugin,
  type LichessTheme,
  type PieceKey,
  type PieceScope,
  type PluginRegistryEntry,
  type SoundClipSource,
  type SoundEventKey,
  type SoundSynthId,
  type ThemePalette,
} from '@lichessreview/review-core';
import {
  IconArrowLeft,
  IconCheck,
  IconChevronDown,
  IconDownload,
  IconPalette,
  IconPencil,
  IconPlay,
  IconPlus,
  IconSearch,
  IconUpload,
  IconVolume,
  IconX,
} from '../components/Icons';
import { previewSoundClip, previewSoundPack } from '../review/soundEngine';
import {
  getCatalogThemes,
  getInstalledThemes,
  loadThemeState,
  resolveActiveSoundStack,
  resolveActiveThemeStack,
  saveAndSyncThemeState,
  type PieceScopeSetting,
  type StoredThemeState,
} from '../theme/themeRuntime';
import { Fold } from './Fold';

/** manager = Installed tab, browser = Browse tab, studio = Create tab. */
export type ThemeViewMode = 'manager' | 'browser' | 'studio';

/** Community themes come from the plugin directory and are installed as plugins. */
export interface CommunityThemesProps {
  installed: InstalledPlugin[];
  entries: PluginRegistryEntry[];
  loading: boolean;
  busyId: string | null;
  onToggle: (plugin: InstalledPlugin, enabled: boolean) => void;
  onUninstall: (plugin: InstalledPlugin) => void;
  onInstall: (entry: PluginRegistryEntry) => void;
}

interface ThemeBrowserProps {
  mode: ThemeViewMode;
  onSwitchMode: (mode: ThemeViewMode) => void;
  onBanner: (banner: { kind: 'info' | 'success' | 'error'; text: string }) => void;
  community?: CommunityThemesProps;
}

const KEY_PALETTE_FIELDS: Array<{ key: keyof ThemePalette; label: string }> = [
  { key: 'primary', label: 'Accent' },
  { key: 'bgPage', label: 'Background' },
  { key: 'bgSurface', label: 'Panels' },
  { key: 'text', label: 'Text' },
];

const MORE_PALETTE_FIELDS: Array<{ key: keyof ThemePalette; label: string }> = [
  { key: 'bodyGradient', label: 'Header gradient' },
  { key: 'bgSurfaceAlt', label: 'Panels (alternate)' },
  { key: 'bgInput', label: 'Inputs' },
  { key: 'border', label: 'Borders' },
  { key: 'borderSubtle', label: 'Dividers' },
  { key: 'textBright', label: 'Headings' },
  { key: 'textMuted', label: 'Muted text' },
  { key: 'secondary', label: 'Positive / toggles' },
  { key: 'accent', label: 'Active tab' },
  { key: 'danger', label: 'Danger' },
  { key: 'warn', label: 'Highlight' },
];

const SYNTH_FAMILIES: Array<{ family: string; label: string }> = [
  { family: 'thuds', label: 'Wood thuds' },
  { family: 'retro', label: 'Retro 8-bit' },
  { family: 'anime', label: 'Anime / meme' },
  { family: 'crystal', label: 'Crystal chimes' },
];

const HEX6 = /^#[0-9a-fA-F]{6}$/;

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
    sounds: src.sounds
      ? {
          preset: src.sounds.preset,
          volume: src.sounds.volume,
          clips: { ...(src.sounds.clips ?? {}) },
        }
      : { volume: 1.0, clips: {} },
  };
}

function createBlankThemeDraft(): LichessTheme {
  return {
    format: 'lctheme',
    id: 'my-theme-pack',
    name: 'My Theme Pack',
    author: '',
    version: '1.0.0',
    description: 'Custom Outpost theme pack.',
    mode: undefined,
    builtin: false,
    palette: {},
    borderRadiusPx: undefined,
    board: undefined,
    pieces: { scope: 'both', images: {} },
    sounds: { volume: 1.0, clips: {} },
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

/** Short, human summary of what a pack changes ("Colours · Board · 12 pieces"). */
function describePack(theme: LichessTheme): string {
  const parts: string[] = [];
  const palKeys = Object.keys(theme.palette ?? {}).length;
  if (palKeys > 0) parts.push(palKeys >= 12 ? 'Colours' : `${palKeys} colour${palKeys === 1 ? '' : 's'}`);
  if (theme.board && Object.keys(theme.board).length > 0) parts.push('Board');
  const pieceCount = Object.keys(theme.pieces?.images ?? {}).length;
  if (pieceCount > 0) parts.push(`${pieceCount} piece${pieceCount === 1 ? '' : 's'}`);
  if (theme.backgroundImageUrl) parts.push('Background');
  const sounds = countSoundClips(theme);
  if (sounds > 0) parts.push(`${sounds} sound${sounds === 1 ? '' : 's'}`);
  if (theme.customCss && theme.customCss.trim()) parts.push('CSS');
  return parts.join(' · ');
}

function countSoundClips(theme: LichessTheme): number {
  if (!theme.sounds?.clips) return 0;
  return ALL_SOUND_KEYS.filter((k) => {
    const c = theme.sounds?.clips?.[k];
    return Boolean(c && (c.synth || c.url));
  }).length;
}

const ColorSwatch: React.FC<{
  label: string;
  value: string | undefined;
  fallback?: string;
  onChange: (hex: string) => void;
}> = ({ label, value, fallback = '#6f3ce8', onChange }) => (
  <label className="th-color-item">
    <input type="color" value={value && HEX6.test(value) ? value : fallback} onChange={(e) => onChange(e.target.value)} />
    <div className="th-color-meta">
      <span>{label}</span>
      <code>{value || 'inherit'}</code>
    </div>
  </label>
);

export const ThemeBrowser: React.FC<ThemeBrowserProps> = ({ mode, onSwitchMode, onBanner, community }) => {
  const [state, setState] = useState<StoredThemeState>(() => loadThemeState());
  const [filter, setFilter] = useState<'all' | 'light' | 'dark' | 'pieces' | 'sounds'>('all');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<LichessTheme>(() => cloneThemeForEditing(AMETHYST_MIST_THEME));
  const [idTouched, setIdTouched] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; theme: LichessTheme } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const openPackMenuAt = (x: number, y: number, theme: LichessTheme) => {
    setContextMenu({
      x: Math.min(x, Math.max(12, window.innerWidth - 230)),
      y: Math.min(y, Math.max(12, window.innerHeight - 200)),
      theme,
    });
  };

  const openPackContextMenu = (e: React.MouseEvent, theme: LichessTheme) => {
    e.preventDefault();
    e.stopPropagation();
    openPackMenuAt(e.clientX, e.clientY, theme);
  };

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
  const activeSoundStack = useMemo(() => resolveActiveSoundStack(state), [state]);
  const compiledSounds = useMemo(() => mergeSoundStack(activeSoundStack), [activeSoundStack]);
  const installedThemes = useMemo(() => getInstalledThemes(state), [state]);
  const catalogThemes = useMemo(() => getCatalogThemes(), []);
  const activeIdSet = useMemo(() => new Set(state.activeThemeIds), [state.activeThemeIds]);
  const activeSoundIdSet = useMemo(() => new Set(activeSoundStack.map((t) => t.id)), [activeSoundStack]);
  const detachedSoundSet = useMemo(() => new Set(state.detachedSoundThemeIds ?? []), [state.detachedSoundThemeIds]);
  const installedIdSet = useMemo(() => new Set(installedThemes.map((t) => t.id)), [installedThemes]);

  const isSoundOnlyPack = (t: LichessTheme) => themeHasSoundMod(t) && !themeHasVisualMod(t);
  const isPackInUse = (t: LichessTheme) => (isSoundOnlyPack(t) ? activeSoundIdSet.has(t.id) : activeIdSet.has(t.id));

  /** Installed packs, the ones in use first (in priority order), then the rest. */
  const installedList = useMemo(() => {
    const seen = new Set<string>();
    const out: LichessTheme[] = [];
    const push = (t: LichessTheme) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      out.push(t);
    };
    activeStack.forEach(push);
    activeSoundStack.filter((t) => !themeHasVisualMod(t)).forEach(push);
    installedThemes.forEach(push);
    return out;
  }, [activeStack, activeSoundStack, installedThemes]);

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

  // Layer order: index 0 = top / highest priority.
  const activatePack = (theme: LichessTheme) => {
    const nextInstalledCatalog =
      theme.builtin && !state.installedCatalogIds.includes(theme.id)
        ? [...state.installedCatalogIds, theme.id]
        : state.installedCatalogIds;
    if (isSoundOnlyPack(theme)) {
      const nextSounds = [theme.id, ...state.activeSoundPackIds.filter((id) => id !== theme.id)];
      commitState(
        { ...state, installedCatalogIds: nextInstalledCatalog, activeSoundPackIds: nextSounds },
        `Now using the "${theme.name}" sounds.`
      );
      return;
    }
    const nextActive = [theme.id, ...state.activeThemeIds.filter((id) => id !== theme.id)];
    commitState(
      { ...state, installedCatalogIds: nextInstalledCatalog, activeThemeIds: nextActive },
      `Now using "${theme.name}".`
    );
  };

  const installCatalogPack = (theme: LichessTheme, alsoActivate: boolean) => {
    const nextInstalled = state.installedCatalogIds.includes(theme.id)
      ? state.installedCatalogIds
      : [...state.installedCatalogIds, theme.id];
    const isSoundOnly = isSoundOnlyPack(theme);
    const nextActive =
      alsoActivate && !isSoundOnly
        ? [theme.id, ...state.activeThemeIds.filter((id) => id !== theme.id)]
        : state.activeThemeIds;
    const nextSounds =
      alsoActivate && isSoundOnly
        ? [theme.id, ...state.activeSoundPackIds.filter((id) => id !== theme.id)]
        : state.activeSoundPackIds;
    commitState(
      {
        ...state,
        installedCatalogIds: nextInstalled,
        activeThemeIds: nextActive,
        activeSoundPackIds: nextSounds,
      },
      alsoActivate ? `Installed and now using "${theme.name}".` : `Added "${theme.name}" to your themes.`
    );
  };

  const detachSoundPack = (theme: LichessTheme) => {
    const detached = detachSoundPackFromTheme(theme);
    if (!detached) {
      onBanner({ kind: 'info', text: `"${theme.name}" has no sounds to separate.` });
      return;
    }
    const existingCustom = state.customThemes.filter((t) => t.id !== detached.id);
    const nextDetachedIds = state.detachedSoundThemeIds.includes(theme.id)
      ? state.detachedSoundThemeIds
      : [...state.detachedSoundThemeIds, theme.id];
    const nextSoundStack = [
      detached.id,
      ...state.activeSoundPackIds.filter((id) => id !== detached.id && id !== theme.id),
    ];
    commitState(
      {
        ...state,
        customThemes: [...existingCustom, detached],
        detachedSoundThemeIds: nextDetachedIds,
        activeSoundPackIds: nextSoundStack,
      },
      `Separated the sounds into "${detached.name}".`
    );
  };

  const moveSoundPackInStack = (index: number, delta: -1 | 1) => {
    const currentOrder = activeSoundStack.map((t) => t.id);
    const target = index + delta;
    if (target < 0 || target >= currentOrder.length) return;
    const [moved] = currentOrder.splice(index, 1);
    currentOrder.splice(target, 0, moved);
    commitState({ ...state, activeSoundPackIds: currentOrder });
  };

  const removeSoundPackFromStack = (pack: LichessTheme) => {
    const nextSoundIds = state.activeSoundPackIds.filter((id) => id !== pack.id);
    const nextDetached =
      state.activeThemeIds.includes(pack.id) && !state.detachedSoundThemeIds.includes(pack.id)
        ? [...state.detachedSoundThemeIds, pack.id]
        : state.detachedSoundThemeIds;
    commitState(
      { ...state, activeSoundPackIds: nextSoundIds, detachedSoundThemeIds: nextDetached },
      `Stopped using the "${pack.name}" sounds.`
    );
  };

  const clearSoundStackToDefault = () => {
    const soundThemeIds = state.activeThemeIds.filter((id) => {
      const t = activeStack.find((x) => x.id === id);
      return Boolean(t && themeHasSoundMod(t));
    });
    const nextDetached = Array.from(new Set([...state.detachedSoundThemeIds, ...soundThemeIds]));
    commitState(
      { ...state, activeSoundPackIds: [], detachedSoundThemeIds: nextDetached },
      'Restored the standard Lichess sounds.'
    );
  };

  const deactivatePack = (themeId: string, themeName: string) => {
    commitState(
      { ...state, activeThemeIds: state.activeThemeIds.filter((id) => id !== themeId) },
      `Stopped using "${themeName}".`
    );
  };

  const turnOffPack = (theme: LichessTheme) => {
    if (activeIdSet.has(theme.id)) deactivatePack(theme.id, theme.name);
    else if (activeSoundIdSet.has(theme.id)) removeSoundPackFromStack(theme);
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
      'Restored the Lichess default look.'
    );
  };

  const updatePieceScopeOverride = (nextScope: PieceScopeSetting) => {
    commitState(
      { ...state, pieceScopeOverride: nextScope },
      nextScope === 'theme'
        ? 'Custom pieces follow each theme.'
        : nextScope === 'none'
        ? 'Custom pieces turned off.'
        : `Custom pieces now apply to ${
            nextScope === 'self' ? 'your pieces only' : nextScope === 'opponent' ? "your opponent's pieces only" : 'both sides'
          }.`
    );
  };

  const handleImportPackFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      onBanner({ kind: 'error', text: 'Theme file is larger than 25 MB.' });
      return;
    }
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
        onBanner({ kind: 'error', text: `Invalid theme: ${res.errors[0] || 'validation failed.'}` });
        return;
      }
      const imported: LichessTheme = { ...res.theme, builtin: false };
      const existing = state.customThemes.filter((t) => t.id !== imported.id);
      const nextActive = [imported.id, ...state.activeThemeIds.filter((id) => id !== imported.id)];
      commitState(
        { ...state, activeThemeIds: nextActive, customThemes: [...existing, imported] },
        `Imported and now using "${imported.name}".`
      );
      onSwitchMode('manager');
    } catch {
      onBanner({ kind: 'error', text: `Could not read "${file.name}". Expected a .zip theme or .lctheme file.` });
    }
  };

  const handleRemoveInstalledPack = (theme: LichessTheme) => {
    if (!window.confirm(`Remove "${theme.name}"?`)) return;
    const nextActive = state.activeThemeIds.filter((id) => id !== theme.id);
    const nextSounds = state.activeSoundPackIds.filter((id) => id !== theme.id);
    const nextDetached = state.detachedSoundThemeIds.filter((id) => id !== theme.id);
    const nextCustom = theme.builtin ? state.customThemes : state.customThemes.filter((t) => t.id !== theme.id);
    const nextCatalog = theme.builtin
      ? state.installedCatalogIds.filter((id) => id !== theme.id)
      : state.installedCatalogIds;
    commitState(
      {
        ...state,
        activeThemeIds: nextActive,
        activeSoundPackIds: nextSounds,
        detachedSoundThemeIds: nextDetached,
        customThemes: nextCustom,
        installedCatalogIds: nextCatalog,
      },
      `Removed "${theme.name}".`
    );
  };

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalogThemes.filter((t) => {
      if (filter === 'light' && t.mode !== 'light') return false;
      if (filter === 'dark' && t.mode !== 'dark') return false;
      if (filter === 'pieces' && Object.keys(t.pieces?.images ?? {}).length === 0) return false;
      if (filter === 'sounds' && !themeHasSoundMod(t)) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.author.toLowerCase().includes(q) ||
        (t.tags ?? []).some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [catalogThemes, filter, search]);

  const filteredCommunity = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Community themes are CSS plugins: they have no light/dark/pieces/sounds metadata.
    if (filter !== 'all') return [];
    return (community?.entries ?? []).filter((e) => {
      if (!q) return true;
      const m = e.manifest;
      return (
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.author.toLowerCase().includes(q)
      );
    });
  }, [community?.entries, filter, search]);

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
    onBanner({ kind: 'success', text: `Exported "${check.theme.id}.zip".` });
  };

  const handleSoundFileUpload = (soundKey: SoundEventKey, ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (file.size > 400_000) {
      onBanner({ kind: 'error', text: 'Audio clip must be under 400 KB (short MP3/WAV/OGG/WebM recommended).' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setDraft((prev) => ({
        ...prev,
        sounds: {
          preset: prev.sounds?.preset,
          volume: prev.sounds?.volume ?? 1.0,
          clips: { ...(prev.sounds?.clips ?? {}), [soundKey]: { url: dataUrl } },
        },
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleSaveDraftTheme = () => {
    const check = validateLichessTheme({ ...draft, builtin: false }, { allowPartialPalette: true });
    if (!check.valid || !check.theme) {
      onBanner({ kind: 'error', text: check.errors[0] || 'Please fix theme fields before saving.' });
      return;
    }
    const savedTheme: LichessTheme = { ...check.theme, builtin: false };
    const existing = state.customThemes.filter((t) => t.id !== savedTheme.id);
    const isSoundOnly = isSoundOnlyPack(savedTheme);
    const nextActive = isSoundOnly
      ? state.activeThemeIds
      : [savedTheme.id, ...state.activeThemeIds.filter((id) => id !== savedTheme.id)];
    const nextSounds = isSoundOnly
      ? [savedTheme.id, ...state.activeSoundPackIds.filter((id) => id !== savedTheme.id)]
      : state.activeSoundPackIds;
    commitState(
      {
        ...state,
        activeThemeIds: nextActive,
        activeSoundPackIds: nextSounds,
        customThemes: [...existing, savedTheme],
      },
      `Saved and now using "${savedTheme.name}".`
    );
    onSwitchMode('manager');
  };

  const setPalette = (key: keyof ThemePalette, value: string) =>
    setDraft((prev) => ({ ...prev, palette: { ...(prev.palette ?? {}), [key]: value } }));

  const setBoard = (patch: Partial<NonNullable<LichessTheme['board']>>) =>
    setDraft((prev) => ({ ...prev, board: { ...(prev.board ?? {}), ...patch } }));

  const renderContextMenu = () => {
    if (!contextMenu) return null;
    const { x, y, theme } = contextMenu;
    const hasSound = themeHasSoundMod(theme);
    return (
      <div className="th-context-menu" style={{ left: x, top: y }} onClick={(e) => e.stopPropagation()}>
        <div className="th-context-menu-head">{theme.name}</div>
        <button
          type="button"
          className="th-context-menu-item"
          onClick={() => {
            setContextMenu(null);
            openInStudio(theme, !theme.builtin);
          }}
        >
          <IconPencil size={13} /> Edit
        </button>
        <button
          type="button"
          className="th-context-menu-item"
          onClick={() => {
            setContextMenu(null);
            downloadThemeZip(theme);
          }}
        >
          <IconDownload size={13} /> Export .zip
        </button>
        {hasSound && theme.sounds?.clips && (
          <button
            type="button"
            className="th-context-menu-item"
            onClick={() => {
              setContextMenu(null);
              previewSoundPack(theme.sounds!.clips, theme.sounds!.volume ?? 1.0);
            }}
          >
            <IconPlay size={13} /> Preview sounds
          </button>
        )}
        <button
          type="button"
          className={`th-context-menu-item ${!hasSound ? 'disabled' : ''}`}
          disabled={!hasSound}
          onClick={() => {
            setContextMenu(null);
            detachSoundPack(theme);
          }}
        >
          <IconVolume size={13} /> Separate sounds
        </button>
      </div>
    );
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
          style={{ background: pal.bgSurface, borderColor: pal.border, color: pal.textBright }}
        >
          <div className="th-preview-accent-bar" style={{ background: pal.accent }} />
          <div style={{ padding: '8px 10px', flex: 1 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: pal.textBright }}>outpost</div>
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

  const renderMiniSwatch = (theme: LichessTheme) => {
    const pal = { ...(LICHESS_DEFAULT_THEME.palette as ThemePalette), ...(theme.palette ?? {}) };
    const lightSq = theme.board?.lightSquare ?? '#f0d9b5';
    const darkSq = theme.board?.darkSquare ?? '#b58863';
    return (
      <span className="th-mini" aria-hidden="true" style={{ background: pal.bgPage, borderColor: pal.border }}>
        <span style={{ background: lightSq }} />
        <span style={{ background: darkSq }} />
        <span style={{ background: pal.primary }} />
      </span>
    );
  };

  const iconBtn = (title: string, icon: React.ReactNode, onClick: () => void, danger = false) => (
    <button
      type="button"
      className={`pl-btn pl-btn-icon ${danger ? 'pl-btn-danger' : ''}`}
      title={title}
      aria-label={title}
      onClick={onClick}
    >
      {icon}
    </button>
  );

  const tabs = (
    <div className="pl-tabs" role="tablist">
      {(
        [
          ['manager', 'Installed'],
          ['browser', 'Browse'],
          ['studio', 'Create'],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={mode === id}
          className={`pl-tab ${mode === id ? 'active' : ''}`}
          onClick={() => onSwitchMode(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const header = (actions?: React.ReactNode) => (
    <>
      <div className="pl-box-top">
        <h1 className="pl-box-title">Themes</h1>
        {actions && <div className="pl-box-actions">{actions}</div>}
      </div>
      {tabs}
    </>
  );

  const importInput = (
    <input
      ref={importInputRef}
      type="file"
      accept=".zip,.lctheme,.json,application/zip,application/json"
      style={{ display: 'none' }}
      onChange={(ev) => void handleImportPackFile(ev)}
    />
  );

  // ===== INSTALLED =====
  if (mode === 'manager') {
    const usingDefault = activeStack.length === 0;
    const communityInstalled = community?.installed ?? [];
    return (
      <div>
        {header(
          <>
            {importInput}
            <button type="button" className="pl-btn" onClick={() => importInputRef.current?.click()}>
              <IconUpload size={13} /> Import
            </button>
          </>
        )}

        <div className="pl-list">
          <div className={`th-row ${usingDefault ? 'in-use' : ''}`}>
            {renderMiniSwatch(LICHESS_DEFAULT_THEME)}
            <div className="th-row-info">
              <div className="th-row-name">Lichess default</div>
              <div className="th-row-meta">Standard Lichess look and sounds</div>
            </div>
            <div className="th-row-actions">
              {usingDefault ? (
                <span className="th-in-use">
                  <IconCheck size={13} /> In use
                </span>
              ) : (
                <button type="button" className="pl-btn" onClick={clearStackToDefault}>
                  Use
                </button>
              )}
            </div>
          </div>

          {installedList.map((pack) => {
            const inUse = isPackInUse(pack);
            const soundOnly = isSoundOnlyPack(pack);
            const meta = [soundOnly ? 'Sounds' : pack.mode === 'light' ? 'Light' : pack.mode === 'dark' ? 'Dark' : null, describePack(pack)]
              .filter(Boolean)
              .join(' · ');
            return (
              <div
                key={pack.id}
                className={`th-row ${inUse ? 'in-use' : ''}`}
                onContextMenu={(e) => openPackContextMenu(e, pack)}
              >
                {soundOnly ? (
                  <span className="th-mini th-mini-icon" aria-hidden="true">
                    <IconVolume size={14} />
                  </span>
                ) : (
                  renderMiniSwatch(pack)
                )}
                <div className="th-row-info">
                  <div className="th-row-name">{pack.name}</div>
                  <div className="th-row-meta">{meta || pack.description}</div>
                </div>
                <div className="th-row-actions">
                  {inUse ? (
                    <>
                      <span className="th-in-use">
                        <IconCheck size={13} /> In use
                      </span>
                      <button type="button" className="pl-btn pl-btn-subtle" onClick={() => turnOffPack(pack)}>
                        Turn off
                      </button>
                    </>
                  ) : (
                    <button type="button" className="pl-btn pl-btn-primary" onClick={() => activatePack(pack)}>
                      Use
                    </button>
                  )}
                  {iconBtn('Edit', <IconPencil size={13} />, () => openInStudio(pack, !pack.builtin))}
                  {iconBtn('Export .zip', <IconDownload size={13} />, () => downloadThemeZip(pack))}
                  {iconBtn('Remove', <IconX size={13} />, () => handleRemoveInstalledPack(pack), true)}
                </div>
              </div>
            );
          })}

          {communityInstalled.map((plugin) => {
            const m = plugin.manifest;
            const busy = community?.busyId === m.id;
            return (
              <div key={m.id} className={`th-row ${plugin.enabled ? 'in-use' : ''}`}>
                <span className="th-mini th-mini-icon" aria-hidden="true">
                  <IconPalette size={14} />
                </span>
                <div className="th-row-info">
                  <div className="th-row-name">{m.name}</div>
                  <div className="th-row-meta" title={m.id}>
                    Community theme · by {m.author}
                    {plugin.revoked ? ' · removed by moderation' : ''}
                  </div>
                </div>
                <div className="th-row-actions">
                  <label className="pl-switch" title={plugin.enabled ? 'Turn off' : 'Turn on'}>
                    <input
                      type="checkbox"
                      checked={plugin.enabled}
                      disabled={busy || Boolean(plugin.revoked)}
                      onChange={(e) => community?.onToggle(plugin, e.target.checked)}
                    />
                    <span className="pl-switch-track">
                      <span className="pl-switch-thumb" />
                    </span>
                  </label>
                  {!plugin.builtin &&
                    iconBtn('Uninstall', <IconX size={13} />, () => community?.onUninstall(plugin), true)}
                </div>
              </div>
            );
          })}
        </div>

        {installedList.length === 0 && communityInstalled.length === 0 && (
          <p className="pl-empty">
            No themes installed yet.{' '}
            <button type="button" className="pl-link-btn" onClick={() => onSwitchMode('browser')}>
              Browse themes
            </button>
          </p>
        )}

        <div className="pl-box-body">
          <Fold title="Advanced" hint="Layering, sounds and custom pieces">
            <div className="pl-setting-row pl-setting-row-flat">
              <div className="pl-setting-info">
                <div className="pl-setting-title">Custom pieces</div>
                <div className="pl-setting-desc">Which side's pieces use a theme's custom piece images.</div>
              </div>
              <select
                className="pl-select pl-select-auto"
                value={state.pieceScopeOverride}
                onChange={(e) => updatePieceScopeOverride(e.target.value as PieceScopeSetting)}
              >
                <option value="theme">As the theme says</option>
                <option value="both">Both sides</option>
                <option value="self">Only mine</option>
                <option value="opponent">Only my opponent&apos;s</option>
                <option value="none">Off</option>
              </select>
            </div>

            <h3 className="th-sub-heading">Layer order</h3>
            <p className="pl-setting-desc" style={{ marginTop: 0 }}>
              Several themes can be on at once; higher ones win.
            </p>
            <div className="th-stack-list">
              {activeStack.map((pack, idx) => {
                const soundCount = countSoundClips(pack);
                return (
                  <div key={pack.id} className="th-stack-item" onContextMenu={(e) => openPackContextMenu(e, pack)}>
                    <span className="th-priority-num">{idx + 1}</span>
                    <div className="th-stack-info">
                      <div className="th-stack-title">
                        <strong>{pack.name}</strong>
                        {soundCount > 0 && detachedSoundSet.has(pack.id) && (
                          <span className="th-row-meta">sounds separated</span>
                        )}
                      </div>
                    </div>
                    <div className="th-stack-actions">
                      {iconBtn('Move up', <IconChevronDown size={13} style={{ transform: 'rotate(180deg)' }} />, () =>
                        movePackInStack(idx, -1)
                      )}
                      {iconBtn('Move down', <IconChevronDown size={13} />, () => movePackInStack(idx, 1))}
                      {soundCount > 0 &&
                        !detachedSoundSet.has(pack.id) &&
                        iconBtn('Separate sounds', <IconVolume size={13} />, () => detachSoundPack(pack))}
                      {iconBtn('Turn off', <IconX size={13} />, () => deactivatePack(pack.id, pack.name), true)}
                    </div>
                  </div>
                );
              })}
              <div className="th-stack-item base">
                <span className="th-priority-num">–</span>
                <div className="th-stack-info">
                  <div className="th-stack-title">
                    <strong>Lichess default</strong>
                    <span className="th-row-meta">always underneath</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="th-sub-head">
              <h3 className="th-sub-heading">Sound order</h3>
              {activeSoundStack.length > 0 && (
                <div className="th-stack-actions">
                  <button
                    type="button"
                    className="pl-btn pl-btn-subtle"
                    onClick={() => previewSoundPack(compiledSounds.clips, 1.0)}
                  >
                    <IconPlay size={12} /> Test mix
                  </button>
                  <button type="button" className="pl-btn pl-btn-subtle" onClick={clearSoundStackToDefault}>
                    Reset sounds
                  </button>
                </div>
              )}
            </div>
            <div className="th-stack-list">
              {activeSoundStack.map((pack, idx) => {
                const isCoupledFromTheme =
                  state.activeThemeIds.includes(pack.id) && !state.activeSoundPackIds.includes(pack.id);
                const provides =
                  ALL_SOUND_KEYS.filter((k) => compiledSounds.sources[k]?.packId === pack.id)
                    .map((k) => SOUND_KEY_META[k].label)
                    .join(', ') || 'Overridden by a higher pack';
                return (
                  <div key={pack.id} className="th-stack-item" onContextMenu={(e) => openPackContextMenu(e, pack)}>
                    <span className="th-priority-num">{idx + 1}</span>
                    <div className="th-stack-info">
                      <div className="th-stack-title">
                        <strong>{pack.name}</strong>
                        {isCoupledFromTheme && <span className="th-row-meta">from theme</span>}
                      </div>
                      <div className="th-row-meta">{provides}</div>
                    </div>
                    <div className="th-stack-actions">
                      {pack.sounds?.clips &&
                        iconBtn('Test', <IconPlay size={13} />, () =>
                          previewSoundPack(pack.sounds!.clips, pack.sounds!.volume ?? 1.0)
                        )}
                      {iconBtn('Move up', <IconChevronDown size={13} style={{ transform: 'rotate(180deg)' }} />, () =>
                        moveSoundPackInStack(idx, -1)
                      )}
                      {iconBtn('Move down', <IconChevronDown size={13} />, () => moveSoundPackInStack(idx, 1))}
                      {isCoupledFromTheme &&
                        iconBtn('Separate sounds from theme', <IconVolume size={13} />, () => detachSoundPack(pack))}
                      {iconBtn('Turn off', <IconX size={13} />, () => removeSoundPackFromStack(pack), true)}
                    </div>
                  </div>
                );
              })}
              <div className="th-stack-item base">
                <span className="th-priority-num">–</span>
                <div className="th-stack-info">
                  <div className="th-stack-title">
                    <strong>Lichess sounds</strong>
                    <span className="th-row-meta">always underneath</span>
                  </div>
                </div>
              </div>
            </div>

            <p className="pl-setting-desc">
              Right-click a theme for more actions.{' '}
              <a href={THEME_DOCS_URL} target="_blank" rel="noreferrer" onClick={openThemeDocs}>
                Theme guide
              </a>
            </p>
          </Fold>
        </div>
        {renderContextMenu()}
      </div>
    );
  }

  // ===== CREATE =====
  if (mode === 'studio') {
    const pieceScope: PieceScope = draft.pieces?.scope ?? 'both';
    const soundCount = countSoundClips(draft);
    const summary = describePack(draft);
    const startFrom = (preset: string) => {
      if (preset === 'blank') setDraft(createBlankThemeDraft());
      else if (preset === 'dark') setDraft(cloneThemeForEditing(LICHESS_DEFAULT_THEME));
      else if (preset === 'light') setDraft(cloneThemeForEditing(AMETHYST_MIST_THEME));
      else if (preset === 'pieces')
        setDraft({
          ...createBlankThemeDraft(),
          id: 'my-piece-pack',
          name: 'My Piece Pack',
          description: 'Custom chess piece set (inherits site & board colors from lower packs).',
          pieces: { scope: 'both', images: { ...(AMETHYST_MIST_THEME.pieces?.images ?? {}) } },
        });
      else return;
      setIdTouched(false);
    };
    return (
      <div>
        {header(
          <>
            <button type="button" className="pl-btn" onClick={handleExportDraftZip}>
              <IconDownload size={13} /> Export
            </button>
            <button type="button" className="pl-btn pl-btn-primary" onClick={handleSaveDraftTheme}>
              Save &amp; use
            </button>
          </>
        )}

        <div className="pl-box-body th-studio">
          <section className="th-studio-preview">
            {renderPreviewStrip(draft)}
            <div className="th-studio-preview-foot">
              <span className="th-row-meta">{summary || 'Empty: everything comes from the default look'}</span>
              <label className="th-inline-field">
                <span>Start from</span>
                <select
                  className="pl-select pl-select-auto"
                  value=""
                  onChange={(e) => startFrom(e.target.value)}
                >
                  <option value="" disabled>
                    Choose…
                  </option>
                  <option value="blank">Blank</option>
                  <option value="dark">Dark base</option>
                  <option value="light">Light base</option>
                  <option value="pieces">Pieces only</option>
                </select>
              </label>
            </div>
          </section>

          <div className="pl-form-grid">
            <div className="pl-field">
              <label className="pl-label">Name</label>
              <input
                className="pl-input"
                value={draft.name}
                onChange={(e) => {
                  const name = e.target.value;
                  setDraft((prev) => ({ ...prev, name, id: idTouched ? prev.id : slugifyPluginId(name) }));
                }}
                placeholder="e.g. Lavender Twilight"
              />
            </div>
            <div className="pl-field">
              <label className="pl-label">Mode</label>
              <select
                className="pl-select"
                value={draft.mode ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    mode: e.target.value === 'light' ? 'light' : e.target.value === 'dark' ? 'dark' : undefined,
                  }))
                }
              >
                <option value="">Keep current</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </div>
          </div>

          <section>
            <h2 className="th-section-heading">Colours</h2>
            <div className="th-color-grid">
              {KEY_PALETTE_FIELDS.map(({ key, label }) => (
                <ColorSwatch key={key} label={label} value={draft.palette?.[key]} onChange={(v) => setPalette(key, v)} />
              ))}
            </div>
          </section>

          <section>
            <h2 className="th-section-heading">Board</h2>
            <div className="th-color-grid">
              <ColorSwatch
                label="Light squares"
                value={draft.board?.lightSquare}
                fallback="#f2eaff"
                onChange={(v) => setBoard({ lightSquare: v })}
              />
              <ColorSwatch
                label="Dark squares"
                value={draft.board?.darkSquare}
                fallback="#8e6ec8"
                onChange={(v) => setBoard({ darkSquare: v })}
              />
            </div>
          </section>

          <div className="th-folds">
            <Fold title="Details" hint="ID, author, version, description, font">
              <div className="pl-form-grid">
                <div className="pl-field">
                  <label className="pl-label">ID</label>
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
                  <label className="pl-label">Corner radius ({draft.borderRadiusPx ?? 3}px)</label>
                  <input
                    type="range"
                    min={0}
                    max={12}
                    value={draft.borderRadiusPx ?? 3}
                    onChange={(e) => setDraft((prev) => ({ ...prev, borderRadiusPx: Number(e.target.value) }))}
                  />
                </div>
                <div className="pl-field">
                  <label className="pl-label">Font</label>
                  <input
                    className="pl-input"
                    value={draft.fontFamily ?? ''}
                    onChange={(e) => setDraft((prev) => ({ ...prev, fontFamily: e.target.value || undefined }))}
                    placeholder="e.g. Inter, Georgia"
                  />
                </div>
                <div className="pl-field">
                  <label className="pl-label">Background image URL</label>
                  <input
                    className="pl-input"
                    value={draft.backgroundImageUrl ?? ''}
                    onChange={(e) => setDraft((prev) => ({ ...prev, backgroundImageUrl: e.target.value || undefined }))}
                    placeholder="https://…"
                  />
                </div>
                <div className="pl-field full">
                  <label className="pl-label">Description</label>
                  <input
                    className="pl-input"
                    value={draft.description}
                    onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
                    placeholder="What does this theme change?"
                  />
                </div>
              </div>
            </Fold>

            <Fold title="All colours">
              <div className="th-color-grid">
                {MORE_PALETTE_FIELDS.map(({ key, label }) => (
                  <ColorSwatch key={key} label={label} value={draft.palette?.[key]} onChange={(v) => setPalette(key, v)} />
                ))}
              </div>
              <div className="th-fold-foot">
                <button
                  type="button"
                  className="pl-btn pl-btn-subtle"
                  onClick={() => setDraft((prev) => ({ ...prev, palette: {} }))}
                >
                  Clear all colours
                </button>
              </div>
            </Fold>

            <Fold title="More board options">
              <div className="pl-form-grid">
                <div className="pl-field">
                  <label className="pl-label">Light squares (any CSS colour)</label>
                  <input
                    className="pl-input"
                    value={draft.board?.lightSquare ?? ''}
                    onChange={(e) => setBoard({ lightSquare: e.target.value })}
                    placeholder="inherit"
                  />
                </div>
                <div className="pl-field">
                  <label className="pl-label">Dark squares (any CSS colour)</label>
                  <input
                    className="pl-input"
                    value={draft.board?.darkSquare ?? ''}
                    onChange={(e) => setBoard({ darkSquare: e.target.value })}
                    placeholder="inherit"
                  />
                </div>
                <div className="pl-field">
                  <label className="pl-label">Last move highlight</label>
                  <input
                    className="pl-input"
                    value={draft.board?.lastMove ?? ''}
                    onChange={(e) => setBoard({ lastMove: e.target.value })}
                    placeholder="rgba(155, 63, 224, 0.34)"
                  />
                </div>
                <div className="pl-field">
                  <label className="pl-label">Board image URL</label>
                  <input
                    className="pl-input"
                    value={draft.board?.boardImageUrl ?? ''}
                    onChange={(e) => setBoard({ boardImageUrl: e.target.value })}
                    placeholder="https://…"
                  />
                </div>
              </div>
              <div className="th-fold-foot">
                <button
                  type="button"
                  className="pl-btn pl-btn-subtle"
                  onClick={() => setDraft((prev) => ({ ...prev, board: undefined }))}
                >
                  Clear board
                </button>
              </div>
            </Fold>

            <Fold
              title="Pieces"
              hint={
                Object.keys(draft.pieces?.images ?? {}).length > 0
                  ? `${Object.keys(draft.pieces?.images ?? {}).length} set`
                  : undefined
              }
            >
              <div className="th-fold-tools">
                <label className="th-inline-field">
                  <span>Apply to</span>
                  <select
                    className="pl-select pl-select-auto"
                    value={pieceScope}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        pieces: { scope: e.target.value as PieceScope, images: { ...(prev.pieces?.images ?? {}) } },
                      }))
                    }
                  >
                    <option value="both">Both sides</option>
                    <option value="self">Only mine</option>
                    <option value="opponent">Only my opponent&apos;s</option>
                    <option value="none">Off</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="pl-btn pl-btn-subtle"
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
                  Load Amethyst pieces
                </button>
                <button
                  type="button"
                  className="pl-btn pl-btn-subtle"
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, pieces: { scope: prev.pieces?.scope ?? 'both', images: {} } }))
                  }
                >
                  Clear all
                </button>
              </div>

              <div className="th-piece-grid">
                {ALL_PIECE_KEYS.map((pk) => {
                  const img = draft.pieces?.images?.[pk] ?? '';
                  const meta = PIECE_KEY_META[pk];
                  const embedded = img.startsWith('data:');
                  return (
                    <div key={pk} className="th-piece-card">
                      <div className="th-piece-preview">{img ? <img src={img} alt={meta.label} /> : <span>{pk}</span>}</div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="th-piece-name">{meta.label}</div>
                        <input
                          className="pl-input pl-input-sm"
                          style={embedded ? { opacity: 0.8, cursor: 'default' } : undefined}
                          value={embedded ? '(uploaded image)' : img}
                          readOnly={embedded}
                          title={embedded ? 'Uploaded image. Upload to replace or clear to remove.' : 'Image URL'}
                          onChange={(e) => {
                            if (embedded) return;
                            setDraft((prev) => ({
                              ...prev,
                              pieces: {
                                scope: prev.pieces?.scope ?? 'both',
                                images: { ...(prev.pieces?.images ?? {}), [pk]: e.target.value },
                              },
                            }));
                          }}
                          placeholder="https://… or upload"
                        />
                        <div className="th-piece-actions">
                          <label className="pl-btn pl-btn-subtle" title="Upload image">
                            <IconUpload size={12} /> Upload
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
                              onClick={() =>
                                setDraft((prev) => {
                                  const nextImgs = { ...(prev.pieces?.images ?? {}) };
                                  delete nextImgs[pk];
                                  return { ...prev, pieces: { scope: prev.pieces?.scope ?? 'both', images: nextImgs } };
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
            </Fold>

            <Fold title="Sounds" hint={soundCount > 0 ? `${soundCount} set` : undefined}>
              <div className="th-fold-tools">
                <label className="th-inline-field">
                  <span>Load preset</span>
                  <select
                    className="pl-select pl-select-auto"
                    value=""
                    onChange={(e) => {
                      const v = e.target.value;
                      const src =
                        v === 'thuds'
                          ? { preset: 'thuds' as const, volume: 1.0, pack: HEAVY_THUDS_SOUND_PACK }
                          : v === 'retro-8bit'
                          ? { preset: 'retro-8bit' as const, volume: 0.9, pack: RETRO_8BIT_SOUND_PACK }
                          : v === 'anime-meme'
                          ? { preset: 'anime-meme' as const, volume: 1.0, pack: ANIME_MEME_SOUND_PACK }
                          : null;
                      if (!src) return;
                      setDraft((prev) => ({
                        ...prev,
                        sounds: { preset: src.preset, volume: src.volume, clips: { ...(src.pack.sounds?.clips ?? {}) } },
                      }));
                    }}
                  >
                    <option value="" disabled>
                      Choose…
                    </option>
                    <option value="thuds">Heavy thuds</option>
                    <option value="retro-8bit">Retro 8-bit</option>
                    <option value="anime-meme">Anime / meme</option>
                  </select>
                </label>
                {themeHasSoundMod(draft) && (
                  <>
                    <button
                      type="button"
                      className="pl-btn pl-btn-subtle"
                      onClick={() => previewSoundPack(draft.sounds!.clips, draft.sounds!.volume ?? 1.0)}
                    >
                      <IconPlay size={12} /> Preview
                    </button>
                    <button
                      type="button"
                      className="pl-btn pl-btn-subtle"
                      title="Save just the sounds as their own pack"
                      onClick={() => {
                        detachSoundPack(draft);
                        onSwitchMode('manager');
                      }}
                    >
                      Save sounds separately
                    </button>
                    <button
                      type="button"
                      className="pl-btn pl-btn-subtle"
                      onClick={() => setDraft((prev) => ({ ...prev, sounds: { volume: 1.0, clips: {} } }))}
                    >
                      Clear all
                    </button>
                  </>
                )}
              </div>

              <div className="th-sound-grid">
                {ALL_SOUND_KEYS.map((sk) => {
                  const clip: SoundClipSource | undefined = draft.sounds?.clips?.[sk];
                  const meta = SOUND_KEY_META[sk];
                  const hasClip = Boolean(clip && (clip.url || clip.synth));
                  return (
                    <div key={sk} className="th-sound-card">
                      <div className="th-sound-head">
                        <strong title={meta.description}>{meta.label}</strong>
                        {hasClip &&
                          iconBtn('Play', <IconPlay size={12} />, () => previewSoundClip(clip!, draft.sounds?.volume ?? 1.0))}
                      </div>
                      <select
                        className="pl-select pl-input-sm"
                        value={clip?.synth ?? ''}
                        onChange={(e) => {
                          const val = e.target.value as SoundSynthId | '';
                          setDraft((prev) => {
                            const nextClips = { ...(prev.sounds?.clips ?? {}) };
                            if (!val) {
                              if (nextClips[sk]?.url) nextClips[sk] = { url: nextClips[sk]!.url };
                              else delete nextClips[sk];
                            } else {
                              nextClips[sk] = { ...(nextClips[sk] ?? {}), synth: val };
                            }
                            return {
                              ...prev,
                              sounds: { preset: prev.sounds?.preset, volume: prev.sounds?.volume ?? 1.0, clips: nextClips },
                            };
                          });
                        }}
                      >
                        <option value="">{clip?.url ? 'Uploaded audio' : 'Default'}</option>
                        {SYNTH_FAMILIES.map(({ family, label }) => (
                          <optgroup key={family} label={label}>
                            {(Object.keys(SOUND_SYNTH_META) as SoundSynthId[])
                              .filter((id) => SOUND_SYNTH_META[id].family === family)
                              .map((id) => (
                                <option key={id} value={id}>
                                  {SOUND_SYNTH_META[id].label}
                                </option>
                              ))}
                          </optgroup>
                        ))}
                      </select>
                      <div className="th-piece-actions">
                        <label className="pl-btn pl-btn-subtle" title="Upload MP3/WAV/OGG">
                          <IconUpload size={12} /> {clip?.url ? 'Replace' : 'Upload'}
                          <input
                            type="file"
                            accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/webm"
                            style={{ display: 'none' }}
                            onChange={(ev) => handleSoundFileUpload(sk, ev)}
                          />
                        </label>
                        {hasClip && (
                          <button
                            type="button"
                            className="pl-btn pl-btn-subtle"
                            onClick={() =>
                              setDraft((prev) => {
                                const nextClips = { ...(prev.sounds?.clips ?? {}) };
                                delete nextClips[sk];
                                return {
                                  ...prev,
                                  sounds: { preset: prev.sounds?.preset, volume: prev.sounds?.volume ?? 1.0, clips: nextClips },
                                };
                              })
                            }
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Fold>

            <Fold title="Custom CSS">
              <textarea
                className="pl-textarea pl-mono"
                style={{ minHeight: 120 }}
                value={draft.customCss ?? ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, customCss: e.target.value }))}
                placeholder="/* Optional CSS for lichess.org and Outpost */"
              />
              {draftCssDiagnostics.warnings.length > 0 && (
                <div className="pl-banner pl-banner-info" style={{ marginTop: 8, marginBottom: 0 }}>
                  <div>Some rules will be skipped: {draftCssDiagnostics.warnings.join(' · ')}</div>
                </div>
              )}
              <p className="pl-setting-desc">
                <a href={THEME_DOCS_URL} target="_blank" rel="noreferrer" onClick={openThemeDocs}>
                  Theme guide
                </a>
              </p>
            </Fold>
          </div>

          <div className="th-studio-foot">
            <button type="button" className="pl-btn pl-btn-subtle" onClick={() => onSwitchMode('manager')}>
              <IconArrowLeft size={13} /> Installed
            </button>
            <span style={{ flex: 1 }} />
            <button type="button" className="pl-btn" onClick={handleExportDraftZip}>
              <IconDownload size={13} /> Export
            </button>
            <button type="button" className="pl-btn pl-btn-primary" onClick={handleSaveDraftTheme}>
              Save &amp; use
            </button>
          </div>
        </div>
        {renderContextMenu()}
      </div>
    );
  }

  // ===== BROWSE =====
  return (
    <div>
      {header(
        <button type="button" className="pl-btn" onClick={() => openInStudio(AMETHYST_MIST_THEME, false)}>
          <IconPlus size={13} /> Create
        </button>
      )}

      <div className="pl-box-body">
        <div className="pl-dir-toolbar">
          <div className="pl-search">
            <IconSearch size={14} />
            <input
              className="pl-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search themes"
            />
          </div>
          <div className="pl-segmented" role="tablist">
            {(
              [
                ['all', 'All'],
                ['light', 'Light'],
                ['dark', 'Dark'],
                ['pieces', 'Pieces'],
                ['sounds', 'Sounds'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={filter === id}
                className={`pl-seg ${filter === id ? 'active' : ''}`}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="th-grid">
          {filteredCatalog.map((theme) => {
            const soundCount = countSoundClips(theme);
            const isActive = isPackInUse(theme);
            const isInstalled = installedIdSet.has(theme.id);
            return (
              <article
                key={theme.id}
                className={`th-card ${isActive ? 'active' : ''}`}
                onContextMenu={(e) => openPackContextMenu(e, theme)}
              >
                {renderPreviewStrip(theme)}
                <div className="th-card-body">
                  <div className="pl-row-head">
                    <div>
                      <h3 className="pl-row-title">{theme.name}</h3>
                      <div className="pl-row-meta">
                        by {theme.author}
                        {describePack(theme) ? ` · ${describePack(theme)}` : ''}
                      </div>
                    </div>
                  </div>
                  <p className="pl-row-desc">{theme.description}</p>
                  <div className="th-card-actions">
                    {isActive ? (
                      <span className="th-in-use">
                        <IconCheck size={13} /> In use
                      </span>
                    ) : (
                      <button type="button" className="pl-btn pl-btn-primary" onClick={() => installCatalogPack(theme, true)}>
                        {isInstalled ? 'Use' : 'Install'}
                      </button>
                    )}
                    {!isInstalled && !isActive && (
                      <button
                        type="button"
                        className="pl-btn pl-btn-subtle"
                        title="Add to Installed without using it yet"
                        onClick={() => installCatalogPack(theme, false)}
                      >
                        Add only
                      </button>
                    )}
                    <span style={{ flex: 1 }} />
                    {soundCount > 0 &&
                      theme.sounds?.clips &&
                      iconBtn('Preview sounds', <IconPlay size={13} />, () =>
                        previewSoundPack(theme.sounds!.clips, theme.sounds!.volume ?? 1.0)
                      )}
                    {iconBtn('Download .zip', <IconDownload size={13} />, () => downloadThemeZip(theme))}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {filteredCatalog.length === 0 && filteredCommunity.length === 0 && (
          <p className="pl-dir-note">No themes match.</p>
        )}

        {community && filter === 'all' && (filteredCommunity.length > 0 || community.loading) && (
          <>
            <h2 className="th-section-heading th-group-heading">Community themes</h2>
            {community.loading && filteredCommunity.length === 0 && <p className="pl-dir-note">Loading…</p>}
            <div className="pl-list pl-list-boxed">
              {filteredCommunity.map((entry) => {
                const m = entry.manifest;
                const installed = community.installed.find((p) => p.manifest.id === m.id);
                const hasUpdate = Boolean(installed && installed.manifest.version !== m.version);
                const busy = community.busyId === m.id;
                return (
                  <article key={m.id} className="pl-row">
                    <div className="pl-row-head">
                      <div>
                        <h3 className="pl-row-title">{m.name}</h3>
                        <div className="pl-row-meta" title={m.id}>
                          by {m.author} · v{m.version}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`pl-btn ${installed && !hasUpdate ? '' : 'pl-btn-primary'}`}
                        disabled={busy || (Boolean(installed) && !hasUpdate)}
                        onClick={() => community.onInstall(entry)}
                      >
                        {busy ? 'Installing…' : installed ? (hasUpdate ? 'Update' : 'Installed') : 'Install'}
                      </button>
                    </div>
                    <p className="pl-row-desc">{m.description}</p>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </div>
      {renderContextMenu()}
    </div>
  );
};
