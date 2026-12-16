import {
  isSafeThemeAudioUrl,
  type CompiledSoundBundle,
  type MoveClassification,
  type SoundClipSource,
  type SoundEventKey,
  type SoundSynthId,
} from '@lichessreview/review-core';
import {
  ACTIVE_SOUND_STORAGE_KEY,
  CHROME_SOUND_BUNDLE_KEY,
  THEME_STATE_STORAGE_KEY,
  loadCompiledSoundBundle,
} from '../theme/themeRuntime';

type BuiltinSoundKey = 'move' | 'capture' | 'notify' | 'confirmation' | 'error';

const BUILTIN_SOUND_FILES: Record<BuiltinSoundKey, string> = {
  move: 'Move.mp3',
  capture: 'Capture.mp3',
  notify: 'GenericNotify.mp3',
  confirmation: 'Confirmation.mp3',
  error: 'Error.mp3',
};

const EVENT_TO_BUILTIN: Record<SoundEventKey, BuiltinSoundKey> = {
  move: 'move',
  capture: 'capture',
  check: 'notify',
  castle: 'move',
  promote: 'confirmation',
  checkmate: 'notify',
  brilliant: 'confirmation',
  blunder: 'error',
  notify: 'notify',
  confirmation: 'confirmation',
};

let audioCtx: AudioContext | null = null;
const decodedBuiltinBuffers = new Map<BuiltinSoundKey, AudioBuffer>();
const loadingBuiltinPromises = new Map<BuiltinSoundKey, Promise<AudioBuffer | null>>();
const decodedCustomBuffers = new Map<string, AudioBuffer>();
const loadingCustomPromises = new Map<string, Promise<AudioBuffer | null>>();
let gestureListenerAttached = false;
let soundListenersAttached = false;
let cachedBundle: CompiledSoundBundle | null = null;

function getSoundUrl(key: BuiltinSoundKey): string {
  const rel = `sounds/${BUILTIN_SOUND_FILES[key]}`;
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

function ensureSoundBundleListeners(): void {
  if (soundListenersAttached || typeof window === 'undefined') return;
  soundListenersAttached = true;

  window.addEventListener('lichessclient-sounds-updated', (ev) => {
    const detail = (ev as CustomEvent<CompiledSoundBundle>).detail;
    cachedBundle = detail ?? loadCompiledSoundBundle();
  });

  window.addEventListener('storage', (ev) => {
    if (ev.key === THEME_STATE_STORAGE_KEY || ev.key === ACTIVE_SOUND_STORAGE_KEY) {
      cachedBundle = loadCompiledSoundBundle();
    }
  });

  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    chrome.storage.local.get([CHROME_SOUND_BUNDLE_KEY], (res) => {
      const b = res[CHROME_SOUND_BUNDLE_KEY] as CompiledSoundBundle | undefined;
      if (b && b.clips && (!cachedBundle || Object.keys(cachedBundle.clips).length === 0)) {
        cachedBundle = b;
      }
    });
    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area === 'local' && changes[CHROME_SOUND_BUNDLE_KEY]) {
        const next = changes[CHROME_SOUND_BUNDLE_KEY].newValue as CompiledSoundBundle | undefined;
        cachedBundle = next ?? { packIds: [], packNames: [], clips: {}, sources: {} };
      }
    });
  }
}

function getActiveSoundBundle(): CompiledSoundBundle {
  ensureSoundBundleListeners();
  if (!cachedBundle) {
    cachedBundle = loadCompiledSoundBundle();
  }
  return cachedBundle;
}

function getPluginSoundOverride(event: SoundEventKey): SoundClipSource | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    __lichessClientSoundOverrides?: Map<string, Partial<Record<SoundEventKey, SoundClipSource>>>;
  };
  const map = w.__lichessClientSoundOverrides;
  if (!map || map.size === 0) return null;
  let matched: SoundClipSource | null = null;
  for (const overrides of map.values()) {
    const clip = overrides?.[event];
    if (clip && (clip.url || clip.synth)) {
      matched = clip;
    }
  }
  return matched;
}

async function loadBuiltinBuffer(key: BuiltinSoundKey): Promise<AudioBuffer | null> {
  const existing = decodedBuiltinBuffers.get(key);
  if (existing) return existing;

  const inflight = loadingBuiltinPromises.get(key);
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
      decodedBuiltinBuffers.set(key, buf);
      return buf;
    })
    .catch(() => null)
    .finally(() => {
      loadingBuiltinPromises.delete(key);
    });

  loadingBuiltinPromises.set(key, p);
  return p;
}

