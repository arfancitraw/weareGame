import {
  BASE_MARBLE_RADIUS,
  type CourseLayout,
  MAX_MARBLE_RADIUS,
  type SpinnerBar,
  type StaticCircleObstacle,
  type WallSegment,
} from './course-layouts.js';
import { type CoursePhysicsConfig, computeThemeWindForce } from './themes.js';

export const MAX_MARBLE_SPEED = 1150;
export const MAX_DT_SEC = 0.05;
export const DEFAULT_SUBSTEPS = 4;
export const ANTI_STUCK_WINDOW_SEC = 1.5;
export const ANTI_STUCK_MIN_DIST_PX = 12;
export const MAX_COLLISIONS_PER_STEP = 64;
const PAD_COOLDOWN_SEC = 0.35;

export interface MarbleBody {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly mass: number;
  readonly angleRad: number;
  readonly finished: boolean;
  readonly finishTimeSec: number | null;
  readonly stuckAnchorX: number;
  readonly stuckAnchorY: number;
  readonly stuckTimerSec: number;
  readonly padCooldownSec: number;
}

export interface CreateMarbleBodyParams {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly vx?: number;
  readonly vy?: number;
  readonly radius?: number;
  readonly mass?: number;
  readonly angleRad?: number;
}

export interface PhysicsCollisionEvent {
  readonly kind: 'peg' | 'bumper' | 'marble' | 'spinner' | 'wall';
  readonly marbleId: string;
  readonly otherId?: string;
  readonly x: number;
  readonly y: number;
  readonly impactSpeed: number;
}

export interface SpeedPadHitEvent {
  readonly marbleId: string;
  readonly padId: string;
  readonly x: number;
  readonly y: number;
}

export interface AntiStuckNudgeEvent {
  readonly marbleId: string;
  readonly x: number;
  readonly y: number;
}

export interface PhysicsStepInput {
  readonly bodies: readonly MarbleBody[];
  readonly spinners: readonly SpinnerBar[];
  readonly course: CourseLayout;
  readonly themePhysics: CoursePhysicsConfig;
  readonly dtSec: number;
  readonly elapsedSec: number;
  readonly gateOpen: boolean;
  readonly gravityMultiplier?: number;
  readonly spinnerSpeedMultiplier?: number;
  readonly substeps?: number;
}

export interface PhysicsStepResult {
  readonly bodies: MarbleBody[];
  readonly spinners: SpinnerBar[];
  readonly collisions: PhysicsCollisionEvent[];
  readonly padHits: SpeedPadHitEvent[];
  readonly antiStuckNudges: AntiStuckNudgeEvent[];
}

interface MutableMarble {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  mass: number;
  angleRad: number;
  finished: boolean;
  finishTimeSec: number | null;
  stuckAnchorX: number;
  stuckAnchorY: number;
  stuckTimerSec: number;
  padCooldownSec: number;
}

