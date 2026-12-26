import { dialog, type BrowserWindow, type Session } from 'electron';

const LICHESS_ORIGIN = 'https://lichess.org';
const APP_PROTOCOL = 'lichessclient:';

/** Harmless on any page, including videos embedded in Lichess blogs and studies. */
const ALWAYS_ALLOWED = new Set(['fullscreen']);
/** Used by Lichess and Outpost's own pages ("Copy" buttons, game notifications, keeping the screen on). */
const TRUSTED_ALLOWED = new Set(['clipboard-sanitized-write', 'notifications', 'screen-wake-lock']);

function isLichess(raw: string | undefined): boolean {
  try {
    return new URL(raw ?? '').origin === LICHESS_ORIGIN;
  } catch {
    return false;
  }
}

function isTrusted(raw: string | undefined): boolean {
  if (isLichess(raw)) return true;
  try {
    return new URL(raw ?? '').protocol === APP_PROTOCOL;
  } catch {
    return false;
  }
}

/**
 * Electron grants every permission unless told otherwise. This denies them by default for the main
 * session (Lichess, Outpost pages, plugins and anything they embed). The microphone, which Lichess
 * uses for voice moves, is available to lichess.org only, after the user agrees; the answer lasts
 * until Outpost closes. Voice chat has its own session and rules (see voiceController.ts).
 */
export function restrictSessionPermissions(target: Session, getMainWindow: () => BrowserWindow | null): void {
  let micAllowed: boolean | undefined;
  let micPrompt: Promise<boolean> | null = null;

  const askForMicrophone = (): Promise<boolean> => {
    if (micAllowed !== undefined) return Promise.resolve(micAllowed);
    const win = getMainWindow();
    if (!win || win.isDestroyed()) return Promise.resolve(false);
    micPrompt ??= dialog
      .showMessageBox(win, {
        type: 'question',
        title: 'Microphone',
        message: 'Let lichess.org use your microphone?',
        detail:
          'Lichess uses it for voice moves. Plugins running on Lichess could use it too. Your answer lasts until you close Outpost.',
        buttons: ["Don't allow", 'Allow'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      .then(({ response }) => (micAllowed = response === 1))
      .catch(() => false)
      .finally(() => {
        micPrompt = null;
      });
    return micPrompt;
  };

  const isAllowed = (permission: string, origin: string | undefined) =>
    ALWAYS_ALLOWED.has(permission) || (TRUSTED_ALLOWED.has(permission) && isTrusted(origin));

  target.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (permission === 'media') {
      const mediaTypes = (details as Electron.MediaAccessPermissionRequest).mediaTypes ?? [];
      const audioOnly = mediaTypes.length > 0 && mediaTypes.every((t) => t === 'audio');
      const fromMainWindow = wc === getMainWindow()?.webContents;
      if (!audioOnly || !fromMainWindow || !details.isMainFrame || !isLichess(details.requestingUrl)) {
        callback(false);
        return;
      }
      void askForMicrophone().then(callback);
      return;
    }
    callback(isAllowed(permission, details.requestingUrl));
  });

  target.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    if (permission === 'media') {
      return micAllowed === true && details.mediaType === 'audio' && isLichess(requestingOrigin);
    }
    return isAllowed(permission, requestingOrigin);
  });
}
