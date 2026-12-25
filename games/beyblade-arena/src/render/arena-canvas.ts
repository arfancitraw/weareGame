import {
  AvatarCache,
  extractMonogram,
  getUserColorPalette,
} from '../../../../packages/game-kit/src/avatar-cache.js';
import type { GameConnectionStatus } from '../../../../packages/sdk-wearetik/src/types.js';
import type { ArenaHudSnapshot, ArenaStepOutput } from '../engine/arena-state.js';
import { getArenaTheme, renderArenaBackdrop } from './arena-themes.js';
import { renderBeySprite } from './bey-sprite.js';

export interface ArenaCanvasOptions {
  readonly maxSparks?: number;
  readonly maxShockwaveRings?: number;
  readonly solidBackground?: boolean;
  readonly maxActiveEntities?: number;
  readonly maxQueueSize?: number;
  readonly maxFlashTimerSec?: number;
  readonly themeMaxDurationMs?: number;
}

export interface ArenaPoolStats {
  readonly activeSparks: number;
  readonly maxSparks: number;
  readonly activeRings: number;
  readonly maxRings: number;
}

export interface ArenaCanvasRenderer {
  ingestStep(output: ArenaStepOutput, dtSec: number): void;
  render(
    ctx: CanvasRenderingContext2D,
    snapshot: ArenaHudSnapshot,
    connectionStatus: GameConnectionStatus,
    timeMs: number,
    viewport?: { readonly width: number; readonly height: number }
  ): void;
  getPoolStats(): ArenaPoolStats;
  reset(): void;
}

interface SparkParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  isCrit: boolean;
}

interface ShockwaveRing {
  active: boolean;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
}

const DEFAULT_MAX_SPARKS = 160;
const DEFAULT_MAX_RINGS = 8;
const BASE_WIDTH = 1920;
const BASE_HEIGHT = 1080;
const ARENA_CENTER_X = 960;
const ARENA_CENTER_Y = 540;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width * 0.5, height * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function phaseLabel(phase: ArenaHudSnapshot['phase']): string {
  switch (phase) {
    case 'idle':
      return 'IDLE';
    case 'battle':
      return 'BATTLE';
    case 'sudden_death':
      return 'SUDDEN DEATH';
    case 'victory':
      return 'VICTORY';
  }
}

function connectionDisplay(status: GameConnectionStatus): { label: string; color: string } {
  switch (status) {
    case 'open':
      return { label: 'LIVE', color: '#22C55E' };
    case 'connecting':
    case 'reconnecting':
      return { label: 'RECONNECTING', color: '#F59E0B' };
    case 'closed':
      return { label: 'OFFLINE', color: '#EF4444' };
  }
}

