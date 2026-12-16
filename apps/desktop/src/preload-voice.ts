/**
 * Voice chat engine, running in a hidden Outpost window (see voiceController.ts).
 *
 * It holds the room connection and, only after both players accepted, the microphone and the
 * WebRTC call. Calls are relay-only (iceTransportPolicy: 'relay'), so the other player never
 * sees this computer's IP address. The microphone is released as soon as the call ends.
 */

import { ipcRenderer } from 'electron';

type Status = {
  peer?: 'absent' | 'present';
  phase?: 'idle' | 'outgoing' | 'incoming' | 'live';
  canRequest?: boolean;
  blockedReason?: 'declined' | 'limit' | null;
  connection?: 'none' | 'connecting' | 'connected';
  muted?: boolean;
  notice?: string;
  closed?: boolean;
};

type Signal =
  | { type: 'offer' | 'answer'; sdp: string }
  | { type: 'candidate'; candidate: RTCIceCandidateInit | null };

let ws: WebSocket | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let pc: RTCPeerConnection | null = null;
let mic: MediaStream | null = null;
let audio: HTMLAudioElement | null = null;
let muted = false;
let pendingSignals: Signal[] = [];
let pendingCandidates: RTCIceCandidateInit[] = [];
let callSeq = 0;

function status(s: Status): void {
  ipcRenderer.send('voice:status', s);
}

