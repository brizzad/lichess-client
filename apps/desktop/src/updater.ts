import { app, BrowserWindow, dialog } from 'electron';
import { autoUpdater, type UpdateInfo } from 'electron-updater';
import { checkPortableUpdate, initPortableUpdater, portableExecutablePath } from './portableUpdater';

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours

let initialized = false;
let manualCheckInFlight = false;
let checkIntervalHandle: NodeJS.Timeout | null = null;
let getWindow: () => BrowserWindow | null = () => null;

function isSafeHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

export function initAutoUpdater(windowGetter: () => BrowserWindow | null): void {
  if (initialized) return;
  initialized = true;
  getWindow = windowGetter;

  // The Windows portable .exe can't use electron-updater; it updates itself (portableUpdater.ts).
  if (app.isPackaged && initPortableUpdater(windowGetter, CHECK_INTERVAL_MS)) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;

  // Only allow overriding the update feed URL in unpacked development builds
  if (!app.isPackaged) {
    const customFeedUrl = process.env.LICHESS_CLIENT_UPDATE_URL?.trim();
    if (customFeedUrl && isSafeHttpsUrl(customFeedUrl)) {
      autoUpdater.setFeedURL({
        provider: 'generic',
        url: customFeedUrl,
      });
    }
  }

  autoUpdater.on('update-available', (info: UpdateInfo) => {
    if (manualCheckInFlight) {
      manualCheckInFlight = false;
      const win = getWindow();
      const opts: Electron.MessageBoxOptions = {
        type: 'info',
        title: 'Outpost Update',
        message: `Outpost v${info.version} is available.`,
        detail:
          'Downloading automatically in the background. You will be prompted to restart once it finishes.',
        buttons: ['OK'],
      };
      if (win && !win.isDestroyed()) {
        void dialog.showMessageBox(win, opts);
      } else {
        void dialog.showMessageBox(opts);
      }
    }
  });

  autoUpdater.on('update-not-available', () => {
    if (manualCheckInFlight) {
      manualCheckInFlight = false;
      const win = getWindow();
      const opts: Electron.MessageBoxOptions = {
        type: 'info',
        title: 'Outpost',
        message: `You're up to date!`,
        detail: `Outpost v${app.getVersion()} is the latest version.`,
        buttons: ['OK'],
      };
      if (win && !win.isDestroyed()) {
        void dialog.showMessageBox(win, opts);
      } else {
        void dialog.showMessageBox(opts);
      }
    }
  });

  autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
    manualCheckInFlight = false;
    const win = getWindow();
    const opts: Electron.MessageBoxOptions = {
      type: 'info',
      title: 'Update Ready to Install',
      message: `Outpost v${info.version} has been downloaded.`,
      detail:
        'Restart now to apply the update, or choose Later to install it automatically the next time you close the app.',
      buttons: ['Restart & Update', 'Later'],
      defaultId: 0,
      cancelId: 1,
    };

    const show = win && !win.isDestroyed() ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);
    void show.then(({ response }) => {
      if (response === 0) {
        autoUpdater.quitAndInstall(false, true);
      }
    });
  });

  autoUpdater.on('error', (err: Error) => {
    // Network blips shouldn't cost a whole check interval: try again in 30 minutes.
    if (app.isPackaged) {
      const retry = setTimeout(() => void autoUpdater.checkForUpdates().catch(() => {}), 30 * 60 * 1000);
      retry.unref();
    }
    if (manualCheckInFlight) {
      manualCheckInFlight = false;
      const win = getWindow();
      const opts: Electron.MessageBoxOptions = {
        type: 'warning',
        title: 'Update Check Failed',
        message: 'Could not check for updates right now.',
        detail: err?.message || 'Please verify your internet connection and try again later.',
        buttons: ['OK'],
      };
      if (win && !win.isDestroyed()) {
        void dialog.showMessageBox(win, opts);
      } else {
        void dialog.showMessageBox(opts);
      }
    }
  });

  if (app.isPackaged) {
    // Silent background check shortly after launch + periodically while open
    const startupTimer = setTimeout(() => {
      void autoUpdater.checkForUpdates().catch(() => {});
    }, 5000);
    startupTimer.unref();

    checkIntervalHandle = setInterval(() => {
      void autoUpdater.checkForUpdates().catch(() => {});
    }, CHECK_INTERVAL_MS);
    checkIntervalHandle.unref();
  }
}

export function checkForUpdatesManual(): void {
  if (!app.isPackaged) {
    const win = getWindow();
    const opts: Electron.MessageBoxOptions = {
      type: 'info',
      title: 'Outpost',
      message: 'Auto-updates are only active in packaged builds.',
      detail: `Running unpacked development version v${app.getVersion()}.`,
      buttons: ['OK'],
    };
    if (win && !win.isDestroyed()) {
      void dialog.showMessageBox(win, opts);
    } else {
      void dialog.showMessageBox(opts);
    }
    return;
  }

  if (portableExecutablePath()) {
    const show = (opts: Electron.MessageBoxOptions) => {
      const win = getWindow();
      void (win && !win.isDestroyed() ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts));
    };
    void checkPortableUpdate({
      upToDate: () =>
        show({
          type: 'info',
          title: 'Outpost',
          message: `You're up to date!`,
          detail: `Outpost v${app.getVersion()} is the latest version.`,
          buttons: ['OK'],
        }),
      found: (version) =>
        show({
          type: 'info',
          title: 'Outpost Update',
          message: `Outpost v${version} is available.`,
          detail: 'Downloading in the background. You will be asked to restart once it finishes.',
          buttons: ['OK'],
        }),
      error: (message) =>
        show({
          type: 'warning',
          title: 'Update Check Failed',
          message: 'Could not update Outpost right now.',
          detail: message,
          buttons: ['OK'],
        }),
    }, true);
    return;
  }

  if (manualCheckInFlight) return;
  manualCheckInFlight = true;
  const resetTimer = setTimeout(() => {
    manualCheckInFlight = false;
  }, 30_000);
  resetTimer.unref?.();
  void autoUpdater
    .checkForUpdates()
    .then((res) => {
      if (res === null && manualCheckInFlight) {
        manualCheckInFlight = false;
        const win = getWindow();
        const opts: Electron.MessageBoxOptions = {
          type: 'info',
          title: 'Outpost',
          message: 'Auto-updates are not enabled for this installation format.',
          detail: `Installed version: v${app.getVersion()}. Download new releases from GitHub Releases.`,
          buttons: ['OK'],
        };
        if (win && !win.isDestroyed()) {
          void dialog.showMessageBox(win, opts);
        } else {
          void dialog.showMessageBox(opts);
        }
      }
    })
    .catch(() => {
      manualCheckInFlight = false;
    });
}
