import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  GAME_REVIEW_PLUGIN_ID,
  buildEasyPluginApiRuntimeScript,
  buildLichessAvatarInjectorScript,
  buildPluginInjectionScript,
  isSafeHttpsUrl,
  type AvatarSettings,
  type PluginSubmissionInput,
} from '@lichessreview/review-core';
import { LccAuthManager } from './lccAuth';
import { PluginManager } from './pluginManager';
import { checkForUpdatesManual, initAutoUpdater } from './updater';

const APP_NAME = 'Outpost';
const REVIEW_SCHEME = 'lichessclient';
const REVIEW_HOST = 'app';
const PLUGIN_HOST = 'plugin';
const LICHESS_URL = 'https://lichess.org';
const MAIN_PARTITION = 'persist:lichess';

// The app was called "Lichess Client" before it became Outpost. Electron names the
// data folder after productName, so pin it to the old folder: renaming it would
// log users out and drop their plugins, themes and settings.
app.setPath('userData', path.join(app.getPath('appData'), 'Lichess Client'));

protocol.registerSchemesAsPrivileged([
  {
    scheme: REVIEW_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

let mainWindow: BrowserWindow | null = null;
let lastLichessUrl = LICHESS_URL;
let pluginManager: PluginManager | null = null;
let lccAuth: LccAuthManager | null = null;
interface SavedActiveTheme {
  themeId: string;
  mode: 'dark' | 'light';
  lichessCss: string;
  clientGuiCss: string;
}

const insertedCssKeys = new Map<string, string>();
const loadedScriptIds = new Set<string>();
let activeThemeCssKey: string | null = null;
let cachedActiveTheme: SavedActiveTheme | null = null;

function getActiveThemeFilePath(): string {
  return path.join(app.getPath('userData'), 'active-theme.json');
}

function loadSavedActiveTheme(): SavedActiveTheme | null {
  if (cachedActiveTheme) return cachedActiveTheme;
  try {
    const file = getActiveThemeFilePath();
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<SavedActiveTheme>;
    if (
      typeof parsed.themeId === 'string' &&
      typeof parsed.lichessCss === 'string' &&
      typeof parsed.clientGuiCss === 'string'
    ) {
      cachedActiveTheme = {
        themeId: parsed.themeId,
        mode: parsed.mode === 'light' ? 'light' : 'dark',
        lichessCss: parsed.lichessCss,
        clientGuiCss: parsed.clientGuiCss,
      };
      return cachedActiveTheme;
    }
  } catch {
    // ignore corrupt theme file
  }
  return null;
}

let navigationSeq = 0;

function isLichessUrl(raw: string): boolean {
  try {
    return new URL(raw).origin === LICHESS_URL;
  } catch {
    return false;
  }
}

async function syncActiveThemeToMainWindow(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const seq = navigationSeq;
  const currentUrl = mainWindow.webContents.getURL();
  const isLichess = isLichessUrl(currentUrl);
  const isApp = currentUrl.startsWith(`${REVIEW_SCHEME}://${REVIEW_HOST}/`);
  if (!isLichess && !isApp) return;

  if (activeThemeCssKey) {
    const prevKey = activeThemeCssKey;
    activeThemeCssKey = null;
    try {
      await mainWindow.webContents.removeInsertedCSS(prevKey);
    } catch {
      // ignore stale key after navigation
    }
  }
  if (seq !== navigationSeq || !mainWindow || mainWindow.isDestroyed()) return;

  const theme = loadSavedActiveTheme();
  if (!theme) return;
  const css = isLichess ? theme.lichessCss : theme.clientGuiCss;
  if (!css || !css.trim()) return;
  try {
    const key = await mainWindow.webContents.insertCSS(css);
    if (seq !== navigationSeq || !mainWindow || mainWindow.isDestroyed()) {
      void mainWindow?.webContents.removeInsertedCSS(key).catch(() => {});
      return;
    }
    activeThemeCssKey = key;
  } catch {
    // ignore injection error on navigation
  }
}

async function syncAvatarsToMainWindow(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const currentUrl = mainWindow.webContents.getURL();
  if (!isLichessUrl(currentUrl)) return;

  const auth = getLccAuth();
  const settings = auth.getAvatarSettings();
  const account = auth.getAccount();
  const selfUrl = account?.avatarUrl || account?.avatarDataUrl;
  const script = buildLichessAvatarInjectorScript({
    enabled: settings.enabled,
    showBadges: settings.showBadges !== false,
    serviceUrl: settings.serviceUrl,
    selfAvatar:
      account && (selfUrl || (account.badges && account.badges.length > 0))
        ? {
            username: account.lichessId || account.username,
            url: selfUrl || '',
            badges: account.badges,
          }
        : null,
  });
  try {
    await mainWindow.webContents.executeJavaScript(script, false);
  } catch {
    // ignore injection error on navigation
  }
}

function getReviewAssetsDir(): string {
  return path.resolve(__dirname, '..', 'app-assets', 'review');
}

function getBundledPluginsCatalogDir(): string {
  return path.resolve(__dirname, '..', 'app-assets', 'plugins-catalog');
}

function getAppIconPath(): string {
  return path.resolve(__dirname, '..', 'app-assets', 'icon-512.png');
}

function getPluginManager(): PluginManager {
  if (!pluginManager) {
    pluginManager = new PluginManager(getBundledPluginsCatalogDir());
  }
  return pluginManager;
}

function getLccAuth(): LccAuthManager {
  if (!lccAuth) {
    lccAuth = new LccAuthManager(MAIN_PARTITION);
  }
  return lccAuth;
}

function createReviewProtocolHandler(): (request: GlobalRequest) => Response {
  const assetsDir = getReviewAssetsDir();

  return (request: GlobalRequest): Response => {
    try {
      const url = new URL(request.url);

      // Serve user-installed plugin assets via lichessclient://plugin/<pluginId>/<path>
      if (url.hostname === PLUGIN_HOST) {
        const segments = decodeURIComponent(url.pathname).split('/').filter(Boolean);
        const pluginId = segments[0];
        const relPath = segments.slice(1).join('/') || 'index.html';
        if (!pluginId) {
          return new Response('Not Found', { status: 404 });
        }
        const fullPath = getPluginManager().resolvePluginAssetFile(pluginId, relPath);
        if (!fullPath) {
          return new Response('Not Found', { status: 404 });
        }
        const ext = path.extname(fullPath).toLowerCase();
        const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
        const data = fs.readFileSync(fullPath);
        return new Response(data, {
          status: 200,
          headers: {
            'Content-Type': mime,
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy':
              "default-src 'self' 'unsafe-inline' data:; script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'",
          },
        });
      }

      // Built-in app pages via lichessclient://app/<path>
      let reqPath = decodeURIComponent(url.pathname);
      if (reqPath === '/' || !reqPath) {
        reqPath = '/review.html';
      }
      const normalized = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
      const fullPath = path.join(assetsDir, normalized);

      // Strict path containment check
      if (!fullPath.startsWith(assetsDir + path.sep) && fullPath !== assetsDir) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        return new Response('Not Found', { status: 404 });
      }

      const ext = path.extname(fullPath).toLowerCase();
      const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
      const data = fs.readFileSync(fullPath);

      const headers: Record<string, string> = {
        'Content-Type': mime,
        'Cache-Control': ext === '.wasm' || ext === '.mp3' ? 'public, max-age=86400' : 'no-cache',
      };
      if (normalized === '/plugins.html' || normalized === 'plugins.html') {
        headers['X-Frame-Options'] = 'DENY';
        headers['Content-Security-Policy'] = "frame-ancestors 'none'";
      }

      return new Response(data, {
        status: 200,
        headers,
      });
    } catch {
      return new Response('Internal Error', { status: 500 });
    }
  };
}

function registerReviewProtocol(): void {
  const handler = createReviewProtocolHandler();

  // Register on the persistent window partition (where mainWindow runs) AND defaultSession
  // so custom lichessclient:// URLs are always handled in-app and never handed off to the OS browser.
  session.fromPartition(MAIN_PARTITION).protocol.handle(REVIEW_SCHEME, handler);
  protocol.handle(REVIEW_SCHEME, handler);
}

function rememberLichessUrl(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const currentUrl = mainWindow.webContents.getURL();
  if (isLichessUrl(currentUrl)) {
    lastLichessUrl = currentUrl;
  }
}

function openPluginsManager(
  tab?: 'installed' | 'directory' | 'submit' | 'themes' | 'settings',
  notice?: string
): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (!mainWindow) return;

  rememberLichessUrl();

  const params = new URLSearchParams();
  if (tab) params.set('tab', tab);
  if (notice) params.set('notice', notice);
  const qs = params.toString();
  const targetUrl = `${REVIEW_SCHEME}://${REVIEW_HOST}/plugins.html${qs ? `?${qs}` : ''}`;

  mainWindow.loadURL(targetUrl);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function openReviewInMainWindow(gameId?: string): void {
  if (!getPluginManager().isPluginEnabled(GAME_REVIEW_PLUGIN_ID)) {
    openPluginsManager('installed', 'game-review-disabled');
    return;
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (!mainWindow) return;

  rememberLichessUrl();

  const cleanId = gameId && /^[a-zA-Z0-9]{8}$/.test(gameId) ? gameId : '';
  const targetUrl = cleanId
    ? `${REVIEW_SCHEME}://${REVIEW_HOST}/review.html?gameId=${encodeURIComponent(cleanId)}`
    : `${REVIEW_SCHEME}://${REVIEW_HOST}/review.html`;

  mainWindow.loadURL(targetUrl);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function openPluginPage(pluginId: string): void {
  if (pluginId === GAME_REVIEW_PLUGIN_ID) {
    openReviewInMainWindow();
    return;
  }
  const pm = getPluginManager();
  const plugin = pm.listPlugins().find((p) => p.manifest.id === pluginId);
  if (!plugin || !plugin.enabled || !plugin.manifest.entry?.page) {
    return;
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (!mainWindow) return;

  rememberLichessUrl();
  const pageRel = plugin.manifest.entry.page.replace(/^\/+/, '');
  const targetUrl = `${REVIEW_SCHEME}://${PLUGIN_HOST}/${encodeURIComponent(pluginId)}/${pageRel}`;
  mainWindow.loadURL(targetUrl);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function backToLichess(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  const target = isLichessUrl(lastLichessUrl) ? lastLichessUrl : LICHESS_URL;
  mainWindow.loadURL(target);
  mainWindow.focus();
}

async function syncLichessPluginInjections(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const seq = navigationSeq;
  const currentUrl = mainWindow.webContents.getURL();
  const isLichess = isLichessUrl(currentUrl);
  const isReviewPage = currentUrl.startsWith(`${REVIEW_SCHEME}://${REVIEW_HOST}/review.html`);
  if (!isLichess && !isReviewPage) return;

  const active = isLichess
    ? getPluginManager().getActiveLichessInjections()
    : getPluginManager().getActiveReviewInjections();
  const activeIds = new Set(active.map((a) => a.id));

  // Remove CSS for disabled/uninstalled plugins
  for (const [id, key] of Array.from(insertedCssKeys.entries())) {
    if (!activeIds.has(id)) {
      insertedCssKeys.delete(id);
      try {
        await mainWindow.webContents.removeInsertedCSS(key);
      } catch {
        // page may have navigated
      }
      if (seq !== navigationSeq || !mainWindow || mainWindow.isDestroyed()) return;
    }
  }

  // Clean up Easy Scripting API resources for disabled/uninstalled script plugins
  for (const id of Array.from(loadedScriptIds.values())) {
    if (!activeIds.has(id)) {
      loadedScriptIds.delete(id);
      try {
        await mainWindow.webContents.executeJavaScript(
          `window.__lichessClientCleanupEasyApi && window.__lichessClientCleanupEasyApi(${JSON.stringify(id)});`
        );
      } catch {
        // page may have navigated
      }
      if (seq !== navigationSeq || !mainWindow || mainWindow.isDestroyed()) return;
    }
  }

  // Ensure the optional Easy Scripting API runtime (LC / LichessPlugin) is available if any script plugin is active
  if (active.some((a) => Boolean(a.script))) {
    try {
      await mainWindow.webContents.executeJavaScript(buildEasyPluginApiRuntimeScript());
    } catch {
      // ignore injection error on navigation
    }
    if (seq !== navigationSeq || !mainWindow || mainWindow.isDestroyed()) return;
  }

  // Insert CSS & run scripts for active plugins
  for (const item of active) {
    if (seq !== navigationSeq || !mainWindow || mainWindow.isDestroyed()) return;
    if (item.css && !insertedCssKeys.has(item.id)) {
      try {
        const key = await mainWindow.webContents.insertCSS(item.css);
        if (seq !== navigationSeq || !mainWindow || mainWindow.isDestroyed()) {
          void mainWindow?.webContents.removeInsertedCSS(key).catch(() => {});
          return;
        }
        insertedCssKeys.set(item.id, key);
      } catch {
        // ignore injection error on navigation
      }
    }
    if (item.script) {
      // Fair-play gate + per-plugin API (permissions enforced) — see buildPluginInjectionScript.
      const wrapped = buildPluginInjectionScript({
        id: item.id,
        script: item.script,
        permissions: item.permissions,
        allowDuringLiveGames: isLichess && item.allowDuringLiveGames,
      });
      try {
        await mainWindow.webContents.executeJavaScript(wrapped);
        if (seq === navigationSeq) {
          loadedScriptIds.add(item.id);
        }
      } catch {
        // ignore execution error
      }
    }
  }
}

function notifyPluginsChanged(): void {
  buildAppMenu();
  const plugins = getPluginManager().listPlugins();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('plugins:state-changed', plugins);
    void syncLichessPluginInjections();
  }
}

async function promptInstallPluginFolder(): Promise<{
  ok: boolean;
  canceled?: boolean;
  error?: string;
}> {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const pickerOpts: Electron.OpenDialogOptions = {
    title: 'Select Plugin Folder (containing manifest.json)',
    properties: ['openDirectory'],
  };
  const result = win
    ? await dialog.showOpenDialog(win, pickerOpts)
    : await dialog.showOpenDialog(pickerOpts);

  if (result.canceled || !result.filePaths[0]) {
    return { ok: false, canceled: true };
  }

  try {
    getPluginManager().installFromFolder(result.filePaths[0], 'local');
    notifyPluginsChanged();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to install plugin.' };
  }
}

async function promptImportLccFile(): Promise<{
  ok: boolean;
  canceled?: boolean;
  error?: string;
}> {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const pickerOpts: Electron.OpenDialogOptions = {
    title: 'Import .lcc Plugin File',
    filters: [{ name: 'Outpost Plugin (*.lcc)', extensions: ['lcc'] }],
    properties: ['openFile'],
  };
  const result = win
    ? await dialog.showOpenDialog(win, pickerOpts)
    : await dialog.showOpenDialog(pickerOpts);

  if (result.canceled || !result.filePaths[0]) {
    return { ok: false, canceled: true };
  }

  try {
    getPluginManager().importFromLccFile(result.filePaths[0]);
    notifyPluginsChanged();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to import .lcc plugin.' };
  }
}

function buildAppMenu(): void {
  const pm = getPluginManager();
  const installedPlugins = pm.listPlugins();
  const gameReviewEnabled = pm.isPluginEnabled(GAME_REVIEW_PLUGIN_ID);

  const pluginToggleItems: Electron.MenuItemConstructorOptions[] = installedPlugins.map((p) => ({
    label: p.builtin ? `${p.manifest.name} (Built-in)` : p.manifest.name,
    type: 'checkbox',
    checked: p.enabled,
    click: (menuItem) => {
      pm.togglePlugin(p.manifest.id, menuItem.checked);
      notifyPluginsChanged();
    },
  }));

  const pluginPageItems: Electron.MenuItemConstructorOptions[] = installedPlugins
    .filter((p) => p.enabled && p.manifest.entry?.page && p.manifest.id !== GAME_REVIEW_PLUGIN_ID)
    .map((p) => ({
      label: `Open ${p.manifest.name}`,
      click: () => openPluginPage(p.manifest.id),
    }));

  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: APP_NAME,
      submenu: [
        {
          label: 'Home (lichess.org)',
          accelerator: 'Alt+Home',
          click: () => mainWindow?.loadURL(LICHESS_URL),
        },
        {
          label: 'Back to Lichess',
          accelerator: 'Alt+B',
          click: () => backToLichess(),
        },
        {
          label: gameReviewEnabled ? 'Open Game Review' : 'Open Game Review (Disabled)',
          accelerator: 'CmdOrCtrl+Shift+R',
          enabled: gameReviewEnabled,
          click: () => openReviewInMainWindow(),
        },
        {
          label: 'Manage Plugins...',
          accelerator: 'CmdOrCtrl+Shift+P',
          click: () => openPluginsManager('installed'),
        },
        {
          label: 'Theme Browser...',
          click: () => openPluginsManager('themes'),
        },
        {
          label: 'Outpost Settings...',
          click: () => openPluginsManager('settings'),
        },
        { type: 'separator' },
        {
          label: 'Back',
          accelerator: 'Alt+Left',
          click: () => {
            if (mainWindow?.webContents.navigationHistory.canGoBack()) {
              mainWindow.webContents.navigationHistory.goBack();
            }
          },
        },
        {
          label: 'Forward',
          accelerator: 'Alt+Right',
          click: () => {
            if (mainWindow?.webContents.navigationHistory.canGoForward()) {
              mainWindow.webContents.navigationHistory.goForward();
            }
          },
        },
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => mainWindow?.webContents.reload(),
        },
        { type: 'separator' },
        {
          label: `Check for Updates... (v${app.getVersion()})`,
          click: () => checkForUpdatesManual(),
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Game Review',
      submenu: [
        {
          label: gameReviewEnabled ? 'Open Game Review Hub' : 'Game Review Plugin Disabled',
          accelerator: 'CmdOrCtrl+Shift+G',
          enabled: gameReviewEnabled,
          click: () => openReviewInMainWindow(),
        },
        {
          label: gameReviewEnabled ? 'Disable Game Review Plugin' : 'Enable Game Review Plugin',
          click: () => {
            pm.togglePlugin(GAME_REVIEW_PLUGIN_ID, !gameReviewEnabled);
            notifyPluginsChanged();
          },
        },
        { type: 'separator' },
        {
          label: 'Return to Lichess',
          click: () => backToLichess(),
        },
      ],
    },
    {
      label: 'Plugins',
      submenu: [
        {
          label: 'Manage Plugins...',
          accelerator: 'CmdOrCtrl+Shift+P',
          click: () => openPluginsManager('installed'),
        },
        {
          label: 'Theme Browser...',
          click: () => openPluginsManager('themes'),
        },
        {
          label: 'Outpost Settings...',
          click: () => openPluginsManager('settings'),
        },
        {
          label: 'Plugin Browser...',
          click: () => openPluginsManager('directory'),
        },
        {
          label: 'Import .lcc Plugin File...',
          click: () => {
            void promptImportLccFile().then((res) => {
              if (!res.ok && !res.canceled && res.error) {
                void dialog.showMessageBox({
                  type: 'error',
                  title: '.lcc Import Failed',
                  message: 'Could not import .lcc plugin.',
                  detail: res.error,
                });
              }
            });
          },
        },
        {
          label: 'Submit a Plugin...',
          click: () => openPluginsManager('submit'),
        },
        {
          label: 'Install Plugin from Folder...',
          click: () => {
            void promptInstallPluginFolder().then((res) => {
              if (!res.ok && !res.canceled && res.error) {
                void dialog.showMessageBox({
                  type: 'error',
                  title: 'Plugin Install Failed',
                  message: 'Could not install plugin.',
                  detail: res.error,
                });
              }
            });
          },
        },
        { type: 'separator' },
        ...pluginToggleItems,
        ...(pluginPageItems.length > 0 ? [{ type: 'separator' as const }, ...pluginPageItems] : []),
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: APP_NAME,
    icon: getAppIconPath(),
    backgroundColor: '#161512',
    webPreferences: {
      preload: path.join(__dirname, 'preload-lichess.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: MAIN_PARTITION,
    },
  });

  mainWindow.loadURL(LICHESS_URL);

  const trackLichessUrl = (_event: Electron.Event, url: string) => {
    if (isLichessUrl(url)) {
      lastLichessUrl = url;
    }
  };
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isLichessUrl(url) || url.startsWith(`${REVIEW_SCHEME}://`)) {
      return;
    }
    event.preventDefault();
    if (url.startsWith('https://')) {
      void shell.openExternal(url);
    }
  });
  mainWindow.webContents.on('did-navigate', (event, url) => {
    navigationSeq++;
    trackLichessUrl(event, url);
    insertedCssKeys.clear();
    loadedScriptIds.clear();
    activeThemeCssKey = null;
  });
  mainWindow.webContents.on('did-navigate-in-page', trackLichessUrl);
  mainWindow.webContents.on('did-finish-load', () => {
    void syncLichessPluginInjections();
    void syncActiveThemeToMainWindow();
    void syncAvatarsToMainWindow();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isLichessUrl(url) || url.startsWith(`${REVIEW_SCHEME}://`)) {
      mainWindow?.loadURL(url);
      return { action: 'deny' };
    }
    if (url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    navigationSeq++;
    insertedCssKeys.clear();
    loadedScriptIds.clear();
    mainWindow = null;
  });
}

function getSenderUrl(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): string {
  return event.senderFrame?.url ?? '';
}

function isMainFrame(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  return Boolean(event.senderFrame && event.senderFrame === event.sender.mainFrame);
}

function isAppOrigin(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  if (!isMainFrame(event)) return false;
  try {
    const u = new URL(getSenderUrl(event));
    return u.protocol === `${REVIEW_SCHEME}:` && u.hostname === REVIEW_HOST;
  } catch {
    return false;
  }
}

function isPluginsPageOrigin(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  if (!isMainFrame(event)) return false;
  try {
    const u = new URL(getSenderUrl(event));
    return (
      u.protocol === `${REVIEW_SCHEME}:` &&
      u.hostname === REVIEW_HOST &&
      u.pathname === '/plugins.html'
    );
  } catch {
    return false;
  }
}

function isPluginOrigin(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  if (!isMainFrame(event)) return false;
  try {
    const u = new URL(getSenderUrl(event));
    return u.protocol === `${REVIEW_SCHEME}:` && u.hostname === PLUGIN_HOST;
  } catch {
    return false;
  }
}

function isLichessOrigin(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  if (!isMainFrame(event)) return false;
  try {
    const u = new URL(getSenderUrl(event));
    return u.origin === LICHESS_URL;
  } catch {
    return false;
  }
}

function assertPluginsPageOrigin(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): void {
  if (!isPluginsPageOrigin(event)) {
    throw new Error('Forbidden: privileged IPC is restricted to the Client Manager page.');
  }
}

ipcMain.on('open-review', (event, rawGameId: unknown) => {
  if (!isAppOrigin(event) && !isLichessOrigin(event)) return;
  if (typeof rawGameId === 'string') {
    openReviewInMainWindow(rawGameId);
  } else {
    openReviewInMainWindow();
  }
});

ipcMain.on('back-to-lichess', (event) => {
  if (!isAppOrigin(event) && !isPluginOrigin(event)) return;
  backToLichess();
});

ipcMain.on('open-plugins', (event, tab: unknown) => {
  if (!isAppOrigin(event) && !isLichessOrigin(event)) return;
  const cleanTab =
    tab === 'directory' ||
    tab === 'submit' ||
    tab === 'installed' ||
    tab === 'themes' ||
    tab === 'settings'
      ? tab
      : 'installed';
  openPluginsManager(cleanTab);
});

ipcMain.handle('themes:sync-active', async (event, payload: unknown) => {
  assertPluginsPageOrigin(event);
  if (!payload || typeof payload !== 'object') return false;
  const obj = payload as Record<string, unknown>;
  const themeId = typeof obj.themeId === 'string' ? obj.themeId : 'lichess-default';
  const mode = obj.mode === 'light' ? 'light' : 'dark';
  const lichessCss = typeof obj.lichessCss === 'string' ? obj.lichessCss : '';
  const clientGuiCss = typeof obj.clientGuiCss === 'string' ? obj.clientGuiCss : '';
  cachedActiveTheme = { themeId, mode, lichessCss, clientGuiCss };
  try {
    fs.writeFileSync(getActiveThemeFilePath(), JSON.stringify(cachedActiveTheme), 'utf-8');
  } catch {
    // ignore write error
  }
  await syncActiveThemeToMainWindow();
  return true;
});

ipcMain.on('open-plugin-page', (event, pluginId: unknown) => {
  if (!isAppOrigin(event)) return;
  if (typeof pluginId === 'string') {
    openPluginPage(pluginId);
  }
});

ipcMain.handle('plugins:list', (event) => {
  assertPluginsPageOrigin(event);
  return getPluginManager().listPlugins();
});

ipcMain.handle('plugins:is-enabled', (event, id: unknown) => {
  if (!isAppOrigin(event) && !isLichessOrigin(event)) return false;
  if (typeof id !== 'string') return false;
  return getPluginManager().isPluginEnabled(id);
});

ipcMain.handle('plugins:toggle', (event, id: unknown, enabled: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof id !== 'string' || typeof enabled !== 'boolean') {
    throw new Error('Invalid toggle arguments.');
  }
  getPluginManager().togglePlugin(id, enabled);
  notifyPluginsChanged();
  return getPluginManager().listPlugins();
});

ipcMain.handle('plugins:install-folder', async (event) => {
  assertPluginsPageOrigin(event);
  const res = await promptInstallPluginFolder();
  return {
    ...res,
    plugins: getPluginManager().listPlugins(),
  };
});

ipcMain.handle('plugins:import-lcc', async (event) => {
  assertPluginsPageOrigin(event);
  const res = await promptImportLccFile();
  return {
    ...res,
    plugins: getPluginManager().listPlugins(),
  };
});

ipcMain.handle('plugins:export-lcc', async (event, id: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof id !== 'string') {
    return { ok: false, error: 'Invalid plugin ID.' };
  }
  const account = getLccAuth().getAccount();
  if (!account) {
    return { ok: false, error: 'Sign in to your LCC account with Lichess before exporting a .lcc plugin.' };
  }
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const saveOpts: Electron.SaveDialogOptions = {
    title: 'Export Plugin as .lcc File',
    defaultPath: `${id}.lcc`,
    filters: [{ name: 'Outpost Plugin (*.lcc)', extensions: ['lcc'] }],
  };
  const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
  if (res.canceled || !res.filePath) {
    return { ok: false, canceled: true };
  }
  try {
    const outPath = getPluginManager().exportToLccFile(id, res.filePath, account);
    return { ok: true, path: outPath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to export .lcc file.' };
  }
});

ipcMain.handle('lcc:get-account', (event) => {
  assertPluginsPageOrigin(event);
  return getLccAuth().getAccount();
});

ipcMain.handle('lcc:sign-in', async (event) => {
  assertPluginsPageOrigin(event);
  try {
    const account = await getLccAuth().signInWithLichess(mainWindow);
    void syncAvatarsToMainWindow();
    return { ok: true, account };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Lichess sign-in failed.' };
  }
});

ipcMain.handle('lcc:sign-out', (event) => {
  assertPluginsPageOrigin(event);
  getLccAuth().signOut();
  void syncAvatarsToMainWindow();
  return { ok: true };
});

ipcMain.handle('lcc:set-avatar', async (event, dataUrl: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof dataUrl !== 'string') {
    return { ok: false, error: 'Invalid avatar image data.' };
  }
  const res = await getLccAuth().setAvatar(dataUrl);
  if (res.ok) {
    void syncAvatarsToMainWindow();
  }
  return res;
});

ipcMain.handle('lcc:remove-avatar', async (event) => {
  assertPluginsPageOrigin(event);
  const res = await getLccAuth().removeAvatar();
  if (res.ok) {
    void syncAvatarsToMainWindow();
  }
  return res;
});

ipcMain.handle('lcc:get-avatar-settings', (event) => {
  assertPluginsPageOrigin(event);
  return getLccAuth().getAvatarSettings();
});

ipcMain.handle('lcc:set-avatar-settings', (event, partial: unknown) => {
  assertPluginsPageOrigin(event);
  const input = partial && typeof partial === 'object' ? (partial as Partial<AvatarSettings>) : {};
  const next = getLccAuth().setAvatarSettings(input);
  void syncAvatarsToMainWindow();
  return next;
});

ipcMain.handle('plugins:install-registry', async (event, entry: unknown) => {
  assertPluginsPageOrigin(event);
  // Only the plugin ID is taken from the page; everything else comes from the registry
  // the main process loads itself (see PluginManager.installFromRegistry).
  const pluginId =
    typeof entry === 'string'
      ? entry
      : (entry as { manifest?: { id?: unknown } } | null)?.manifest?.id;
  if (typeof pluginId !== 'string' || !pluginId) {
    return { ok: false, error: 'Invalid plugin ID.', plugins: getPluginManager().listPlugins() };
  }
  try {
    const installed = await getPluginManager().installFromRegistry(pluginId);
    notifyPluginsChanged();
    return {
      ok: true,
      plugin: installed,
      plugins: getPluginManager().listPlugins(),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to install registry plugin.',
      plugins: getPluginManager().listPlugins(),
    };
  }
});

ipcMain.handle('plugins:scaffold', (event, input: unknown) => {
  assertPluginsPageOrigin(event);
  try {
    const installed = getPluginManager().scaffoldPlugin(input as PluginSubmissionInput);
    notifyPluginsChanged();
    return {
      ok: true,
      plugin: installed,
      plugins: getPluginManager().listPlugins(),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to create starter plugin.',
      plugins: getPluginManager().listPlugins(),
    };
  }
});

ipcMain.handle('plugins:uninstall', (event, id: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof id !== 'string') {
    return { ok: false, error: 'Invalid plugin ID.', plugins: getPluginManager().listPlugins() };
  }
  try {
    getPluginManager().uninstallPlugin(id);
    notifyPluginsChanged();
    return {
      ok: true,
      plugins: getPluginManager().listPlugins(),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to uninstall plugin.',
      plugins: getPluginManager().listPlugins(),
    };
  }
});

