import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bootstrapBeybladeArena,
  resolveLocalWsUrl,
} from '../games/beyblade-arena/src/main';
import type {
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
} from '../packages/game-kit/src/synth-audio';
import type { WebSocketLike, WeareTikWsEnvelope } from '../packages/sdk-wearetik/src/types';

class MockWebSocket implements WebSocketLike {
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { readonly code?: number; readonly reason?: string }) => void) | null = null;

  constructor(public readonly url: string) {}

  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  emitRaw(data: Record<string, unknown>, correlationId: string, timestampMs: number): void {
    const env: WeareTikWsEnvelope<Record<string, unknown>> = {
      type: 'event:raw',
      timestampMs,
      correlationId,
      data,
    };
    this.onmessage?.({ data: JSON.stringify(env) });
  }

  close(): void {
    this.readyState = 3;
  }
}

function createMockCtx(): CanvasRenderingContext2D {
  const grad = { addColorStop: vi.fn() } as unknown as CanvasGradient;
  const ctx = {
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
    fill: vi.fn(),
    stroke: vi.fn(),
    clip: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    createRadialGradient: vi.fn(() => grad),
    fillText: vi.fn(),
    drawImage: vi.fn(),
  };
  return ctx as unknown as CanvasRenderingContext2D;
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

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('BEY-04: Loopback Query Guard', () => {
  it('accepts only loopback ws:// targets and falls back safely otherwise', () => {
    expect(resolveLocalWsUrl('?ws=ws://127.0.0.1:9090/ws')).toBe('ws://127.0.0.1:9090/ws');
    expect(resolveLocalWsUrl('?ws=ws://localhost:8081/ws')).toBe('ws://localhost:8081/ws');
    expect(resolveLocalWsUrl('?ws=wss://evil.example.invalid/ws')).toBe('ws://127.0.0.1:8080/ws');
    expect(resolveLocalWsUrl('')).toBe('ws://127.0.0.1:8080/ws');
  });
});

describe('BEY-04: End-to-End 500+ Event Soak & Lifecycle Hygiene', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('survives 500+ mixed chat/like/gift events within strict caps, zero NaN, and clean teardown', () => {
    const sockets: MockWebSocket[] = [];
    const ctx = createMockCtx();
    const audioCtx = createMockAudioContext();

    const app = bootstrapBeybladeArena({
      ctx,
      audioContext: audioCtx,
      rng: makeSeededRng(2026),
      nowMs: () => Date.now(),
      autoStartLoop: false,
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    const socket = sockets[0];
    expect(socket).toBeDefined();
    socket!.open();
    expect(app.getConnectionStatus()).toBe('open');

    let eventCount = 0;
    const themes = ['Ice Blast', 'Lava Burst', 'Galaxy Orbit', 'Thunder Storm'];

    // 150 unique player joins (exceeds both 16 active and 100 queue caps).
    for (let i = 1; i <= 150; i += 1) {
      socket!.emitRaw(
        {
          type: 'chat',
          eventId: `spawn-${i}`,
          uniqueId: `player_${i}`,
          nickname: `Player ${i}`,
          message: '!join',
        },
        `c-${i}`,
        Date.now()
      );
      eventCount += 1;
      if (i % 10 === 0) {
        const snap = app.stepFrame(1 / 60, Date.now());
        expect(snap.entities.length).toBeLessThanOrEqual(16);
        expect(snap.queueLength).toBeLessThanOrEqual(100);
      }
    }

    // 320 rapid like bursts + 40 gift streak ticks (false -> true).
    for (let i = 1; i <= 320; i += 1) {
      socket!.emitRaw(
        {
          type: 'like',
          eventId: `like-${i}`,
          uniqueId: `fan_${(i % 12) + 1}`,
          likeCount: 5,
          totalLikes: i * 5,
        },
        `l-${i}`,
        Date.now()
      );
      eventCount += 1;

      if (i % 20 === 0) {
        vi.advanceTimersByTime(300);
        const snap = app.stepFrame(1 / 60, Date.now());
        const pool = app.getPoolStats();
        expect(pool.activeSparks).toBeLessThanOrEqual(160);
        expect(pool.activeRings).toBeLessThanOrEqual(8);
        expect(snap.entities.length).toBeLessThanOrEqual(16);
        expect(snap.queueLength).toBeLessThanOrEqual(100);
      }
    }

    for (let i = 1; i <= 40; i += 1) {
      const isEnd = i % 2 === 0;
      socket!.emitRaw(
        {
          type: 'gift',
          eventId: `gift-${i}`,
          uniqueId: `vip_${(i % 4) + 1}`,
          nickname: `VIP ${(i % 4) + 1}`,
          giftId: 300 + (i % 4),
          giftName: themes[i % themes.length] ?? 'Ice Blast',
          coinValue: 25,
          repeatCount: isEnd ? 2 : 1,
          repeatEnd: isEnd,
        },
        `g-${i}`,
        Date.now()
      );
      eventCount += 1;
      app.stepFrame(1 / 60, Date.now());
    }

    expect(eventCount).toBeGreaterThanOrEqual(500);

    // Step additional frames to verify zero NaN and round progress.
    for (let f = 0; f < 120; f += 1) {
      vi.advanceTimersByTime(16);
      const snap = app.stepFrame(1 / 60, Date.now());
      expect(snap.entities.length).toBeLessThanOrEqual(16);
      expect(snap.queueLength).toBeLessThanOrEqual(100);
      for (const ent of snap.entities) {
        expect(Number.isFinite(ent.x)).toBe(true);
        expect(Number.isFinite(ent.y)).toBe(true);
        expect(Number.isFinite(ent.vx)).toBe(true);
        expect(Number.isFinite(ent.vy)).toBe(true);
        expect(Number.isFinite(ent.stamina)).toBe(true);
      }
    }

    const finalSnap = app.getSnapshot();
    expect(finalSnap.roundNumber).toBeGreaterThanOrEqual(1);

    app.dispose();
    expect(app.getConnectionStatus()).toBe('closed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('toggles visibility off/on without duplicate listeners or doubled shockwaves', () => {
    const sockets: MockWebSocket[] = [];
    const seenEvents: string[] = [];

    const app = bootstrapBeybladeArena({
      ctx: createMockCtx(),
      audioContext: null,
      autoStartLoop: false,
      nowMs: () => Date.now(),
      onEvent: (ev) => {
        if (ev.kind === 'arena_like_batch') {
          seenEvents.push(ev.eventId);
        }
      },
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    sockets[0]?.open();
    app.setHidden(true);
    expect(app.getConnectionStatus()).toBe('closed');
    app.setHidden(false);
    expect(sockets.length).toBe(2);
    sockets[1]?.open();

    // Emit one like burst after re-showing — should emit exactly ONE arena_like_batch.
    sockets[1]?.emitRaw(
      { type: 'like', eventId: 'vis-like-1', uniqueId: 'u1', likeCount: 4, totalLikes: 4 },
      'vl-1',
      Date.now()
    );
    vi.advanceTimersByTime(300);
    app.stepFrame(1 / 60, Date.now());

    expect(seenEvents).toHaveLength(1);
    app.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('BEY-04: Replay CLI Dry-Run & Asset Policy Hygiene', () => {
  it('runs scripts/replay-mock-ws.mjs --dry-run cleanly', () => {
    const output = execFileSync(
      process.execPath,
      ['scripts/replay-mock-ws.mjs', '--dry-run', '--burst-likes', '25', '--repeat', '2'],
      { encoding: 'utf8' }
    );
    const parsed = JSON.parse(output) as {
      mode: string;
      totalFrames: number;
      burstLikes: number;
      repeat: number;
    };
    expect(parsed.mode).toBe('dry-run');
    expect(parsed.burstLikes).toBe(25);
    expect(parsed.repeat).toBe(2);
    expect(parsed.totalFrames).toBeGreaterThanOrEqual(50);
  });

  it('keeps public/ and BEY-04 source files free of external URLs and raw raster assets', () => {
    const root = process.cwd();
    const ownedFiles = [
      'games/beyblade-arena/public/index.html',
      'games/beyblade-arena/src/main.ts',
      'games/beyblade-arena/src/render/arena-canvas.ts',
      'games/beyblade-arena/src/audio/bey-sfx.ts',
      'scripts/replay-mock-ws.mjs',
    ];

    for (const rel of ownedFiles) {
      const content = readFileSync(resolve(root, rel), 'utf8');
      expect(content, `${rel} must not contain external http/https URLs`).not.toMatch(
        /https?:\/\//i
      );
    }

    const publicDir = resolve(root, 'games/beyblade-arena/public');
    if (existsSync(publicDir)) {
      const rasterExt = /\.(png|jpe?g|webp|gif|bmp)$/i;
      const files = readdirSync(publicDir, { recursive: true }).map((entry) => String(entry));
      expect(files.filter((file) => rasterExt.test(file))).toEqual([]);
    }
  });
});
