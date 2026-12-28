import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BASE_MARBLE_RADIUS,
  type CourseLayout,
  generateCourseLayout,
  LEFT_WALL_X,
  MAX_MARBLE_RADIUS,
  MIN_PASSAGE_CLEARANCE,
  RIGHT_WALL_X,
} from '../games/marble-race/src/engine/course-layouts';
import {
  ANTI_STUCK_WINDOW_SEC,
  createMarbleBody,
  MAX_MARBLE_SPEED,
  stepMarblePhysics,
} from '../games/marble-race/src/engine/physics';
import {
  computeThemeWindForce,
  COURSE_PHYSICS_THEMES,
  getCoursePhysicsConfig,
} from '../games/marble-race/src/engine/themes';
import { ARENA_THEME_IDS } from '../packages/sdk-wearetik/src/types';

function createMinimalCourse(overrides: Partial<CourseLayout> = {}): CourseLayout {
  return {
    seed: 1,
    themeId: 'default',
    width: 960,
    height: 4600,
    leftWallX: LEFT_WALL_X,
    rightWallX: RIGHT_WALL_X,
    topWallY: 40,
    startGateY: 270,
    finishY: 4400,
    startSlots: [{ index: 0, x: 480, y: 150 }],
    walls: [],
    obstacles: [],
    spinners: [],
    speedPads: [],
    minClearancePx: 400,
    ...overrides,
  };
}