export function createArenaCanvasRenderer(
  options: ArenaCanvasOptions = {}
): ArenaCanvasRenderer {
  const maxSparks = Math.max(1, Math.floor(options.maxSparks ?? DEFAULT_MAX_SPARKS));
  const maxRings = Math.max(1, Math.floor(options.maxShockwaveRings ?? DEFAULT_MAX_RINGS));
  const solidBackground = options.solidBackground ?? false;
  const maxActiveEntities = options.maxActiveEntities ?? 16;
  const maxQueueSize = options.maxQueueSize ?? 100;
  const maxFlashTimerSec = options.maxFlashTimerSec ?? 0.25;
  const themeMaxDurationMs = Math.max(1000, options.themeMaxDurationMs ?? 30_000);

  const avatarCache = new AvatarCache({ maxEntries: 128, defaultSizePx: 64 });

  const sparkPool: SparkParticle[] = Array.from({ length: maxSparks }, () => ({
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    maxLife: 0.3,
    size: 3,
    isCrit: false,
  }));

  const ringPool: ShockwaveRing[] = Array.from({ length: maxRings }, () => ({
    active: false,
    radius: 0,
    maxRadius: 440,
    life: 0,
    maxLife: 0.45,
  }));

  let sparkCursor = 0;
  let ringCursor = 0;
  let seed = 0x517cc1b7;

  function nextRand(): number {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  }

  function spawnSpark(x: number, y: number, isCrit: boolean): void {
    const slot = sparkPool[sparkCursor % maxSparks];
    sparkCursor = (sparkCursor + 1) % maxSparks;
    if (!slot) {
      return;
    }

    const angle = nextRand() * Math.PI * 2;
    const speed = (isCrit ? 190 : 110) + nextRand() * (isCrit ? 220 : 140);
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.vx = Math.cos(angle) * speed;
    slot.vy = Math.sin(angle) * speed;
    slot.maxLife = isCrit ? 0.38 : 0.26;
    slot.life = slot.maxLife;
    slot.size = isCrit ? 5 : 3;
    slot.isCrit = isCrit;
  }

  function spawnRing(maxRadius: number): void {
    const slot = ringPool[ringCursor % maxRings];
    ringCursor = (ringCursor + 1) % maxRings;
    if (!slot) {
      return;
    }
    slot.active = true;
    slot.radius = 28;
    slot.maxRadius = Math.max(120, maxRadius);
    slot.maxLife = 0.5;
    slot.life = slot.maxLife;
  }

  function ingestStep(output: ArenaStepOutput, dtSec: number): void {
    const safeDt = Math.min(0.05, Math.max(0, Number.isFinite(dtSec) ? dtSec : 0));

    for (const spark of sparkPool) {
      if (!spark.active) {
        continue;
      }
      spark.life -= safeDt;
      if (spark.life <= 0) {
        spark.active = false;
        continue;
      }
      spark.x += spark.vx * safeDt;
      spark.y += spark.vy * safeDt;
      spark.vx *= 0.94;
      spark.vy *= 0.94;
    }

    for (const ring of ringPool) {
      if (!ring.active) {
        continue;
      }
      ring.life -= safeDt;
      if (ring.life <= 0) {
        ring.active = false;
        continue;
      }
      const progress = 1 - ring.life / ring.maxLife;
      ring.radius = 28 + (ring.maxRadius - 28) * progress;
    }

    for (const collision of output.collisions) {
      const count = collision.isCrit ? 8 : 4;
      for (let i = 0; i < count; i += 1) {
        spawnSpark(collision.x, collision.y, collision.isCrit);
      }
    }

    for (const elim of output.eliminations) {
      for (let i = 0; i < 12; i += 1) {
        spawnSpark(elim.x, elim.y, true);
      }
    }

    if (output.shockwaveApplied) {
      spawnRing(output.snapshot.effectiveArenaRadius);
    }
  }

  function drawHud(
    ctx: CanvasRenderingContext2D,
    snapshot: ArenaHudSnapshot,
    connectionStatus: GameConnectionStatus
  ): void {
    const theme = getArenaTheme(snapshot.activeTheme.themeId);
    const conn = connectionDisplay(connectionStatus);

    // Left Wing Panel: Round, Phase, Alive & Queue counts.
    ctx.save();
    drawRoundedRect(ctx, 48, 48, 402, 232, 18);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = theme.hudAccent;
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('BEYBLADE ARENA', 76, 74);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 38px system-ui, -apple-system, sans-serif';
    ctx.fillText(`ROUND #${snapshot.roundNumber}`, 76, 102);

    // Phase pill.
    drawRoundedRect(ctx, 76, 156, 200, 38, 19);
    ctx.fillStyle =
      snapshot.phase === 'sudden_death'
        ? 'rgba(239, 68, 68, 0.9)'
        : snapshot.phase === 'victory'
          ? 'rgba(234, 179, 8, 0.92)'
          : 'rgba(56, 189, 248, 0.25)';
    ctx.fill();
    ctx.fillStyle = snapshot.phase === 'victory' ? '#0F172A' : '#F8FAFC';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(phaseLabel(snapshot.phase), 176, 176);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#E2E8F0';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(`ALIVE ${snapshot.aliveCount}/${maxActiveEntities}`, 76, 214);
    ctx.fillStyle = '#CBD5E1';
    ctx.fillText(`QUEUE ${snapshot.queueLength}/${maxQueueSize}`, 248, 214);
    ctx.restore();

    // Right Wing Panel: Active Theme + Countdown & Champion winStreak.
    ctx.save();
    drawRoundedRect(ctx, 1470, 48, 402, 232, 18);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = theme.hudAccent;
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('ACTIVE STADIUM', 1498, 74);

    ctx.fillStyle = theme.hudAccent;
    ctx.font = '800 32px system-ui, -apple-system, sans-serif';
    ctx.fillText(theme.label.toUpperCase(), 1498, 102);

    // Theme duration progress bar.
    const ratio =
      snapshot.activeTheme.expiresAtMs === null
        ? 1
        : Math.min(1, Math.max(0, snapshot.activeTheme.remainingMs / themeMaxDurationMs));
    drawRoundedRect(ctx, 1498, 148, 346, 12, 6);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.fill();
    if (ratio > 0) {
      drawRoundedRect(ctx, 1498, 148, 346 * ratio, 12, 6);
      ctx.fillStyle = theme.hudAccent;
      ctx.fill();
    }

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 16px system-ui, -apple-system, sans-serif';
    ctx.fillText('CHAMPION', 1498, 182);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 24px system-ui, -apple-system, sans-serif';
    if (snapshot.champion) {
      const name = snapshot.champion.nickname.slice(0, 14);
      ctx.fillText(`${name}  •  x${snapshot.champion.winStreak}`, 1498, 210);
    } else {
      ctx.fillStyle = '#64748B';
      ctx.fillText('NO CHAMPION YET', 1498, 210);
    }
    ctx.restore();

    // Bottom Victory / Draw Banner.
    if (snapshot.phase === 'victory') {
      ctx.save();
      drawRoundedRect(ctx, 640, 956, 640, 82, 20);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = snapshot.isDraw ? '#94A3B8' : '#EAB308';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = snapshot.isDraw ? '#E2E8F0' : '#FDE047';
      ctx.font = '800 32px system-ui, -apple-system, sans-serif';
      const bannerText = snapshot.isDraw
        ? 'ROUND DRAW!'
        : `WINNER: ${(snapshot.winner?.nickname ?? '').slice(0, 16)}  (x${snapshot.winner?.winStreak ?? 1})`;
      ctx.fillText(bannerText, 960, 997);
      ctx.restore();
    }

    // Bottom-Right Connection Pill.
    ctx.save();
    drawRoundedRect(ctx, 1648, 1000, 224, 38, 19);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = conn.color;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(1674, 1019, 6, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = conn.color;
    ctx.fill();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 16px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(conn.label, 1690, 1019);
    ctx.restore();
  }

  function render(
    ctx: CanvasRenderingContext2D,
    snapshot: ArenaHudSnapshot,
    connectionStatus: GameConnectionStatus,
    timeMs: number,
    viewport?: { readonly width: number; readonly height: number }
  ): void {
    const viewW = viewport?.width ?? BASE_WIDTH;
    const viewH = viewport?.height ?? BASE_HEIGHT;
    const theme = getArenaTheme(snapshot.activeTheme.themeId);

    ctx.save();
    ctx.clearRect(0, 0, viewW, viewH);

    if (viewW !== BASE_WIDTH || viewH !== BASE_HEIGHT) {
      const scale = Math.min(viewW / BASE_WIDTH, viewH / BASE_HEIGHT);
      const offsetX = (viewW - BASE_WIDTH * scale) * 0.5;
      const offsetY = (viewH - BASE_HEIGHT * scale) * 0.5;
      if (typeof ctx.translate === 'function' && typeof ctx.scale === 'function') {
        ctx.translate(offsetX, offsetY);
        ctx.scale(scale, scale);
      }
    }

    if (solidBackground) {
      ctx.fillStyle = theme.centerPit;
      ctx.fillRect(0, 0, BASE_WIDTH, BASE_HEIGHT);
    }

    // Stadium backdrop.
    renderArenaBackdrop(
      ctx,
      ARENA_CENTER_X,
      ARENA_CENTER_Y,
      snapshot.effectiveArenaRadius,
      theme,
      timeMs
    );

    // Shockwave rings.
    for (const ring of ringPool) {
      if (!ring.active) {
        continue;
      }
      const alpha = Math.max(0, ring.life / ring.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha * 0.72;
      ctx.beginPath();
      ctx.arc(ARENA_CENTER_X, ARENA_CENTER_Y, ring.radius, 0, Math.PI * 2);
      ctx.closePath();
      ctx.lineWidth = Math.max(2, 10 * alpha);
      ctx.strokeStyle = theme.accentGlow;
      ctx.stroke();
      ctx.restore();
    }

    // Active Beyblades.
    for (const entity of snapshot.entities) {
      if (!entity.alive) {
        continue;
      }
      const cached = avatarCache.getOrCreate({
        uniqueId: entity.uniqueId,
        displayName: entity.nickname,
      });
      const palette = cached.palette ?? getUserColorPalette(entity.uniqueId);
      const monogram = cached.monogram || extractMonogram(entity.nickname || entity.uniqueId);
      const badgeCanvas = cached.canvas as CanvasImageSource | undefined;

      renderBeySprite(
        ctx,
        {
          x: ARENA_CENTER_X + entity.x,
          y: ARENA_CENTER_Y + entity.y,
          radius: entity.radius,
          spinAngleRad: entity.angleRad,
          spinFactor: entity.maxStamina > 0 ? entity.stamina / entity.maxStamina : 0,
          hitFlash: maxFlashTimerSec > 0 ? entity.flashTimer / maxFlashTimerSec : 0,
          palette,
          monogram,
          badgeCanvas,
          isChampion: entity.isChampion,
        },
        { themeAccentColor: theme.accentGlow }
      );
    }

    // Pooled collision sparks.
    for (const spark of sparkPool) {
      if (!spark.active) {
        continue;
      }
      const alpha = Math.max(0, spark.life / spark.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(ARENA_CENTER_X + spark.x, ARENA_CENTER_Y + spark.y, spark.size, 0, Math.PI * 2);
      ctx.closePath();
      ctx.fillStyle = spark.isCrit ? '#FFFFFF' : theme.particleTint;
      ctx.fill();
      ctx.restore();
    }

    // Non-overlapping HUD overlays.
    drawHud(ctx, snapshot, connectionStatus);

    ctx.restore();
  }

  function getPoolStats(): ArenaPoolStats {
    let activeSparks = 0;
    for (const spark of sparkPool) {
      if (spark.active) {
        activeSparks += 1;
      }
    }
    let activeRings = 0;
    for (const ring of ringPool) {
      if (ring.active) {
        activeRings += 1;
      }
    }
    return {
      activeSparks,
      maxSparks,
      activeRings,
      maxRings,
    };
  }

  function reset(): void {
    for (const spark of sparkPool) {
      spark.active = false;
      spark.life = 0;
    }
    for (const ring of ringPool) {
      ring.active = false;
      ring.life = 0;
    }
    avatarCache.clear();
  }

  return {
    ingestStep,
    render,
    getPoolStats,
    reset,
  };
}
