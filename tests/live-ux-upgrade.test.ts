import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createArenaStateMachine } from '../games/beyblade-arena/src/engine/arena-state';
import { createArenaCanvasRenderer } from '../games/beyblade-arena/src/render/arena-canvas';
import { createMarbleRaceState } from '../games/marble-race/src/engine/race-state';
import { createRaceCanvasRenderer } from '../games/marble-race/src/render/race-canvas';
import { createBgmSynth } from '../packages/game-kit/src/bgm-synth';
import type {
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
} from '../packages/game-kit/src/synth-audio';
import type { GameInputEvent } from '../packages/sdk-wearetik/src/types';

function makeSpawn(id: string, name = id, ts = 1000): GameInputEvent {
  return {
    kind: 'spawn_player',
    eventId: `ux-spawn-${id}-${ts}`,
    roomId: 'room-1',
    timestampMs: ts,
    uniqueId: id,
    nickname: name,
    rawText: '!join',
  };
}

function createMockAudioContext(): AudioContextLike {
  const makeParam = (): AudioParamLike => {
    const param: AudioParamLike = {
      value: 0,
      setValueAtTime: vi.fn(() => param),
      linearRampToValueAtTime: vi.fn(() => param),
      exponentialRampToValueAtTime: vi.fn(() => param),
    };
    return param;
  };
  const makeNode = (): AudioNodeLike => ({
    connect: vi.fn((dest: AudioNodeLike) => dest),
    disconnect: vi.fn(),
  });
  return {
    state: 'running',
    currentTime: 0,
    sampleRate: 44100,
    destination: makeNode(),
    createOscillator: vi.fn(() => ({
      ...makeNode(),
      type: 'sine' as OscillatorType,
      frequency: makeParam(),
      detune: makeParam(),
      onended: null,
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createGain: vi.fn(() => ({ ...makeNode(), gain: makeParam() })),
    createBiquadFilter: vi.fn(() => ({
      ...makeNode(),
      type: 'lowpass' as BiquadFilterType,
      frequency: makeParam(),
      Q: makeParam(),
    })),
    createBuffer: vi.fn((_c: number, length: number) => ({
      getChannelData: vi.fn(() => new Float32Array(length)),
    })),
    createBufferSource: vi.fn(() => ({
      ...makeNode(),
      buffer: null,
      onended: null,
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createDynamicsCompressor: vi.fn(() => makeNode()),
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
}

function createMockCtx(): CanvasRenderingContext2D {
  const grad = { addColorStop: vi.fn() } as unknown as CanvasGradient;
  return {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    globalAlpha: 1,
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    rect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    clip: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    clearRect: vi.fn(),
    createRadialGradient: vi.fn(() => grad),
    createLinearGradient: vi.fn(() => grad),
    fillText: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
}

describe('Live UX Upgrade: Shared Procedural Lo-Fi BGM', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('acts as a silent no-op when AudioContext is null or disabled', async () => {
    const bgm = createBgmSynth({ audioContext: null });
    await expect(bgm.unlock()).resolves.toBeUndefined();
    bgm.start();
    expect(bgm.isPlaying()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    bgm.dispose();
  });

  it('plays, pauses, mutes, clamps volume, and leaves zero leaked timers after pause/dispose', () => {
    const ctx = createMockAudioContext();
    const bgm = createBgmSynth({ audioContext: ctx, chordIntervalMs: 1000, initialVolume: 0.2 });

    bgm.start();
    expect(bgm.isPlaying()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    expect(ctx.createOscillator).toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    bgm.setMuted(true);
    expect(bgm.isPlaying()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    bgm.setMuted(false);
    expect(bgm.isPlaying()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);

    bgm.setVolume(2.5);
    expect(bgm.getVolume()).toBe(1);
    bgm.setVolume(-1);
    expect(bgm.getVolume()).toBe(0);

    bgm.pause();
    expect(vi.getTimerCount()).toBe(0);

    bgm.start();
    expect(vi.getTimerCount()).toBe(1);
    bgm.dispose();
    expect(bgm.isPlaying()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('Live UX Upgrade: Beyblade 10s Lobby, Max-Player Instant Start & Portrait Layout', () => {
  it('waits for 2 players, counts down 10s, and starts immediately when maxActiveEntities is hit', () => {
    const arena = createArenaStateMachine({
      maxActiveEntities: 4,
      lobbyWaitSec: 10,
      minPlayersToStart: 2,
    });

    // 1 player -> holds in lobby, timer does not decrement.
    arena.handleEvent(makeSpawn('p1', 'One'));
    arena.step(0.05);
    let snap = arena.getSnapshot();
    expect(snap.phase).toBe('idle');
    expect(snap.lobbyActive).toBe(false);
    expect(snap.lobbyRemainingSec).toBe(10);

    // 2 players -> lobby countdown begins.
    arena.handleEvent(makeSpawn('p2', 'Two'));
    arena.step(0.05);
    snap = arena.getSnapshot();
    expect(snap.phase).toBe('idle');
    expect(snap.lobbyActive).toBe(true);
    expect(snap.lobbyRemainingSec).toBeLessThan(10);

    // Advance 2s -> still waiting in lobby.
    for (let i = 0; i < 40; i += 1) {
      arena.step(0.05);
    }
    expect(arena.getSnapshot().phase).toBe('idle');

    // Hit maxActiveEntities (4) before 10s -> instant start!
    arena.handleEvent(makeSpawn('p3', 'Three'));
    arena.handleEvent(makeSpawn('p4', 'Four'));
    arena.step(0.05);
    expect(arena.getSnapshot().phase).toBe('battle');
    expect(arena.getSnapshot().entities.length).toBe(4);
  });

  it('starts after full 10s lobby countdown with 2 players', () => {
    const arena = createArenaStateMachine({
      maxActiveEntities: 8,
      lobbyWaitSec: 10,
      minPlayersToStart: 2,
    });

    arena.handleEvent(makeSpawn('p1', 'One'));
    arena.handleEvent(makeSpawn('p2', 'Two'));
    for (let i = 0; i < 190; i += 1) {
      arena.step(0.05);
    }
    expect(arena.getSnapshot().phase).toBe('idle');

    for (let i = 0; i < 20; i += 1) {
      arena.step(0.05);
    }
    expect(arena.getSnapshot().phase).toBe('battle');
  });

  it('renders portrait 1080x1920 layout cleanly with player roster and mini Beyblade icons', () => {
    const arena = createArenaStateMachine({ maxActiveEntities: 6, lobbyWaitSec: 10 });
    arena.handleEvent(makeSpawn('p1', 'Arfan'));
    arena.handleEvent(makeSpawn('p2', 'Budi'));
    const out = arena.step(0.05);

    const renderer = createArenaCanvasRenderer({
      layout: 'portrait',
      maxActiveEntities: 6,
      solidBackground: false,
    });
    const ctx = createMockCtx();
    expect(() =>
      renderer.render(ctx, out.snapshot, 'open', 1000, { width: 1080, height: 1920 })
    ).not.toThrow();
    expect(ctx.fillText).toHaveBeenCalled();
  });
});

describe('Live UX Upgrade: Marble Race 10s Lobby, Instant Start & Portrait Layout', () => {
  it('defaults to 10s lobby and starts countdown immediately when maxActiveEntities is reached', () => {
    const race = createMarbleRaceState({ maxActiveEntities: 4 });
    race.handleEvent(makeSpawn('m1', 'One'));
    race.handleEvent(makeSpawn('m2', 'Two'));
    race.step(0.05);
    expect(race.getSnapshot().phase).toBe('lobby');
    expect(race.getSnapshot().phaseRemainingSec).toBeGreaterThan(9.5);

    race.handleEvent(makeSpawn('m3', 'Three'));
    race.handleEvent(makeSpawn('m4', 'Four'));
    race.step(0.05);
    expect(race.getSnapshot().phase).toBe('countdown');
  });

  it('renders portrait 1080x1920 layout cleanly with mini marble roster', () => {
    const race = createMarbleRaceState({ maxActiveEntities: 6 });
    race.handleEvent(makeSpawn('m1', 'Arfan'));
    race.handleEvent(makeSpawn('m2', 'Budi'));
    race.step(0.05);

    const renderer = createRaceCanvasRenderer({ layout: 'portrait', solidBackground: false });
    const ctx = createMockCtx();
    expect(() =>
      renderer.render(ctx, race.getSnapshot(), 'open', 1000, { width: 1080, height: 1920 })
    ).not.toThrow();
    expect(ctx.fillText).toHaveBeenCalled();
  });
});

describe('Live UX Upgrade: Personal 9:16 Background Asset', () => {
  it('stores copyright-safe 9:16 backdrop under assets/backgrounds/ outside public/', () => {
    const file = resolve(process.cwd(), 'assets/backgrounds/beyblade-portrait-9x16.jpg');
    expect(existsSync(file)).toBe(true);
  });
});
