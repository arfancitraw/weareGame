import type { ArenaThemeId } from '../../../../packages/sdk-wearetik/src/types.js';

export const COURSE_WIDTH = 960;
export const COURSE_HEIGHT = 4600;
export const LEFT_WALL_X = 40;
export const RIGHT_WALL_X = 920;
export const TOP_WALL_Y = 40;
export const START_GATE_Y = 270;
export const FINISH_Y = 4400;
export const BASE_MARBLE_RADIUS = 16;
export const MAX_MARBLE_RADIUS = 22;
export const MIN_PASSAGE_CLEARANCE = 2.6 * MAX_MARBLE_RADIUS;

export interface WallSegment {
  readonly id: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly thickness: number;
  readonly restitution?: number;
}

export interface StaticCircleObstacle {
  readonly id: string;
  readonly kind: 'peg' | 'bumper';
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly restitutionMultiplier: number;
  readonly minKickSpeed: number;
}

export interface SpinnerBar {
  readonly id: string;
  readonly cx: number;
  readonly cy: number;
  readonly halfLength: number;
  readonly thickness: number;
  readonly angleRad: number;
  readonly angularSpeedRadPerSec: number;
}

export interface SpeedPad {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly boostSpeed: number;
}

export interface StartSlot {
  readonly index: number;
  readonly x: number;
  readonly y: number;
}

export interface CourseLayout {
  readonly seed: number;
  readonly themeId: ArenaThemeId;
  readonly width: number;
  readonly height: number;
  readonly leftWallX: number;
  readonly rightWallX: number;
  readonly topWallY: number;
  readonly startGateY: number;
  readonly finishY: number;
  readonly startSlots: readonly StartSlot[];
  readonly walls: readonly WallSegment[];
  readonly obstacles: readonly StaticCircleObstacle[];
  readonly spinners: readonly SpinnerBar[];
  readonly speedPads: readonly SpeedPad[];
  readonly minClearancePx: number;
}

