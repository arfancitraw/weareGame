import {
  ARENA_THEME_IDS,
  type ArenaThemeId,
  type GameConnectionStatus,
  type GameInputEvent,
} from '../../../../packages/sdk-wearetik/src/types.js';
import {
  BASE_MARBLE_RADIUS,
  type CourseLayout,
  generateCourseLayout,
  MAX_MARBLE_RADIUS,
  type SpinnerBar,
} from './course-layouts.js';
import {
  type AntiStuckNudgeEvent,
  createMarbleBody,
  type MarbleBody,
  MAX_DT_SEC,
  type PhysicsCollisionEvent,
  type SpeedPadHitEvent,
  stepMarblePhysics,
} from './physics.js';
import { MarblePlayerQueue, type MarbleQueueStats } from './queue.js';
import { getCoursePhysicsConfig } from './themes.js';

export type RacePhase = 'lobby' | 'countdown' | 'racing' | 'photo_finish' | 'podium';

export interface RaceStateOptions {
  readonly maxActiveEntities?: number;
  readonly maxQueueSize?: number;
  readonly lobbyWaitSec?: number;
  readonly lobbyFullCountdownSec?: number;
  readonly countdownSec?: number;
  readonly photoFinishSec?: number;
  readonly podiumHoldSec?: number;
  readonly maxRaceDurationSec?: number;
  readonly giftEffectMaxDurationMs?: number;
  readonly carryOverChampion?: boolean;
  readonly initialSeed?: number;
  readonly initialTheme?: ArenaThemeId;
}

export interface ActiveTimedEffect {
  readonly id: string;
  readonly label: string;
  readonly tier: 1 | 2 | 3;
  readonly remainingSec: number;
}

export interface MarbleRaceEntrySnapshot {
  readonly id: string;
  readonly uniqueId: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly mass: number;
  readonly angleRad: number;
  readonly rank: number;
  readonly progress01: number;
  readonly finished: boolean;
  readonly dnf: boolean;
  readonly finishTimeSec: number | null;
  readonly winStreak: number;
  readonly buffs: {
    readonly giant: boolean;
    readonly turbo: boolean;
    readonly vip: boolean;
  };
}

export interface RaceChampion {
  readonly uniqueId: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
  readonly winStreak: number;
}

export interface RaceShockwaveEvent {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly tier: 2 | 3;
  readonly senderName: string;
}

export interface RaceGiftTriggerEvent {
  readonly tier: 1 | 2 | 3;
  readonly uniqueId: string;
  readonly displayName: string;
  readonly giftName: string;
  readonly totalCoins: number;
  readonly label: string;
}

export interface RaceFinishEvent {
  readonly uniqueId: string;
  readonly displayName: string;
  readonly rank: number;
  readonly finishTimeSec: number;
}

export interface RaceSnapshot {
  readonly roundNumber: number;
  readonly phase: RacePhase;
  readonly phaseElapsedSec: number;
  readonly phaseRemainingSec: number;
  readonly courseSeed: number;
  readonly themeId: ArenaThemeId;
  readonly connectionStatus: GameConnectionStatus;
  readonly connectionReason?: string;
  readonly turboMeter: number;
  readonly turboSurgeActive: boolean;
  readonly activeEffects: readonly ActiveTimedEffect[];
  readonly marbles: readonly MarbleRaceEntrySnapshot[];
  readonly leaderboard: readonly MarbleRaceEntrySnapshot[];
  readonly podium: readonly MarbleRaceEntrySnapshot[];
  readonly champion: RaceChampion | null;
  readonly queue: MarbleQueueStats;
  readonly spinners: readonly SpinnerBar[];
  readonly course: CourseLayout;
  readonly gateOpen: boolean;
  readonly maxActiveEntities: number;
  readonly minPlayersToStart: number;
}

export interface RaceStepOutput {
  readonly phaseChanged: { readonly from: RacePhase; readonly to: RacePhase } | null;
  readonly countdownTick: number | null;
  readonly collisions: readonly PhysicsCollisionEvent[];
  readonly padHits: readonly SpeedPadHitEvent[];
  readonly antiStuckNudges: readonly AntiStuckNudgeEvent[];
  readonly turboSurgeTriggered: boolean;
  readonly shockwaves: readonly RaceShockwaveEvent[];
  readonly finishes: readonly RaceFinishEvent[];
  readonly themeChanged: ArenaThemeId | null;
  readonly giftTriggered: readonly RaceGiftTriggerEvent[];
}

