import type {
  AudioContextLike,
  AudioNodeLike,
  GainNodeLike,
} from './synth-audio.js';

export interface BgmSynthOptions {
  readonly audioContext?: AudioContextLike | null;
  readonly initialMuted?: boolean;
  readonly initialVolume?: number;
  readonly enabled?: boolean;
  readonly chordIntervalMs?: number;
}

export interface BgmSynthController {
  unlock(): Promise<void>;
  start(): void;
  pause(): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  setVolume(volume: number): void;
  getVolume(): number;
  isPlaying(): boolean;
  dispose(): void;
}

// Soothing Lo-Fi progression: Fmaj7 -> Em7 -> Dm7 -> Cmaj7 (Hz)
const LOFI_CHORDS: readonly (readonly number[])[] = [
  [174.61, 220.0, 261.63, 329.63], // Fmaj7
  [164.81, 196.0, 246.94, 293.66], // Em7
  [146.83, 174.61, 220.0, 261.63], // Dm7
  [130.81, 164.81, 196.0, 246.94], // Cmaj7
];

const BASS_NOTES: readonly number[] = [87.31, 82.41, 73.42, 65.41];
const DEFAULT_CHORD_INTERVAL_MS = 2400;
const DEFAULT_VOLUME = 0.18;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function safeDisconnect(node: AudioNodeLike): void {
  try {
    node.disconnect();
  } catch {
    // Ignore disconnect errors during teardown.
  }
}

function resolveDefaultAudioContext(): AudioContextLike | null {
  const globalObj = globalThis as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  const Ctor = globalObj.AudioContext ?? globalObj.webkitAudioContext;
  if (!Ctor) {
    return null;
  }
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

export function createBgmSynth(options: BgmSynthOptions = {}): BgmSynthController {
  const enabled = options.enabled ?? true;
  const ownsContext = options.audioContext === undefined && enabled;
  const ctx: AudioContextLike | null = !enabled
    ? null
    : options.audioContext !== undefined
      ? options.audioContext
      : resolveDefaultAudioContext();

  const chordIntervalMs = Math.max(400, Math.floor(options.chordIntervalMs ?? DEFAULT_CHORD_INTERVAL_MS));
  let muted = options.initialMuted ?? false;
  let volume = clamp(options.initialVolume ?? DEFAULT_VOLUME, 0, 1);
  let playing = false;
  let disposed = false;
  let chordIndex = 0;
  let timerId: ReturnType<typeof setInterval> | null = null;

  let masterGain: GainNodeLike | null = null;
  let lowpass: AudioNodeLike | null = null;

  if (ctx) {
    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : volume;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(950, ctx.currentTime);
    filter.Q.setValueAtTime(0.7, ctx.currentTime);
    filter.connect(masterGain);
    masterGain.connect(ctx.destination);
    lowpass = filter;
  }

  function syncGain(): void {
    if (!masterGain || disposed) {
      return;
    }
    const target = muted ? 0 : volume;
    masterGain.gain.value = target;
    if (ctx) {
      masterGain.gain.setValueAtTime(target, ctx.currentTime);
    }
  }

  function clearTimer(): void {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function triggerChord(): void {
    if (disposed || !playing || muted || !ctx || !lowpass) {
      return;
    }

    const chord = LOFI_CHORDS[chordIndex % LOFI_CHORDS.length]!;
    const bassFreq = BASS_NOTES[chordIndex % BASS_NOTES.length]!;
    chordIndex = (chordIndex + 1) % LOFI_CHORDS.length;

    const t = ctx.currentTime;
    const durSec = chordIntervalMs / 1000;
    const attackSec = Math.min(0.28, durSec * 0.2);

    // Warm electric-piano style chord pad voices.
    for (let i = 0; i < chord.length; i += 1) {
      const freq = chord[i]!;
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t);
      osc.detune.setValueAtTime((i - 1.5) * 4, t);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.085, t + attackSec);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + durSec + 0.35);

      osc.connect(gain);
      gain.connect(lowpass);
      osc.onended = () => {
        safeDisconnect(osc);
        safeDisconnect(gain);
      };

      osc.start(t + i * 0.03);
      osc.stop(t + durSec + 0.4);
    }

    // Gentle sub-bass root pulse.
    const bassOsc = ctx.createOscillator();
    bassOsc.type = 'sine';
    bassOsc.frequency.setValueAtTime(bassFreq, t);

    const bassGain = ctx.createGain();
    bassGain.gain.setValueAtTime(0.0001, t);
    bassGain.gain.linearRampToValueAtTime(0.14, t + 0.08);
    bassGain.gain.exponentialRampToValueAtTime(0.0001, t + durSec * 0.92);

    bassOsc.connect(bassGain);
    bassGain.connect(lowpass);
    bassOsc.onended = () => {
      safeDisconnect(bassOsc);
      safeDisconnect(bassGain);
    };
    bassOsc.start(t);
    bassOsc.stop(t + durSec);
  }

  function ensureTimer(): void {
    if (disposed || !playing || muted || !ctx || timerId !== null) {
      return;
    }
    triggerChord();
    timerId = setInterval(() => {
      triggerChord();
    }, chordIntervalMs);
  }

  async function unlock(): Promise<void> {
    if (disposed || !ctx) {
      return;
    }
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  }

  function start(): void {
    if (disposed || !enabled || !ctx) {
      return;
    }
    playing = true;
    ensureTimer();
  }

  function pause(): void {
    playing = false;
    clearTimer();
  }

  function setMuted(nextMuted: boolean): void {
    muted = Boolean(nextMuted);
    syncGain();
    if (muted) {
      clearTimer();
    } else if (playing) {
      ensureTimer();
    }
  }

  function isMuted(): boolean {
    return muted;
  }

  function setVolume(nextVolume: number): void {
    volume = clamp(nextVolume, 0, 1);
    syncGain();
  }

  function getVolume(): number {
    return volume;
  }

  function isPlaying(): boolean {
    return playing && !muted && !disposed && ctx !== null;
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    playing = false;
    clearTimer();
    if (lowpass) {
      safeDisconnect(lowpass);
    }
    if (masterGain) {
      safeDisconnect(masterGain);
    }
    if (ownsContext && ctx && typeof ctx.close === 'function') {
      void ctx.close();
    }
  }

  return {
    unlock,
    start,
    pause,
    setMuted,
    isMuted,
    setVolume,
    getVolume,
    isPlaying,
    dispose,
  };
}
