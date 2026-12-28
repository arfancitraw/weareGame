import type { ArenaThemeId, GameInputEvent } from '../../../../packages/sdk-wearetik/src/types.js';
import {
  applyShockwave,
  type BeyEntity,
  type CollisionEvent,
  createBeyEntity,
  DEFAULT_PHYSICS_CONFIG,
  type EliminationEvent,
  type PhysicsConfig,
  stepPhysics,
} from './physics.js';
import { createWaitingQueue } from './queue.js';
import {
  type ActiveThemeState,
  createArenaThemeController,
} from './themes.js';

export type RoundPhase = 'idle' | 'battle' | 'sudden_death' | 'victory';

export interface ArenaChampion {
  readonly uniqueId: string;
  readonly nickname: string;
  readonly winStreak: number;
}

export interface ArenaHudSnapshot {
  readonly phase: RoundPhase;
  readonly roundNumber: number;
  readonly roundElapsedSec: number;
  readonly suddenDeathActive: boolean;
  readonly effectiveArenaRadius: number;
  readonly aliveCount: number;
  readonly queueLength: number;
  readonly droppedQueueCount: number;
  readonly lobbyRemainingSec: number;
  readonly lobbyActive: boolean;
  readonly maxActiveEntities: number;
  readonly minPlayersToStart: number;
  readonly champion: ArenaChampion | null;
  readonly winner: ArenaChampion | null;
  readonly isDraw: boolean;
  readonly activeTheme: ActiveThemeState;
  readonly entities: readonly Readonly<BeyEntity>[];
}

export interface ArenaStepOutput {
  readonly snapshot: ArenaHudSnapshot;
  readonly collisions: CollisionEvent[];
  readonly eliminations: EliminationEvent[];
  readonly shockwaveApplied: boolean;
  readonly phaseChanged: boolean;
  readonly victoryTriggered: boolean;
}

export interface ArenaStateOptions {
  readonly maxActiveEntities?: number;
  readonly maxQueueSize?: number;
  readonly lobbyWaitSec?: number;
  readonly minPlayersToStart?: number;
  readonly suddenDeathAtSec?: number;
  readonly victoryHoldSec?: number;
  readonly carryOverChampion?: boolean;
  readonly giftEffectMaxDurationMs?: number;
  readonly defaultThemeId?: ArenaThemeId;
  readonly physics?: Partial<PhysicsConfig>;
  readonly rng?: () => number;
  readonly nowMs?: () => number;
}

export interface ArenaStateMachine {
  handleEvent(event: GameInputEvent): void;
  step(dtSec: number): ArenaStepOutput;
  getSnapshot(): ArenaHudSnapshot;
  reset(): void;
}

const DEFAULT_MAX_ACTIVE_ENTITIES = 16;
const DEFAULT_MAX_QUEUE_SIZE = 100;
const DEFAULT_SUDDEN_DEATH_AT_SEC = 35;
const DEFAULT_VICTORY_HOLD_SEC = 2.5;
const DEFAULT_GIFT_MAX_DURATION_MS = 30_000;

function normalizeId(uniqueId: string): string {
  return uniqueId.trim().toLowerCase();
}