async function loadCustomBuffer(url: string): Promise<AudioBuffer | null> {
  if (!isSafeThemeAudioUrl(url)) return null;
  const existing = decodedCustomBuffers.get(url);
  if (existing) return existing;

  const inflight = loadingCustomPromises.get(url);
  if (inflight) return inflight;

  const ctx = getAudioCtx();
  if (!ctx) return null;

  const p = fetch(url, { credentials: 'omit', mode: 'cors' })
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((arr) => ctx.decodeAudioData(arr))
    .then((buf) => {
      if (decodedCustomBuffers.size > 48) {
        const oldest = decodedCustomBuffers.keys().next().value;
        if (oldest !== undefined) decodedCustomBuffers.delete(oldest);
      }
      decodedCustomBuffers.set(url, buf);
      return buf;
    })
    .catch(() => null)
    .finally(() => {
      loadingCustomPromises.delete(url);
    });

  loadingCustomPromises.set(url, p);
  return p;
}

// ============================================================================
// Procedural Web Audio Synthesizer for Built-in Sound Packs
// (Heavy Wood Thuds · Retro 8-Bit Arcade · Anime / Meme SFX · Crystal Chimes)
// ============================================================================

function playToneNode(
  ctx: AudioContext,
  opts: {
    type: OscillatorType;
    startFreq: number;
    endFreq?: number;
    delay?: number;
    duration: number;
    gain: number;
    filterFreq?: number;
  }
): void {
  const t0 = ctx.currentTime + (opts.delay ?? 0);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.startFreq, t0);
  if (opts.endFreq && opts.endFreq !== opts.startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), t0 + opts.duration);
  }
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(Math.min(1, opts.gain), t0 + Math.min(0.008, opts.duration * 0.2));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.duration);

  if (opts.filterFreq) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(opts.filterFreq, t0);
    osc.connect(filter);
    filter.connect(g);
  } else {
    osc.connect(g);
  }
  g.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + opts.duration + 0.02);
}

function playNoiseBurst(
  ctx: AudioContext,
  opts: { delay?: number; duration: number; gain: number; filterType?: BiquadFilterType; filterFreq: number }
): void {
  const t0 = ctx.currentTime + (opts.delay ?? 0);
  const len = Math.max(1, Math.floor(ctx.sampleRate * opts.duration));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp((-i / len) * 4);
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType ?? 'lowpass';
  filter.frequency.setValueAtTime(opts.filterFreq, t0);
  const g = ctx.createGain();
  g.gain.setValueAtTime(Math.min(1, opts.gain), t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.duration);
  src.connect(filter);
  filter.connect(g);
  g.connect(ctx.destination);
  src.start(t0);
}

