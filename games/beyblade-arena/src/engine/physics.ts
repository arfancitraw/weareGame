import type { ArenaPhysicsProfile } from './themes.js';

export interface BeyEntity {
  readonly uniqueId: string;
  readonly nickname: string;
  readonly avatarUrl?: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  angleRad: number;
  angularVelocity: number;
  stamina: number;
  maxStamina: number;
  flashTimer: number;
  alive: boolean;
  kos: number;
  isChampion: boolean;
}

export interface PhysicsConfig {
  readonly arenaRadius: number;
  readonly defaultEntityRadius: number;
  readonly maxStamina: number;
  readonly baseSpinDrainPerSec: number;
  readonly maxSpeed: number;
  readonly maxFlashTimerSec: number;
  readonly critChance: number;
  readonly critMultiplier: number;
  readonly maxShockwaveImpulse: number;
  readonly maxDtSec: number;
}

export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig = {
  arenaRadius: 440,
  defaultEntityRadius: 38,
  maxStamina: 100,
  baseSpinDrainPerSec: 2.2,
  maxSpeed: 900,
  maxFlashTimerSec: 0.25,
  critChance: 0.12,
  critMultiplier: 1.6,
  maxShockwaveImpulse: 260,
  maxDtSec: 0.05,
};

export interface PhysicsStepModifiers {
  readonly spinDrainMultiplier?: number;
  readonly rimShrinkFactor?: number;
}

export interface CollisionEvent {
  readonly aId: string;
  readonly bId: string;
  readonly impactSpeed: number;
  readonly isCrit: boolean;
  readonly x: number;
  readonly y: number;
}

export interface EliminationEvent {
  readonly uniqueId: string;
  readonly nickname: string;
  readonly reason: 'spin_out' | 'ring_out';
  readonly x: number;
  readonly y: number;
}

