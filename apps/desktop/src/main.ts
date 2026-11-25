import { app, BrowserWindow, ipcMain, Menu, protocol, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { checkForUpdatesManual, initAutoUpdater } from './updater';

const APP_NAME = 'Lichess Client';
const REVIEW_SCHEME = 'lichessclient';
const REVIEW_HOST = 'app';
const LICHESS_URL = 'https://lichess.org';
const MAIN_PARTITION = 'persist:lichess';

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

function getReviewAssetsDir(): string {
  return path.resolve(__dirname, '..', 'app-assets', 'review');
}

function getAppIconPath(): string {
  return path.resolve(__dirname, '..', 'app-assets', 'icon-512.png');
}

function createReviewProtocolHandler(): (request: GlobalRequest) => Response {
  const assetsDir = getReviewAssetsDir();

  return (request: GlobalRequest): Response => {
    try {
      const url = new URL(request.url);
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

      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Cache-Control': ext === '.wasm' || ext === '.mp3' ? 'public, max-age=86400' : 'no-cache',
        },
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

function openReviewInMainWindow(gameId?: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (!mainWindow) return;

  const currentUrl = mainWindow.webContents.getURL();
  if (currentUrl.startsWith(LICHESS_URL)) {
    lastLichessUrl = currentUrl;
  }

  const cleanId = gameId && /^[a-zA-Z0-9]{8}$/.test(gameId) ? gameId : '';
  const targetUrl = cleanId
    ? `${REVIEW_SCHEME}://${REVIEW_HOST}/review.html?gameId=${encodeURIComponent(cleanId)}`
    : `${REVIEW_SCHEME}://${REVIEW_HOST}/review.html`;

  mainWindow.loadURL(targetUrl);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function backToLichess(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  const target = lastLichessUrl.startsWith(LICHESS_URL) ? lastLichessUrl : LICHESS_URL;
  mainWindow.loadURL(target);
  mainWindow.focus();
}

function buildAppMenu(): void {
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
          label: 'Open Game Review',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => openReviewInMainWindow(),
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
          label: 'Open Game Review Hub',
          accelerator: 'CmdOrCtrl+Shift+G',
          click: () => openReviewInMainWindow(),
        },
        {
          label: 'Return to Lichess',
          click: () => backToLichess(),
        },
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
    if (url.startsWith(LICHESS_URL)) {
      lastLichessUrl = url;
    }
  };
  mainWindow.webContents.on('did-navigate', trackLichessUrl);
  mainWindow.webContents.on('did-navigate-in-page', trackLichessUrl);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(LICHESS_URL) || url.startsWith(`${REVIEW_SCHEME}://`)) {
      mainWindow?.loadURL(url);
      return { action: 'deny' };
    }
    if (url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.on('open-review', (_event, rawGameId: unknown) => {
  if (typeof rawGameId === 'string') {
    openReviewInMainWindow(rawGameId);
  } else {
    openReviewInMainWindow();
  }
});

ipcMain.on('back-to-lichess', () => {
  backToLichess();
});

app.whenReady().then(() => {
  registerReviewProtocol();
  buildAppMenu();
  createMainWindow();
  initAutoUpdater(() => mainWindow);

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