function playSynthSound(synth: SoundSynthId, gainScale = 1.0): boolean {
  const ctx = getAudioCtx();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  const g = Math.max(0.05, Math.min(1.5, gainScale));

  switch (synth) {
    // ---- Heavy Wood Thuds ----
    case 'thud_move':
      playToneNode(ctx, { type: 'sine', startFreq: 165, endFreq: 52, duration: 0.085, gain: 0.65 * g, filterFreq: 420 });
      playNoiseBurst(ctx, { duration: 0.045, gain: 0.25 * g, filterType: 'lowpass', filterFreq: 550 });
      return true;
    case 'thud_capture':
      playToneNode(ctx, { type: 'triangle', startFreq: 210, endFreq: 44, duration: 0.13, gain: 0.85 * g, filterFreq: 520 });
      playNoiseBurst(ctx, { duration: 0.075, gain: 0.45 * g, filterType: 'bandpass', filterFreq: 680 });
      return true;
    case 'thud_check':
      playToneNode(ctx, { type: 'triangle', startFreq: 310, endFreq: 85, duration: 0.11, gain: 0.7 * g });
      playToneNode(ctx, { type: 'sine', startFreq: 520, endFreq: 260, delay: 0.03, duration: 0.12, gain: 0.4 * g });
      return true;
    case 'thud_castle':
      playToneNode(ctx, { type: 'sine', startFreq: 160, endFreq: 52, duration: 0.075, gain: 0.6 * g });
      playToneNode(ctx, { type: 'sine', startFreq: 185, endFreq: 58, delay: 0.085, duration: 0.09, gain: 0.7 * g });
      return true;
    case 'thud_promote':
      playToneNode(ctx, { type: 'sine', startFreq: 180, endFreq: 65, duration: 0.09, gain: 0.65 * g });
      playToneNode(ctx, { type: 'triangle', startFreq: 440, endFreq: 660, delay: 0.05, duration: 0.18, gain: 0.35 * g });
      return true;
    case 'thud_checkmate':
      playToneNode(ctx, { type: 'sine', startFreq: 140, endFreq: 32, duration: 0.32, gain: 0.95 * g, filterFreq: 360 });
      playNoiseBurst(ctx, { duration: 0.14, gain: 0.55 * g, filterType: 'lowpass', filterFreq: 500 });
      return true;
    case 'thud_brilliant':
      playToneNode(ctx, { type: 'sine', startFreq: 170, endFreq: 60, duration: 0.09, gain: 0.55 * g });
      playToneNode(ctx, { type: 'sine', startFreq: 587, endFreq: 880, delay: 0.04, duration: 0.24, gain: 0.36 * g });
      return true;
    case 'thud_blunder':
      playToneNode(ctx, { type: 'sawtooth', startFreq: 135, endFreq: 58, duration: 0.22, gain: 0.45 * g, filterFreq: 320 });
      return true;

    // ---- Retro 8-Bit Arcade ----
    case 'retro_move':
      playToneNode(ctx, { type: 'square', startFreq: 330, endFreq: 440, duration: 0.055, gain: 0.24 * g });
      return true;
    case 'retro_capture':
      playToneNode(ctx, { type: 'square', startFreq: 520, endFreq: 160, duration: 0.095, gain: 0.3 * g });
      playNoiseBurst(ctx, { duration: 0.055, gain: 0.22 * g, filterType: 'highpass', filterFreq: 1400 });
      return true;
    case 'retro_check':
      playToneNode(ctx, { type: 'square', startFreq: 740, duration: 0.06, gain: 0.28 * g });
      playToneNode(ctx, { type: 'square', startFreq: 988, delay: 0.065, duration: 0.09, gain: 0.28 * g });
      return true;
    case 'retro_castle':
      playToneNode(ctx, { type: 'square', startFreq: 262, duration: 0.05, gain: 0.24 * g });
      playToneNode(ctx, { type: 'square', startFreq: 330, delay: 0.055, duration: 0.05, gain: 0.24 * g });
      playToneNode(ctx, { type: 'square', startFreq: 523, delay: 0.11, duration: 0.08, gain: 0.26 * g });
      return true;
    case 'retro_promote':
      [523, 659, 784, 1046].forEach((f, i) =>
        playToneNode(ctx, { type: 'square', startFreq: f, delay: i * 0.055, duration: 0.08, gain: 0.24 * g })
      );
      return true;
    case 'retro_checkmate':
      [523, 659, 784, 1046, 784, 1046].forEach((f, i) =>
        playToneNode(ctx, {
          type: 'square',
          startFreq: f,
          delay: i * 0.075,
          duration: i === 5 ? 0.28 : 0.07,
          gain: 0.26 * g,
        })
      );
      return true;
    case 'retro_brilliant':
      playToneNode(ctx, { type: 'square', startFreq: 988, duration: 0.07, gain: 0.26 * g });
      playToneNode(ctx, { type: 'square', startFreq: 1319, delay: 0.075, duration: 0.18, gain: 0.28 * g });
      return true;
    case 'retro_blunder':
      playToneNode(ctx, { type: 'sawtooth', startFreq: 290, endFreq: 145, duration: 0.12, gain: 0.28 * g });
      playToneNode(ctx, { type: 'sawtooth', startFreq: 195, endFreq: 92, delay: 0.12, duration: 0.22, gain: 0.3 * g });
      return true;

    // ---- Anime / Meme SFX ----
    case 'anime_move':
      playNoiseBurst(ctx, { duration: 0.08, gain: 0.38 * g, filterType: 'bandpass', filterFreq: 2200 });
      playToneNode(ctx, { type: 'sine', startFreq: 680, endFreq: 220, duration: 0.075, gain: 0.25 * g });
      return true;
    case 'anime_capture':
      playToneNode(ctx, { type: 'sawtooth', startFreq: 280, endFreq: 48, duration: 0.16, gain: 0.55 * g, filterFreq: 900 });
      playNoiseBurst(ctx, { duration: 0.09, gain: 0.5 * g, filterType: 'bandpass', filterFreq: 1350 });
      return true;
    case 'anime_check':
      playToneNode(ctx, { type: 'sine', startFreq: 880, endFreq: 2200, duration: 0.18, gain: 0.42 * g });
      playToneNode(ctx, { type: 'triangle', startFreq: 1320, endFreq: 2640, delay: 0.03, duration: 0.16, gain: 0.28 * g });
      return true;
    case 'anime_castle':
      playToneNode(ctx, { type: 'sawtooth', startFreq: 220, endFreq: 660, duration: 0.18, gain: 0.28 * g, filterFreq: 1600 });
      playToneNode(ctx, { type: 'sine', startFreq: 440, endFreq: 880, delay: 0.05, duration: 0.18, gain: 0.3 * g });
      return true;
    case 'anime_promote':
      [587, 784, 988, 1175, 1568].forEach((f, i) =>
        playToneNode(ctx, { type: 'sine', startFreq: f, delay: i * 0.045, duration: 0.16, gain: 0.28 * g })
      );
      return true;
    case 'anime_checkmate':
      // Dramatic anime bass drop + shimmer
      playToneNode(ctx, { type: 'sine', startFreq: 145, endFreq: 28, duration: 0.55, gain: 0.95 * g });
      playToneNode(ctx, { type: 'sawtooth', startFreq: 95, endFreq: 32, duration: 0.42, gain: 0.4 * g, filterFreq: 240 });
      playNoiseBurst(ctx, { duration: 0.16, gain: 0.42 * g, filterType: 'lowpass', filterFreq: 750 });
      return true;
    case 'anime_brilliant':
      [784, 1046, 1319, 1568].forEach((f, i) =>
        playToneNode(ctx, { type: 'triangle', startFreq: f, delay: i * 0.05, duration: 0.22, gain: 0.32 * g })
      );
      return true;
    case 'anime_blunder':
      // Vine-boom inspired sub-bass thump!
      playToneNode(ctx, { type: 'sine', startFreq: 115, endFreq: 34, duration: 0.48, gain: 0.95 * g });
      playToneNode(ctx, { type: 'triangle', startFreq: 82, endFreq: 30, duration: 0.42, gain: 0.55 * g, filterFreq: 190 });
      playNoiseBurst(ctx, { duration: 0.09, gain: 0.32 * g, filterType: 'lowpass', filterFreq: 400 });
      return true;

    // ---- Crystal Chimes (Amethyst Mist) ----
    case 'crystal_move':
      playToneNode(ctx, { type: 'sine', startFreq: 698, endFreq: 660, duration: 0.09, gain: 0.25 * g });
      return true;
    case 'crystal_capture':
      playToneNode(ctx, { type: 'sine', startFreq: 988, endFreq: 784, duration: 0.13, gain: 0.3 * g });
      playToneNode(ctx, { type: 'triangle', startFreq: 1480, duration: 0.09, gain: 0.16 * g });
      return true;
    case 'crystal_check':
      playToneNode(ctx, { type: 'sine', startFreq: 1046, duration: 0.12, gain: 0.28 * g });
      playToneNode(ctx, { type: 'sine', startFreq: 1319, delay: 0.06, duration: 0.16, gain: 0.28 * g });
      return true;
    case 'crystal_castle':
      playToneNode(ctx, { type: 'sine', startFreq: 659, duration: 0.09, gain: 0.24 * g });
      playToneNode(ctx, { type: 'sine', startFreq: 880, delay: 0.07, duration: 0.14, gain: 0.26 * g });
      return true;
    case 'crystal_promote':
      [659, 880, 1175, 1319].forEach((f, i) =>
        playToneNode(ctx, { type: 'sine', startFreq: f, delay: i * 0.05, duration: 0.2, gain: 0.25 * g })
      );
      return true;
    case 'crystal_checkmate':
      [523, 659, 784, 1046, 1319].forEach((f, i) =>
        playToneNode(ctx, { type: 'sine', startFreq: f, delay: i * 0.06, duration: 0.35, gain: 0.26 * g })
      );
      return true;
    case 'crystal_brilliant':
      playToneNode(ctx, { type: 'sine', startFreq: 1046, duration: 0.24, gain: 0.28 * g });
      playToneNode(ctx, { type: 'sine', startFreq: 1568, delay: 0.04, duration: 0.28, gain: 0.26 * g });
      return true;
    case 'crystal_blunder':
      playToneNode(ctx, { type: 'triangle', startFreq: 311, endFreq: 233, duration: 0.22, gain: 0.3 * g });
      playToneNode(ctx, { type: 'sine', startFreq: 294, endFreq: 220, delay: 0.04, duration: 0.24, gain: 0.25 * g });
      return true;
  }
}