describe('MRB-02: Seeded Procedural Course Generator', () => {
  it('generates identical layouts for the same seed and distinct layouts for different seeds', () => {
    const a1 = generateCourseLayout(42, 'default');
    const a2 = generateCourseLayout(42, 'default');
    const b = generateCourseLayout(99, 'default');

    expect(a1).toEqual(a2);
    expect(a1.obstacles).not.toEqual(b.obstacles);
    expect(a1.spinners).not.toEqual(b.spinners);
  });

  it('guarantees navigable clearance and 24 non-overlapping start slots across 20 seeds', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const layout = generateCourseLayout(seed, 'default');

      expect(layout.minClearancePx, `seed ${seed} clearance`).toBeGreaterThanOrEqual(
        MIN_PASSAGE_CLEARANCE
      );
      expect(layout.startSlots.length).toBe(24);

      for (let i = 0; i < layout.startSlots.length; i += 1) {
        const s = layout.startSlots[i]!;
        expect(s.x).toBeGreaterThanOrEqual(layout.leftWallX + MAX_MARBLE_RADIUS);
        expect(s.x).toBeLessThanOrEqual(layout.rightWallX - MAX_MARBLE_RADIUS);
        expect(s.y).toBeLessThan(layout.startGateY - BASE_MARBLE_RADIUS);

        for (let j = i + 1; j < layout.startSlots.length; j += 1) {
          const other = layout.startSlots[j]!;
          const gap = Math.hypot(s.x - other.x, s.y - other.y);
          expect(gap, `seed ${seed} slots ${i}-${j}`).toBeGreaterThanOrEqual(
            MAX_MARBLE_RADIUS * 2
          );
        }
      }

      for (const obs of layout.obstacles) {
        expect(obs.x).toBeGreaterThanOrEqual(layout.leftWallX);
        expect(obs.x).toBeLessThanOrEqual(layout.rightWallX);
        expect(obs.y).toBeGreaterThan(layout.startGateY);
        expect(obs.y).toBeLessThan(layout.finishY);
      }

      expect(layout.spinners.length).toBeGreaterThanOrEqual(2);
      expect(layout.speedPads.length).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('MRB-02: Theme Physics Modifiers', () => {
  it('defines all 5 ARENA_THEME_IDS with expected behavioral differences and safe fallback', () => {
    expect(Object.keys(COURSE_PHYSICS_THEMES).sort()).toEqual([...ARENA_THEME_IDS].sort());
    expect(getCoursePhysicsConfig('unknown')).toBe(COURSE_PHYSICS_THEMES.default);

    expect(COURSE_PHYSICS_THEMES.ice.wallFriction).toBeLessThan(
      COURSE_PHYSICS_THEMES.default.wallFriction
    );
    expect(COURSE_PHYSICS_THEMES.gravity.gravityY).toBeLessThan(
      COURSE_PHYSICS_THEMES.default.gravityY
    );
    expect(COURSE_PHYSICS_THEMES.lava.bumperRestitution).toBeGreaterThan(
      COURSE_PHYSICS_THEMES.default.bumperRestitution
    );

    expect(computeThemeWindForce(COURSE_PHYSICS_THEMES.default, 1.2, 500)).toBe(0);
    const windA = computeThemeWindForce(COURSE_PHYSICS_THEMES.storm, 0.25, 500);
    const windB = computeThemeWindForce(COURSE_PHYSICS_THEMES.storm, 1.35, 500);
    expect(Math.abs(windA)).toBeGreaterThan(0);
    expect(windA).not.toBe(windB);
  });

  it('causes slower vertical descent under gravity theme than default', () => {
    const course = createMinimalCourse();
    const start = [createMarbleBody({ id: 'm1', x: 480, y: 400 })];

    let defaultBody = start;
    let gravityBody = start;
    for (let i = 0; i < 30; i += 1) {
      defaultBody = stepMarblePhysics({
        bodies: defaultBody,
        spinners: [],
        course,
        themePhysics: COURSE_PHYSICS_THEMES.default,
        dtSec: 1 / 60,
        elapsedSec: i / 60,
        gateOpen: true,
      }).bodies;
      gravityBody = stepMarblePhysics({
        bodies: gravityBody,
        spinners: [],
        course,
        themePhysics: COURSE_PHYSICS_THEMES.gravity,
        dtSec: 1 / 60,
        elapsedSec: i / 60,
        gateOpen: true,
      }).bodies;
    }

    expect(gravityBody[0]!.y).toBeLessThan(defaultBody[0]!.y);
  });
});

describe('MRB-02: Collision Solvers & Guards', () => {
  it('weights marble-marble impulse by inverse mass (heavy giant marble dominates)', () => {
    const course = createMinimalCourse();
    const heavy = createMarbleBody({
      id: 'heavy',
      x: 460,
      y: 500,
      vx: 200,
      vy: 0,
      radius: 22,
      mass: 2.2,
    });
    const light = createMarbleBody({
      id: 'light',
      x: 495,
      y: 500,
      vx: -200,
      vy: 0,
      radius: 16,
      mass: 1.0,
    });

    const result = stepMarblePhysics({
      bodies: [heavy, light],
      spinners: [],
      course,
      themePhysics: { ...COURSE_PHYSICS_THEMES.default, gravityY: 0 },
      dtSec: 1 / 60,
      elapsedSec: 0,
      gateOpen: true,
    });

    const heavyDeltaVx = Math.abs(result.bodies[0]!.vx - 200);
    const lightDeltaVx = Math.abs(result.bodies[1]!.vx - -200);
    expect(lightDeltaVx).toBeGreaterThan(heavyDeltaVx);
    expect(result.collisions.some((c) => c.kind === 'marble')).toBe(true);
  });

  it('prevents tunneling through an angled ramp at high downward speed', () => {
    const course = createMinimalCourse({
      walls: [
        { id: 'ramp-test', x1: 200, y1: 600, x2: 760, y2: 760, thickness: 16, restitution: 0.45 },
      ],
    });
    const fast = createMarbleBody({ id: 'fast', x: 480, y: 650, vx: 0, vy: 950 });

    let bodies = [fast];
    for (let i = 0; i < 6; i += 1) {
      bodies = stepMarblePhysics({
        bodies,
        spinners: [],
        course,
        themePhysics: COURSE_PHYSICS_THEMES.default,
        dtSec: 1 / 60,
        elapsedSec: i / 60,
        gateOpen: true,
      }).bodies;
    }

    // Ramp center line at x=480 is y=680. Marble must remain above or diverted along it, not directly below straight through.
    const m = bodies[0]!;
    const rampYAtX = 600 + ((m.x - 200) / (760 - 200)) * 160;
    expect(m.y).toBeLessThan(rampYAtX + m.radius);
  });

  it('emits bumper collision events and applies stronger rebound on lava theme', () => {
    const course = createMinimalCourse({
      obstacles: [
        {
          id: 'b1',
          kind: 'bumper',
          x: 480,
          y: 600,
          radius: 26,
          restitutionMultiplier: 1,
          minKickSpeed: 280,
        },
      ],
    });

    const ball = [createMarbleBody({ id: 'm1', x: 480, y: 550, vx: 0, vy: 360 })];
    const defaultRes = stepMarblePhysics({
      bodies: ball,
      spinners: [],
      course,
      themePhysics: COURSE_PHYSICS_THEMES.default,
      dtSec: 1 / 30,
      elapsedSec: 0,
      gateOpen: true,
    });
    const lavaRes = stepMarblePhysics({
      bodies: ball,
      spinners: [],
      course,
      themePhysics: COURSE_PHYSICS_THEMES.lava,
      dtSec: 1 / 30,
      elapsedSec: 0,
      gateOpen: true,
    });

    expect(defaultRes.collisions.some((c) => c.kind === 'bumper' && c.impactSpeed > 0)).toBe(true);
    expect(Math.abs(lavaRes.bodies[0]!.vy)).toBeGreaterThan(Math.abs(defaultRes.bodies[0]!.vy));
  });

  it('rotating spinner bar bats a slow marble laterally', () => {
    const course = createMinimalCourse({
      spinners: [
        {
          id: 'sp1',
          cx: 480,
          cy: 600,
          halfLength: 120,
          thickness: 14,
          angleRad: -0.15,
          angularSpeedRadPerSec: 4.5,
        },
      ],
    });
    const slow = [createMarbleBody({ id: 'm1', x: 560, y: 600, vx: 0, vy: 0 })];

    let bodies = slow;
    let spinners = [...course.spinners];
    let hitSpinner = false;

    for (let i = 0; i < 10; i += 1) {
      const res = stepMarblePhysics({
        bodies,
        spinners,
        course,
        themePhysics: { ...COURSE_PHYSICS_THEMES.default, gravityY: 0 },
        dtSec: 1 / 60,
        elapsedSec: i / 60,
        gateOpen: true,
      });
      bodies = res.bodies;
      spinners = res.spinners;
      if (res.collisions.some((c) => c.kind === 'spinner')) {
        hitSpinner = true;
      }
    }

    expect(hitSpinner).toBe(true);
    expect(Math.hypot(bodies[0]!.vx, bodies[0]!.vy)).toBeGreaterThan(40);
  });

  it('applies speed pad boost once and respects cooldown', () => {
    const course = createMinimalCourse({
      speedPads: [
        {
          id: 'p1',
          x: 420,
          y: 480,
          width: 120,
          height: 40,
          dirX: 0,
          dirY: 1,
          boostSpeed: 300,
        },
      ],
    });

    const first = stepMarblePhysics({
      bodies: [createMarbleBody({ id: 'm1', x: 480, y: 495, vx: 0, vy: 50 })],
      spinners: [],
      course,
      themePhysics: { ...COURSE_PHYSICS_THEMES.default, gravityY: 0 },
      dtSec: 1 / 60,
      elapsedSec: 0,
      gateOpen: true,
    });
    expect(first.padHits.length).toBe(1);
    expect(first.bodies[0]!.vy).toBeGreaterThan(300);

    const second = stepMarblePhysics({
      bodies: first.bodies,
      spinners: [],
      course,
      themePhysics: { ...COURSE_PHYSICS_THEMES.default, gravityY: 0 },
      dtSec: 1 / 60,
      elapsedSec: 1 / 60,
      gateOpen: true,
    });
    expect(second.padHits.length).toBe(0);
  });
});

describe('MRB-02: Start Gate, Anti-Stuck Recovery & 24-Marble Soak', () => {
  it('traps marbles behind start gate while closed and triggers anti-stuck nudge on a flat ledge', () => {
    const course = createMinimalCourse({
      walls: [{ id: 'ledge', x1: 300, y1: 520, x2: 660, y2: 520, thickness: 16, restitution: 0 }],
    });

    let gateBodies = [createMarbleBody({ id: 'g1', x: 480, y: 200, vy: 300 })];
    for (let i = 0; i < 60; i += 1) {
      gateBodies = stepMarblePhysics({
        bodies: gateBodies,
        spinners: [],
        course,
        themePhysics: COURSE_PHYSICS_THEMES.default,
        dtSec: 1 / 60,
        elapsedSec: i / 60,
        gateOpen: false,
      }).bodies;
    }
    expect(gateBodies[0]!.y + gateBodies[0]!.radius).toBeLessThanOrEqual(course.startGateY + 0.01);

    // Stuck test: marble resting on flat horizontal ledge.
    let ledgeBodies = [createMarbleBody({ id: 's1', x: 480, y: 496, vx: 0, vy: 0 })];
    let nudged = false;
    let speedAtNudge = 0;
    const totalFrames = Math.ceil((ANTI_STUCK_WINDOW_SEC + 0.2) * 60);
    for (let i = 0; i < totalFrames; i += 1) {
      const res = stepMarblePhysics({
        bodies: ledgeBodies,
        spinners: [],
        course,
        themePhysics: { ...COURSE_PHYSICS_THEMES.default, gravityY: 450, wallFriction: 0.9 },
        dtSec: 1 / 60,
        elapsedSec: i / 60,
        gateOpen: true,
      });
      ledgeBodies = res.bodies;
      if (res.antiStuckNudges.length > 0 && !nudged) {
        nudged = true;
        speedAtNudge = Math.hypot(ledgeBodies[0]!.vx, ledgeBodies[0]!.vy);
      }
    }

    expect(nudged).toBe(true);
    expect(speedAtNudge).toBeGreaterThan(20);
    expect(Math.abs(ledgeBodies[0]!.x - 480)).toBeGreaterThan(10);
  });

  it('simulates 24 marbles for 30s with zero NaN, strict containment, speed clamps, and downward progress', () => {
    const course = generateCourseLayout(7, 'storm');
    let bodies = course.startSlots.map((slot, idx) =>
      createMarbleBody({
        id: `m-${idx}`,
        x: slot.x,
        y: slot.y,
        radius: idx === 0 ? MAX_MARBLE_RADIUS : BASE_MARBLE_RADIUS,
        mass: idx === 0 ? 2.2 : 1.0,
      })
    );
    let spinners = [...course.spinners];

    const dt = 1 / 60;
    let allFinite = true;
    let allContained = true;
    let allWithinSpeed = true;

    for (let frame = 0; frame < 1800; frame += 1) {
      const res = stepMarblePhysics({
        bodies,
        spinners,
        course,
        themePhysics: COURSE_PHYSICS_THEMES.storm,
        dtSec: dt,
        elapsedSec: frame * dt,
        gateOpen: true,
      });
      bodies = res.bodies;
      spinners = res.spinners;

      for (const m of bodies) {
        if (
          !Number.isFinite(m.x) ||
          !Number.isFinite(m.y) ||
          !Number.isFinite(m.vx) ||
          !Number.isFinite(m.vy)
        ) {
          allFinite = false;
        }
        if (
          m.x < course.leftWallX + m.radius - 0.01 ||
          m.x > course.rightWallX - m.radius + 0.01 ||
          m.y < course.topWallY + m.radius - 0.01 ||
          m.y > course.height - m.radius + 0.01
        ) {
          allContained = false;
        }
        if (Math.hypot(m.vx, m.vy) > MAX_MARBLE_SPEED + 0.01) {
          allWithinSpeed = false;
        }
      }
    }

    expect(allFinite).toBe(true);
    expect(allContained).toBe(true);
    expect(allWithinSpeed).toBe(true);

    const avgY = bodies.reduce((sum, m) => sum + m.y, 0) / bodies.length;
    expect(avgY).toBeGreaterThan(2000);
    expect(bodies.some((m) => m.y >= course.finishY || m.finished)).toBe(true);
  });
});

describe('MRB-02: ESM Import & Zero-Timer Hygiene', () => {
  const ownedFiles = [
    'games/marble-race/src/engine/themes.ts',
    'games/marble-race/src/engine/course-layouts.ts',
    'games/marble-race/src/engine/physics.ts',
  ];

  it('uses explicit .js extensions on relative imports and contains zero timers', () => {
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