ipcMain.handle('plugins:open-folder', async (event, id: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof id !== 'string') return false;
  const dir = getPluginManager().getPluginDir(id);
  if (!dir) return false;
  await shell.openPath(dir);
  return true;
});

ipcMain.handle('plugins:get-registry', async (event, includeRemote: unknown) => {
  assertPluginsPageOrigin(event);
  if (includeRemote !== false) void checkPluginRevocations();
  return getPluginManager().loadCatalogRegistry(includeRemote !== false);
});

ipcMain.handle('plugins:open-external', async (event, rawUrl: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof rawUrl !== 'string' || !isSafeHttpsUrl(rawUrl)) {
    return false;
  }
  await shell.openExternal(rawUrl);
  return true;
});

// =========================================================================
// Staff Roles, Moderation, and In-App Reporting IPC (plugins.html only)
// =========================================================================

ipcMain.handle('staff:me', async (event) => {
  assertPluginsPageOrigin(event);
  return getLccAuth().callStaffJson('GET', '/v1/staff/me');
});

ipcMain.handle('staff:toggle-tag', async (event, tag: unknown, visible: unknown) => {
  assertPluginsPageOrigin(event);
  if ((tag !== 'MOD' && tag !== 'HELPER') || typeof visible !== 'boolean') {
    return { ok: false, status: 400, error: 'Invalid tag toggle arguments.' };
  }
  const res = await getLccAuth().callStaffJson('PUT', '/v1/staff/tag', { tag, visible });
  if (res.ok) void syncAvatarsToMainWindow();
  return res;
});