interface MutableSpinner {
  id: string;
  cx: number;
  cy: number;
  halfLength: number;
  thickness: number;
  angleRad: number;
  angularSpeedRadPerSec: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function sanitizeFinite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clampSpeed(m: MutableMarble): void {
  if (!Number.isFinite(m.vx) || !Number.isFinite(m.vy)) {
    m.vx = 0;
    m.vy = 0;
    return;
  }
  const speedSq = m.vx * m.vx + m.vy * m.vy;
  if (speedSq > MAX_MARBLE_SPEED * MAX_MARBLE_SPEED) {
    const scale = MAX_MARBLE_SPEED / Math.sqrt(speedSq);
    m.vx *= scale;
    m.vy *= scale;
  }
}

function sanitizeMarble(m: MutableMarble, course: CourseLayout): void {
  m.radius = clamp(m.radius, 6, MAX_MARBLE_RADIUS + 8);
  m.mass = clamp(m.mass, 0.25, 10);
  m.x = sanitizeFinite(m.x, (course.leftWallX + course.rightWallX) / 2);
  m.y = sanitizeFinite(m.y, course.topWallY + m.radius);
  m.vx = sanitizeFinite(m.vx, 0);
  m.vy = sanitizeFinite(m.vy, 0);
  m.angleRad = sanitizeFinite(m.angleRad, 0);
  m.stuckAnchorX = sanitizeFinite(m.stuckAnchorX, m.x);
  m.stuckAnchorY = sanitizeFinite(m.stuckAnchorY, m.y);
  m.stuckTimerSec = clamp(m.stuckTimerSec, 0, 10);
  m.padCooldownSec = clamp(m.padCooldownSec, 0, 10);
  clampSpeed(m);
}

function closestPointOnSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { cx: number; cy: number } {
  const sx = x2 - x1;
  const sy = y2 - y1;
  const lenSq = sx * sx + sy * sy;
  if (lenSq < 1e-6) {
    return { cx: x1, cy: y1 };
  }
  const t = clamp(((px - x1) * sx + (py - y1) * sy) / lenSq, 0, 1);
  return { cx: x1 + t * sx, cy: y1 + t * sy };
}

function pushCollision(
  list: PhysicsCollisionEvent[],
  event: PhysicsCollisionEvent
): void {
  if (list.length < MAX_COLLISIONS_PER_STEP && event.impactSpeed > 18) {
    list.push(event);
  }
}

function solveWallSegment(
  m: MutableMarble,
  wall: WallSegment,
  themePhysics: CoursePhysicsConfig,
  subDt: number,
  collisions: PhysicsCollisionEvent[]
): void {
  const { cx, cy } = closestPointOnSegment(m.x, m.y, wall.x1, wall.y1, wall.x2, wall.y2);
  const dx = m.x - cx;
  const dy = m.y - cy;
  const minDist = m.radius + wall.thickness * 0.5;
  const distSq = dx * dx + dy * dy;

  if (distSq >= minDist * minDist) {
    return;
  }

  let nx = 0;
  let ny = -1;
  let d = 0;
  if (distSq > 1e-6) {
    d = Math.sqrt(distSq);
    nx = dx / d;
    ny = dy / d;
  } else {
    const segDx = wall.x2 - wall.x1;
    const segDy = wall.y2 - wall.y1;
    const segLen = Math.hypot(segDx, segDy);
    if (segLen > 1e-6) {
      nx = -segDy / segLen;
      ny = segDx / segLen;
      if (ny > 0) {
        nx = -nx;
        ny = -ny;
      }
    }
  }

  const penetration = minDist - d;
  m.x += nx * penetration;
  m.y += ny * penetration;

  const vn = m.vx * nx + m.vy * ny;
  if (vn < 0) {
    const restitution = wall.restitution ?? 0.5;
    const tx = -ny;
    const ty = nx;
    const vt = m.vx * tx + m.vy * ty;
    const nextVn = -vn * restitution;
    const tangentialDamping = Math.max(
      0,
      1 - clamp(themePhysics.wallFriction, 0, 0.95) * 3.5 * subDt
    );
    const nextVt = vt * tangentialDamping;

    m.vx = nx * nextVn + tx * nextVt;
    m.vy = ny * nextVn + ty * nextVt;

    pushCollision(collisions, {
      kind: 'wall',
      marbleId: m.id,
      otherId: wall.id,
      x: cx,
      y: cy,
      impactSpeed: -vn,
    });
  }
}

function solveStaticCircle(
  m: MutableMarble,
  obs: StaticCircleObstacle,
  themePhysics: CoursePhysicsConfig,
  collisions: PhysicsCollisionEvent[]
): void {
  const dx = m.x - obs.x;
  const dy = m.y - obs.y;
  const minDist = m.radius + obs.radius;
  const distSq = dx * dx + dy * dy;

  if (distSq >= minDist * minDist) {
    return;
  }

  let nx = 0;
  let ny = -1;
  let d = 0;
  if (distSq > 1e-6) {
    d = Math.sqrt(distSq);
    nx = dx / d;
    ny = dy / d;
  }

  const penetration = minDist - d;
  m.x += nx * penetration;
  m.y += ny * penetration;

  const vn = m.vx * nx + m.vy * ny;
  const baseRestitution =
    obs.kind === 'bumper' ? themePhysics.bumperRestitution : themePhysics.pegRestitution;
  const restitution = baseRestitution * obs.restitutionMultiplier;

  if (vn < 0) {
    const rebound = Math.max(obs.minKickSpeed, -vn * restitution);
    const delta = rebound - vn;
    m.vx += nx * delta;
    m.vy += ny * delta;

    pushCollision(collisions, {
      kind: obs.kind,
      marbleId: m.id,
      otherId: obs.id,
      x: obs.x + nx * obs.radius,
      y: obs.y + ny * obs.radius,
      impactSpeed: Math.max(-vn, obs.minKickSpeed),
    });
  } else if (obs.kind === 'bumper' && obs.minKickSpeed > 0 && vn < obs.minKickSpeed * 0.5) {
    m.vx += nx * (obs.minKickSpeed * 0.5);
    m.vy += ny * (obs.minKickSpeed * 0.5);
    pushCollision(collisions, {
      kind: 'bumper',
      marbleId: m.id,
      otherId: obs.id,
      x: obs.x + nx * obs.radius,
      y: obs.y + ny * obs.radius,
      impactSpeed: obs.minKickSpeed * 0.5,
    });
  }
}

function solveSpinnerBar(
  m: MutableMarble,
  spinner: MutableSpinner,
  omega: number,
  collisions: PhysicsCollisionEvent[]
): void {
  const cosA = Math.cos(spinner.angleRad);
  const sinA = Math.sin(spinner.angleRad);
  const x1 = spinner.cx - cosA * spinner.halfLength;
  const y1 = spinner.cy - sinA * spinner.halfLength;
  const x2 = spinner.cx + cosA * spinner.halfLength;
  const y2 = spinner.cy + sinA * spinner.halfLength;

  const { cx, cy } = closestPointOnSegment(m.x, m.y, x1, y1, x2, y2);
  const dx = m.x - cx;
  const dy = m.y - cy;
  const minDist = m.radius + spinner.thickness * 0.5;
  const distSq = dx * dx + dy * dy;

  if (distSq >= minDist * minDist) {
    return;
  }

  let nx = -sinA;
  let ny = cosA;
  let d = 0;
  if (distSq > 1e-6) {
    d = Math.sqrt(distSq);
    nx = dx / d;
    ny = dy / d;
  }

  const penetration = minDist - d;
  m.x += nx * penetration;
  m.y += ny * penetration;

  // Tangential surface velocity at contact point: v = omega x r
  const rx = cx - spinner.cx;
  const ry = cy - spinner.cy;
  const barVx = -omega * ry;
  const barVy = omega * rx;

  const relVx = m.vx - barVx;
  const relVy = m.vy - barVy;
  const relVn = relVx * nx + relVy * ny;

  if (relVn < 0) {
    const restitution = 0.78;
    const impulse = -(1 + restitution) * relVn;
    m.vx += nx * impulse + barVx * 0.22;
    m.vy += ny * impulse + barVy * 0.22;

    pushCollision(collisions, {
      kind: 'spinner',
      marbleId: m.id,
      otherId: spinner.id,
      x: cx,
      y: cy,
      impactSpeed: -relVn,
    });
  }
}

function solveMarblePair(
  a: MutableMarble,
  b: MutableMarble,
  restitution: number,
  collisions: PhysicsCollisionEvent[]
): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const minDist = a.radius + b.radius;
  const distSq = dx * dx + dy * dy;

