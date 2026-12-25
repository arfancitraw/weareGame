import type { ArenaThemeId } from '../../../../packages/sdk-wearetik/src/types.js';

export interface ArenaPhysicsProfile {
  readonly id: ArenaThemeId;
  readonly friction: number;
  readonly bowlSlopeGravity: number;
  readonly restitution: number;
  readonly spinDrainMultiplier: number;
  readonly ambientTurbulence: number;
  readonly rimRadiusMultiplier: number;
}

export const ARENA_PHYSICS_PROFILES: Record<ArenaThemeId, ArenaPhysicsProfile> = {
  default: {
    id: 'default',
    friction: 0.28,
    bowlSlopeGravity: 1.15,
    restitution: 0.82,
    spinDrainMultiplier: 1.0,
    ambientTurbulence: 0,
    rimRadiusMultiplier: 1.0,
  },
  ice: {
    id: 'ice',
    friction: 0.1,
    bowlSlopeGravity: 0.95,
    restitution: 0.92,
    spinDrainMultiplier: 0.9,
    ambientTurbulence: 0,
    rimRadiusMultiplier: 1.0,
  },
  lava: {
    id: 'lava',
    friction: 0.32,
    bowlSlopeGravity: 1.25,
    restitution: 0.88,
    spinDrainMultiplier: 1.45,
    ambientTurbulence: 25,
    rimRadiusMultiplier: 0.96,
  },
  gravity: {
    id: 'gravity',
    friction: 0.24,
    bowlSlopeGravity: 2.1,
    restitution: 0.8,
    spinDrainMultiplier: 1.1,
    ambientTurbulence: 0,
    rimRadiusMultiplier: 0.98,
  },
  storm: {
    id: 'storm',
    friction: 0.22,
    bowlSlopeGravity: 1.2,
    restitution: 0.96,
    spinDrainMultiplier: 1.2,
    ambientTurbulence: 95,
    rimRadiusMultiplier: 1.0,
  },
};

export interface ActiveThemeState {
  readonly themeId: ArenaThemeId;
  readonly expiresAtMs: number | null;
  readonly remainingMs: number;
  readonly sourceGiftName?: string;
}

export interface ArenaThemeControllerOptions {
  readonly defaultThemeId?: ArenaThemeId;
  readonly maxDurationMs?: number;
  readonly baseGiftDurationMs?: number;
}

export interface ArenaThemeController {
  applyTheme(
    themeId: ArenaThemeId,
    durationMs: number,
    nowMs: number,
    sourceGiftName?: string
  ): ActiveThemeState;
  applyGift(
    giftName: string,
    coinValue: number,
    nowMs: number,
    explicitTheme?: ArenaThemeId
  ): ActiveThemeState | null;
  tick(nowMs: number): ActiveThemeState;
  getState(nowMs: number): ActiveThemeState;
  getPhysicsProfile(nowMs: number): ArenaPhysicsProfile;
  reset(): ActiveThemeState;
}

const DEFAULT_MAX_DURATION_MS = 30_000;
const DEFAULT_BASE_GIFT_DURATION_MS = 10_000;

export function resolveGiftTheme(
  giftName: string,
  coinValue: number
): { readonly themeId: ArenaThemeId; readonly durationMs: number } | null {
  const normalized = giftName.trim().toLowerCase();
  const safeCoins = Number.isFinite(coinValue) ? Math.max(0, coinValue) : 0;
  const scaledDuration = Math.min(
    DEFAULT_MAX_DURATION_MS,
    DEFAULT_BASE_GIFT_DURATION_MS + Math.floor(Math.sqrt(safeCoins) * 1000)
  );

  if (/(ice|frost|snow|glacier|es|salju)/.test(normalized)) {
    return { themeId: 'ice', durationMs: scaledDuration };
  }
  if (/(lava|fire|magma|flame|api|inferno)/.test(normalized)) {
    return { themeId: 'lava', durationMs: scaledDuration };
  }
  if (/(gravity|void|galaxy|universe|black\s*hole|orbit)/.test(normalized)) {
    return { themeId: 'gravity', durationMs: scaledDuration };
  }
  if (/(storm|volt|thunder|lightning|petir|wind|badai)/.test(normalized)) {
    return { themeId: 'storm', durationMs: scaledDuration };
  }
  if (/(default|classic|reset)/.test(normalized)) {
    return { themeId: 'default', durationMs: 0 };
  }

  if (safeCoins >= 100) {
    return { themeId: 'gravity', durationMs: scaledDuration };
  }
  if (safeCoins >= 50) {
    return { themeId: 'storm', durationMs: scaledDuration };
  }
  if (safeCoins >= 20) {
    return { themeId: 'lava', durationMs: scaledDuration };
  }
  if (safeCoins >= 10) {
    return { themeId: 'ice', durationMs: scaledDuration };
  }

  return null;
}