ipcMain.handle('reports:submit', async (event, payload: unknown) => {
  assertPluginsPageOrigin(event);
  if (!payload || typeof payload !== 'object') {
    return { ok: false, status: 400, error: 'Invalid report payload.' };
  }
  return getLccAuth().callStaffJson('POST', '/v1/reports', payload);
});

ipcMain.handle('reports:list', async (event, queue: unknown, status: unknown) => {
  assertPluginsPageOrigin(event);
  const q = typeof queue === 'string' ? queue : 'all';
  const s = typeof status === 'string' ? status : 'all';
  return getLccAuth().callStaffJson(
    'GET',
    `/v1/reports?queue=${encodeURIComponent(q)}&status=${encodeURIComponent(s)}`
  );
});

ipcMain.handle('reports:update', async (event, id: unknown, status: unknown, resolutionNote: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof id !== 'string' || typeof status !== 'string') {
    return { ok: false, status: 400, error: 'Invalid report update.' };
  }
  return getLccAuth().callStaffJson('PATCH', `/v1/reports/${encodeURIComponent(id)}`, {
    status,
    ...(typeof resolutionNote === 'string' ? { resolutionNote } : {}),
  });
});

ipcMain.handle('staff:lookup-user', async (event, username: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof username !== 'string' || !username.trim()) {
    return { ok: false, status: 400, error: 'Username required.' };
  }
  return getLccAuth().callStaffJson('GET', `/v1/staff/users/${encodeURIComponent(username.trim())}`);
});

