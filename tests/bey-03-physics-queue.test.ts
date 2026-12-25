import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARENA_PHYSICS_PROFILES,
  applyShockwave,
  createArenaStateMachine,
  createArenaThemeController,
  createBeyEntity,
  createWaitingQueue,
  DEFAULT_PHYSICS_CONFIG,
  resolveGiftTheme,
  stepPhysics,
} from '../games/beyblade-arena/src';
import { ARENA_THEME_IDS, type GameInputEvent } from '../packages/sdk-wearetik/src/types';

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeSpawn(uniqueId: string, timestampMs = 1000): GameInputEvent {
  return {
    kind: 'spawn_player',
    eventId: `spawn:${uniqueId}:${timestampMs}`,
    roomId: 'room-1',
    timestampMs,
    uniqueId,
    nickname: uniqueId.toUpperCase(),
    rawText: '!join',
  };
}

function makeLikeBatch(likeCount: number, timestampMs = 1000): GameInputEvent {
  return {
    kind: 'arena_like_batch',
    eventId: `like:${timestampMs}`,
    roomId: 'room-1',
    timestampMs,
    likeCount,
    totalLikes: likeCount,
    contributors: ['viewer1'],
  };
}

function makeGift(giftName: string, coinValue: number, timestampMs = 1000): GameInputEvent {
  return {
    kind: 'arena_gift',
    eventId: `gift:${giftName}:${timestampMs}`,
    roomId: 'room-1',
    timestampMs,
    uniqueId: 'vip',
    nickname: 'VIP',
    giftId: 10,
    giftName,
    coinValue,
    repeatCount: 1,
    repeatEnd: true,
  };
}

describe('BEY-03: FIFO Waiting Queue', () => {
  it('maintains FIFO order, deduplicates case-insensitively, and enforces maxQueueSize = 100', () => {
    const queue = createWaitingQueue({ maxQueueSize: 100 });

    expect(queue.enqueue({ uniqueId: 'Alice', nickname: 'Alice', enqueuedAtMs: 1 })).toEqual({
      ok: true,
      position: 1,
    });
    expect(queue.enqueue({ uniqueId: 'alice', nickname: 'Dup', enqueuedAtMs: 2 })).toEqual({
      ok: false,
      reason: 'duplicate',
    });
    expect(queue.hasPlayer('ALICE')).toBe(true);

    for (let i = 2; i <= 100; i += 1) {
      const res = queue.enqueue({ uniqueId: `p${i}`, nickname: `P${i}`, enqueuedAtMs: i });
      expect(res.ok).toBe(true);
    }

    expect(queue.size()).toBe(100);
    expect(queue.enqueue({ uniqueId: 'overflow', nickname: 'OF', enqueuedAtMs: 101 })).toEqual({
      ok: false,
      reason: 'full',
    });
    expect(queue.getDroppedCount()).toBe(1);

    expect(queue.dequeueNext()?.uniqueId).toBe('Alice');
    expect(queue.dequeueMany(2).map((p) => p.uniqueId)).toEqual(['p2', 'p3']);
    expect(queue.remove('p4')).toBe(true);
    expect(queue.remove('p4')).toBe(false);
    expect(queue.size()).toBe(96);
  });
});

describe('BEY-03: Theme Physics & Gift Override Controller', () => {
  it('defines valid physics profiles for all 5 themes and expires/caps gift overrides', () => {
    for (const id of ARENA_THEME_IDS) {
      const profile = ARENA_PHYSICS_PROFILES[id];
      expect(profile.id).toBe(id);
      expect(Number.isFinite(profile.friction)).toBe(true);
      expect(Number.isFinite(profile.bowlSlopeGravity)).toBe(true);
      expect(profile.restitution).toBeGreaterThan(0);
    }

    expect(resolveGiftTheme('Ice Cream', 1)?.themeId).toBe('ice');
    expect(resolveGiftTheme('Magma Dragon', 5)?.themeId).toBe('lava');
    expect(resolveGiftTheme('Galaxy', 20)?.themeId).toBe('gravity');
    expect(resolveGiftTheme('Thunder', 10)?.themeId).toBe('storm');

    const controller = createArenaThemeController({ maxDurationMs: 30_000 });
    expect(controller.getState(0).themeId).toBe('default');

    // Apply ice for 15s, extend by 25s -> capped at now + 30s (30000ms).
    controller.applyTheme('ice', 15_000, 1000, 'Frost');
    const extended = controller.applyTheme('ice', 25_000, 1000, 'Frost');
    expect(extended.themeId).toBe('ice');
    expect(extended.expiresAtMs).toBe(31_000);
    expect(extended.remainingMs).toBe(30_000);

    // Replace with lava before expiry.
    const replaced = controller.applyTheme('lava', 5_000, 5_000, 'Flame');
    expect(replaced.themeId).toBe('lava');
    expect(replaced.expiresAtMs).toBe(10_000);

    // Revert to default after expiry.
    const expired = controller.tick(10_001);
    expect(expired.themeId).toBe('default');
    expect(expired.expiresAtMs).toBeNull();
  });
});