  if (distSq >= minDist * minDist) {
    return;
  }

  let nx = 1;
  let ny = 0;
  let d = 0;
  if (distSq > 1e-6) {
    d = Math.sqrt(distSq);
    nx = dx / d;
    ny = dy / d;
  }

  const invMassA = 1 / a.mass;
  const invMassB = 1 / b.mass;
  const invMassSum = invMassA + invMassB;

  const slop = 0.2;
  const penetration = Math.max(0, minDist - d - slop);
  if (penetration > 0) {
    const corr = (penetration * 0.85) / invMassSum;
    a.x -= nx * corr * invMassA;
    a.y -= ny * corr * invMassA;
    b.x += nx * corr * invMassB;
    b.y += ny * corr * invMassB;
  }

  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const velAlongNormal = rvx * nx + rvy * ny;
  if (velAlongNormal > 0) {
    return;
  }

  const j = (-(1 + restitution) * velAlongNormal) / invMassSum;
  a.vx -= nx * j * invMassA;
  a.vy -= ny * j * invMassA;
  b.vx += nx * j * invMassB;
  b.vy += ny * j * invMassB;

  pushCollision(collisions, {
    kind: 'marble',
    marbleId: a.id,
    otherId: b.id,
    x: a.x + nx * a.radius,
    y: a.y + ny * a.radius,
    impactSpeed: -velAlongNormal,
  });
}

