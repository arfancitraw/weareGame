import type { ArenaThemeId } from '../../../../packages/sdk-wearetik/src/types.js';

export interface CoursePhysicsConfig {
  readonly id: ArenaThemeId;
  readonly gravityY: number;
  readonly airDrag: number;
  readonly wallFriction: number;
  readonly pegRestitution: number;
  readonly bumperRestitution: number;
  readonly marbleRestitution: number;
  readonly lateralWindAmp: number;
  readonly lateralWindFreqHz: number;
}

export const COURSE_PHYSICS_THEMES: Record<ArenaThemeId, CoursePhysicsConfig> = {
  default: {
    id: 'default',
    gravityY: 680,
    airDrag: 0.08,
    wallFriction: 0.14,
    pegRestitution: 0.62,
    bumperRestitution: 1.15,
    marbleRestitution: 0.78,
    lateralWindAmp: 0,
    lateralWindFreqHz: 0,
  },
  ice: {
    id: 'ice',
    gravityY: 710,
    airDrag: 0.02,
    wallFriction: 0.02,
    pegRestitution: 0.66,
    bumperRestitution: 1.12,
    marbleRestitution: 0.82,
    lateralWindAmp: 0,
    lateralWindFreqHz: 0,
  },
  lava: {
    id: 'lava',
    gravityY: 700,
    airDrag: 0.07,
    wallFriction: 0.14,
    pegRestitution: 0.82,
    bumperRestitution: 1.48,
    marbleRestitution: 0.85,
    lateralWindAmp: 0,
    lateralWindFreqHz: 0,
  },
  gravity: {
    id: 'gravity',
    gravityY: 395,
    airDrag: 0.04,
    wallFriction: 0.08,
    pegRestitution: 0.76,
    bumperRestitution: 1.28,
    marbleRestitution: 0.86,
    lateralWindAmp: 0,
    lateralWindFreqHz: 0,
  },
  storm: {
    id: 'storm',
    gravityY: 680,
    airDrag: 0.06,
    wallFriction: 0.12,
    pegRestitution: 0.68,
    bumperRestitution: 1.2,
    marbleRestitution: 0.8,
    lateralWindAmp: 240,
    lateralWindFreqHz: 0.45,
  },
};

export function getCoursePhysicsConfig(themeId?: string): CoursePhysicsConfig {
  if (themeId && themeId in COURSE_PHYSICS_THEMES) {
    return COURSE_PHYSICS_THEMES[themeId as ArenaThemeId];
  }
  return COURSE_PHYSICS_THEMES.default;
}

export function computeThemeWindForce(
  config: CoursePhysicsConfig,
  elapsedSec: number,
  y: number
): number {
  if (!Number.isFinite(config.lateralWindAmp) || config.lateralWindAmp === 0) {
    return 0;
  }
  const safeTime = Number.isFinite(elapsedSec) ? elapsedSec : 0;
  const safeY = Number.isFinite(y) ? y : 0;
  return (
    config.lateralWindAmp *
    Math.sin(2 * Math.PI * config.lateralWindFreqHz * safeTime + safeY * 0.0025)
  );
}