ipcMain.handle('staff:set-avatar', async (event, username: unknown, dataUrl: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof username !== 'string' || typeof dataUrl !== 'string') {
    return { ok: false, error: 'Username and image data required.' };
  }
  const res = await getLccAuth().staffSetUserAvatar(username.trim(), dataUrl);
  if (res.ok) void syncAvatarsToMainWindow();
  return res;
});

ipcMain.handle('staff:remove-avatar', async (event, username: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof username !== 'string' || !username.trim()) {
    return { ok: false, status: 400, error: 'Username required.' };
  }
  const res = await getLccAuth().callStaffJson('DELETE', `/v1/staff/avatars/${encodeURIComponent(username.trim())}`);
  if (res.ok) void syncAvatarsToMainWindow();
  return res;
});

ipcMain.handle('staff:ban-user', async (event, username: unknown, reason: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof username !== 'string' || !username.trim()) {
    return { ok: false, status: 400, error: 'Username required.' };
  }
  const res = await getLccAuth().callStaffJson('PUT', `/v1/staff/bans/${encodeURIComponent(username.trim())}`, {
    reason: typeof reason === 'string' ? reason : '',
  });
  if (res.ok) void syncAvatarsToMainWindow();
  return res;
});

ipcMain.handle('staff:unban-user', async (event, username: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof username !== 'string' || !username.trim()) {
    return { ok: false, status: 400, error: 'Username required.' };
  }
  return getLccAuth().callStaffJson('DELETE', `/v1/staff/bans/${encodeURIComponent(username.trim())}`);
});