interface MarbleMeta {
  readonly id: string;
  readonly uniqueId: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
  vip: boolean;
  giantRemainingSec: number;
  dnf: boolean;
}

const DEFAULT_MAX_ACTIVE = 24;
const DEFAULT_MAX_QUEUE = 128;
const DEFAULT_LOBBY_WAIT_SEC = 10.0;
const DEFAULT_LOBBY_FULL_WAIT_SEC = 0;
const DEFAULT_COUNTDOWN_SEC = 3.0;
const DEFAULT_PHOTO_FINISH_SEC = 2.5;
const DEFAULT_PODIUM_HOLD_SEC = 4.0;
const DEFAULT_MAX_RACE_SEC = 55.0;
const DEFAULT_GIFT_MAX_MS = 30000;
const TURBO_SURGE_DURATION_SEC = 3.0;
const GIANT_BUFF_DURATION_SEC = 12.0;
const SPINNER_OVERDRIVE_DURATION_SEC = 10.0;
const GRAVITY_CHAOS_DURATION_SEC = 12.0;
const GIANT_MASS = 2.2;
const LIKE_METER_PER_LIKE = 2;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function normalizeId(uniqueId: string): string {
  return uniqueId.trim().toLowerCase();
}

function resolveThemeFromGiftName(
  giftName: string,
  currentTheme: ArenaThemeId
): ArenaThemeId {
  const lower = giftName.toLowerCase();
  if (lower.includes('ice') || lower.includes('frost') || lower.includes('snow')) {
    return 'ice';
  }
  if (lower.includes('lava') || lower.includes('fire') || lower.includes('magma')) {
    return 'lava';
  }
  if (lower.includes('gravity') || lower.includes('void') || lower.includes('space')) {
    return 'gravity';
  }
  if (lower.includes('storm') || lower.includes('thunder') || lower.includes('volt')) {
    return 'storm';
  }
  const idx = ARENA_THEME_IDS.indexOf(currentTheme);
  return ARENA_THEME_IDS[(idx + 1) % ARENA_THEME_IDS.length] ?? 'default';
}

export interface MarbleRaceStateController {
  handleEvent(event: GameInputEvent): void;
  step(dtSec: number, nowMs?: number): RaceStepOutput;
  setTheme(themeId: ArenaThemeId): void;
  getSnapshot(): RaceSnapshot;
  reset(): void;
}