function containInBounds(m: MutableMarble, course: CourseLayout, gateOpen: boolean): void {
  const minX = course.leftWallX + m.radius;
  const maxX = course.rightWallX - m.radius;
  const minY = course.topWallY + m.radius;
  const maxY = course.height - m.radius;

  if (m.x < minX) {
    m.x = minX;
    if (m.vx < 0) {
      m.vx = -m.vx * 0.65;
    }
  } else if (m.x > maxX) {
    m.x = maxX;
    if (m.vx > 0) {
      m.vx = -m.vx * 0.65;
    }
  }

  if (m.y < minY) {
    m.y = minY;
    if (m.vy < 0) {
      m.vy = -m.vy * 0.45;
    }
  } else if (m.y > maxY) {
    m.y = maxY;
    if (m.vy > 0) {
      m.vy = -m.vy * 0.3;
    }
  }

  if (!gateOpen && m.y + m.radius > course.startGateY) {
    m.y = course.startGateY - m.radius;
    if (m.vy > 0) {
      m.vy = -m.vy * 0.28;
    }
  }
}

export function createMarbleBody(params: CreateMarbleBodyParams): MarbleBody {
  const radius = clamp(params.radius ?? BASE_MARBLE_RADIUS, 8, MAX_MARBLE_RADIUS + 4);
  const mass = clamp(params.mass ?? 1, 0.25, 10);
  const x = sanitizeFinite(params.x, 480);
  const y = sanitizeFinite(params.y, 140);
  return {
    id: params.id,
    x,
    y,
    vx: sanitizeFinite(params.vx ?? 0, 0),
    vy: sanitizeFinite(params.vy ?? 0, 0),
    radius,
    mass,
    angleRad: sanitizeFinite(params.angleRad ?? 0, 0),
    finished: false,
    finishTimeSec: null,
    stuckAnchorX: x,
    stuckAnchorY: y,
    stuckTimerSec: 0,
    padCooldownSec: 0,
  };
}