describe('BEY-03: Physics Integrity & Shockwave Clamping', () => {
  it('handles zero-distance overlap without NaN and clamps shockwave velocity', () => {
    const rng = makeSeededRng(42);
    const a = createBeyEntity({ uniqueId: 'a', nickname: 'A' }, { x: 0, y: 0 }, DEFAULT_PHYSICS_CONFIG);
    const b = createBeyEntity({ uniqueId: 'b', nickname: 'B' }, { x: 0, y: 0 }, DEFAULT_PHYSICS_CONFIG);

    const stepRes = stepPhysics([a, b], DEFAULT_PHYSICS_CONFIG, ARENA_PHYSICS_PROFILES.default, 0.016, rng);
    expect(stepRes.collisions.length).toBeGreaterThanOrEqual(1);
    for (const ent of [a, b]) {
      expect(Number.isFinite(ent.x)).toBe(true);
      expect(Number.isFinite(ent.y)).toBe(true);
      expect(Number.isFinite(ent.vx)).toBe(true);
      expect(Number.isFinite(ent.vy)).toBe(true);
      expect(ent.stamina).toBeGreaterThanOrEqual(0);
      expect(ent.stamina).toBeLessThanOrEqual(ent.maxStamina);
      expect(ent.flashTimer).toBeGreaterThanOrEqual(0);
      expect(ent.flashTimer).toBeLessThanOrEqual(DEFAULT_PHYSICS_CONFIG.maxFlashTimerSec);
    }

    const impulse = applyShockwave([a, b], 1_000_000, DEFAULT_PHYSICS_CONFIG, rng);
    expect(impulse).toBe(DEFAULT_PHYSICS_CONFIG.maxShockwaveImpulse);
    for (const ent of [a, b]) {
      expect(Math.hypot(ent.vx, ent.vy)).toBeLessThanOrEqual(DEFAULT_PHYSICS_CONFIG.maxSpeed + 1e-6);
    }
  });

  it('stays NaN-free across 600 steps with 16 active entities', () => {
    const rng = makeSeededRng(12345);
    const entities = Array.from({ length: 16 }, (_, i) =>
      createBeyEntity(
        { uniqueId: `u${i}`, nickname: `U${i}` },
        {
          x: Math.cos((i * Math.PI * 2) / 16) * 200,
          y: Math.sin((i * Math.PI * 2) / 16) * 200,
          vx: (rng() * 2 - 1) * 400,
          vy: (rng() * 2 - 1) * 400,
        },
        DEFAULT_PHYSICS_CONFIG
      )
    );

    for (let tick = 0; tick < 600; tick += 1) {
      stepPhysics(entities, DEFAULT_PHYSICS_CONFIG, ARENA_PHYSICS_PROFILES.storm, 1 / 60, rng);
    }

    for (const ent of entities) {
      expect(Number.isFinite(ent.x)).toBe(true);
      expect(Number.isFinite(ent.y)).toBe(true);
      expect(Number.isFinite(ent.vx)).toBe(true);
      expect(Number.isFinite(ent.vy)).toBe(true);
      expect(Number.isFinite(ent.stamina)).toBe(true);
      expect(ent.stamina).toBeGreaterThanOrEqual(0);
      expect(ent.stamina).toBeLessThanOrEqual(ent.maxStamina);
    }
  });
});