function send(msg: unknown): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function join(url: string): void {
  leave();
  if (!/^wss?:\/\//.test(url)) return;
  const socket = new WebSocket(url);
  ws = socket;
  socket.onopen = () => {
    pingTimer = setInterval(() => send({ t: 'ping' }), 25_000);
  };
  socket.onmessage = (ev) => {
    if (socket !== ws || typeof ev.data !== 'string') return;
    let msg: { t?: string; [k: string]: unknown };
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    void handleServer(msg);
  };
  socket.onclose = (ev) => {
    if (socket !== ws) return;
    ws = null;
    stopPing();
    endCall();
    // 4000 = this player connected again elsewhere; anything else is a drop worth retrying.
    status({ peer: 'absent', phase: 'idle', canRequest: false, closed: ev.code !== 4000 && ev.code !== 1000 });
  };
}

function stopPing(): void {
  if (pingTimer) clearInterval(pingTimer);
  pingTimer = null;
}

function leave(): void {
  endCall();
  stopPing();
  const socket = ws;
  ws = null;
  if (socket) {
    try {
      socket.close(1000, 'left');
    } catch {
      /* ignore */
    }
  }
}

async function handleServer(msg: { t?: string; [k: string]: unknown }): Promise<void> {
  switch (msg.t) {
    case 'state':
      status({
        peer: msg.peer === 'present' ? 'present' : 'absent',
        phase: (['idle', 'outgoing', 'incoming', 'live'] as const).find((p) => p === msg.phase) ?? 'idle',
        canRequest: msg.canRequest === true,
        blockedReason: msg.blockedReason === 'declined' || msg.blockedReason === 'limit' ? msg.blockedReason : null,
      });
      if (msg.phase !== 'live') endCall();
      return;
    case 'declined':
    case 'no-answer':
    case 'cancelled':
      status({ notice: msg.t });
      return;
    case 'ended':
      endCall();
      status({ notice: 'ended' });
      return;
    case 'error':
      if (msg.code === 'relay-unavailable') status({ notice: 'relay-unavailable' });
      return;
    case 'start':
      await startCall(msg.iceServers, msg.initiator === true);
      return;
    case 'signal':
      await handleSignal(msg.data as Signal);
      return;
    default:
      return;
  }
}

async function startCall(iceServers: unknown, initiator: boolean): Promise<void> {
  endCall();
  const seq = ++callSeq;
  status({ connection: 'connecting', muted: false });
  try {
    mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
  } catch {
    if (seq === callSeq) {
      status({ notice: 'mic-denied' });
      send({ t: 'end' });
    }
    return;
  }
  if (seq !== callSeq) {
    mic.getTracks().forEach((t) => t.stop());
    mic = null;
    return;
  }

  const conn = new RTCPeerConnection({
    iceServers: Array.isArray(iceServers) ? (iceServers as RTCIceServer[]) : [],
    // Relay only: never reveal this computer's address to the other player.
    iceTransportPolicy: 'relay',
  });
  pc = conn;
  muted = false;
  for (const track of mic.getAudioTracks()) conn.addTrack(track, mic);

  conn.onicecandidate = (ev) => {
    send({ t: 'signal', data: { type: 'candidate', candidate: ev.candidate ? ev.candidate.toJSON() : null } });
  };
  conn.ontrack = (ev) => {
    if (!audio) {
      audio = document.createElement('audio');
      audio.autoplay = true;
      document.body.appendChild(audio);
    }
    audio.srcObject = ev.streams[0] ?? new MediaStream([ev.track]);
    void audio.play().catch(() => undefined);
  };
  conn.onconnectionstatechange = () => {
    if (conn !== pc) return;
    if (conn.connectionState === 'connected') status({ connection: 'connected' });
    if (conn.connectionState === 'failed') {
      status({ notice: 'failed' });
      send({ t: 'end' });
      endCall();
    }
  };

  if (initiator) {
    const offer = await conn.createOffer();
    await conn.setLocalDescription(offer);
    send({ t: 'signal', data: { type: 'offer', sdp: offer.sdp ?? '' } });
  }
  const queued = pendingSignals;
  pendingSignals = [];
  for (const s of queued) await handleSignal(s);
}

async function handleSignal(data: Signal): Promise<void> {
  if (!data || typeof data !== 'object') return;
  const conn = pc;
  if (!conn) {
    // The other side can send its offer while this side is still opening the microphone.
    if (pendingSignals.length < 64) pendingSignals.push(data);
    return;
  }
  try {
    if (data.type === 'offer') {
      await conn.setRemoteDescription({ type: 'offer', sdp: data.sdp });
      const answer = await conn.createAnswer();
      await conn.setLocalDescription(answer);
      send({ t: 'signal', data: { type: 'answer', sdp: answer.sdp ?? '' } });
      await flushCandidates(conn);
    } else if (data.type === 'answer') {
      await conn.setRemoteDescription({ type: 'answer', sdp: data.sdp });
      await flushCandidates(conn);
    } else if (data.type === 'candidate' && data.candidate) {
      if (!conn.remoteDescription) pendingCandidates.push(data.candidate);
      else await conn.addIceCandidate(data.candidate);
    }
  } catch (err) {
    console.warn('[voice] signal error', err);
  }
}

async function flushCandidates(conn: RTCPeerConnection): Promise<void> {
  const list = pendingCandidates;
  pendingCandidates = [];
  for (const c of list) {
    try {
      await conn.addIceCandidate(c);
    } catch {
      /* stale candidate */
    }
  }
}

function endCall(): void {
  callSeq++;
  pendingSignals = [];
  pendingCandidates = [];
  if (pc) {
    try {
      pc.close();
    } catch {
      /* ignore */
    }
    pc = null;
  }
  if (mic) {
    mic.getTracks().forEach((t) => t.stop());
    mic = null;
  }
  if (audio) {
    audio.srcObject = null;
    audio.remove();
    audio = null;
  }
  muted = false;
}

function setMuted(next: boolean): void {
  muted = next;
  mic?.getAudioTracks().forEach((t) => {
    t.enabled = !muted;
  });
  status({ muted });
}

ipcRenderer.on('voice:join', (_e, url: unknown) => {
  if (typeof url === 'string') join(url);
});
ipcRenderer.on('voice:leave', () => leave());
ipcRenderer.on('voice:cmd', (_e, action: unknown) => {
  if (action === 'mute') return setMuted(true);
  if (action === 'unmute') return setMuted(false);
  if (action === 'request' || action === 'cancel' || action === 'accept' || action === 'decline' || action === 'end') {
    send({ t: action });
    if (action === 'end' || action === 'decline') endCall();
  }
});