export function createMarbleRaceState(
  options: RaceStateOptions = {}
): MarbleRaceStateController {
  const maxActiveEntities = Math.max(
    2,
    Math.min(24, Math.floor(options.maxActiveEntities ?? DEFAULT_MAX_ACTIVE))
  );
  const maxQueueSize = Math.max(1, Math.floor(options.maxQueueSize ?? DEFAULT_MAX_QUEUE));
  const lobbyWaitSec = Math.max(0.1, options.lobbyWaitSec ?? DEFAULT_LOBBY_WAIT_SEC);
  const lobbyFullCountdownSec = Math.max(
    0,
    Math.min(lobbyWaitSec, options.lobbyFullCountdownSec ?? DEFAULT_LOBBY_FULL_WAIT_SEC)
  );
  const countdownSec = Math.max(0.5, options.countdownSec ?? DEFAULT_COUNTDOWN_SEC);
  const photoFinishSec = Math.max(0.2, options.photoFinishSec ?? DEFAULT_PHOTO_FINISH_SEC);
  const podiumHoldSec = Math.max(0.5, options.podiumHoldSec ?? DEFAULT_PODIUM_HOLD_SEC);
  const maxRaceDurationSec = Math.max(5, options.maxRaceDurationSec ?? DEFAULT_MAX_RACE_SEC);
  const giftEffectMaxSec = Math.max(
    1,
    (options.giftEffectMaxDurationMs ?? DEFAULT_GIFT_MAX_MS) / 1000
  );
  const carryOverChampion = options.carryOverChampion ?? true;
  const initialSeed = Math.floor(options.initialSeed ?? 1);
  const initialTheme: ArenaThemeId = options.initialTheme ?? 'default';

  const queue = new MarblePlayerQueue({ maxQueueSize });

  let roundNumber = 1;
  let courseSeed = initialSeed;
  let themeId: ArenaThemeId = initialTheme;
  let course: CourseLayout = generateCourseLayout(courseSeed, themeId);
  let spinners: SpinnerBar[] = [...course.spinners];

  let phase: RacePhase = 'lobby';
  let phaseElapsedSec = 0;
  let raceElapsedSec = 0;
  let totalElapsedSec = 0;
  let lastCountdownInt: number | null = null;
  let lobbyTimerRemainingSec = lobbyWaitSec;
  let lobbyTimerArmed = false;

  let bodies: MarbleBody[] = [];
  const metaById = new Map<string, MarbleMeta>();
  const activeUniqueIds = new Set<string>();
  const finishedIds = new Set<string>();
  const winStreaks = new Map<string, number>();

  let champion: RaceChampion | null = null;
  let lastPodium: MarbleRaceEntrySnapshot[] = [];
  let connectionStatus: GameConnectionStatus = 'connecting';
  let connectionReason: string | undefined;

  let turboMeter = 0;
  let turboSurgeRemainingSec = 0;
  let spinnerOverdriveRemainingSec = 0;
  let gravityChaosRemainingSec = 0;

  let pendingTurboSurge = false;
  let pendingShockwaves: RaceShockwaveEvent[] = [];
  let pendingGifts: RaceGiftTriggerEvent[] = [];
  let pendingThemeChange: ArenaThemeId | null = null;
  let nextEntitySeq = 1;
  let clockMs = 0;

  function clampEffectSec(rawSec: number): number {
    return clamp(rawSec, 0, giftEffectMaxSec);
  }

  function hasActiveUser(uniqueId: string): boolean {
    return activeUniqueIds.has(normalizeId(uniqueId));
  }

  function spawnMarble(
    uniqueId: string,
    displayName: string,
    avatarUrl: string | undefined,
    vip: boolean,
    grantGiant: boolean
  ): boolean {
    const key = normalizeId(uniqueId);
    if (key.length === 0 || activeUniqueIds.has(key) || bodies.length >= maxActiveEntities) {
      return false;
    }

    const slot = course.startSlots[bodies.length];
    if (!slot) {
      return false;
    }

    const id = `marble-${nextEntitySeq}`;
    nextEntitySeq += 1;

    const giant = grantGiant;
    const body = createMarbleBody({
      id,
      x: slot.x,
      y: slot.y,
      radius: giant ? MAX_MARBLE_RADIUS : BASE_MARBLE_RADIUS,
      mass: giant ? GIANT_MASS : 1.0,
    });

    bodies.push(body);
    activeUniqueIds.add(key);
    metaById.set(id, {
      id,
      uniqueId: key,
      displayName: displayName.trim() || key,
      avatarUrl,
      vip,
      giantRemainingSec: giant ? clampEffectSec(GIANT_BUFF_DURATION_SEC) : 0,
      dnf: false,
    });

    return true;
  }

  function drainQueueIntoLobby(): void {
    if (phase !== 'lobby') {
      return;
    }
    const available = maxActiveEntities - bodies.length;
    if (available <= 0) {
      return;
    }
    const entrants = queue.dequeue(available);
    for (const entrant of entrants) {
      spawnMarble(entrant.uniqueId, entrant.displayName, entrant.avatarUrl, entrant.vip, entrant.vip);
    }
  }

  function computeRankedEntries(): MarbleRaceEntrySnapshot[] {
    const combined = bodies.map((b) => {
      const meta = metaById.get(b.id)!;
      const progressRaw = (b.y - course.startGateY) / Math.max(1, course.finishY - course.startGateY);
      const progress01 = b.finished ? 1 : clamp(progressRaw, 0, 0.999);
      return { body: b, meta, progress01 };
    });

    combined.sort((a, b) => {
      if (a.body.finished && b.body.finished) {
        return (a.body.finishTimeSec ?? Infinity) - (b.body.finishTimeSec ?? Infinity);
      }
      if (a.body.finished) {
        return -1;
      }
      if (b.body.finished) {
        return 1;
      }
      return b.body.y - a.body.y;
    });

    return combined.map((entry, idx) => ({
      id: entry.body.id,
      uniqueId: entry.meta.uniqueId,
      displayName: entry.meta.displayName,
      avatarUrl: entry.meta.avatarUrl,
      x: entry.body.x,
      y: entry.body.y,
      vx: entry.body.vx,
      vy: entry.body.vy,
      radius: entry.body.radius,
      mass: entry.body.mass,
      angleRad: entry.body.angleRad,
      rank: idx + 1,
      progress01: entry.progress01,
      finished: entry.body.finished,
      dnf: entry.meta.dnf,
      finishTimeSec: entry.body.finishTimeSec,
      winStreak: winStreaks.get(entry.meta.uniqueId) ?? 0,
      buffs: {
        giant: entry.meta.giantRemainingSec > 0,
        turbo: turboSurgeRemainingSec > 0,
        vip: entry.meta.vip,
      },
    }));
  }

  function enterPodium(markUnfinishedAsDnf: boolean): void {
    if (markUnfinishedAsDnf) {
      for (const body of bodies) {
        if (!body.finished) {
          const meta = metaById.get(body.id);
          if (meta) {
            meta.dnf = true;
          }
        }
      }
    }

    const ranked = computeRankedEntries();
    lastPodium = ranked.slice(0, 3);

    const winner = ranked[0];
    if (winner && (winner.finished || !markUnfinishedAsDnf)) {
      const prevStreak = champion && champion.uniqueId === winner.uniqueId ? champion.winStreak : 0;
      const nextStreak = prevStreak + 1;
      winStreaks.set(winner.uniqueId, nextStreak);
      champion = {
        uniqueId: winner.uniqueId,
        displayName: winner.displayName,
        avatarUrl: winner.avatarUrl,
        winStreak: nextStreak,
      };
    } else if (winner && markUnfinishedAsDnf && winner.progress01 > 0) {
      const prevStreak = champion && champion.uniqueId === winner.uniqueId ? champion.winStreak : 0;
      const nextStreak = prevStreak + 1;
      winStreaks.set(winner.uniqueId, nextStreak);
      champion = {
        uniqueId: winner.uniqueId,
        displayName: winner.displayName,
        avatarUrl: winner.avatarUrl,
        winStreak: nextStreak,
      };
    }

    phase = 'podium';
    phaseElapsedSec = 0;
  }

  function startNextLobbyRound(): void {
    roundNumber += 1;
    courseSeed += 1;
    course = generateCourseLayout(courseSeed, themeId);
    spinners = [...course.spinners];

    bodies = [];
    metaById.clear();
    activeUniqueIds.clear();
    finishedIds.clear();
    lastPodium = [];

    phase = 'lobby';
    phaseElapsedSec = 0;
    raceElapsedSec = 0;
    lastCountdownInt = null;
    lobbyTimerRemainingSec = lobbyWaitSec;
    lobbyTimerArmed = false;

    if (carryOverChampion && champion) {
      spawnMarble(champion.uniqueId, champion.displayName, champion.avatarUrl, true, false);
    }

    drainQueueIntoLobby();
  }

  function getActiveEffects(): ActiveTimedEffect[] {
    const effects: ActiveTimedEffect[] = [];
    if (turboSurgeRemainingSec > 0) {
      effects.push({
        id: 'turbo-surge',
        label: 'TURBO SURGE',
        tier: 1,
        remainingSec: turboSurgeRemainingSec,
      });
    }
    if (spinnerOverdriveRemainingSec > 0) {
      effects.push({
        id: 'spinner-overdrive',
        label: 'SPINNER 2X',
        tier: 2,
        remainingSec: spinnerOverdriveRemainingSec,
      });
    }
    if (gravityChaosRemainingSec > 0) {
      effects.push({
        id: 'gravity-chaos',
        label: 'ZERO-G CHAOS',
        tier: 3,
        remainingSec: gravityChaosRemainingSec,
      });
    }
    return effects;
  }

  function computePackCentroid(): { x: number; y: number } {
    const racing = bodies.filter((b) => !b.finished);
    const list = racing.length > 0 ? racing : bodies;
    if (list.length === 0) {
      return { x: (course.leftWallX + course.rightWallX) / 2, y: course.startGateY + 300 };
    }
    let sx = 0;
    let sy = 0;
    for (const b of list) {
      sx += b.x;
      sy += b.y;
    }
    return { x: sx / list.length, y: sy / list.length };
  }

  function applyShockwaveScatter(tier: 2 | 3, senderName: string): void {
    const center = computePackCentroid();
    const radius = tier === 3 ? 420 : 320;
    const strength = tier === 3 ? 340 : 260;

    bodies = bodies.map((b) => {
      if (b.finished) {
        return b;
      }
      const dx = b.x - center.x;
      const dy = b.y - center.y;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) {
        return b;
      }
      const nx = dist > 1e-4 ? dx / dist : b.id.length % 2 === 0 ? 1 : -1;
      const ny = dist > 1e-4 ? dy / dist : -0.6;
      const falloff = 1 - dist / radius;
      return {
        ...b,
        vx: b.vx + nx * strength * (0.4 + 0.6 * falloff),
        vy: b.vy + ny * strength * (0.4 + 0.6 * falloff),
      };
    });

    pendingShockwaves.push({
      x: center.x,
      y: center.y,
      radius,
      tier,
      senderName,
    });
  }

  function setTheme(nextTheme: ArenaThemeId): void {
    themeId = nextTheme;
    course = { ...course, themeId };
    pendingThemeChange = nextTheme;
  }

  function grantSenderGiantBuff(
    key: string,
    nickname: string,
    boostSpeed: number
  ): void {
    if (activeUniqueIds.has(key)) {
      bodies = bodies.map((b) => {
        const meta = metaById.get(b.id);
        if (!meta || meta.uniqueId !== key) {
          return b;
        }
        meta.vip = true;
        meta.giantRemainingSec = clampEffectSec(GIANT_BUFF_DURATION_SEC);
        return {
          ...b,
          radius: MAX_MARBLE_RADIUS,
          mass: GIANT_MASS,
          vy: b.vy + boostSpeed,
        };
      });
      return;
    }

    if (phase === 'lobby' && bodies.length < maxActiveEntities) {
      spawnMarble(key, nickname, undefined, true, true);
    } else {
      queue.enqueuePriority({
        uniqueId: key,
        displayName: nickname,
        vip: true,
        enqueuedAtMs: clockMs,
      });
    }
  }

  function handleEvent(event: GameInputEvent): void {
    switch (event.kind) {
      case 'connection_state': {
        connectionStatus = event.status;
        connectionReason = event.reason;
        break;
      }

      case 'spawn_player': {
        const key = normalizeId(event.uniqueId);
        if (key.length === 0 || hasActiveUser(key)) {
          break;
        }
        if (phase === 'lobby' && bodies.length < maxActiveEntities) {
          spawnMarble(key, event.nickname, event.avatarUrl, false, false);
        } else {
          queue.enqueue({
            uniqueId: key,
            displayName: event.nickname,
            avatarUrl: event.avatarUrl,
            vip: false,
            enqueuedAtMs: event.timestampMs,
          });
        }
        break;
      }

      case 'arena_like_batch': {
        const count = Math.max(0, Math.floor(event.likeCount));
        if (count === 0) {
          break;
        }

        if (phase === 'racing') {
          bodies = bodies.map((b) =>
            b.finished ? b : { ...b, vy: b.vy + Math.min(85, 32 + count * 1.5) }
          );
        }

        turboMeter += count * LIKE_METER_PER_LIKE;
        if (turboMeter >= 100) {
          turboMeter = 0;
          turboSurgeRemainingSec = clampEffectSec(TURBO_SURGE_DURATION_SEC);
          pendingTurboSurge = true;
        }
        break;
      }

      case 'arena_gift': {
        // DEC-005 streak hygiene: ignore intermediate mid-combo ticks.
        if (!event.repeatEnd) {
          break;
        }

        const key = normalizeId(event.uniqueId);
        const totalCoins = Math.max(0, event.coinValue) * Math.max(1, event.repeatCount);
        const displayName = event.nickname.trim() || key;

        if (totalCoins >= 100) {
          const nextTheme = resolveThemeFromGiftName(event.giftName, themeId);
          setTheme(nextTheme);
          gravityChaosRemainingSec = clampEffectSec(GRAVITY_CHAOS_DURATION_SEC);
          applyShockwaveScatter(3, displayName);
          grantSenderGiantBuff(key, displayName, 260);
          pendingGifts.push({
            tier: 3,
            uniqueId: key,
            displayName,
            giftName: event.giftName,
            totalCoins,
            label: `THEME SHIFT + ZERO-G`,
          });
        } else if (totalCoins >= 10) {
          spinnerOverdriveRemainingSec = clampEffectSec(SPINNER_OVERDRIVE_DURATION_SEC);
          applyShockwaveScatter(2, displayName);
          pendingGifts.push({
            tier: 2,
            uniqueId: key,
            displayName,
            giftName: event.giftName,
            totalCoins,
            label: `SHOCKWAVE + SPINNER 2X`,
          });
        } else if (totalCoins >= 1) {
          grantSenderGiantBuff(key, displayName, 260);
          pendingGifts.push({
            tier: 1,
            uniqueId: key,
            displayName,
            giftName: event.giftName,
            totalCoins,
            label: `GIANT + SPEED SURGE`,
          });
        }
        break;
      }
    }
  }

  function step(rawDtSec: number, nowMs?: number): RaceStepOutput {
    const dtSec = clamp(rawDtSec, 0, MAX_DT_SEC);
    if (nowMs !== undefined && Number.isFinite(nowMs)) {
      clockMs = nowMs;
    } else {
      clockMs += dtSec * 1000;
    }

    const startPhase = phase;
    let countdownTick: number | null = null;
    let collisions: readonly PhysicsCollisionEvent[] = [];
    let padHits: readonly SpeedPadHitEvent[] = [];
    let antiStuckNudges: readonly AntiStuckNudgeEvent[] = [];
    const finishes: RaceFinishEvent[] = [];

    const turboSurgeTriggered = pendingTurboSurge;
    const shockwaves = pendingShockwaves;
    const giftTriggered = pendingGifts;
    const themeChanged = pendingThemeChange;

    pendingTurboSurge = false;
    pendingShockwaves = [];
    pendingGifts = [];
    pendingThemeChange = null;

    if (dtSec > 0) {
      totalElapsedSec += dtSec;
      phaseElapsedSec += dtSec;

      // Decay global timed effects purely via dtSec (zero timers).
      turboSurgeRemainingSec = Math.max(0, turboSurgeRemainingSec - dtSec);
      spinnerOverdriveRemainingSec = Math.max(0, spinnerOverdriveRemainingSec - dtSec);
      gravityChaosRemainingSec = Math.max(0, gravityChaosRemainingSec - dtSec);

      // Decay per-marble Giant buff and revert cleanly when expired.
      bodies = bodies.map((b) => {
        const meta = metaById.get(b.id);
        if (!meta || meta.giantRemainingSec <= 0) {
          return b;
        }
        meta.giantRemainingSec = Math.max(0, meta.giantRemainingSec - dtSec);
        if (meta.giantRemainingSec === 0) {
          return {
            ...b,
            radius: BASE_MARBLE_RADIUS,
            mass: 1.0,
          };
        }
        return b;
      });

      const themePhysics = getCoursePhysicsConfig(themeId);
      const gravityMultiplier = gravityChaosRemainingSec > 0 ? 0.72 : 1.0;
      const spinnerSpeedMultiplier = spinnerOverdriveRemainingSec > 0 ? 2.0 : 1.0;

      if (phase === 'lobby') {
        drainQueueIntoLobby();
        if (bodies.length >= 2) {
          if (!lobbyTimerArmed) {
            lobbyTimerArmed = true;
            lobbyTimerRemainingSec = lobbyWaitSec;
          }
          if (bodies.length >= maxActiveEntities) {
            lobbyTimerRemainingSec = Math.min(lobbyTimerRemainingSec, lobbyFullCountdownSec);
          }
          lobbyTimerRemainingSec -= dtSec;
          if (lobbyTimerRemainingSec <= 0) {
            phase = 'countdown';
            phaseElapsedSec = 0;
            lastCountdownInt = null;
          }
        }
      } else if (phase === 'countdown') {
        const remaining = Math.max(0, countdownSec - phaseElapsedSec);
        const tickInt = Math.ceil(remaining);
        if (tickInt >= 1 && tickInt !== lastCountdownInt) {
          countdownTick = tickInt;
          lastCountdownInt = tickInt;
        }

        const phys = stepMarblePhysics({
          bodies,
          spinners,
          course,
          themePhysics,
          dtSec,
          elapsedSec: totalElapsedSec,
          gateOpen: false,
          gravityMultiplier,
          spinnerSpeedMultiplier,
        });
        bodies = phys.bodies;
        spinners = phys.spinners;

        if (phaseElapsedSec >= countdownSec) {
          phase = 'racing';
          phaseElapsedSec = 0;
          raceElapsedSec = 0;
        }
      } else if (phase === 'racing' || phase === 'photo_finish') {
        raceElapsedSec += dtSec;

        if (turboSurgeRemainingSec > 0) {
          bodies = bodies.map((b) =>
            b.finished ? b : { ...b, vy: b.vy + 140 * dtSec }
          );
        }

        const phys = stepMarblePhysics({
          bodies,
          spinners,
          course,
          themePhysics,
          dtSec,
          elapsedSec: totalElapsedSec,
          gateOpen: true,
          gravityMultiplier,
          spinnerSpeedMultiplier,
        });
        bodies = phys.bodies;
        spinners = phys.spinners;
        collisions = phys.collisions;
        padHits = phys.padHits;
        antiStuckNudges = phys.antiStuckNudges;

        for (const b of bodies) {
          if (b.finished && !finishedIds.has(b.id)) {
            finishedIds.add(b.id);
            const meta = metaById.get(b.id);
            if (meta) {
              finishes.push({
                uniqueId: meta.uniqueId,
                displayName: meta.displayName,
                rank: finishedIds.size,
                finishTimeSec: b.finishTimeSec ?? raceElapsedSec,
              });
            }
          }
        }

        if (phase === 'racing') {
          if (finishedIds.size > 0) {
            phase = 'photo_finish';
            phaseElapsedSec = 0;
          } else if (raceElapsedSec >= maxRaceDurationSec) {
            enterPodium(true);
          }
        } else if (phase === 'photo_finish') {
          const allFinished = bodies.length > 0 && finishedIds.size >= bodies.length;
          if (allFinished || phaseElapsedSec >= photoFinishSec || raceElapsedSec >= maxRaceDurationSec) {
            enterPodium(true);
          }
        }
      } else if (phase === 'podium') {
        if (phaseElapsedSec >= podiumHoldSec) {
          startNextLobbyRound();
        }
      }
    }

    const phaseChanged = phase !== startPhase ? { from: startPhase, to: phase } : null;

    return {
      phaseChanged,
      countdownTick,
      collisions,
      padHits,
      antiStuckNudges,
      turboSurgeTriggered,
      shockwaves,
      finishes,
      themeChanged,
      giftTriggered,
    };
  }

  function getSnapshot(): RaceSnapshot {
    const marbles = computeRankedEntries();
    let phaseRemainingSec = 0;
    if (phase === 'lobby') {
      phaseRemainingSec = lobbyTimerArmed ? Math.max(0, lobbyTimerRemainingSec) : lobbyWaitSec;
    } else if (phase === 'countdown') {
      phaseRemainingSec = Math.max(0, countdownSec - phaseElapsedSec);
    } else if (phase === 'racing') {
      phaseRemainingSec = Math.max(0, maxRaceDurationSec - raceElapsedSec);
    } else if (phase === 'photo_finish') {
      phaseRemainingSec = Math.max(0, photoFinishSec - phaseElapsedSec);
    } else if (phase === 'podium') {
      phaseRemainingSec = Math.max(0, podiumHoldSec - phaseElapsedSec);
    }

    return {
      roundNumber,
      phase,
      phaseElapsedSec,
      phaseRemainingSec,
      courseSeed,
      themeId,
      connectionStatus,
      connectionReason,
      turboMeter,
      turboSurgeActive: turboSurgeRemainingSec > 0,
      activeEffects: getActiveEffects(),
      marbles,
      leaderboard: marbles.slice(0, 5),
      podium: phase === 'podium' ? lastPodium : marbles.slice(0, 3),
      champion,
      queue: queue.getStats(),
      spinners,
      course,
      gateOpen: phase === 'racing' || phase === 'photo_finish',
      maxActiveEntities,
      minPlayersToStart: 2,
    };
  }

  function reset(): void {
    queue.clear();
    roundNumber = 1;
    courseSeed = initialSeed;
    themeId = initialTheme;
    course = generateCourseLayout(courseSeed, themeId);
    spinners = [...course.spinners];
    phase = 'lobby';
    phaseElapsedSec = 0;
    raceElapsedSec = 0;
    totalElapsedSec = 0;
    lastCountdownInt = null;
    lobbyTimerRemainingSec = lobbyWaitSec;
    lobbyTimerArmed = false;
    bodies = [];
    metaById.clear();
    activeUniqueIds.clear();
    finishedIds.clear();
    winStreaks.clear();
    champion = null;
    lastPodium = [];
    turboMeter = 0;
    turboSurgeRemainingSec = 0;
    spinnerOverdriveRemainingSec = 0;
    gravityChaosRemainingSec = 0;
    pendingTurboSurge = false;
    pendingShockwaves = [];
    pendingGifts = [];
    pendingThemeChange = null;
  }

  return {
    handleEvent,
    step,
    setTheme,
    getSnapshot,
    reset,
  };
}
