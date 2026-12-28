import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as MarbleRaceIndex from '../games/marble-race/src/index';
import { MAX_MARBLE_RADIUS } from '../games/marble-race/src/engine/course-layouts';
import { MarblePlayerQueue } from '../games/marble-race/src/engine/queue';
import { createMarbleRaceState } from '../games/marble-race/src/engine/race-state';
import type { GameInputEvent } from '../packages/sdk-wearetik/src/types';

function makeSpawn(id: string, name = id, ts = 1000): GameInputEvent {
  return {
    kind: 'spawn_player',
    eventId: `ev-spawn-${id}-${ts}`,
    roomId: 'room-1',
    timestampMs: ts,
    uniqueId: id,
    nickname: name,
    rawText: `!join`,
  };
}

function makeLikes(likeCount: number, ts = 1000): GameInputEvent {
  return {
    kind: 'arena_like_batch',
    eventId: `ev-like-${ts}-${likeCount}`,
    roomId: 'room-1',
    timestampMs: ts,
    likeCount,
    totalLikes: likeCount,
    contributors: ['fan_1'],
  };
}

function makeGift(
  uniqueId: string,
  coinValue: number,
  repeatEnd = true,
  giftName = 'Rose',
  repeatCount = 1,
  ts = 1000
): GameInputEvent {
  return {
    kind: 'arena_gift',
    eventId: `ev-gift-${uniqueId}-${ts}-${coinValue}-${repeatEnd}`,
    roomId: 'room-1',
    timestampMs: ts,
    uniqueId,
    nickname: uniqueId,
    giftId: 1,
    giftName,
    coinValue,
    repeatCount,
    repeatEnd,
  };
}

describe('MRB-03: Bounded Player Queue', () => {
  it('enforces FIFO ordering, case-insensitive uniqueId dedupe, and maxQueueSize cap', () => {
    const q = new MarblePlayerQueue({ maxQueueSize: 3 });

    expect(q.enqueue({ uniqueId: 'Alice', displayName: 'Alice', vip: false, enqueuedAtMs: 1 })).toBe('enqueued');
    expect(q.enqueue({ uniqueId: 'alice ', displayName: 'Dup', vip: false, enqueuedAtMs: 2 })).toBe('deduped');
    expect(q.enqueue({ uniqueId: 'bob', displayName: 'Bob', vip: false, enqueuedAtMs: 3 })).toBe('enqueued');
    expect(q.enqueue({ uniqueId: 'carol', displayName: 'Carol', vip: false, enqueuedAtMs: 4 })).toBe('enqueued');
    expect(q.enqueue({ uniqueId: 'dave', displayName: 'Dave', vip: false, enqueuedAtMs: 5 })).toBe('dropped');

    expect(q.size).toBe(3);
    expect(q.getStats()).toMatchObject({
      size: 3,
      maxQueueSize: 3,
      enqueued: 3,
      deduped: 1,
      droppedOverflow: 1,
    });
    expect(q.dequeue(2).map((p) => p.uniqueId)).toEqual(['alice', 'bob']);
    expect(q.size).toBe(1);
  });

  it('promotes existing entrants and evicts oldest non-VIP tail on full priority enqueue', () => {
    const q = new MarblePlayerQueue({ maxQueueSize: 3 });
    q.enqueue({ uniqueId: 'p1', displayName: 'P1', vip: false, enqueuedAtMs: 1 });
    q.enqueue({ uniqueId: 'p2', displayName: 'P2', vip: false, enqueuedAtMs: 2 });
    q.enqueue({ uniqueId: 'p3', displayName: 'P3', vip: false, enqueuedAtMs: 3 });

    expect(
      q.enqueuePriority({ uniqueId: 'p3', displayName: 'P3', vip: true, enqueuedAtMs: 4 })
    ).toBe('promoted');
    expect(q.peekAll().map((p) => p.uniqueId)).toEqual(['p3', 'p1', 'p2']);

    expect(
      q.enqueuePriority({ uniqueId: 'vip_new', displayName: 'VIP', vip: true, enqueuedAtMs: 5 })
    ).toBe('evicted_and_enqueued');
    expect(q.peekAll().map((p) => p.uniqueId)).toEqual(['vip_new', 'p3', 'p1']);
    expect(q.getStats().promoted).toBe(1);
    expect(q.getStats().droppedOverflow).toBe(1);
  });
});

