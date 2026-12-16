/**
 * Voice chat (desktop). Lichess blocks the microphone on its own pages, so audio runs in a hidden
 * Outpost window (preload-voice.ts). The Lichess page only draws the request/accept controls
 * (voiceOverlay.ts) and passes the player's clicks here.
 *
 *   Lichess page ──voice:game / voice:action──▶ main ──voice:join / voice:cmd──▶ voice window
 *   Lichess page ◀──────────voice:ui───────────  main ◀──────voice:status───────  voice window
 *
 * The Lichess token never leaves the main process: the voice window only gets a short-lived
 * ticket for one game's room.
 */

import { app, BrowserWindow, ipcMain, session, type IpcMainEvent, type IpcMainInvokeEvent, type Session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

export type VoiceMode = 'off' | 'following' | 'everyone';

export interface VoiceSettings {
  mode: VoiceMode;
  /** Lowercase Lichess ids of players who can never reach you by voice. */
  blocked: Array<{ id: string; name: string }>;
}

/** What the Lichess page overlay draws. */
export interface VoiceUiState {
  visible: boolean;
  opponent: string;
  peer: 'absent' | 'present';
  phase: 'idle' | 'outgoing' | 'incoming' | 'live';
  canRequest: boolean;
  blockedReason?: 'declined' | 'limit';
  connection: 'none' | 'connecting' | 'connected';
  muted: boolean;
  notice?: string;
}

type ServiceCall = <T>(
  method: 'GET' | 'POST',
  apiPath: string,
  body?: unknown
) => Promise<{ ok: boolean; status: number; data?: T; error?: string; code?: string }>;

export interface VoiceControllerDeps {
  getMainWindow(): BrowserWindow | null;
  callService: ServiceCall;
  getServiceUrl(): string | null;
  isSignedIn(): boolean;
  isLichessSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean;
  isPluginsSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean;
  registerAppProtocol(target: Session): void;
  preloadPath: string;
  pageUrl: string;
}

const PARTITION = 'outpost-voice';
const GAME_ID_RE = /^[a-zA-Z0-9]{8}$/;
const USER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,29}$/;
const MAX_BLOCKED = 500;
const MAX_REJOINS = 3;
const ACTIONS = new Set(['request', 'cancel', 'accept', 'decline', 'end', 'mute', 'unmute', 'block', 'report']);

const NOTICES: Record<string, (opp: string) => string> = {
  declined: (o) => `${o} declined voice chat.`,
  'no-answer': (o) => `${o} didn't answer.`,
  cancelled: (o) => `${o} cancelled the request.`,
  ended: () => 'Voice chat ended.',
  'mic-denied': () => "Outpost couldn't use your microphone.",
  'relay-unavailable': () => "Voice chat couldn't connect right now. Try again later.",
  failed: () => 'The voice connection dropped.',
  blocked: (o) => `${o} is blocked. They can't ask you to voice chat again.`,
  reported: (o) => `Thanks. ${o} was reported and blocked.`,
  'report-failed': (o) => `${o} is blocked, but the report couldn't be sent.`,
};

function hiddenState(): VoiceUiState {
  return {
    visible: false,
    opponent: '',
    peer: 'absent',
    phase: 'idle',
    canRequest: false,
    connection: 'none',
    muted: false,
  };
}

export class VoiceController {
  private settings: VoiceSettings = { mode: 'off', blocked: [] };
  private readonly settingsPath: string;
  private voiceWin: BrowserWindow | null = null;
  private gameId: string | null = null;
  private opponent: { id: string; name: string } | null = null;
  private joinSeq = 0;
  private rejoins = 0;
  /** Games where the server refused a ticket (not a player, too old…): don't ask again. */
  private refusedGames = new Set<string>();
  private ui: VoiceUiState = hiddenState();
  private noticeTimer: NodeJS.Timeout | null = null;
  private lastError: { code?: string; error?: string } | null = null;

  constructor(private readonly deps: VoiceControllerDeps) {
    this.settingsPath = path.join(app.getPath('userData'), 'voice-chat.json');
    this.load();
  }

  /* ---------------------------- settings ---------------------------- */