ipcMain.handle('staff:set-badges', async (event, username: unknown, badges: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof username !== 'string' || !Array.isArray(badges)) {
    return { ok: false, status: 400, error: 'Username and badges array required.' };
  }
  const res = await getLccAuth().callStaffJson('PUT', `/v1/staff/badges/${encodeURIComponent(username.trim())}`, {
    badges,
  });
  if (res.ok) void syncAvatarsToMainWindow();
  return res;
});

ipcMain.handle('staff:list-revoked-plugins', async (event) => {
  assertPluginsPageOrigin(event);
  return getLccAuth().callStaffJson('GET', '/v1/plugins/revoked');
});

ipcMain.handle('staff:revoke-plugin', async (event, id: unknown, reason: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof id !== 'string' || !id.trim()) {
    return { ok: false, status: 400, error: 'Plugin ID required.' };
  }
  const res = await getLccAuth().callStaffJson('POST', '/v1/staff/plugins/revoke', {
    id: id.trim(),
    reason: typeof reason === 'string' ? reason : '',
  });
  if (res.ok) void checkPluginRevocations();
  return res;
});

ipcMain.handle('staff:unrevoke-plugin', async (event, id: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof id !== 'string' || !id.trim()) {
    return { ok: false, status: 400, error: 'Plugin ID required.' };
  }
  return getLccAuth().callStaffJson('DELETE', `/v1/staff/plugins/revoke/${encodeURIComponent(id.trim())}`);
});