describe('MRB-03: Race State Machine Lifecycle & Caps', () => {
  it('enforces maxActiveEntities=24 and deduplicates active/queued spawn_player events', () => {
    const race = createMarbleRaceState({ maxActiveEntities: 24, maxQueueSize: 128 });

    for (let i = 0; i < 40; i += 1) {
      race.handleEvent(makeSpawn(`u${i}`, `User ${i}`, 1000 + i));
    }
    // Duplicate active user and duplicate queued user.
    race.handleEvent(makeSpawn('U0', 'Dup', 2000));
    race.handleEvent(makeSpawn('U30', 'Dup', 2001));

    const snap = race.getSnapshot();
    expect(snap.marbles.length).toBe(24);
    expect(snap.queue.size).toBe(16);
    expect(snap.queue.deduped).toBe(1);
  });

  it('progresses through lobby -> countdown -> racing -> podium -> next lobby with seed rotation and winStreak', () => {
    const race = createMarbleRaceState({
      lobbyWaitSec: 0.5,
      countdownSec: 1.5,
      photoFinishSec: 0.5,
      podiumHoldSec: 0.5,
      maxRaceDurationSec: 55,
      initialSeed: 10,
      carryOverChampion: true,
    });

    race.handleEvent(makeSpawn('alice', 'Alice'));
    race.handleEvent(makeSpawn('bob', 'Bob'));

    const seenPhases = new Set<string>([race.getSnapshot().phase]);
    const countdownTicks = new Set<number>();

    // Advance enough simulated frames to finish at least one complete round and cycle to round 2.
    for (let i = 0; i < 4200; i += 1) {
      const out = race.step(1 / 60);
      if (out.phaseChanged) {
        seenPhases.add(out.phaseChanged.to);
      }
      if (out.countdownTick !== null) {
        countdownTicks.add(out.countdownTick);
      }
      if (race.getSnapshot().roundNumber >= 2) {
        break;
      }
    }

    const snap = race.getSnapshot();
    expect(seenPhases.has('lobby')).toBe(true);
    expect(seenPhases.has('countdown')).toBe(true);
    expect(seenPhases.has('racing')).toBe(true);
    expect(seenPhases.has('podium')).toBe(true);
    expect(countdownTicks.size).toBeGreaterThanOrEqual(1);
    expect(snap.roundNumber).toBe(2);
    expect(snap.courseSeed).toBe(11);
    expect(snap.champion).not.toBeNull();
    expect(snap.champion!.winStreak).toBe(1);
    // Champion carried over into round 2 lobby.
    expect(snap.marbles.some((m) => m.uniqueId === snap.champion!.uniqueId)).toBe(true);
  });

  it('forces transition to podium on DNF timeout when maxRaceDurationSec elapses', () => {
    const race = createMarbleRaceState({
      lobbyWaitSec: 0.1,
      countdownSec: 0.5,
      maxRaceDurationSec: 5.0,
      podiumHoldSec: 2.0,
      initialTheme: 'gravity',
    });

    race.handleEvent(makeSpawn('slow1', 'Slow 1'));
    race.handleEvent(makeSpawn('slow2', 'Slow 2'));

    let enteredPodium = false;
    for (let i = 0; i < 500; i += 1) {
      race.step(0.05);
      if (race.getSnapshot().phase === 'podium') {
        enteredPodium = true;
        break;
      }
    }

    expect(enteredPodium).toBe(true);
    expect(race.getSnapshot().podium.some((p) => p.dnf)).toBe(true);
  });
});

