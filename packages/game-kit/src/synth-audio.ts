export type SfxProfile = 'spin' | 'clack' | 'ko' | 'victory';

export interface SfxPlayOptions {
  readonly intensity?: number;
  readonly detune?: number;
}

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): AudioParamLike;
  linearRampToValueAtTime(value: number, endTime: number): AudioParamLike;
  exponentialRampToValueAtTime(value: number, endTime: number): AudioParamLike;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): AudioNodeLike;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
  readonly detune: AudioParamLike;
  onended: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  onended: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface AudioContextLike {
  readonly state: AudioContextState | string;
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  createOscillator(): OscillatorNodeLike;
  createGain(): GainNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  createDynamicsCompressor?(): AudioNodeLike;
  resume(): Promise<void>;
  close?(): Promise<void>;
}

export interface SynthAudioOptions {
  readonly audioContext?: AudioContextLike | null;
  readonly nowMs?: () => number;
  readonly initialVolume?: number;
  readonly initialMuted?: boolean;
}

export interface SynthAudioEngine {
  unlock(): Promise<void>;
  playSpin(opts?: SfxPlayOptions): boolean;
  playClack(opts?: SfxPlayOptions): boolean;
  playKO(opts?: SfxPlayOptions): boolean;
  playVictory(opts?: SfxPlayOptions): boolean;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  setMasterVolume(volume: number): void;
  getMasterVolume(): number;
  dispose(): void;
}

interface ProfileGuardConfig {
  readonly cooldownMs: number;
  readonly maxVoices: number;
  readonly durationMs: number;
}

