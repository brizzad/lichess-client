import type React from 'react';
import type {
  AvatarSettings,
  InstalledPlugin,
  LccAccount,
  PluginRegistry,
  PluginRegistryEntry,
  PluginSubmissionInput,
} from '@lichessreview/review-core';
import type { ThemeViewMode } from './ThemeBrowser';

export interface DesktopBridge {
  backToLichess?: () => void;
  openReview?: (gameId?: string) => void;
  openPlugins?: (tab?: 'installed' | 'directory' | 'submit' | 'settings') => void;
  openPluginPage?: (pluginId: string) => void;
}

export interface DesktopPluginsBridge {
  list: () => Promise<InstalledPlugin[]>;
  isEnabled: (id: string) => Promise<boolean>;
  toggle: (id: string, enabled: boolean) => Promise<InstalledPlugin[]>;
  installFromFolder: () => Promise<{ ok: boolean; canceled?: boolean; error?: string; plugins: InstalledPlugin[] }>;
  importLcc: () => Promise<{ ok: boolean; canceled?: boolean; error?: string; plugins: InstalledPlugin[] }>;
  exportLcc: (id: string) => Promise<{ ok: boolean; canceled?: boolean; path?: string; error?: string }>;
  getLccAccount: () => Promise<LccAccount | null>;
  signInWithLichess: () => Promise<{ ok: boolean; account?: LccAccount; error?: string }>;
  signOutLcc: () => Promise<{ ok: boolean }>;
  setLccAvatar?: (dataUrl: string) => Promise<{
    ok: boolean;
    account?: LccAccount;
    syncedToServer?: boolean;
    warning?: string;
    error?: string;
  }>;
  removeLccAvatar?: () => Promise<{ ok: boolean; account?: LccAccount; error?: string }>;
  getAvatarSettings?: () => Promise<AvatarSettings>;
  setAvatarSettings?: (settings: Partial<AvatarSettings>) => Promise<AvatarSettings>;
  installFromRegistry: (
    entry: PluginRegistryEntry
  ) => Promise<{ ok: boolean; plugin?: InstalledPlugin; error?: string; plugins: InstalledPlugin[] }>;
  scaffoldPlugin: (
    input: PluginSubmissionInput
  ) => Promise<{ ok: boolean; plugin?: InstalledPlugin; error?: string; plugins: InstalledPlugin[] }>;
  uninstall: (id: string) => Promise<{ ok: boolean; error?: string; plugins: InstalledPlugin[] }>;
  openFolder: (id: string) => Promise<boolean>;
  inspectBackground?: (id: string) => Promise<boolean>;
  getRegistry: (includeRemote?: boolean) => Promise<PluginRegistry>;
  openExternal: (url: string) => Promise<boolean>;
  openPluginPage: (pluginId: string) => void;
  onPluginsChanged?: (cb: (plugins: InstalledPlugin[]) => void) => () => void;
}

/** Desktop-only: likes need the Lichess sign-in, which lives in the desktop app. */
export interface CommunityBridge {
  getMyLikes: () => Promise<{ ok: boolean; data?: { liked: string[] }; error?: string }>;
  setLike: (id: string, liked: boolean) => Promise<{ ok: boolean; error?: string }>;
}

declare global {
  interface Window {
    lichessReviewDesktop?: DesktopBridge;
    lichessClientPlugins?: DesktopPluginsBridge;
    outpostCommunity?: CommunityBridge;
  }
}

export type ActiveSection = 'plugins' | 'themes' | 'settings' | 'report' | 'staff';
export type ActiveTab = 'installed' | 'directory' | 'submit';
export type ThemeTab = ThemeViewMode;

/** Status message shown at the top of the plugins page. */
export interface Banner {
  kind: 'info' | 'success' | 'error';
  text: string;
}

export type SetBanner = (banner: Banner | null) => void;

/** Opens a link through the desktop app when available (otherwise the default link behavior applies). */
export type OpenLinkHandler = (e: React.MouseEvent<HTMLAnchorElement>, url: string) => void;