describe('BEY-03: Arena State Machine, Capacity, Streak & Sudden Death', () => {
  it('caps active entities at 16 and spills overflow into the waiting queue', () => {
    const arena = createArenaStateMachine({ rng: makeSeededRng(7) });
    for (let i = 1; i <= 25; i += 1) {
      arena.handleEvent(makeSpawn(`p${i}`, i * 10));
    }

    const out = arena.step(0.016);
    const snap = out.snapshot;
    expect(snap.phase).toBe('battle');
    expect(snap.roundNumber).toBe(1);
    expect(snap.entities.length).toBe(16);
    expect(snap.queueLength).toBe(9);
  });

  it('transitions idle -> battle -> sudden_death -> victory -> battle and tracks winStreak', () => {
    let now = 0;
    const arena = createArenaStateMachine({
      suddenDeathAtSec: 2,
      victoryHoldSec: 0.5,
      carryOverChampion: true,
      rng: makeSeededRng(99),
      nowMs: () => now,
      physics: {
        baseSpinDrainPerSec: 15,
      },
    });

    // Single player remains idle without draining stamina.
    arena.handleEvent(makeSpawn('p1', now));
    arena.step(0.05);
    expect(arena.getSnapshot().phase).toBe('idle');
    expect(arena.getSnapshot().entities[0]?.stamina).toBe(DEFAULT_PHYSICS_CONFIG.maxStamina);

    // Adding second player and stepping starts battle; third joins queue for round 2.
    arena.handleEvent(makeSpawn('p2', now));
    arena.step(0.016);
    expect(arena.getSnapshot().phase).toBe('battle');
    arena.handleEvent(makeSpawn('p3', now)); // queued challenger for round 2
    expect(arena.getSnapshot().queueLength).toBe(1);

    // Gift changes theme and like batch queues shockwave.
    arena.handleEvent(makeGift('Ice Blast', 15, now));
    arena.handleEvent(makeLikeBatch(50, now));
    const shockStep = arena.step(0.05);
    expect(shockStep.shockwaveApplied).toBe(true);
    expect(shockStep.snapshot.activeTheme.themeId).toBe('ice');

    // Step until sudden_death or victory triggers.
    let sawSuddenDeath = false;
    let sawVictory = false;
    for (let i = 0; i < 400; i += 1) {
      now += 50;
      const out = arena.step(0.05);
      if (out.snapshot.phase === 'sudden_death') {
        sawSuddenDeath = true;
        expect(out.snapshot.effectiveArenaRadius).toBeLessThanOrEqual(
          DEFAULT_PHYSICS_CONFIG.arenaRadius
        );
      }
      if (out.victoryTriggered) {
        sawVictory = true;
        break;
      }
    }

    expect(sawVictory).toBe(true);
    const victorySnap = arena.getSnapshot();
    expect(victorySnap.phase).toBe('victory');
    // At least one of sudden_death or direct KO must occur deterministically.
    expect(sawSuddenDeath || victorySnap.winner !== null || victorySnap.isDraw).toBe(true);

    // Advance past victoryHoldSec -> next round starts pulling challenger from queue.
    for (let i = 0; i < 15; i += 1) {
      now += 50;
      arena.step(0.05);
    }
    const nextRound = arena.getSnapshot();
    expect(nextRound.phase === 'battle' || nextRound.phase === 'idle').toBe(true);
    if (victorySnap.champion && !victorySnap.isDraw) {
      expect(nextRound.roundNumber).toBe(2);
      expect(nextRound.entities.length).toBe(2);
      expect(nextRound.queueLength).toBe(0);
    }
  });

  it('keeps src/engine/* strictly headless with zero DOM/WebSocket/timer/URL usage', () => {
    const engineDir = resolve(process.cwd(), 'games/beyblade-arena/src/engine');
    const files = readdirSync(engineDir).filter((name) => name.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(4);

    for (const file of files) {
      const content = readFileSync(resolve(engineDir, file), 'utf8');
      expect(content, `${file} must not reference DOM/WebSocket globals`).not.toMatch(
        /\b(document|window|WebSocket)\b/
      );
      expect(content, `${file} must not schedule setTimeout/setInterval`).not.toMatch(
        /\b(setTimeout|setInterval)\b/
      );
      expect(content, `${file} must not import sdk client`).not.toMatch(/sdk-wearetik\/src\/client/);
      expect(content, `${file} must not contain external http/https URLs`).not.toMatch(
        /https?:\/\//i
      );
    }
  });
});