function playClipSource(clip: SoundClipSource, gainLevel = 1.0): boolean {
  const effectiveGain = Math.max(0.05, Math.min(1.5, gainLevel * (clip.gain ?? 1.0)));

  if (clip.url && isSafeThemeAudioUrl(clip.url)) {
    const ctx = getAudioCtx();
    const cached = decodedCustomBuffers.get(clip.url);
    if (ctx && cached) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = cached;
      gain.gain.setValueAtTime(Math.min(1.5, effectiveGain), ctx.currentTime);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(0);
      return true;
    }
    void loadCustomBuffer(clip.url);
    if (typeof Audio !== 'undefined') {
      try {
        const el = new Audio(clip.url);
        el.volume = Math.min(1, Math.max(0, effectiveGain));
        el.play().catch(() => {});
        return true;
      } catch {
        // fall through to synth if provided
      }
    }
  }

  if (clip.synth) {
    return playSynthSound(clip.synth, effectiveGain);
  }
  return false;
}

function playBuiltinSound(key: BuiltinSoundKey, gainLevel = 1.0): void {
  ensureGestureUnlock();
  const ctx = getAudioCtx();
  const buf = decodedBuiltinBuffers.get(key);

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

  void loadBuiltinBuffer(key);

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

export function preloadSounds(): void {
  ensureSoundBundleListeners();
  for (const key of Object.keys(BUILTIN_SOUND_FILES) as BuiltinSoundKey[]) {
    void loadBuiltinBuffer(key);
  }
  const bundle = getActiveSoundBundle();
  for (const clip of Object.values(bundle.clips)) {
    if (clip?.url) {
      void loadCustomBuffer(clip.url);
    }
  }
}

/**
 * Plays a chess sound event using:
 * 1. Active plugin sound override (highest priority)
 * 2. Active stacked Sound Pack / Theme Sound modification
 * 3. Lichess classic built-in MP3 fallback
 */
export function playSoundEvent(event: SoundEventKey, gainLevel = 1.0): void {
  ensureGestureUnlock();

  const pluginClip = getPluginSoundOverride(event);
  if (pluginClip && playClipSource(pluginClip, gainLevel)) {
    return;
  }

  const bundle = getActiveSoundBundle();
  const packClip = bundle.clips[event];
  if (packClip && playClipSource(packClip, gainLevel)) {
    return;
  }

  playBuiltinSound(EVENT_TO_BUILTIN[event], gainLevel);
}

/** Plays a single sound clip directly (for Theme Studio / Sound Pack Manager previews). */
export function previewSoundClip(clip: SoundClipSource, gainLevel = 1.0): void {
  ensureGestureUnlock();
  playClipSource(clip, gainLevel);
}

/** Plays a quick 3-beat preview (move -> capture -> brilliant/checkmate) of a sound pack. */
export function previewSoundPack(clips: Partial<Record<SoundEventKey, SoundClipSource>>, volume = 1.0): void {
  ensureGestureUnlock();
  const seq: SoundEventKey[] = ['move', 'capture', 'brilliant'];
  let delay = 0;
  for (const ev of seq) {
    const clip = clips[ev];
    if (clip) {
      const d = delay;
      window.setTimeout(() => playClipSource(clip, volume), d);
      delay += 260;
    }
  }
  if (delay === 0) {
    const first = Object.values(clips).find((c) => Boolean(c && (c.url || c.synth)));
    if (first) playClipSource(first, volume);
  }
}

/**
 * Unlocks Web Audio on user gesture, preloads sounds, and plays a confirmation sound.
 */
export function unlockSoundEngine(): void {
  const ctx = getAudioCtx();
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  preloadSounds();
  playSoundEvent('confirmation', 0.9);
}

/**
 * Plays chess move sound effects, honoring stacked Custom Sound Packs & plugin overrides.
 */
export function playMoveSound(san: string, classification: MoveClassification): void {
  if (san.includes('#')) {
    playSoundEvent('checkmate', 1.0);
    return;
  }
  if (classification === 'brilliant' || classification === 'great') {
    playSoundEvent('brilliant', 1.0);
    return;
  }
  if (classification === 'blunder') {
    playSoundEvent('blunder', 0.95);
    return;
  }
  if (san.includes('=')) {
    playSoundEvent('promote', 1.0);
    return;
  }
  if (san === 'O-O' || san === 'O-O-O' || san.startsWith('O-O')) {
    playSoundEvent('castle', 1.0);
    return;
  }
  if (san.includes('+')) {
    playSoundEvent('check', 1.0);
    return;
  }
  if (san.includes('x')) {
    playSoundEvent('capture', 1.0);
    return;
  }
  playSoundEvent('move', 1.0);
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