export function stepMarblePhysics(input: PhysicsStepInput): PhysicsStepResult {
  const { course, themePhysics, gateOpen } = input;
  const clampedDt = clamp(input.dtSec, 0, MAX_DT_SEC);
  const gravityMultiplier = clamp(input.gravityMultiplier ?? 1, 0.1, 3);
  const spinnerMultiplier = clamp(input.spinnerSpeedMultiplier ?? 1, -4, 4);
  const substeps = Math.round(clamp(input.substeps ?? DEFAULT_SUBSTEPS, 1, 8));

  const bodies: MutableMarble[] = input.bodies.map((b) => {
    const copy: MutableMarble = { ...b };
    sanitizeMarble(copy, course);
    return copy;
  });

  const spinners: MutableSpinner[] = input.spinners.map((s) => ({ ...s }));
  const collisions: PhysicsCollisionEvent[] = [];
  const padHits: SpeedPadHitEvent[] = [];
  const antiStuckNudges: AntiStuckNudgeEvent[] = [];

  if (clampedDt <= 0) {
    return { bodies, spinners, collisions, padHits, antiStuckNudges };
  }

  const subDt = clampedDt / substeps;
  const dragFactor = Math.max(0, 1 - themePhysics.airDrag * subDt);
  const gravityAccel = themePhysics.gravityY * gravityMultiplier;

  for (let step = 0; step < substeps; step += 1) {
    const stepTime = input.elapsedSec + (step + 1) * subDt;

    // 1. Advance kinematic rotating spinners.
    for (const spinner of spinners) {
      spinner.angleRad += spinner.angularSpeedRadPerSec * spinnerMultiplier * subDt;
    }

    // 2. Integrate forces, motion, and wall/obstacle collisions per marble.
    for (let i = 0; i < bodies.length; i += 1) {
      const m = bodies[i]!;
      m.padCooldownSec = Math.max(0, m.padCooldownSec - subDt);

      const windX = gateOpen && !m.finished ? computeThemeWindForce(themePhysics, stepTime, m.y) : 0;
      m.vx = (m.vx + windX * subDt) * dragFactor;
      m.vy = (m.vy + gravityAccel * subDt) * dragFactor;

      // Gently slow finished marbles in the finish basin.
      if (m.finished) {
        m.vx *= 0.96;
        m.vy *= 0.96;
      }

      m.x += m.vx * subDt;
      m.y += m.vy * subDt;
      m.angleRad += (m.vx / Math.max(1, m.radius)) * subDt;

      // 3. Static walls (angled ramps & funnels).
      for (const wall of course.walls) {
        solveWallSegment(m, wall, themePhysics, subDt, collisions);
      }

      // 4. Static circular obstacles (pegs & bumpers).
      for (const obs of course.obstacles) {
        solveStaticCircle(m, obs, themePhysics, collisions);
      }

      // 5. Rotating spinner bars.
      for (const spinner of spinners) {
        const omega = spinner.angularSpeedRadPerSec * spinnerMultiplier;
        solveSpinnerBar(m, spinner, omega, collisions);
      }

      // 6. Speed boost pads.
      if (gateOpen && !m.finished && m.padCooldownSec <= 0) {
        for (const pad of course.speedPads) {
          if (
            m.x >= pad.x &&
            m.x <= pad.x + pad.width &&
            m.y >= pad.y &&
            m.y <= pad.y + pad.height
          ) {
            m.vx += pad.dirX * pad.boostSpeed;
            m.vy += pad.dirY * pad.boostSpeed;
            m.padCooldownSec = PAD_COOLDOWN_SEC;
            padHits.push({
              marbleId: m.id,
              padId: pad.id,
              x: m.x,
              y: m.y,
            });
            break;
          }
        }
      }

      // 7. Outer bounds & start gate barrier.
      containInBounds(m, course, gateOpen);

      // 8. Anti-stuck detector while racing.
      if (gateOpen && !m.finished) {
        const moved = Math.hypot(m.x - m.stuckAnchorX, m.y - m.stuckAnchorY);
        if (moved < ANTI_STUCK_MIN_DIST_PX) {
          m.stuckTimerSec += subDt;
          if (m.stuckTimerSec >= ANTI_STUCK_WINDOW_SEC) {
            const side = i % 2 === 0 ? 1 : -1;
            m.vx += side * 210;
            m.vy = Math.min(m.vy, -140);
            m.stuckAnchorX = m.x;
            m.stuckAnchorY = m.y;
            m.stuckTimerSec = 0;
            antiStuckNudges.push({
              marbleId: m.id,
              x: m.x,
              y: m.y,
            });
          }
        } else {
          m.stuckAnchorX = m.x;
          m.stuckAnchorY = m.y;
          m.stuckTimerSec = 0;
        }
      } else {
        m.stuckAnchorX = m.x;
        m.stuckAnchorY = m.y;
        m.stuckTimerSec = 0;
      }

      clampSpeed(m);
    }

    // 9. Marble-vs-marble elastic collisions.
    for (let i = 0; i < bodies.length; i += 1) {
      const a = bodies[i]!;
      for (let j = i + 1; j < bodies.length; j += 1) {
        const b = bodies[j]!;
        solveMarblePair(a, b, themePhysics.marbleRestitution, collisions);
      }
    }

    // 10. Post-pair containment, sanitization & finish check.
    for (const m of bodies) {
      containInBounds(m, course, gateOpen);
      sanitizeMarble(m, course);

      if (gateOpen && !m.finished && m.y >= course.finishY) {
        m.finished = true;
        m.finishTimeSec = stepTime;
      }
    }
  }

  return { bodies, spinners, collisions, padHits, antiStuckNudges };
}
