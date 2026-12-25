import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEventNormalizer,
  createEventThrottler,
  createWeareTikClient,
  type GameInputEvent,
  normalizeEnvelopeToEvents,
  parseWsEnvelope,
  type WebSocketLike,
  type WeareTikWsEnvelope,
} from '../packages/sdk-wearetik/src';

class MockWebSocket implements WebSocketLike {
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { readonly code?: number; readonly reason?: string }) => void) | null = null;
  closeCalls: Array<{ code?: number; reason?: string }> = [];

  constructor(public readonly url: string) {}

  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  simulateMessage(data: unknown): void {
    this.onmessage?.({ data });
  }

  simulateError(err: unknown): void {
    this.onerror?.(err);
  }

  simulateClose(code = 1006, reason = 'dropped'): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closeCalls.push({ code, reason });
  }
}

function makeRawEnvelope(
  data: Record<string, unknown>,
  correlationId = 'corr-1',
  timestampMs = 1000
): string {
  const envelope: WeareTikWsEnvelope<Record<string, unknown>> = {
    type: 'event:raw',
    timestampMs,
    correlationId,
    data,
  };
  return JSON.stringify(envelope);
}

describe('BEY-02: WebSocket Client & Reconnect Backoff', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('connects to default ws://127.0.0.1:8080/ws and rejects non-local URLs', () => {
    const sockets: MockWebSocket[] = [];
    const client = createWeareTikClient({
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    client.connect();
    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.url).toBe('ws://127.0.0.1:8080/ws');
    client.dispose();

    expect(() =>
      createWeareTikClient({
        url: 'wss://remote.example.invalid/ws',
        webSocketFactory: (url) => new MockWebSocket(url),
      })
    ).toThrow(/non-local/i);
  });

  it('emits connection_state transitions, applies backoff + jitter, resets on open, and cleans timers on dispose', () => {
    const sockets: MockWebSocket[] = [];
    const events: GameInputEvent[] = [];

    const client = createWeareTikClient({
      initialReconnectMs: 500,
      maxReconnectMs: 1200,
      backoffFactor: 2,
      jitterRatio: 0.2,
      random: () => 0.5, // deterministic zero jitter offset
      nowMs: () => Date.now(),
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    client.onEvent((ev) => events.push(ev));
    client.connect();
    expect(client.getStatus()).toBe('connecting');

    sockets[0]?.simulateOpen();
    expect(client.getStatus()).toBe('open');

    // First drop -> 500ms backoff.
    sockets[0]?.simulateClose(1006, 'network_drop');
    expect(client.getStatus()).toBe('reconnecting');
    vi.advanceTimersByTime(499);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);

    // Second drop without opening -> 1000ms backoff.
    sockets[1]?.simulateClose(1006, 'network_drop');
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);

    // Third drop without opening -> capped at maxReconnectMs (1200ms).
    sockets[2]?.simulateClose(1006, 'network_drop');
    vi.advanceTimersByTime(1199);
    expect(sockets).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(4);

    // Healthy open resets backoff attempt counter to 0 (next drop -> 500ms).
    sockets[3]?.simulateOpen();
    expect(client.getStatus()).toBe('open');
    sockets[3]?.simulateClose(1006, 'transient');
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(5);

    // Queue a pending like batch, then dispose — all timers must be cleared.
    sockets[4]?.simulateOpen();
    sockets[4]?.simulateMessage(
      makeRawEnvelope({ type: 'like', eventId: 'like-1', uniqueId: 'u1', likeCount: 3 })
    );
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    client.dispose();
    expect(client.getStatus()).toBe('closed');
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(5);

    const statuses = events
      .filter((ev): ev is Extract<GameInputEvent, { kind: 'connection_state' }> => ev.kind === 'connection_state')
      .map((ev) => ev.status);
    expect(statuses).toEqual([
      'connecting',
      'open',
      'reconnecting',
      'reconnecting',
      'reconnecting',
      'open',
      'reconnecting',
      'open',
      'closed',
    ]);
  });

  it('stops reconnecting after maxRetries and isolates listener errors', () => {
    const sockets: MockWebSocket[] = [];
    const drops: string[] = [];
    const received: GameInputEvent[] = [];

    const client = createWeareTikClient({
      initialReconnectMs: 100,
      jitterRatio: 0,
      maxRetries: 1,
      onDrop: (reason) => drops.push(reason),
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    client.onEvent(() => {
      throw new Error('boom');
    });
    client.onEvent((ev) => received.push(ev));

    client.connect();
    sockets[0]?.simulateOpen();
    sockets[0]?.simulateMessage(
      makeRawEnvelope({ type: 'chat', eventId: 'c1', uniqueId: 'arfan', message: '!join' })
    );
    expect(drops).toContain('listener_error');
    expect(received.some((e) => e.kind === 'spawn_player')).toBe(true);

    sockets[0]?.simulateClose(1006, 'lost');
    vi.advanceTimersByTime(100);
    expect(sockets).toHaveLength(2);

    sockets[1]?.simulateClose(1006, 'lost_again');
    expect(client.getStatus()).toBe('closed');
    expect(vi.getTimerCount()).toBe(0);
    client.dispose();
  });
});

describe('BEY-02: Event Normalizer & Gift repeatEnd Policy', () => {
  it('safely drops malformed JSON, non-objects, invalid envelopes, and non-event:raw frames', () => {
    const drops: string[] = [];
    const normalizer = createEventNormalizer({
      onDrop: (reason) => drops.push(reason),
    });

    expect(parseWsEnvelope('{not-json', (r) => drops.push(r))).toBeNull();
    expect(normalizer.parseAndNormalize(null)).toEqual([]);
    expect(normalizer.parseAndNormalize([1, 2, 3])).toEqual([]);
    expect(normalizer.parseAndNormalize('42')).toEqual([]);
    expect(
      normalizer.parseAndNormalize(
        JSON.stringify({ type: 'unknown:type', timestampMs: 1, correlationId: 'c1', data: {} })
      )
    ).toEqual([]);
    expect(
      normalizer.parseAndNormalize(
        JSON.stringify({ type: 'event:raw', timestampMs: 'bad', correlationId: 'c1', data: {} })
      )
    ).toEqual([]);
    expect(
      normalizer.parseAndNormalize(
        JSON.stringify({ type: 'overlay:alert', timestampMs: 1, correlationId: 'c2', data: { msg: 'hi' } })
      )
    ).toEqual([]);
    expect(
      normalizer.parseAndNormalize(
        JSON.stringify({ type: 'system:health', timestampMs: 1, correlationId: 'c3', data: { ok: true } })
      )
    ).toEqual([]);

    expect(drops).toContain('invalid_json');
    expect(drops).toContain('non_object_frame');
    expect(drops).toContain('unknown_envelope_type');
    expect(drops).toContain('invalid_timestamp');
  });

  it('normalizes chat commands and applies fallback nickname/roomId', () => {
    const envelope = parseWsEnvelope(
      makeRawEnvelope({
        type: 'chat',
        eventId: 'chat-1',
        uniqueId: 'kai_id',
        message: '!Join lava',
        avatarUrl: 'https://cdn.example.invalid/u.png',
      })
    );
    expect(envelope).not.toBeNull();
    const events = normalizeEnvelopeToEvents(envelope!, { defaultRoomId: 'room-42' });
    expect(events).toEqual([
      {
        kind: 'spawn_player',
        eventId: 'chat-1',
        roomId: 'room-42',
        timestampMs: 1000,
        uniqueId: 'kai_id',
        nickname: 'kai_id',
        avatarUrl: 'https://cdn.example.invalid/u.png',
        command: 'join',
        rawText: '!Join lava',
      },
    ]);

    const plainChat = parseWsEnvelope(
      makeRawEnvelope({ type: 'chat', eventId: 'chat-2', uniqueId: 'kai_id', message: 'halo semua' })
    );
    const plainEvents = normalizeEnvelopeToEvents(plainChat!);
    expect(plainEvents[0]?.kind === 'spawn_player' ? plainEvents[0].command : 'bad').toBeUndefined();
  });

  it('enforces repeatEnd streak policy in final_only (default) and every_tick modes', () => {
    const midStreak = parseWsEnvelope(
      makeRawEnvelope({
        type: 'gift',
        eventId: 'g-1',
        uniqueId: 'donor1',
        nickname: 'Donor',
        giftId: 101,
        giftName: 'Rose',
        coinValue: 1,
        repeatCount: 2,
        repeatEnd: false,
      })
    )!;
    const endStreak = parseWsEnvelope(
      makeRawEnvelope({
        type: 'gift',
        eventId: 'g-2',
        uniqueId: 'donor1',
        nickname: 'Donor',
        giftId: 101,
        giftName: 'Rose',
        coinValue: 1,
        repeatCount: 5,
        repeatEnd: true,
      })
    )!;

    const finalOnlyDrops: string[] = [];
    expect(normalizeEnvelopeToEvents(midStreak, { onDrop: (r) => finalOnlyDrops.push(r) })).toEqual([]);
    expect(finalOnlyDrops).toContain('gift_streak_in_progress');
    expect(normalizeEnvelopeToEvents(endStreak)).toEqual([
      {
        kind: 'arena_gift',
        eventId: 'g-2',
        roomId: 'default-room',
        timestampMs: 1000,
        uniqueId: 'donor1',
        nickname: 'Donor',
        giftId: 101,
        giftName: 'Rose',
        coinValue: 1,
        repeatCount: 5,
        repeatEnd: true,
      },
    ]);

    expect(normalizeEnvelopeToEvents(midStreak, { giftStreakMode: 'every_tick' })).toHaveLength(1);
    expect(normalizeEnvelopeToEvents(endStreak, { giftStreakMode: 'every_tick' })).toHaveLength(1);
  });
});

describe('BEY-02: Throttler (Dedupe, Like Batching & Spawn Cooldown)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('deduplicates eventId within TTL/LRU window and allows after expiry or eviction', () => {
    const emitted: GameInputEvent[] = [];
    let now = 10_000;
    const throttler = createEventThrottler((ev) => emitted.push(ev), {
      maxSeenIds: 2,
      dedupeTtlMs: 5000,
      chatSpawnCooldownMs: 0,
      nowMs: () => now,
    });

    const spawn = (eventId: string, uniqueId = 'u1') => ({
      kind: 'spawn_player' as const,
      eventId,
      roomId: 'r1',
      timestampMs: now,
      uniqueId,
      nickname: uniqueId,
      rawText: 'hi',
    });

    expect(throttler.push(spawn('ev-1'))).toBe(true);
    expect(throttler.push(spawn('ev-1'))).toBe(false);

    // Gift replay dropped too.
    expect(
      throttler.push({
        kind: 'arena_gift',
        eventId: 'gift-1',
        roomId: 'r1',
        timestampMs: now,
        uniqueId: 'u2',
        nickname: 'U2',
        giftId: 1,
        giftName: 'Star',
        coinValue: 10,
        repeatCount: 1,
        repeatEnd: true,
      })
    ).toBe(true);
    expect(
      throttler.push({
        kind: 'arena_gift',
        eventId: 'gift-1',
        roomId: 'r1',
        timestampMs: now,
        uniqueId: 'u2',
        nickname: 'U2',
        giftId: 1,
        giftName: 'Star',
        coinValue: 10,
        repeatCount: 1,
        repeatEnd: true,
      })
    ).toBe(false);

    // Adding ev-2 evicts ev-1 (maxSeenIds = 2).
    expect(throttler.push(spawn('ev-2'))).toBe(true);
    expect(throttler.getStats().seenCount).toBe(2);
    expect(throttler.push(spawn('ev-1'))).toBe(true);

    // After TTL passes, ev-1 is allowed again.
    now += 6000;
    expect(throttler.push(spawn('ev-1'))).toBe(true);

    expect(emitted).toHaveLength(5);
    throttler.dispose();
  });

  it('coalesces burst likes over likeBatchWindowMs (300ms) and supports flush()', () => {
    const emitted: GameInputEvent[] = [];
    const throttler = createEventThrottler((ev) => emitted.push(ev), {
      likeBatchWindowMs: 300,
    });

    expect(
      throttler.push({
        kind: 'raw_like',
        eventId: 'l1',
        roomId: 'r1',
        timestampMs: 1000,
        uniqueId: 'alice',
        likeCount: 5,
        totalLikes: 105,
      })
    ).toBe(true);
    expect(
      throttler.push({
        kind: 'raw_like',
        eventId: 'l2',
        roomId: 'r1',
        timestampMs: 1120,
        uniqueId: 'bob',
        likeCount: 10,
        totalLikes: 115,
      })
    ).toBe(true);
    expect(
      throttler.push({
        kind: 'raw_like',
        eventId: 'l3',
        roomId: 'r1',
        timestampMs: 1200,
        uniqueId: 'alice',
        likeCount: 3,
        totalLikes: 118,
      })
    ).toBe(true);
    // Duplicate like eventId ignored.
    expect(
      throttler.push({
        kind: 'raw_like',
        eventId: 'l3',
        roomId: 'r1',
        timestampMs: 1200,
        uniqueId: 'alice',
        likeCount: 3,
        totalLikes: 118,
      })
    ).toBe(false);

    expect(emitted).toHaveLength(0);
    vi.advanceTimersByTime(300);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      kind: 'arena_like_batch',
      roomId: 'r1',
      timestampMs: 1200,
      likeCount: 18,
      totalLikes: 118,
      contributors: ['alice', 'bob'],
    });

    // flush() emits immediately without waiting for timer, and empty flush is a no-op.
    throttler.push({
      kind: 'raw_like',
      eventId: 'l4',
      roomId: 'r1',
      timestampMs: 1500,
      uniqueId: 'cara',
      likeCount: 7,
      totalLikes: 125,
    });
    const flushed = throttler.flush();
    expect(flushed).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(throttler.flush()).toEqual([]);

    throttler.dispose();
  });

  it('enforces per-user chat spawn cooldown without affecting other users or replay resets', () => {
    const emitted: GameInputEvent[] = [];
    let now = 50_000;
    const throttler = createEventThrottler((ev) => emitted.push(ev), {
      chatSpawnCooldownMs: 3000,
      nowMs: () => now,
    });

    const msg = (eventId: string, uniqueId: string) => ({
      kind: 'spawn_player' as const,
      eventId,
      roomId: 'r1',
      timestampMs: now,
      uniqueId,
      nickname: uniqueId,
      rawText: '!join',
    });

    expect(throttler.push(msg('m1', 'alice'))).toBe(true);
    now += 1000;
    expect(throttler.push(msg('m2', 'alice'))).toBe(false); // in cooldown
    expect(throttler.push(msg('m3', 'bob'))).toBe(true); // different user allowed

    // Replaying m1 must be dropped by dedupe and must not extend Alice's cooldown.
    now += 1500; // total 2500ms since m1
    expect(throttler.push(msg('m1', 'alice'))).toBe(false);

    now += 600; // total 3100ms since m1
    expect(throttler.push(msg('m4', 'alice'))).toBe(true);

    expect(emitted.map((e) => (e.kind === 'spawn_player' ? e.eventId : ''))).toEqual([
      'm1',
      'm3',
      'm4',
    ]);
    throttler.dispose();
  });
});