  private load(): void {
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')) as Partial<VoiceSettings>;
      const mode: VoiceMode = raw.mode === 'following' || raw.mode === 'everyone' ? raw.mode : 'off';
      const blocked = Array.isArray(raw.blocked)
        ? raw.blocked
            .filter((b): b is { id: string; name: string } => Boolean(b) && typeof b.id === 'string' && USER_ID_RE.test(b.id))
            .map((b) => ({ id: b.id, name: typeof b.name === 'string' ? b.name.slice(0, 30) : b.id }))
            .slice(0, MAX_BLOCKED)
        : [];
      this.settings = { mode, blocked };
    } catch {
      this.settings = { mode: 'off', blocked: [] };
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.settingsPath), { recursive: true });
      fs.writeFileSync(this.settingsPath, JSON.stringify(this.settings, null, 2), 'utf8');
    } catch (err) {
      console.warn('[voice] could not save settings', err);
    }
  }

  private isBlocked(id: string): boolean {
    return this.settings.blocked.some((b) => b.id === id);
  }

  private block(opponent: { id: string; name: string }): void {
    if (this.isBlocked(opponent.id)) return;
    this.settings.blocked = [{ id: opponent.id, name: opponent.name }, ...this.settings.blocked].slice(0, MAX_BLOCKED);
    this.save();
  }

  /* ------------------------------ wiring ----------------------------- */

  register(): void {
    const voiceSession = session.fromPartition(PARTITION);
    this.deps.registerAppProtocol(voiceSession);
    // Only the hidden voice window may use the microphone, and only for audio.
    voiceSession.setPermissionRequestHandler((wc, permission, callback, details) => {
      const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
      callback(
        permission === 'media' &&
          Boolean(this.voiceWin && wc === this.voiceWin.webContents) &&
          !mediaTypes.includes('video')
      );
    });
    voiceSession.setPermissionCheckHandler((wc, permission) => {
      return permission === 'media' && Boolean(this.voiceWin && wc === this.voiceWin.webContents);
    });

    ipcMain.on('voice:game', (event, raw: unknown) => {
      if (!this.isMainLichessSender(event)) return;
      const gameId = typeof raw === 'string' && GAME_ID_RE.test(raw) ? raw : null;
      void this.setGame(gameId);
    });

    ipcMain.on('voice:action', (event, raw: unknown) => {
      if (!this.isMainLichessSender(event)) return;
      if (typeof raw !== 'string' || !ACTIONS.has(raw)) return;
      void this.handleAction(raw);
    });

    ipcMain.on('voice:status', (event, raw: unknown) => {
      if (!this.voiceWin || event.sender !== this.voiceWin.webContents) return;
      this.handleStatus(raw);
    });

    ipcMain.handle('voice:get-settings', (event) => {
      if (!this.deps.isPluginsSender(event)) throw new Error('Forbidden');
      return { ...this.settings, signedIn: this.deps.isSignedIn(), lastError: this.lastError };
    });

    ipcMain.handle('voice:set-mode', async (event, raw: unknown) => {
      if (!this.deps.isPluginsSender(event)) throw new Error('Forbidden');
      if (raw !== 'off' && raw !== 'following' && raw !== 'everyone') return { ok: false, error: 'Invalid mode.' };
      this.settings.mode = raw;
      this.save();
      this.refusedGames.clear();
      if (raw === 'off') {
        this.leave();
        this.destroyWindow();
        return { ok: true };
      }
      const check = await this.checkEligibility();
      if (this.gameId) {
        const current = this.gameId;
        this.gameId = null;
        void this.setGame(current);
      }
      return check;
    });

    ipcMain.handle('voice:check', async (event) => {
      if (!this.deps.isPluginsSender(event)) throw new Error('Forbidden');
      return this.checkEligibility();
    });

    ipcMain.handle('voice:unblock', (event, raw: unknown) => {
      if (!this.deps.isPluginsSender(event)) throw new Error('Forbidden');
      if (typeof raw !== 'string') return { ok: false };
      this.settings.blocked = this.settings.blocked.filter((b) => b.id !== raw);
      this.save();
      return { ok: true, blocked: this.settings.blocked };
    });
  }

  /** The main window navigated away from Lichess or closed. */
  onMainWindowGone(): void {
    void this.setGame(null);
    this.destroyWindow();
  }

  private isMainLichessSender(event: IpcMainEvent): boolean {
    const main = this.deps.getMainWindow();
    return Boolean(main && event.sender === main.webContents && this.deps.isLichessSender(event));
  }

  private async checkEligibility(): Promise<{ ok: boolean; code?: string; error?: string }> {
    if (!this.deps.isSignedIn()) {
      return { ok: false, code: 'signin', error: 'Sign in with Lichess (Plugins → Account) to use voice chat.' };
    }
    const res = await this.deps.callService('POST', '/v1/voice/eligibility');
    if (res.ok) {
      this.lastError = null;
      return { ok: true };
    }
    this.lastError = { code: res.code, error: res.error };
    return { ok: false, code: res.code, error: res.error };
  }

  /* --------------------------- room lifecycle --------------------------- */

  private async setGame(gameId: string | null): Promise<void> {
    if (gameId === this.gameId) return;
    this.leave();
    this.gameId = gameId;
    this.rejoins = 0;
    if (gameId) await this.join(gameId);
  }

  private async join(gameId: string): Promise<void> {
    const seq = ++this.joinSeq;
    if (this.settings.mode === 'off' || !this.deps.isSignedIn() || this.refusedGames.has(gameId)) return;
    const serviceUrl = this.deps.getServiceUrl();
    if (!serviceUrl) return;

    const res = await this.deps.callService<{
      ticket: string;
      opponent: { id: string; name: string };
    }>('POST', '/v1/voice/ticket', { gameId, mode: this.settings.mode });
    if (seq !== this.joinSeq || this.gameId !== gameId) return;
    if (!res.ok || !res.data) {
      // 4xx: this game will never qualify (not a player, AI opponent, account checks). Remember it.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) this.refusedGames.add(gameId);
      if (res.code && res.code !== 'game') this.lastError = { code: res.code, error: res.error };
      return;
    }
    const { ticket, opponent } = res.data;
    if (typeof ticket !== 'string' || !opponent || !USER_ID_RE.test(String(opponent.id))) return;
    this.opponent = { id: opponent.id, name: String(opponent.name || opponent.id).slice(0, 30) };
    if (this.isBlocked(this.opponent.id)) return;

    const wsUrl = `${serviceUrl.replace(/^http/, 'ws')}/v1/voice/ws?ticket=${encodeURIComponent(ticket)}`;
    const win = await this.ensureWindow();
    if (seq !== this.joinSeq) return;
    this.ui = { ...hiddenState(), opponent: this.opponent.name };
    win.webContents.send('voice:join', wsUrl);
  }

  private leave(): void {
    this.joinSeq++;
    if (this.voiceWin && !this.voiceWin.isDestroyed()) this.voiceWin.webContents.send('voice:leave');
    this.opponent = null;
    this.setUi(hiddenState());
  }

  private async ensureWindow(): Promise<BrowserWindow> {
    if (this.voiceWin && !this.voiceWin.isDestroyed()) return this.voiceWin;
    const win = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      width: 320,
      height: 200,
      title: 'Outpost voice chat',
      webPreferences: {
        preload: this.deps.preloadPath,
        partition: PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.on('closed', () => {
      if (this.voiceWin === win) this.voiceWin = null;
    });
    this.voiceWin = win;
    await win.loadURL(this.deps.pageUrl);
    return win;
  }

  private destroyWindow(): void {
    if (this.voiceWin && !this.voiceWin.isDestroyed()) this.voiceWin.destroy();
    this.voiceWin = null;
  }

  /* ------------------------------ actions ------------------------------ */

  private async handleAction(action: string): Promise<void> {
    const opponent = this.opponent;
    if (!opponent || !this.voiceWin || this.voiceWin.isDestroyed()) return;

    if (action === 'block' || action === 'report') {
      const gameId = this.gameId;
      this.voiceWin.webContents.send('voice:cmd', this.ui.phase === 'incoming' ? 'decline' : 'end');
      this.block(opponent);
      this.voiceWin.webContents.send('voice:leave');
      let notice = 'blocked';
      if (action === 'report') {
        const res = await this.deps.callService('POST', '/v1/reports', {
          category: 'voice',
          target: opponent.name,
          reason: `Reported from Outpost voice chat during https://lichess.org/${gameId ?? ''}`,
        });
        notice = res.ok ? 'reported' : 'report-failed';
      }
      this.joinSeq++;
      this.opponent = null;
      this.setUi({ ...hiddenState(), opponent: opponent.name }, notice);
      return;
    }
    this.voiceWin.webContents.send('voice:cmd', action);
  }

  private handleStatus(raw: unknown): void {
    if (!raw || typeof raw !== 'object' || !this.opponent) return;
    const s = raw as Partial<VoiceUiState> & { notice?: unknown; closed?: unknown };
    const next: VoiceUiState = { ...this.ui, opponent: this.opponent.name };
    if (s.peer === 'absent' || s.peer === 'present') next.peer = s.peer;
    if (s.phase === 'idle' || s.phase === 'outgoing' || s.phase === 'incoming' || s.phase === 'live') next.phase = s.phase;
    if (typeof s.canRequest === 'boolean') next.canRequest = s.canRequest;
    if ('blockedReason' in s) next.blockedReason = s.blockedReason === 'declined' || s.blockedReason === 'limit' ? s.blockedReason : undefined;
    if (s.connection === 'none' || s.connection === 'connecting' || s.connection === 'connected') next.connection = s.connection;
    if (typeof s.muted === 'boolean') next.muted = s.muted;
    if (next.phase !== 'live') {
      next.connection = 'none';
      next.muted = false;
    }
    next.visible = next.peer === 'present' || next.phase !== 'idle';
    this.setUi(next, typeof s.notice === 'string' && s.notice in NOTICES ? s.notice : undefined);

    if (s.closed === true && this.gameId && this.rejoins < MAX_REJOINS) {
      // The room connection dropped (network blip, server restart): get a fresh ticket.
      this.rejoins++;
      const gameId = this.gameId;
      setTimeout(() => {
        if (this.gameId === gameId) void this.join(gameId);
      }, 3_000 * this.rejoins);
    }
  }

  private setUi(next: VoiceUiState, noticeKey?: string): void {
    this.ui = next;
    const payload: VoiceUiState = { ...next };
    if (noticeKey) {
      payload.notice = NOTICES[noticeKey](next.opponent || 'Your opponent');
      payload.visible = true;
      if (this.noticeTimer) clearTimeout(this.noticeTimer);
      this.noticeTimer = setTimeout(() => {
        this.noticeTimer = null;
        this.push(this.ui);
      }, 6_000);
    }
    this.push(payload);
  }

  private push(state: VoiceUiState): void {
    const main = this.deps.getMainWindow();
    if (main && !main.isDestroyed()) main.webContents.send('voice:ui', state);
  }
}