ipcMain.handle('staff:list-roles', async (event) => {
  assertPluginsPageOrigin(event);
  return getLccAuth().callStaffJson('GET', '/v1/staff/roles');
});

ipcMain.handle('staff:set-role', async (event, username: unknown, role: unknown) => {
  assertPluginsPageOrigin(event);
  if (typeof username !== 'string' || typeof role !== 'string') {
    return { ok: false, status: 400, error: 'Username and role required.' };
  }
  const res = await getLccAuth().callStaffJson('PUT', `/v1/staff/roles/${encodeURIComponent(username.trim())}`, {
    role,
  });
  if (res.ok) void syncAvatarsToMainWindow();
  return res;
});

ipcMain.handle('staff:audit', async (event) => {
  assertPluginsPageOrigin(event);
  return getLccAuth().callStaffJson('GET', '/v1/staff/audit');
});

const REVOCATION_CHECK_INTERVAL_MS = 3 * 60 * 60 * 1000;

/** Applies the moderation takedown list and tells the user if any of their plugins were disabled. */
async function checkPluginRevocations(): Promise<void> {
  try {
    const disabled = await getPluginManager().refreshRevocations();
    if (disabled.length === 0) return;
    notifyPluginsChanged();
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const opts: Electron.MessageBoxOptions = {
      type: 'warning',
      title: 'Plugin disabled by moderation',
      message:
        disabled.length === 1
          ? `"${disabled[0].name}" was removed by Outpost moderation and has been disabled.`
          : `${disabled.length} plugins were removed by Outpost moderation and have been disabled.`,
      detail: disabled.map((d) => `${d.name} (case ${d.caseId}): ${d.reason}`).join('\n'),
      buttons: ['OK'],
    };
    if (win) void dialog.showMessageBox(win, opts);
    else void dialog.showMessageBox(opts);
  } catch {
    // never block startup on the takedown list
  }
}

app.whenReady().then(() => {
  registerReviewProtocol();
  getPluginManager();
  buildAppMenu();
  createMainWindow();
  initAutoUpdater(() => mainWindow);
  void checkPluginRevocations();
  setInterval(() => void checkPluginRevocations(), REVOCATION_CHECK_INTERVAL_MS);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
