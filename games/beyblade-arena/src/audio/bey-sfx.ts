import {
  type AudioContextLike,
  createSynthAudioEngine,
  type SynthAudioEngine,
} from '../../../../packages/game-kit/src/synth-audio.js';
import type { ArenaStepOutput } from '../engine/arena-state.js';

export interface BeySfxOptions {
  readonly audioContext?: AudioContextLike | null;
  readonly initialMuted?: boolean;
  readonly initialVolume?: number;
  readonly nowMs?: () => number;
}

export interface BeySfxController {
  unlock(): Promise<void>;
  playLaunch(intensity?: number): boolean;
  playFromStep(output: ArenaStepOutput): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  dispose(): void;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

export function createBeySfx(options: BeySfxOptions = {}): BeySfxController {
  const synth: SynthAudioEngine = createSynthAudioEngine({
    audioContext: options.audioContext,
    initialMuted: options.initialMuted ?? false,
    initialVolume: options.initialVolume ?? 0.65,
    nowMs: options.nowMs,
  });

  function playLaunch(intensity = 0.7): boolean {
    return synth.playSpin({ intensity: clamp(intensity, 0, 1) });
  }

  function playFromStep(output: ArenaStepOutput): void {
    if (output.collisions.length > 0) {
      const topCollisions = [...output.collisions]
        .sort((a, b) => b.impactSpeed - a.impactSpeed)
        .slice(0, 2);

      for (const collision of topCollisions) {
        const intensity = clamp(collision.impactSpeed / 500, 0.25, 1);
        synth.playClack({
          intensity,
          detune: collision.isCrit ? 0.4 : 0,
        });
      }
    }

    if (output.shockwaveApplied) {
      synth.playSpin({ intensity: 0.7 });
    }

    if (output.eliminations.length > 0) {
      synth.playKO({ intensity: 0.9 });
    }

    if (output.victoryTriggered) {
      synth.playVictory({ intensity: 1.0 });
    }
  }

  return {
    unlock: () => synth.unlock(),
    playLaunch,
    playFromStep,
    setMuted: (muted: boolean) => synth.setMuted(muted),
    isMuted: () => synth.isMuted(),
    dispose: () => synth.dispose(),
  };
}