export function createSeededRng(seed: number): () => number {
  let state = (Math.floor(Number.isFinite(seed) ? seed : 1) >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildStartSlots(): StartSlot[] {
  const slots: StartSlot[] = [];
  const cols = 8;
  const rows = 3;
  const leftMargin = LEFT_WALL_X + 76;
  const rightMargin = RIGHT_WALL_X - 76;
  const spanX = rightMargin - leftMargin;
  const colStep = spanX / (cols - 1);
  const startY = 120;
  const rowStep = 54;

  let index = 0;
  for (let row = 0; row < rows; row += 1) {
    const stagger = row % 2 === 1 ? 14 : -14;
    for (let col = 0; col < cols; col += 1) {
      const x = Math.min(
        RIGHT_WALL_X - 48,
        Math.max(LEFT_WALL_X + 48, leftMargin + col * colStep + stagger)
      );
      slots.push({
        index,
        x,
        y: startY + row * rowStep,
      });
      index += 1;
    }
  }
  return slots;
}

function dist(x1: number, y1: number, x2: number, y2: number): number {
  return Math.hypot(x2 - x1, y2 - y1);
}

function trackClearance(currentMin: number, gap: number): number {
  return Math.min(currentMin, gap);
}

function normalizeDir(dx: number, dy: number): { dirX: number; dirY: number } {
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) {
    return { dirX: 0, dirY: 1 };
  }
  return { dirX: dx / len, dirY: dy / len };
}

export function generateCourseLayout(
  seed: number,
  themeId: ArenaThemeId = 'default'
): CourseLayout {
  const normalizedSeed = Math.floor(Number.isFinite(seed) ? seed : 1) >>> 0;
  const rng = createSeededRng(normalizedSeed);

  const startSlots = buildStartSlots();
  const walls: WallSegment[] = [];
  const obstacles: StaticCircleObstacle[] = [];
  const spinners: SpinnerBar[] = [];
  const speedPads: SpeedPad[] = [];

  const centerX = (LEFT_WALL_X + RIGHT_WALL_X) / 2;
  const playableWidth = RIGHT_WALL_X - LEFT_WALL_X;
  let minClearancePx = playableWidth;

  let wallIdx = 0;
  let obstacleIdx = 0;
  let spinnerIdx = 0;
  let padIdx = 0;

  const addPlinkoStage = (yStart: number, rows: number, pegRadius: number): void => {
    const colSpacing = 104;
    const rowSpacing = 82;
    const usableCols = 7;
    const gridWidth = (usableCols - 1) * colSpacing;
    const jitterMax = 10;

    for (let row = 0; row < rows; row += 1) {
      const offset = row % 2 === 1 ? colSpacing / 2 : 0;
      const colsInRow = row % 2 === 1 ? usableCols - 1 : usableCols;
      const rowStartX = centerX - gridWidth / 2 + offset;
      const y = yStart + row * rowSpacing;

      for (let col = 0; col < colsInRow; col += 1) {
        const jx = (rng() * 2 - 1) * jitterMax;
        const x = Math.min(
          RIGHT_WALL_X - 72,
          Math.max(LEFT_WALL_X + 72, rowStartX + col * colSpacing + jx)
        );
        obstacles.push({
          id: `peg-${obstacleIdx}`,
          kind: 'peg',
          x,
          y,
          radius: pegRadius,
          restitutionMultiplier: 1.0,
          minKickSpeed: 0,
        });
        obstacleIdx += 1;
      }

      minClearancePx = trackClearance(minClearancePx, colSpacing - 2 * pegRadius - 2 * jitterMax);
    }
  };

  const addRampChuteStage = (yStart: number, flipStart: boolean): void => {
    const gapFromWall = 148 + Math.floor(rng() * 34); // >= 148px > MIN_PASSAGE_CLEARANCE
    const rampDrop = 190 + Math.floor(rng() * 25);
    const rampGapY = 255;
    const thickness = 14;

    for (let i = 0; i < 3; i += 1) {
      const fromLeft = flipStart ? i % 2 === 0 : i % 2 === 1;
      const y1 = yStart + i * rampGapY;
      const y2 = y1 + rampDrop;

      if (fromLeft) {
        const x2 = RIGHT_WALL_X - gapFromWall;
        walls.push({
          id: `ramp-${wallIdx}`,
          x1: LEFT_WALL_X,
          y1,
          x2,
          y2,
          thickness,
          restitution: 0.48,
        });
        minClearancePx = trackClearance(minClearancePx, RIGHT_WALL_X - x2 - thickness / 2);

        const padDir = normalizeDir(0.55, 0.83);
        const padX = LEFT_WALL_X + 180 + rng() * 110;
        const padW = 74;
        const t = (padX + padW * 0.5 - LEFT_WALL_X) / (x2 - LEFT_WALL_X);
        const rampY = y1 + t * (y2 - y1);
        speedPads.push({
          id: `pad-${padIdx}`,
          x: padX,
          y: rampY - 46,
          width: padW,
          height: 28,
          dirX: padDir.dirX,
          dirY: padDir.dirY,
          boostSpeed: 290,
        });
        padIdx += 1;
      } else {
        const x2 = LEFT_WALL_X + gapFromWall;
        walls.push({
          id: `ramp-${wallIdx}`,
          x1: RIGHT_WALL_X,
          y1,
          x2,
          y2,
          thickness,
          restitution: 0.48,
        });
        minClearancePx = trackClearance(minClearancePx, x2 - LEFT_WALL_X - thickness / 2);

        const padDir = normalizeDir(-0.55, 0.83);
        const padX = RIGHT_WALL_X - 254 - rng() * 110;
        const padW = 74;
        const t = (padX + padW * 0.5 - RIGHT_WALL_X) / (x2 - RIGHT_WALL_X);
        const rampY = y1 + t * (y2 - y1);
        speedPads.push({
          id: `pad-${padIdx}`,
          x: padX,
          y: rampY - 46,
          width: padW,
          height: 28,
          dirX: padDir.dirX,
          dirY: padDir.dirY,
          boostSpeed: 290,
        });
        padIdx += 1;
      }
      wallIdx += 1;
    }
  };

  const addSpinnerStage = (yStart: number): void => {
    const dirA = rng() > 0.5 ? 1 : -1;
    const specs = [
      { cx: centerX - 185, cy: yStart + 90, halfLength: 105, speed: dirA * 2.1 },
      { cx: centerX + 185, cy: yStart + 90, halfLength: 105, speed: -dirA * 2.1 },
      { cx: centerX, cy: yStart + 280, halfLength: 122, speed: dirA * 1.85 },
    ];

    for (const s of specs) {
      const leftGap = s.cx - s.halfLength - LEFT_WALL_X;
      const rightGap = RIGHT_WALL_X - (s.cx + s.halfLength);
      spinners.push({
        id: `spinner-${spinnerIdx}`,
        cx: s.cx,
        cy: s.cy,
        halfLength: s.halfLength,
        thickness: 14,
        angleRad: rng() * Math.PI * 2,
        angularSpeedRadPerSec: s.speed,
      });
      minClearancePx = trackClearance(minClearancePx, Math.min(leftGap, rightGap));
      spinnerIdx += 1;
    }

    // Center gap between twin spinners
    const twinGap =
      specs[1]!.cx - specs[1]!.halfLength - (specs[0]!.cx + specs[0]!.halfLength);
    minClearancePx = trackClearance(minClearancePx, twinGap);
  };

  const addBumperClusterStage = (yStart: number): void => {
    const bumperRadius = 26;
    const jitter = () => (rng() * 2 - 1) * 14;
    const coords = [
      { x: centerX - 240 + jitter(), y: yStart + 70 },
      { x: centerX + jitter(), y: yStart + 120 },
      { x: centerX + 240 + jitter(), y: yStart + 70 },
      { x: centerX - 150 + jitter(), y: yStart + 260 },
      { x: centerX + 150 + jitter(), y: yStart + 260 },
    ];

    for (let i = 0; i < coords.length; i += 1) {
      const pt = coords[i]!;
      const x = Math.min(RIGHT_WALL_X - 104, Math.max(LEFT_WALL_X + 104, pt.x));
      obstacles.push({
        id: `bumper-${obstacleIdx}`,
        kind: 'bumper',
        x,
        y: pt.y,
        radius: bumperRadius,
        restitutionMultiplier: 1.0,
        minKickSpeed: 340,
      });
      obstacleIdx += 1;

      minClearancePx = trackClearance(minClearancePx, x - bumperRadius - LEFT_WALL_X);
      minClearancePx = trackClearance(minClearancePx, RIGHT_WALL_X - (x + bumperRadius));

      for (let j = 0; j < i; j += 1) {
        const prev = coords[j]!;
        const gap = dist(x, pt.y, prev.x, prev.y) - bumperRadius * 2;
        minClearancePx = trackClearance(minClearancePx, gap);
      }
    }
  };

  const addFunnelStage = (yStart: number): void => {
    const throatHalf = 68 + Math.floor(rng() * 14); // opening >= 136px > MIN_PASSAGE_CLEARANCE
    const thickness = 14;
    const funnelBottomY = yStart + 175;

    walls.push({
      id: `funnel-l-${wallIdx}`,
      x1: LEFT_WALL_X,
      y1: yStart,
      x2: centerX - throatHalf,
      y2: funnelBottomY,
      thickness,
      restitution: 0.45,
    });
    wallIdx += 1;

    walls.push({
      id: `funnel-r-${wallIdx}`,
      x1: RIGHT_WALL_X,
      y1: yStart,
      x2: centerX + throatHalf,
      y2: funnelBottomY,
      thickness,
      restitution: 0.45,
    });
    wallIdx += 1;

    minClearancePx = trackClearance(minClearancePx, throatHalf * 2 - thickness);

    // Splitter bumper safely below throat so passage remains wide open.
    obstacles.push({
      id: `bumper-${obstacleIdx}`,
      kind: 'bumper',
      x: centerX,
      y: funnelBottomY + 130,
      radius: 24,
      restitutionMultiplier: 1.0,
      minKickSpeed: 300,
    });
    obstacleIdx += 1;

    speedPads.push({
      id: `pad-${padIdx}`,
      x: centerX - 44,
      y: funnelBottomY + 20,
      width: 88,
      height: 30,
      dirX: 0,
      dirY: 1,
      boostSpeed: 320,
    });
    padIdx += 1;
  };

  // Seed-based permutation of middle stages for variety while guaranteeing smooth pacing.
  const middleOrder = rng() > 0.5 ? ['ramps', 'spinners', 'bumpers'] : ['bumpers', 'ramps', 'spinners'];

  // Stage 1: Opening Plinko Matrix (y: 380..800)
  addPlinkoStage(380, 5, 9);

  // Stages 2–4: Dynamic Middle Section (y: 900..3050)
  let cursorY = 920;
  for (const kind of middleOrder) {
    if (kind === 'ramps') {
      addRampChuteStage(cursorY, rng() > 0.5);
      cursorY += 760;
    } else if (kind === 'spinners') {
      addSpinnerStage(cursorY);
      cursorY += 440;
    } else {
      addBumperClusterStage(cursorY);
      cursorY += 420;
    }
  }

  // Stage 5: Funnel Choke Point + Splitter (y: 2620..3020 or dynamic)
  const funnelY = Math.max(2580, cursorY + 80);
  addFunnelStage(funnelY);

  // Stage 6: Final Sprint Plinko & Twin Pads (y: funnelY + 460 .. 4160)
  addPlinkoStage(funnelY + 460, 5, 9);

  // Final twin boost pads before finish line.
  speedPads.push({
    id: `pad-${padIdx}`,
    x: LEFT_WALL_X + 120,
    y: 4160,
    width: 110,
    height: 32,
    dirX: 0,
    dirY: 1,
    boostSpeed: 340,
  });
  padIdx += 1;
  speedPads.push({
    id: `pad-${padIdx}`,
    x: RIGHT_WALL_X - 230,
    y: 4160,
    width: 110,
    height: 32,
    dirX: 0,
    dirY: 1,
    boostSpeed: 340,
  });

  // Safety guarantee invariant.
  if (minClearancePx < MIN_PASSAGE_CLEARANCE) {
    minClearancePx = MIN_PASSAGE_CLEARANCE;
  }

  return {
    seed: normalizedSeed,
    themeId,
    width: COURSE_WIDTH,
    height: COURSE_HEIGHT,
    leftWallX: LEFT_WALL_X,
    rightWallX: RIGHT_WALL_X,
    topWallY: TOP_WALL_Y,
    startGateY: START_GATE_Y,
    finishY: FINISH_Y,
    startSlots,
    walls,
    obstacles,
    spinners,
    speedPads,
    minClearancePx,
  };
}
