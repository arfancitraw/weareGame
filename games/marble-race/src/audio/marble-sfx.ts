import {
  type AudioContextLike,
  createSynthAudioEngine,
  type SynthAudioEngine,
  type SynthAudioOptions,
} from '../../../../packages/game-kit/src/synth-audio.js';

export interface MarbleSfxOptions {
  readonly audioContext?: AudioContextLike | null;
  readonly initialMuted?: boolean;
  readonly initialVolume?: number;
  readonly nowMs?: () => number;
}

export interface MarbleSfxController {
  unlock(): Promise<void>;
  playPegPlink(intensity?: number, seedOffset?: number): boolean;
  playBumperHit(intensity?: number): boolean;
  playTurboBoost(intensity?: number): boolean;
  playHazardShock(intensity?: number): boolean;
  playFinishFanfare(isWinner?: boolean): boolean;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  setMasterVolume(volume: number): void;
  getMasterVolume(): number;
  dispose(): void;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

export function createMarbleSfx(options: MarbleSfxOptions = {}): MarbleSfxController {
  const synthOptions: SynthAudioOptions = {
    audioContext: options.audioContext,
    initialMuted: options.initialMuted ?? false,
    initialVolume: options.initialVolume ?? 0.65,
    nowMs: options.nowMs,
  };
  const synth: SynthAudioEngine = createSynthAudioEngine(synthOptions);

  function playPegPlink(intensity = 0.45, seedOffset = 0): boolean {
    const safeIntensity = clamp(intensity, 0.15, 1);
    const safeDetune = clamp(seedOffset, -0.6, 0.6);
    return synth.playClack({
      intensity: safeIntensity,
      detune: safeDetune,
    });
  }

  function playBumperHit(intensity = 0.8): boolean {
    const safeIntensity = clamp(intensity, 0.35, 1);
    return synth.playClack({
      intensity: safeIntensity,
      detune: -0.25,
    });
  }

  function playTurboBoost(intensity = 0.75): boolean {
    return synth.playSpin({
      intensity: clamp(intensity, 0.2, 1),
    });
  }

  function playHazardShock(intensity = 0.85): boolean {
    return synth.playKO({
      intensity: clamp(intensity, 0.25, 1),
    });
  }

  function playFinishFanfare(isWinner = true): boolean {
    return synth.playVictory({
      intensity: isWinner ? 1.0 : 0.65,
      detune: isWinner ? 0.1 : -0.1,
    });
  }

  return {
    unlock: () => synth.unlock(),
    playPegPlink,
    playBumperHit,
    playTurboBoost,
    playHazardShock,
    playFinishFanfare,
    setMuted: (muted: boolean) => synth.setMuted(muted),
    isMuted: () => synth.isMuted(),
    setMasterVolume: (volume: number) => synth.setMasterVolume(clamp(volume, 0, 1)),
    getMasterVolume: () => synth.getMasterVolume(),
    dispose: () => synth.dispose(),
  };
}