describe('BEY-02: Native weareTik Wire Format Compatibility', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-12-25T16:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('normalizes native weareTik envelopes (type="event", ISO timestamp, nested user/payload)', () => {
    const emitted: GameInputEvent[] = [];
    const throttler = createEventThrottler((ev) => emitted.push(ev), {
      likeBatchWindowMs: 300,
    });
    const normalizer = createEventNormalizer();

    const frames = [
      {
        type: 'snapshot',
        timestamp: '2026-12-25T16:00:00.000Z',
        data: { sessionId: 'sess-1', connectionState: 'connected', totals: { events: 0 } },
      },
      {
        type: 'room_status',
        timestamp: '2026-12-25T16:00:00.100Z',
        data: { state: 'connected', message: 'Replay stream started' },
      },
      {
        type: 'event',
        timestamp: '2026-12-25T16:00:00.200Z',
        data: {
          eventId: 'evt-002',
          type: 'chat',
          sessionId: 'sess-1',
          timestamp: '2026-12-25T16:00:00.200Z',
          source: 'replay',
          user: { userId: 'u101', uniqueId: 'budi_live', nickname: 'Budi' },
          payload: { comment: '!join lava' },
        },
      },
      {
        type: 'event',
        timestamp: '2026-12-25T16:00:00.300Z',
        data: {
          eventId: 'evt-003',
          type: 'like',
          sessionId: 'sess-1',
          timestamp: '2026-12-25T16:00:00.300Z',
          source: 'replay',
          user: { userId: 'u102', uniqueId: 'sari.gg', nickname: 'Sari' },
          payload: { likeCount: 15, totalLikeCount: 15 },
        },
      },
      {
        type: 'event',
        timestamp: '2026-12-25T16:00:00.400Z',
        data: {
          eventId: 'evt-004',
          type: 'follow',
          sessionId: 'sess-1',
          timestamp: '2026-12-25T16:00:00.400Z',
          source: 'replay',
          user: { userId: 'u103', uniqueId: 'dika_dev', nickname: 'Dika' },
          payload: { followCount: 1 },
        },
      },
      {
        type: 'event',
        timestamp: '2026-12-25T16:00:00.500Z',
        data: {
          eventId: 'evt-005',
          type: 'gift',
          sessionId: 'sess-1',
          timestamp: '2026-12-25T16:00:00.500Z',
          source: 'replay',
          user: { userId: 'u104', uniqueId: 'rani_gift', nickname: 'Rani' },
          payload: {
            giftId: '5655',
            giftName: 'Rose',
            diamondCount: 1,
            repeatCount: 2,
            repeatEnd: false,
          },
        },
      },
      {
        type: 'event',
        timestamp: '2026-12-25T16:00:00.600Z',
        data: {
          eventId: 'evt-006',
          type: 'gift',
          sessionId: 'sess-1',
          timestamp: '2026-12-25T16:00:00.600Z',
          source: 'replay',
          user: { userId: 'u104', uniqueId: 'rani_gift', nickname: 'Rani' },
          payload: {
            giftId: '5655',
            giftName: 'Rose',
            diamondCount: 1,
            repeatCount: 5,
            repeatEnd: true,
          },
        },
      },
      {
        type: 'event',
        timestamp: '2026-12-25T16:00:00.700Z',
        data: {
          eventId: 'evt-007',
          type: 'share',
          sessionId: 'sess-1',
          timestamp: '2026-12-25T16:00:00.700Z',
          source: 'replay',
          user: { userId: 'u102', uniqueId: 'sari.gg', nickname: 'Sari' },
          payload: { shareCount: 1 },
        },
      },
    ];

    for (const frame of frames) {
      for (const ev of normalizer.parseAndNormalize(JSON.stringify(frame))) {
        throttler.push(ev);
      }
    }

    vi.advanceTimersByTime(300);
    throttler.dispose();

    expect(emitted).toEqual([
      {
        kind: 'spawn_player',
        eventId: 'evt-002',
        roomId: 'sess-1',
        timestampMs: Date.parse('2026-12-25T16:00:00.200Z'),
        uniqueId: 'budi_live',
        nickname: 'Budi',
        command: 'join',
        rawText: '!join lava',
      },
      {
        kind: 'arena_gift',
        eventId: 'evt-006',
        roomId: 'sess-1',
        timestampMs: Date.parse('2026-12-25T16:00:00.600Z'),
        uniqueId: 'rani_gift',
        nickname: 'Rani',
        giftId: 5655,
        giftName: 'Rose',
        coinValue: 1,
        repeatCount: 5,
        repeatEnd: true,
      },
      {
        kind: 'arena_like_batch',
        eventId: `like-batch:1:${Date.parse('2026-12-25T16:00:00.300Z')}`,
        roomId: 'sess-1',
        timestampMs: Date.parse('2026-12-25T16:00:00.300Z'),
        likeCount: 15,
        totalLikes: 15,
        contributors: ['sari.gg'],
      },
    ]);
  });
});

describe('BEY-02: Cross-Game Isolation & Zero External URL Guard', () => {
  it('keeps packages/sdk-wearetik/src free of game imports, DOM APIs, and external URLs', () => {
    const srcDir = resolve(process.cwd(), 'packages/sdk-wearetik/src');
    const files = readdirSync(srcDir).filter((name) => name.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(4);

    for (const file of files) {
      const content = readFileSync(resolve(srcDir, file), 'utf8');
      expect(content, `${file} must not import games/*`).not.toMatch(/games\//);
      expect(content, `${file} must not reference document/window globals`).not.toMatch(
        /\b(document|window)\./
      );
      expect(content, `${file} must not contain external http/https URLs`).not.toMatch(
        /https?:\/\//i
      );
    }
  });
});