export function createArenaThemeController(
  options: ArenaThemeControllerOptions = {}
): ArenaThemeController {
  const defaultThemeId: ArenaThemeId = options.defaultThemeId ?? 'default';
  const maxDurationMs = Math.max(1000, Math.floor(options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS));
  const baseGiftDurationMs = Math.max(
    1000,
    Math.floor(options.baseGiftDurationMs ?? DEFAULT_BASE_GIFT_DURATION_MS)
  );

  let currentTheme: ArenaThemeId = defaultThemeId;
  let expiresAtMs: number | null = null;
  let sourceGiftName: string | undefined;

  function buildState(nowMs: number): ActiveThemeState {
    const remainingMs =
      expiresAtMs === null ? 0 : Math.max(0, Math.floor(expiresAtMs - nowMs));

    return {
      themeId: currentTheme,
      expiresAtMs,
      remainingMs,
      ...(sourceGiftName !== undefined ? { sourceGiftName } : {}),
    };
  }

  function reset(): ActiveThemeState {
    currentTheme = defaultThemeId;
    expiresAtMs = null;
    sourceGiftName = undefined;
    return buildState(0);
  }

  function tick(nowMs: number): ActiveThemeState {
    if (expiresAtMs !== null && nowMs >= expiresAtMs) {
      currentTheme = defaultThemeId;
      expiresAtMs = null;
      sourceGiftName = undefined;
    }
    return buildState(nowMs);
  }

  function applyTheme(
    themeId: ArenaThemeId,
    durationMs: number,
    nowMs: number,
    giftLabel?: string
  ): ActiveThemeState {
    tick(nowMs);

    if (themeId === 'default') {
      currentTheme = 'default';
      expiresAtMs = null;
      sourceGiftName = giftLabel;
      return buildState(nowMs);
    }

    const safeDuration = Math.max(0, Math.min(maxDurationMs, Math.floor(durationMs)));
    if (safeDuration === 0) {
      return buildState(nowMs);
    }

    const maxExpiresAt = nowMs + maxDurationMs;
    if (currentTheme === themeId && expiresAtMs !== null) {
      expiresAtMs = Math.min(maxExpiresAt, expiresAtMs + safeDuration);
    } else {
      currentTheme = themeId;
      expiresAtMs = Math.min(maxExpiresAt, nowMs + safeDuration);
    }

    sourceGiftName = giftLabel;
    return buildState(nowMs);
  }

  function applyGift(
    giftName: string,
    coinValue: number,
    nowMs: number,
    explicitTheme?: ArenaThemeId
  ): ActiveThemeState | null {
    if (explicitTheme !== undefined) {
      const dur = explicitTheme === 'default' ? 0 : baseGiftDurationMs;
      return applyTheme(explicitTheme, dur, nowMs, giftName);
    }

    const resolved = resolveGiftTheme(giftName, coinValue);
    if (!resolved) {
      return null;
    }

    return applyTheme(resolved.themeId, resolved.durationMs, nowMs, giftName);
  }

  function getState(nowMs: number): ActiveThemeState {
    tick(nowMs);
    return buildState(nowMs);
  }

  function getPhysicsProfile(nowMs: number): ArenaPhysicsProfile {
    tick(nowMs);
    return ARENA_PHYSICS_PROFILES[currentTheme];
  }

  return {
    applyTheme,
    applyGift,
    tick,
    getState,
    getPhysicsProfile,
    reset,
  };
}
