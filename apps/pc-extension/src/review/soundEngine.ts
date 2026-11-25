import type { MoveClassification } from '@lichessreview/review-core';

type SoundKey = 'move' | 'capture' | 'notify' | 'confirmation' | 'error';

const SOUND_FILES: Record<SoundKey, string> = {
  move: 'Move.mp3',
  capture: 'Capture.mp3',
  notify: 'GenericNotify.mp3',
  confirmation: 'Confirmation.mp3',
  error: 'Error.mp3',
};

let audioCtx: AudioContext | null = null;
const decodedBuffers = new Map<SoundKey, AudioBuffer>();
const loadingPromises = new Map<SoundKey, Promise<AudioBuffer | null>>();
let gestureListenerAttached = false;

function getSoundUrl(key: SoundKey): string {
  const rel = `sounds/${SOUND_FILES[key]}`;
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL(rel);
  }
  return `./${rel}`;
}

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) audioCtx = new Ctor();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function ensureGestureUnlock(): void {
  if (gestureListenerAttached || typeof window === 'undefined') return;
  gestureListenerAttached = true;
  const unlock = () => {
    const ctx = getAudioCtx();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    preloadSounds();
  };
  window.addEventListener('pointerdown', unlock, { once: true, passive: true });
  window.addEventListener('keydown', unlock, { once: true, passive: true });
}

async function loadBuffer(key: SoundKey): Promise<AudioBuffer | null> {
  const existing = decodedBuffers.get(key);
  if (existing) return existing;

  const inflight = loadingPromises.get(key);
  if (inflight) return inflight;

  const ctx = getAudioCtx();
  if (!ctx) return null;

  const p = fetch(getSoundUrl(key))
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((arr) => ctx.decodeAudioData(arr))
    .then((buf) => {
      decodedBuffers.set(key, buf);
      return buf;
    })
    .catch(() => null)
    .finally(() => {
      loadingPromises.delete(key);
    });

  loadingPromises.set(key, p);
  return p;
}

export function preloadSounds(): void {
  for (const key of Object.keys(SOUND_FILES) as SoundKey[]) {
    void loadBuffer(key);
  }
}

function playSound(key: SoundKey, gainLevel = 1.0): void {
  ensureGestureUnlock();
  const ctx = getAudioCtx();
  const buf = decodedBuffers.get(key);

  if (ctx && buf) {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    gain.gain.setValueAtTime(gainLevel, ctx.currentTime);
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(0);
    return;
  }

  // Trigger background decode for subsequent zero-latency plays
  void loadBuffer(key);

  // Immediate HTMLAudioElement fallback at full clear volume
  if (typeof Audio !== 'undefined') {
    try {
      const el = new Audio(getSoundUrl(key));
      el.volume = Math.min(1, Math.max(0, gainLevel));
      el.play().catch(() => {});
    } catch {
      // ignore autoplay block before first gesture
    }
  }
}

/**
 * Unlocks Web Audio on user gesture, preloads all Lichess classic sounds,
 * and plays a confirmation sound.
 */
export function unlockSoundEngine(): void {
  const ctx = getAudioCtx();
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  preloadSounds();
  playSound('confirmation', 0.9);
}

/**
 * Plays Lichess's classic ("standard") chess sound effects at clear, full volume.
 */
export function playMoveSound(san: string, classification: MoveClassification): void {
  if (san.includes('#')) {
    playSound('notify', 1.0);
    return;
  }
  if (classification === 'brilliant' || classification === 'great') {
    playSound('confirmation', 1.0);
    return;
  }
  if (classification === 'blunder') {
    playSound('error', 0.95);
    return;
  }
  if (san.includes('x')) {
    playSound('capture', 1.0);
    return;
  }
  playSound('move', 1.0);
}

/**
 * Speaks Coach text if the OS/browser has TTS voices available.
 */
export function speakCoachText(text: string): boolean {
  if (typeof window === 'undefined' || !window.speechSynthesis) return false;
  try {
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return false;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const english = voices.find((v) => v.lang.toLowerCase().startsWith('en'));
    if (english) utter.voice = english;
    utter.rate = 1.04;
    utter.volume = 1.0;
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}