describe('MRB-03: Likes, Turbo Surge, 3-Tier Gifts & Connection State', () => {
  it('charges turboMeter from batched likes, triggers Turbo Surge at 100, and expires after 3s', () => {
    const race = createMarbleRaceState();
    race.handleEvent(makeSpawn('a', 'A'));
    race.handleEvent(makeSpawn('b', 'B'));

    race.handleEvent(makeLikes(25, 1000));
    expect(race.getSnapshot().turboMeter).toBe(50);
    expect(race.getSnapshot().turboSurgeActive).toBe(false);

    race.handleEvent(makeLikes(30, 1200));
    const out = race.step(0.05);
    expect(out.turboSurgeTriggered).toBe(true);
    expect(race.getSnapshot().turboMeter).toBe(0);
    expect(race.getSnapshot().turboSurgeActive).toBe(true);

    // Advance 3.1s to verify expiry.
    for (let i = 0; i < 65; i += 1) {
      race.step(0.05);
    }
    expect(race.getSnapshot().turboSurgeActive).toBe(false);
  });

  it('ignores repeatEnd=false gifts and applies Tier 1/2/3 gift effects within 30s cap', () => {
    const race = createMarbleRaceState({
      initialTheme: 'default',
      giftEffectMaxDurationMs: 30000,
    });
    race.handleEvent(makeSpawn('alice', 'Alice'));
    race.handleEvent(makeSpawn('bob', 'Bob'));

    // Mid-streak gift ignored.
    race.handleEvent(makeGift('alice', 50, false, 'Galaxy'));
    let out = race.step(0.05);
    expect(out.giftTriggered).toEqual([]);
    expect(out.shockwaves).toEqual([]);

    // Tier 1 (5 coins) -> Giant + speed surge for active sender.
    race.handleEvent(makeGift('alice', 5, true, 'Rose'));
    out = race.step(0.05);
    expect(out.giftTriggered[0]?.tier).toBe(1);
    const alice = race.getSnapshot().marbles.find((m) => m.uniqueId === 'alice')!;
    expect(alice.radius).toBe(MAX_MARBLE_RADIUS);
    expect(alice.mass).toBeGreaterThan(1);
    expect(alice.buffs.giant).toBe(true);

    // Tier 2 (50 coins) -> Shockwave + Spinner 2x.
    race.handleEvent(makeGift('bob', 50, true, 'Heart'));
    out = race.step(0.05);
    expect(out.giftTriggered[0]?.tier).toBe(2);
    expect(out.shockwaves.length).toBe(1);
    expect(race.getSnapshot().activeEffects.some((e) => e.id === 'spinner-overdrive')).toBe(true);

    // Tier 3 (200 coins) -> Theme shift + Zero-G chaos (capped <= 30s).
    race.handleEvent(makeGift('bob', 200, true, 'Lava Castle'));
    out = race.step(0.05);
    expect(out.giftTriggered[0]?.tier).toBe(3);
    expect(out.themeChanged).toBe('lava');
    expect(race.getSnapshot().themeId).toBe('lava');
    for (const eff of race.getSnapshot().activeEffects) {
      expect(eff.remainingSec).toBeLessThanOrEqual(30);
    }

    // Expire Spinner 2x & Zero-G chaos after 13s.
    for (let i = 0; i < 260; i += 1) {
      race.step(0.05);
    }
    expect(race.getSnapshot().activeEffects.some((e) => e.id === 'spinner-overdrive')).toBe(false);
    expect(race.getSnapshot().activeEffects.some((e) => e.id === 'gravity-chaos')).toBe(false);
  });

  it('updates connection status without resetting the active lobby', () => {
    const race = createMarbleRaceState();
    race.handleEvent(makeSpawn('alice', 'Alice'));

    race.handleEvent({
      kind: 'connection_state',
      eventId: 'ev-conn-1',
      timestampMs: 5000,
      status: 'reconnecting',
      reason: 'ws_close_1006',
    });

    const snap = race.getSnapshot();
    expect(snap.connectionStatus).toBe('reconnecting');
    expect(snap.connectionReason).toBe('ws_close_1006');
    expect(snap.marbles.length).toBe(1);
  });
});

describe('MRB-03: Barrel Exports & Zero-Timer Hygiene', () => {
  it('exports public factories from games/marble-race/src/index.ts', () => {
    expect(typeof MarbleRaceIndex.createMarbleRaceState).toBe('function');
    expect(typeof MarbleRaceIndex.MarblePlayerQueue).toBe('function');
    expect(typeof MarbleRaceIndex.generateCourseLayout).toBe('function');
    expect(typeof MarbleRaceIndex.stepMarblePhysics).toBe('function');
    expect(typeof MarbleRaceIndex.renderMarbleSprite).toBe('function');
    expect(typeof MarbleRaceIndex.createMarbleSfx).toBe('function');
  });

  it('uses explicit .js extensions and zero timers in MRB-03 source files', () => {
    const ownedFiles = [
      'games/marble-race/src/engine/queue.ts',
      'games/marble-race/src/engine/race-state.ts',
      'games/marble-race/src/index.ts',
    ];
    const root = process.cwd();
    const relativeImportRegex = /from\s+['"](\.[^'"]+)['"]/g;
    const timerRegex = /\b(setTimeout|setInterval)\b/;

    for (const relPath of ownedFiles) {
      const content = readFileSync(resolve(root, relPath), 'utf8');
      expect(content, `${relPath} must not use timers`).not.toMatch(timerRegex);
      for (const match of content.matchAll(relativeImportRegex)) {
        const spec = match[1] ?? '';
        expect(spec, `${relPath} import "${spec}" must end with .js`).toMatch(/\.js$/);
      }
    }
  });
});