export interface PhysicsStepResult {
  readonly dtSec: number;
  readonly effectiveArenaRadius: number;
  readonly collisions: CollisionEvent[];
  readonly eliminations: EliminationEvent[];
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function safeFinite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clampSpeed(entity: BeyEntity, maxSpeed: number): void {
  const vx = safeFinite(entity.vx, 0);
  const vy = safeFinite(entity.vy, 0);
  const speed = Math.hypot(vx, vy);
  if (speed > maxSpeed && speed > 0) {
    const scale = maxSpeed / speed;
    entity.vx = vx * scale;
    entity.vy = vy * scale;
  } else {
    entity.vx = vx;
    entity.vy = vy;
  }
}

export function createBeyEntity(
  player: {
    readonly uniqueId: string;
    readonly nickname: string;
    readonly avatarUrl?: string;
  },
  spawn: {
    readonly x: number;
    readonly y: number;
    readonly vx?: number;
    readonly vy?: number;
  },
  config: PhysicsConfig = DEFAULT_PHYSICS_CONFIG,
  isChampion: boolean = false
): BeyEntity {
  const maxStamina = Math.max(1, config.maxStamina);
  return {
    uniqueId: player.uniqueId,
    nickname: player.nickname,
    ...(player.avatarUrl ? { avatarUrl: player.avatarUrl } : {}),
    x: safeFinite(spawn.x, 0),
    y: safeFinite(spawn.y, 0),
    vx: safeFinite(spawn.vx ?? 0, 0),
    vy: safeFinite(spawn.vy ?? 0, 0),
    radius: Math.max(8, config.defaultEntityRadius),
    angleRad: 0,
    angularVelocity: 24,
    stamina: maxStamina,
    maxStamina,
    flashTimer: 0,
    alive: true,
    kos: 0,
    isChampion,
  };
}

export function applyShockwave(
  entities: readonly BeyEntity[],
  likeCount: number,
  config: PhysicsConfig = DEFAULT_PHYSICS_CONFIG,
  rng: () => number = Math.random
): number {
  const safeLikes = Number.isFinite(likeCount) ? Math.max(0, likeCount) : 0;
  if (safeLikes === 0) {
    return 0;
  }

  const impulse = Math.min(config.maxShockwaveImpulse, 24 + Math.sqrt(safeLikes) * 18);
  for (const entity of entities) {
    if (!entity.alive) {
      continue;
    }

    const x = safeFinite(entity.x, 0);
    const y = safeFinite(entity.y, 0);
    const dist = Math.hypot(x, y);
    let nx = 1;
    let ny = 0;

    if (dist > 1e-6) {
      nx = x / dist;
      ny = y / dist;
    } else {
      const angle = rng() * Math.PI * 2;
      nx = Math.cos(angle);
      ny = Math.sin(angle);
    }

    entity.vx += nx * impulse;
    entity.vy += ny * impulse;
    entity.flashTimer = clamp(
      entity.flashTimer + 0.08,
      0,
      config.maxFlashTimerSec
    );
    clampSpeed(entity, config.maxSpeed);
  }

  return impulse;
}

export function stepPhysics(
  entities: readonly BeyEntity[],
  config: PhysicsConfig,
  themeProfile: ArenaPhysicsProfile,
  dtSec: number,
  rng: () => number = Math.random,
  modifiers: PhysicsStepModifiers = {}
): PhysicsStepResult {
  const dt = clamp(dtSec, 0, config.maxDtSec);
  const spinDrainMult = Math.max(0, modifiers.spinDrainMultiplier ?? 1);
  const rimShrinkFactor = clamp(modifiers.rimShrinkFactor ?? 1, 0.5, 1.2);
  const effectiveArenaRadius = Math.max(
    config.defaultEntityRadius * 2.5,
    config.arenaRadius * themeProfile.rimRadiusMultiplier * rimShrinkFactor
  );

  const collisions: CollisionEvent[] = [];
  const eliminations: EliminationEvent[] = [];

  if (dt === 0) {
    return { dtSec: 0, effectiveArenaRadius, collisions, eliminations };
  }

  const dampingFactor = Math.max(0, 1 - themeProfile.friction * dt);

  // Step 1: Integrate forces, turbulence, rotation, and passive stamina drain.
  for (const entity of entities) {
    if (!entity.alive) {
      continue;
    }

    entity.x = safeFinite(entity.x, 0);
    entity.y = safeFinite(entity.y, 0);
    entity.vx = safeFinite(entity.vx, 0);
    entity.vy = safeFinite(entity.vy, 0);

    // Bowl slope gravity pulls toward center (0, 0).
    entity.vx += -entity.x * themeProfile.bowlSlopeGravity * dt;
    entity.vy += -entity.y * themeProfile.bowlSlopeGravity * dt;

    // Optional ambient turbulence (storm/lava).
    if (themeProfile.ambientTurbulence > 0) {
      entity.vx += (rng() * 2 - 1) * themeProfile.ambientTurbulence * dt;
      entity.vy += (rng() * 2 - 1) * themeProfile.ambientTurbulence * dt;
    }

    // Damping and velocity clamp.
    entity.vx *= dampingFactor;
    entity.vy *= dampingFactor;
    clampSpeed(entity, config.maxSpeed);

    // Integrate position.
    entity.x += entity.vx * dt;
    entity.y += entity.vy * dt;

    // Decay hit-flash timer.
    entity.flashTimer = clamp(entity.flashTimer - dt, 0, config.maxFlashTimerSec);

    // Passive stamina drain and spin angle integration.
    const drain =
      config.baseSpinDrainPerSec * themeProfile.spinDrainMultiplier * spinDrainMult * dt;
    entity.stamina = clamp(entity.stamina - drain, 0, entity.maxStamina);

    const spinRatio = entity.stamina / entity.maxStamina;
    entity.angularVelocity = 6 + spinRatio * 24;
    entity.angleRad = (entity.angleRad + entity.angularVelocity * dt) % (Math.PI * 2);
  }

  // Step 2: Pairwise circle collisions with zero-distance NaN guard.
  for (let i = 0; i < entities.length; i += 1) {
    const a = entities[i];
    if (!a || !a.alive) {
      continue;
    }

    for (let j = i + 1; j < entities.length; j += 1) {
      const b = entities[j];
      if (!b || !b.alive) {
        continue;
      }

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const minDist = a.radius + b.radius;
      const distSq = dx * dx + dy * dy;

      if (distSq >= minDist * minDist) {
        continue;
      }

      let dist = Math.sqrt(distSq);
      let nx = 1;
      let ny = 0;

      if (dist > 1e-6) {
        nx = dx / dist;
        ny = dy / dist;
      } else {
        const angle = rng() * Math.PI * 2;
        nx = Math.cos(angle);
        ny = Math.sin(angle);
        dist = 0;
      }

      // Positional separation.
      const overlap = minDist - dist;
      const halfOverlap = overlap * 0.5;
      a.x -= nx * halfOverlap;
      a.y -= ny * halfOverlap;
      b.x += nx * halfOverlap;
      b.y += ny * halfOverlap;

      // Relative velocity along normal.
      const rvx = b.vx - a.vx;
      const rvy = b.vy - a.vy;
      const velAlongNormal = rvx * nx + rvy * ny;

      let impactSpeed = 0;
      let isCrit = false;

      if (velAlongNormal < 0) {
        const restitution = themeProfile.restitution;
        let impulseMag = (-(1 + restitution) * velAlongNormal) * 0.5;

        isCrit = rng() < config.critChance;
        if (isCrit) {
          impulseMag *= config.critMultiplier;
        }

        const ix = nx * impulseMag;
        const iy = ny * impulseMag;
        a.vx -= ix;
        a.vy -= iy;
        b.vx += ix;
        b.vy += iy;

        clampSpeed(a, config.maxSpeed);
        clampSpeed(b, config.maxSpeed);

        impactSpeed = Math.abs(velAlongNormal);
      } else {
        // Gentle separation impulse even when resting on top of each other.
        const push = 24;
        a.vx -= nx * push;
        a.vy -= ny * push;
        b.vx += nx * push;
        b.vy += ny * push;
        clampSpeed(a, config.maxSpeed);
        clampSpeed(b, config.maxSpeed);
      }

      const damageBase = Math.min(18, 1.2 + impactSpeed * 0.014) * (isCrit ? 1.45 : 1);
      a.stamina = clamp(a.stamina - damageBase, 0, a.maxStamina);
      b.stamina = clamp(b.stamina - damageBase, 0, b.maxStamina);

      const flashAdd = isCrit ? config.maxFlashTimerSec : Math.min(config.maxFlashTimerSec, 0.14);
      a.flashTimer = clamp(Math.max(a.flashTimer, flashAdd), 0, config.maxFlashTimerSec);
      b.flashTimer = clamp(Math.max(b.flashTimer, flashAdd), 0, config.maxFlashTimerSec);

      collisions.push({
        aId: a.uniqueId,
        bId: b.uniqueId,
        impactSpeed,
        isCrit,
        x: (a.x + b.x) * 0.5,
        y: (a.y + b.y) * 0.5,
      });
    }
  }

  // Step 3: Stadium rim containment, ring-out KO, and spin-out KO checks.
  for (const entity of entities) {
    if (!entity.alive) {
      continue;
    }

    const dist = Math.hypot(entity.x, entity.y);
    const maxAllowedDist = effectiveArenaRadius - entity.radius;

    if (dist > maxAllowedDist && dist > 1e-6) {
      const nx = entity.x / dist;
      const ny = entity.y / dist;
      const radialSpeed = entity.vx * nx + entity.vy * ny;

      // High-speed rim impact while low stamina causes ring-out elimination.
      if (radialSpeed > config.maxSpeed * 0.62 && entity.stamina < entity.maxStamina * 0.25) {
        entity.alive = false;
        entity.stamina = 0;
        eliminations.push({
          uniqueId: entity.uniqueId,
          nickname: entity.nickname,
          reason: 'ring_out',
          x: entity.x,
          y: entity.y,
        });
        continue;
      }

      entity.x = nx * maxAllowedDist;
      entity.y = ny * maxAllowedDist;

      if (radialSpeed > 0) {
        const bounce = 1 + themeProfile.restitution;
        entity.vx -= bounce * radialSpeed * nx;
        entity.vy -= bounce * radialSpeed * ny;
        clampSpeed(entity, config.maxSpeed);
      }

      entity.stamina = clamp(entity.stamina - 0.8, 0, entity.maxStamina);
    }

    if (entity.stamina <= 0) {
      entity.alive = false;
      entity.stamina = 0;
      eliminations.push({
        uniqueId: entity.uniqueId,
        nickname: entity.nickname,
        reason: 'spin_out',
        x: entity.x,
        y: entity.y,
      });
    }
  }

  return {
    dtSec: dt,
    effectiveArenaRadius,
    collisions,
    eliminations,
  };
}
