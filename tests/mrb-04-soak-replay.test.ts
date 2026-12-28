import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bootstrapMarbleRace,
  resolveLocalWsUrl,
} from '../games/marble-race/src/main';
import type {
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
} from '../packages/game-kit/src/synth-audio';
import type {
  WebSocketLike,
  WeareTikWsEnvelope,
} from '../packages/sdk-wearetik/src/types';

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
    arc: vi.fn(),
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

describe('MRB-04: Loopback Query Guard', () => {
  it('accepts only loopback ws:// targets and falls back safely otherwise', () => {
    expect(resolveLocalWsUrl('?ws=ws://127.0.0.1:9090/ws')).toBe('ws://127.0.0.1:9090/ws');
    expect(resolveLocalWsUrl('?ws=ws://localhost:8081/ws')).toBe('ws://localhost:8081/ws');
    expect(resolveLocalWsUrl('?ws=wss://evil.example.invalid/ws')).toBe('ws://127.0.0.1:8080/ws');
    expect(resolveLocalWsUrl('')).toBe('ws://127.0.0.1:8080/ws');
  });
});

describe('MRB-04: End-to-End 500+ Event Soak & Lifecycle Hygiene', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('survives 500+ mixed chat/like/gift events within strict entity, queue, FX pool, and camera caps', () => {
    const sockets: MockWebSocket[] = [];
    const app = bootstrapMarbleRace({
      ctx: createMockCtx(),
      audioContext: createMockAudioContext(),
      nowMs: () => Date.now(),
      autoStartLoop: false,
      initialSeed: 12,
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
    const giftNames = ['Rose', 'Ice Blast', 'Lava Burst', 'Gravity Orb', 'Storm Surge'];

    // 150 unique joins (exceeds 24 active and 128 queue caps).
    for (let i = 1; i <= 150; i += 1) {
      socket!.emitRaw(
        {
          type: 'chat',
          eventId: `mrb-spawn-${i}`,
          uniqueId: `racer_${i}`,
          nickname: `Racer ${i}`,
          message: '!join',
        },
        `mc-${i}`,
        Date.now()
      );
      eventCount += 1;

      if (i % 10 === 0) {
        const snap = app.stepFrame(1 / 60, Date.now());
        expect(snap.marbles.length).toBeLessThanOrEqual(24);
        expect(snap.queue.size).toBeLessThanOrEqual(128);
      }
    }

    // 320 rapid like bursts.
    for (let i = 1; i <= 320; i += 1) {
      socket!.emitRaw(
        {
          type: 'like',
          eventId: `mrb-like-${i}`,
          uniqueId: `fan_${(i % 12) + 1}`,
          likeCount: 6,
          totalLikes: i * 6,
        },
        `ml-${i}`,
        Date.now()
      );
      eventCount += 1;

      if (i % 20 === 0) {
        vi.advanceTimersByTime(300);
        const snap = app.stepFrame(1 / 60, Date.now());
        const pool = app.getPoolStats();
        expect(pool.activeSparks).toBeLessThanOrEqual(160);
        expect(pool.activeTrails).toBeLessThanOrEqual(192);
        expect(pool.activeConfetti).toBeLessThanOrEqual(120);
        expect(pool.activeRings).toBeLessThanOrEqual(8);
        expect(Number.isFinite(pool.cameraY)).toBe(true);
        expect(pool.cameraY).toBeGreaterThanOrEqual(0);
        expect(pool.cameraY).toBeLessThanOrEqual(snap.course.height - 1080);
      }
    }

    // 40 gift streak ticks (false -> true across Tier 1/2/3).
    for (let i = 1; i <= 40; i += 1) {
      const isEnd = i % 2 === 0;
      const coinValue = i % 6 === 0 ? 150 : i % 3 === 0 ? 25 : 5;
      socket!.emitRaw(
        {
          type: 'gift',
          eventId: `mrb-gift-${i}`,
          uniqueId: `vip_${(i % 4) + 1}`,
          nickname: `VIP ${(i % 4) + 1}`,
          giftId: 400 + (i % 5),
          giftName: giftNames[i % giftNames.length] ?? 'Rose',
          coinValue,
          repeatCount: isEnd ? 2 : 1,
          repeatEnd: isEnd,
        },
        `mg-${i}`,
        Date.now()
      );
      eventCount += 1;
      app.stepFrame(1 / 60, Date.now());
    }

    expect(eventCount).toBeGreaterThanOrEqual(500);

    // Advance additional frames to validate camera tracking, zero NaN, and strict bounds.
    let allFinite = true;
    for (let f = 0; f < 300; f += 1) {
      vi.advanceTimersByTime(16);
      const snap = app.stepFrame(0.05, Date.now());
      const pool = app.getPoolStats();
      if (!Number.isFinite(pool.cameraY) || pool.cameraY < 0 || pool.cameraY > snap.course.height - 1080) {
        allFinite = false;
      }
      for (const m of snap.marbles) {
        if (
          !Number.isFinite(m.x) ||
          !Number.isFinite(m.y) ||
          !Number.isFinite(m.vx) ||
          !Number.isFinite(m.vy)
        ) {
          allFinite = false;
        }
      }
    }

    expect(allFinite).toBe(true);
    const finalSnap = app.getSnapshot();
    expect(finalSnap.marbles.length).toBeLessThanOrEqual(24);
    expect(finalSnap.queue.size).toBeLessThanOrEqual(128);

    app.dispose();
    expect(app.getConnectionStatus()).toBe('closed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('handles OBS visibility toggle off/on without duplicate listeners or doubled like batches', () => {
    const sockets: MockWebSocket[] = [];
    const seenLikeBatches: string[] = [];

    const app = bootstrapMarbleRace({
      ctx: createMockCtx(),
      audioContext: null,
      autoStartLoop: false,
      nowMs: () => Date.now(),
      onEvent: (ev) => {
        if (ev.kind === 'arena_like_batch') {
          seenLikeBatches.push(ev.eventId);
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

    sockets[1]?.emitRaw(
      { type: 'like', eventId: 'mrb-vis-like-1', uniqueId: 'u1', likeCount: 5, totalLikes: 5 },
      'mvl-1',
      Date.now()
    );
    vi.advanceTimersByTime(300);
    app.stepFrame(1 / 60, Date.now());

    expect(seenLikeBatches).toHaveLength(1);
    app.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('MRB-04: Replay CLI Dry-Run & Browser Source Policy Hygiene', () => {
  it('reuses scripts/replay-mock-ws.mjs --dry-run cleanly with zero edits', () => {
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

  it('keeps public/ and MRB-04 source files free of external URLs, raw rasters, and extensionless imports', () => {
    const root = process.cwd();
    const ownedFiles = [
      'games/marble-race/public/index.html',
      'games/marble-race/src/main.ts',
      'games/marble-race/src/render/race-canvas.ts',
    ];
    const relativeImportRegex = /from\s+['"](\.[^'"]+)['"]/g;

    for (const rel of ownedFiles) {
      const content = readFileSync(resolve(root, rel), 'utf8');
      expect(content, `${rel} must not contain external http/https URLs`).not.toMatch(
        /https?:\/\//i
      );
      if (rel.endsWith('.ts')) {
        for (const match of content.matchAll(relativeImportRegex)) {
          const spec = match[1] ?? '';
          expect(spec, `${rel} import "${spec}" must end with .js`).toMatch(/\.js$/);
        }
      }
    }

    const publicDir = resolve(root, 'games/marble-race/public');
    if (existsSync(publicDir)) {
      const rasterExt = /\.(png|jpe?g|webp|gif|bmp)$/i;
      const files = readdirSync(publicDir, { recursive: true }).map((entry) => String(entry));
      expect(files.filter((file) => rasterExt.test(file))).toEqual([]);
    }
  });
});