export function createArenaStateMachine(options: ArenaStateOptions = {}): ArenaStateMachine {
  const maxActiveEntities = Math.max(
    2,
    Math.floor(options.maxActiveEntities ?? DEFAULT_MAX_ACTIVE_ENTITIES)
  );
  const maxQueueSize = Math.max(1, Math.floor(options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE));
  const lobbyWaitSec = Math.max(0, Number.isFinite(options.lobbyWaitSec) ? options.lobbyWaitSec! : 0);
  const minPlayersToStart = Math.max(
    2,
    Math.min(maxActiveEntities, Math.floor(options.minPlayersToStart ?? 2))
  );
  const suddenDeathAtSec = Math.max(1, options.suddenDeathAtSec ?? DEFAULT_SUDDEN_DEATH_AT_SEC);
  const victoryHoldSec = Math.max(0.1, options.victoryHoldSec ?? DEFAULT_VICTORY_HOLD_SEC);
  const carryOverChampion = options.carryOverChampion ?? true;
  const rng = options.rng ?? Math.random;

  const physicsConfig: PhysicsConfig = {
    ...DEFAULT_PHYSICS_CONFIG,
    ...options.physics,
  };

  let simClockMs = 0;
  const getNowMs = options.nowMs ?? (() => simClockMs);

  const queue = createWaitingQueue({ maxQueueSize });
  const themeController = createArenaThemeController({
    defaultThemeId: options.defaultThemeId ?? 'default',
    maxDurationMs: options.giftEffectMaxDurationMs ?? DEFAULT_GIFT_MAX_DURATION_MS,
  });

  let entities: BeyEntity[] = [];
  let phase: RoundPhase = 'idle';
  let roundNumber = 0;
  let roundElapsedSec = 0;
  let victoryTimerSec = 0;
  let lobbyRemainingSec = lobbyWaitSec;
  let lobbyActive = false;
  let effectiveArenaRadius = physicsConfig.arenaRadius;
  let champion: ArenaChampion | null = null;
  let lastWinner: ArenaChampion | null = null;
  let isDraw = false;
  let pendingShockwaveLikes = 0;

  function hasActivePlayer(uniqueId: string): boolean {
    const key = normalizeId(uniqueId);
    return entities.some((e) => normalizeId(e.uniqueId) === key);
  }

  function computeSpawnPositions(count: number, radius: number): Array<{
    x: number;
    y: number;
    vx: number;
    vy: number;
  }> {
    const positions: Array<{ x: number; y: number; vx: number; vy: number }> = [];
    const safeCount = Math.max(1, count);
    const ringRadius = Math.max(
      physicsConfig.defaultEntityRadius * 1.6,
      radius * 0.56
    );
    const baseAngle = rng() * Math.PI * 2;

    for (let i = 0; i < safeCount; i += 1) {
      const angle = baseAngle + (i * Math.PI * 2) / safeCount;
      const tangential = angle + Math.PI * 0.5;
      const launchSpeed = 160 + rng() * 90;
      positions.push({
        x: Math.cos(angle) * ringRadius,
        y: Math.sin(angle) * ringRadius,
        vx: Math.cos(tangential) * launchSpeed * 0.7 - Math.cos(angle) * launchSpeed * 0.4,
        vy: Math.sin(tangential) * launchSpeed * 0.7 - Math.sin(angle) * launchSpeed * 0.4,
      });
    }

    return positions;
  }

  function repositionActiveForRound(): void {
    const positions = computeSpawnPositions(entities.length, physicsConfig.arenaRadius);
    entities.forEach((entity, index) => {
      const pos = positions[index] ?? { x: 0, y: 0, vx: 120, vy: 0 };
      entity.x = pos.x;
      entity.y = pos.y;
      entity.vx = pos.vx;
      entity.vy = pos.vy;
      entity.stamina = entity.maxStamina;
      entity.flashTimer = 0;
      entity.alive = true;
    });
  }

  function fillActiveFromQueue(): void {
    const slots = Math.max(0, maxActiveEntities - entities.length);
    if (slots === 0) {
      return;
    }

    const incoming = queue.dequeueMany(slots);
    for (const player of incoming) {
      if (hasActivePlayer(player.uniqueId)) {
        continue;
      }
      const isChamp =
        champion !== null && normalizeId(champion.uniqueId) === normalizeId(player.uniqueId);
      entities.push(
        createBeyEntity(
          player,
          { x: 0, y: 0, vx: 0, vy: 0 },
          physicsConfig,
          isChamp
        )
      );
    }
  }

  function startBattleRound(): void {
    fillActiveFromQueue();
    if (entities.length < minPlayersToStart) {
      phase = 'idle';
      roundElapsedSec = 0;
      lobbyRemainingSec = lobbyWaitSec;
      lobbyActive = false;
      effectiveArenaRadius = physicsConfig.arenaRadius;
      return;
    }

    repositionActiveForRound();
    roundNumber += 1;
    roundElapsedSec = 0;
    victoryTimerSec = 0;
    lobbyRemainingSec = lobbyWaitSec;
    lobbyActive = false;
    lastWinner = null;
    isDraw = false;
    effectiveArenaRadius = physicsConfig.arenaRadius;
    phase = 'battle';
  }

  function buildSnapshot(): ArenaHudSnapshot {
    const nowMs = getNowMs();
    const activeTheme = themeController.getState(nowMs);
    const aliveCount = entities.reduce((acc, e) => acc + (e.alive ? 1 : 0), 0);

    return {
      phase,
      roundNumber,
      roundElapsedSec,
      suddenDeathActive: phase === 'sudden_death',
      effectiveArenaRadius,
      aliveCount,
      queueLength: queue.size(),
      droppedQueueCount: queue.getDroppedCount(),
      lobbyRemainingSec,
      lobbyActive,
      maxActiveEntities,
      minPlayersToStart,
      champion: champion ? { ...champion } : null,
      winner: lastWinner ? { ...lastWinner } : null,
      isDraw,
      activeTheme,
      entities: entities.map((e) => ({ ...e })),
    };
  }

  function handleSpawnPlayer(event: Extract<GameInputEvent, { kind: 'spawn_player' }>): void {
    const player = {
      uniqueId: event.uniqueId,
      nickname: event.nickname,
      ...(event.avatarUrl ? { avatarUrl: event.avatarUrl } : {}),
      enqueuedAtMs: event.timestampMs,
    };

    if (hasActivePlayer(player.uniqueId) || queue.hasPlayer(player.uniqueId)) {
      return;
    }

    if (phase === 'idle' && entities.length < maxActiveEntities) {
      const isChamp =
        champion !== null && normalizeId(champion.uniqueId) === normalizeId(player.uniqueId);
      entities.push(
        createBeyEntity(player, { x: 0, y: 0, vx: 0, vy: 0 }, physicsConfig, isChamp)
      );
      repositionActiveForRound();
      return;
    }

    queue.enqueue(player);
  }

  function handleEvent(event: GameInputEvent): void {
    if (event.kind === 'connection_state') {
      return;
    }

    if (event.kind === 'spawn_player') {
      handleSpawnPlayer(event);
      return;
    }

    if (event.kind === 'arena_like_batch') {
      if (phase === 'battle' || phase === 'sudden_death') {
        pendingShockwaveLikes += Math.max(0, event.likeCount);
      }
      return;
    }

    if (event.kind === 'arena_gift') {
      themeController.applyGift(event.giftName, event.coinValue, getNowMs());
    }
  }

  function enterVictory(survivor: BeyEntity | undefined): void {
    phase = 'victory';
    victoryTimerSec = 0;

    if (!survivor) {
      lastWinner = null;
      isDraw = true;
      return;
    }

    isDraw = false;
    const prevChampKey = champion ? normalizeId(champion.uniqueId) : null;
    const winnerKey = normalizeId(survivor.uniqueId);
    const nextStreak = prevChampKey === winnerKey && champion ? champion.winStreak + 1 : 1;

    const champRecord: ArenaChampion = {
      uniqueId: survivor.uniqueId,
      nickname: survivor.nickname,
      winStreak: nextStreak,
    };

    champion = champRecord;
    lastWinner = champRecord;
    entities.forEach((entity) => {
      entity.isChampion = normalizeId(entity.uniqueId) === winnerKey;
    });
  }

  function finishVictoryHold(): void {
    if (carryOverChampion && !isDraw && champion) {
      const winnerEntity = entities.find(
        (entity) => normalizeId(entity.uniqueId) === normalizeId(champion!.uniqueId)
      );
      entities = winnerEntity ? [winnerEntity] : [];
      if (winnerEntity) {
        winnerEntity.alive = true;
        winnerEntity.stamina = winnerEntity.maxStamina;
        winnerEntity.flashTimer = 0;
        winnerEntity.isChampion = true;
      }
    } else {
      entities = [];
    }

    fillActiveFromQueue();
    if (lobbyWaitSec > 0) {
      phase = 'idle';
      roundElapsedSec = 0;
      effectiveArenaRadius = physicsConfig.arenaRadius;
      lobbyRemainingSec = lobbyWaitSec;
      lobbyActive = entities.length >= minPlayersToStart;
      if (entities.length > 0) {
        repositionActiveForRound();
      }
      if (entities.length >= maxActiveEntities) {
        startBattleRound();
      }
    } else if (entities.length >= minPlayersToStart) {
      startBattleRound();
    } else {
      phase = 'idle';
      roundElapsedSec = 0;
      lobbyRemainingSec = lobbyWaitSec;
      lobbyActive = false;
      effectiveArenaRadius = physicsConfig.arenaRadius;
      if (entities.length === 1) {
        repositionActiveForRound();
      }
    }
  }

  function step(dtSec: number): ArenaStepOutput {
    const safeDt = Math.min(
      physicsConfig.maxDtSec,
      Math.max(0, Number.isFinite(dtSec) ? dtSec : 0)
    );

    if (!options.nowMs) {
      simClockMs += safeDt * 1000;
    }

    const nowMs = getNowMs();
    const prevPhase = phase;
    const collisions: CollisionEvent[] = [];
    const eliminations: EliminationEvent[] = [];
    let shockwaveApplied = false;
    let victoryTriggered = false;

    const themeProfile = themeController.getPhysicsProfile(nowMs);

    if (phase === 'idle') {
      fillActiveFromQueue();
      if (lobbyWaitSec > 0) {
        if (entities.length >= maxActiveEntities) {
          startBattleRound();
        } else if (entities.length >= minPlayersToStart) {
          if (!lobbyActive) {
            lobbyActive = true;
            lobbyRemainingSec = lobbyWaitSec;
          }
          lobbyRemainingSec = Math.max(0, lobbyRemainingSec - safeDt);
          if (lobbyRemainingSec <= 0) {
            startBattleRound();
          }
        } else {
          lobbyActive = false;
          lobbyRemainingSec = lobbyWaitSec;
        }
      } else if (entities.length + queue.size() >= minPlayersToStart) {
        startBattleRound();
      }
    } else if (phase === 'battle' || phase === 'sudden_death') {
      roundElapsedSec += safeDt;

      if (pendingShockwaveLikes > 0) {
        applyShockwave(entities, pendingShockwaveLikes, physicsConfig, rng);
        pendingShockwaveLikes = 0;
        shockwaveApplied = true;
      }

      if (phase === 'battle' && roundElapsedSec >= suddenDeathAtSec) {
        const aliveNow = entities.filter((e) => e.alive).length;
        if (aliveNow >= 2) {
          phase = 'sudden_death';
        }
      }

      const sdElapsed = phase === 'sudden_death' ? Math.max(0, roundElapsedSec - suddenDeathAtSec) : 0;
      const spinDrainMultiplier = phase === 'sudden_death' ? 2.2 + sdElapsed * 0.12 : 1;
      const rimShrinkFactor =
        phase === 'sudden_death' ? Math.max(0.62, 1 - sdElapsed * 0.025) : 1;

      const stepResult = stepPhysics(
        entities,
        physicsConfig,
        themeProfile,
        safeDt,
        rng,
        { spinDrainMultiplier, rimShrinkFactor }
      );

      effectiveArenaRadius = stepResult.effectiveArenaRadius;
      collisions.push(...stepResult.collisions);
      eliminations.push(...stepResult.eliminations);

      const survivors = entities.filter((e) => e.alive);
      if (survivors.length <= 1) {
        enterVictory(survivors[0]);
        victoryTriggered = true;
      }
    } else if (phase === 'victory') {
      victoryTimerSec += safeDt;
      if (victoryTimerSec >= victoryHoldSec) {
        finishVictoryHold();
      }
    }

    return {
      snapshot: buildSnapshot(),
      collisions,
      eliminations,
      shockwaveApplied,
      phaseChanged: phase !== prevPhase,
      victoryTriggered,
    };
  }

  function reset(): void {
    queue.clear();
    themeController.reset();
    entities = [];
    phase = 'idle';
    roundNumber = 0;
    roundElapsedSec = 0;
    victoryTimerSec = 0;
    lobbyRemainingSec = lobbyWaitSec;
    lobbyActive = false;
    effectiveArenaRadius = physicsConfig.arenaRadius;
    champion = null;
    lastWinner = null;
    isDraw = false;
    pendingShockwaveLikes = 0;
    simClockMs = 0;
  }

  return {
    handleEvent,
    step,
    getSnapshot: buildSnapshot,
    reset,
  };
}