const PROFILE_GUARDS: Record<SfxProfile, ProfileGuardConfig> = {
  spin: { cooldownMs: 120, maxVoices: 3, durationMs: 260 },
  clack: { cooldownMs: 40, maxVoices: 6, durationMs: 65 },
  ko: { cooldownMs: 150, maxVoices: 2, durationMs: 380 },
  victory: { cooldownMs: 500, maxVoices: 1, durationMs: 650 },
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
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

function createNoiseBuffer(ctx: AudioContextLike, durationSec: number): AudioBufferLike {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function safeDisconnect(node: AudioNodeLike): void {
  try {
    node.disconnect();
  } catch {
    // Ignore disconnect errors on already torn-down audio nodes.
  }
}

export function createSynthAudioEngine(options: SynthAudioOptions = {}): SynthAudioEngine {
  const ownsContext = options.audioContext === undefined;
  const ctx: AudioContextLike | null =
    options.audioContext !== undefined ? options.audioContext : resolveDefaultAudioContext();
  const nowMs = options.nowMs ?? (() => Date.now());

  let muted = options.initialMuted ?? false;
  let masterVolume = clamp(options.initialVolume ?? 0.6, 0, 1);
  let disposed = false;

  const lastPlayedAt: Record<SfxProfile, number> = {
    spin: -Infinity,
    clack: -Infinity,
    ko: -Infinity,
    victory: -Infinity,
  };

  const activeVoiceExpirations: Record<SfxProfile, number[]> = {
    spin: [],
    clack: [],
    ko: [],
    victory: [],
  };

  let masterGain: GainNodeLike | null = null;
  let compressor: AudioNodeLike | null = null;
  let inputNode: AudioNodeLike | null = null;

  if (ctx) {
    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : masterVolume;
    if (typeof ctx.createDynamicsCompressor === 'function') {
      compressor = ctx.createDynamicsCompressor();
      compressor.connect(masterGain);
      inputNode = compressor;
    } else {
      inputNode = masterGain;
    }
    masterGain.connect(ctx.destination);
  }

  function pruneExpiredVoices(profile: SfxProfile, now: number): void {
    const active = activeVoiceExpirations[profile];
    let writeIndex = 0;
    for (let i = 0; i < active.length; i += 1) {
      const expiry = active[i];
      if (expiry !== undefined && expiry > now) {
        active[writeIndex] = expiry;
        writeIndex += 1;
      }
    }
    active.length = writeIndex;
  }

  function acquireVoiceSlot(profile: SfxProfile): boolean {
    if (disposed || muted || !ctx || !inputNode) {
      return false;
    }

    const guard = PROFILE_GUARDS[profile];
    const now = nowMs();
    pruneExpiredVoices(profile, now);

    if (now - lastPlayedAt[profile] < guard.cooldownMs) {
      return false;
    }

    const active = activeVoiceExpirations[profile];
    if (active.length >= guard.maxVoices) {
      return false;
    }

    lastPlayedAt[profile] = now;
    active.push(now + guard.durationMs);
    return true;
  }

  function syncMasterGain(): void {
    if (!masterGain || disposed) {
      return;
    }
    const target = muted ? 0 : masterVolume;
    masterGain.gain.value = target;
    if (ctx) {
      masterGain.gain.setValueAtTime(target, ctx.currentTime);
    }
  }

  function attachNoiseBurst(
    context: AudioContextLike,
    target: AudioNodeLike,
    startTime: number,
    durationSec: number,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    q: number,
    peakGain: number
  ): void {
    const source = context.createBufferSource();
    source.buffer = createNoiseBuffer(context, durationSec);

    const filter = context.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, startTime);
    filter.frequency.setValueAtTime(Math.max(20, startFreq), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + durationSec);

    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(target);
    source.onended = () => {
      safeDisconnect(source);
      safeDisconnect(filter);
      safeDisconnect(gain);
    };

    source.start(startTime);
    source.stop(startTime + durationSec + 0.02);
  }

  function playSpin(opts: SfxPlayOptions = {}): boolean {
    if (!acquireVoiceSlot('spin') || !ctx || !inputNode) {
      return false;
    }

    const intensity = clamp(opts.intensity ?? 0.75, 0, 1);
    const detuneCents = clamp(opts.detune ?? 0, -1, 1) * 120;
    const t = ctx.currentTime;
    const dur = 0.26;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.detune.setValueAtTime(detuneCents, t);
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(420 + intensity * 120, t + 0.11);
    osc.frequency.exponentialRampToValueAtTime(240 + intensity * 80, t + dur);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.5, t);
    filter.frequency.setValueAtTime(500, t);
    filter.frequency.exponentialRampToValueAtTime(1400 + intensity * 600, t + dur);

    const gain = ctx.createGain();
    const peak = 0.08 + intensity * 0.18;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(inputNode);
    osc.onended = () => {
      safeDisconnect(osc);
      safeDisconnect(filter);
      safeDisconnect(gain);
    };
    osc.start(t);
    osc.stop(t + dur + 0.02);

    attachNoiseBurst(
      ctx,
      inputNode,
      t,
      dur,
      'bandpass',
      500,
      1800,
      2.5,
      0.05 + intensity * 0.12
    );

    return true;
  }

  function playClack(opts: SfxPlayOptions = {}): boolean {
    if (!acquireVoiceSlot('clack') || !ctx || !inputNode) {
      return false;
    }

    const intensity = clamp(opts.intensity ?? 0.65, 0, 1);
    const detuneCents = clamp(opts.detune ?? 0, -1, 1) * 180;
    const t = ctx.currentTime;
    const dur = 0.065;
    const pingFreqs = [1400, 2180] as const;

    for (const freq of pingFreqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.detune.setValueAtTime(detuneCents, t);
      osc.frequency.setValueAtTime(freq + intensity * 160, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.85, t + dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.08 + intensity * 0.18, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(gain);
      gain.connect(inputNode);
      osc.onended = () => {
        safeDisconnect(osc);
        safeDisconnect(gain);
      };
      osc.start(t);
      osc.stop(t + dur + 0.01);
    }

    attachNoiseBurst(
      ctx,
      inputNode,
      t,
      dur * 0.8,
      'highpass',
      1800 + intensity * 600,
      2600,
      1.2,
      0.08 + intensity * 0.18
    );

    return true;
  }

  function playKO(opts: SfxPlayOptions = {}): boolean {
    if (!acquireVoiceSlot('ko') || !ctx || !inputNode) {
      return false;
    }

    const intensity = clamp(opts.intensity ?? 0.85, 0, 1);
    const detuneCents = clamp(opts.detune ?? 0, -1, 1) * 80;
    const t = ctx.currentTime;
    const dur = 0.34 + intensity * 0.08;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.detune.setValueAtTime(detuneCents, t);
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + dur);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.16 + intensity * 0.24, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(gain);
    gain.connect(inputNode);
    osc.onended = () => {
      safeDisconnect(osc);
      safeDisconnect(gain);
    };
    osc.start(t);
    osc.stop(t + dur + 0.02);

    attachNoiseBurst(
      ctx,
      inputNode,
      t,
      dur * 0.9,
      'lowpass',
      900,
      180,
      0.8,
      0.1 + intensity * 0.2
    );

    return true;
  }

  function playVictory(opts: SfxPlayOptions = {}): boolean {
    if (!acquireVoiceSlot('victory') || !ctx || !inputNode) {
      return false;
    }

    const intensity = clamp(opts.intensity ?? 0.85, 0, 1);
    const detuneCents = clamp(opts.detune ?? 0, -1, 1) * 40;
    const t = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99] as const;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2600, t);
    filter.connect(inputNode);

    const sharedNodes = notes.length;
    let endedCount = 0;

    notes.forEach((freq, index) => {
      const start = t + index * 0.11;
      const dur = index === notes.length - 1 ? 0.42 : 0.18;

      const osc = ctx.createOscillator();
      osc.type = index === notes.length - 1 ? 'triangle' : 'square';
      osc.detune.setValueAtTime(detuneCents, start);
      osc.frequency.setValueAtTime(freq, start);

      const gain = ctx.createGain();
      const peak = 0.08 + intensity * 0.14;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(gain);
      gain.connect(filter);
      osc.onended = () => {
        safeDisconnect(osc);
        safeDisconnect(gain);
        endedCount += 1;
        if (endedCount >= sharedNodes) {
          safeDisconnect(filter);
        }
      };

      osc.start(start);
      osc.stop(start + dur + 0.02);
    });

    return true;
  }

  async function unlock(): Promise<void> {
    if (disposed || !ctx) {
      return;
    }
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  }

  function setMuted(nextMuted: boolean): void {
    muted = Boolean(nextMuted);
    syncMasterGain();
  }

  function isMuted(): boolean {
    return muted;
  }

  function setMasterVolume(volume: number): void {
    masterVolume = clamp(volume, 0, 1);
    syncMasterGain();
  }

  function getMasterVolume(): number {
    return masterVolume;
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    if (compressor) {
      safeDisconnect(compressor);
    }
    if (masterGain) {
      safeDisconnect(masterGain);
    }
    if (ownsContext && ctx && typeof ctx.close === 'function') {
      void ctx.close();
    }
    activeVoiceExpirations.spin.length = 0;
    activeVoiceExpirations.clack.length = 0;
    activeVoiceExpirations.ko.length = 0;
    activeVoiceExpirations.victory.length = 0;
  }

  return {
    unlock,
    playSpin,
    playClack,
    playKO,
    playVictory,
    setMuted,
    isMuted,
    setMasterVolume,
    getMasterVolume,
    dispose,
  };
}
