import { AvatarCache } from '../../../../packages/game-kit/src/avatar-cache.js';
import type { GameConnectionStatus } from '../../../../packages/sdk-wearetik/src/types.js';
import type { RaceSnapshot, RaceStepOutput } from '../engine/race-state.js';
import { getCourseVisualTheme } from './course-themes.js';
import {
  getMarbleTrailColor,
  renderMarbleSprite,
  resolveMarbleVisualBadge,
} from './marble-sprite.js';

export interface RacePoolStats {
  readonly activeSparks: number;
  readonly maxSparks: number;
  readonly activeTrails: number;
  readonly maxTrails: number;
  readonly activeConfetti: number;
  readonly maxConfetti: number;
  readonly activeRings: number;
  readonly maxRings: number;
  readonly cameraY: number;
}

export interface RaceCanvasRendererOptions {
  readonly maxSparks?: number;
  readonly maxTrails?: number;
  readonly maxConfetti?: number;
  readonly maxShockwaveRings?: number;
  readonly solidBackground?: boolean;
  readonly layout?: 'landscape' | 'portrait';
}

export interface RaceViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface RaceCanvasRenderer {
  ingestStep(output: RaceStepOutput, snapshot: RaceSnapshot, dtSec: number): void;
  render(
    ctx: CanvasRenderingContext2D,
    snapshot: RaceSnapshot,
    connectionStatus: GameConnectionStatus,
    timeMs: number,
    viewport?: RaceViewportSize
  ): void;
  getPoolStats(): RacePoolStats;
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
  color: string;
}

interface TrailSegment {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  color: string;
}

interface ConfettiParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface ShockwaveRing {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

const LOGICAL_WIDTH = 1920;
const LOGICAL_HEIGHT = 1080;
const TRACK_LEFT = 480;
const TRACK_WIDTH = 960;
const RIGHT_PANEL_LEFT = TRACK_LEFT + TRACK_WIDTH;
const PANEL_WIDTH = 480;
const PORTRAIT_WIDTH = 1080;
const PORTRAIT_HEIGHT = 1920;

const CONFETTI_COLORS = ['#38BDF8', '#FACC15', '#F97316', '#A855F7', '#4ADE80', '#F8FAFC'] as const;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function truncateLabel(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) {
    return clean;
  }
  return `${clean.slice(0, Math.max(1, maxChars - 1))}…`;
}

function formatPhaseLabel(phase: RaceSnapshot['phase']): string {
  switch (phase) {
    case 'lobby':
      return 'LOBBY';
    case 'countdown':
      return 'COUNTDOWN';
    case 'racing':
      return 'RACING';
    case 'photo_finish':
      return 'PHOTO FINISH';
    case 'podium':
      return 'PODIUM';
  }
}

export function createRaceCanvasRenderer(
  options: RaceCanvasRendererOptions = {}
): RaceCanvasRenderer {
  const maxSparks = Math.max(16, Math.floor(options.maxSparks ?? 160));
  const maxTrails = Math.max(16, Math.floor(options.maxTrails ?? 192));
  const maxConfetti = Math.max(16, Math.floor(options.maxConfetti ?? 120));
  const maxShockwaveRings = Math.max(2, Math.floor(options.maxShockwaveRings ?? 8));
  const solidBackground = options.solidBackground ?? true;
  const layout: 'landscape' | 'portrait' = options.layout ?? 'landscape';

  const avatarCache = new AvatarCache({ maxEntries: 160, defaultSizePx: 64 });

  const sparks: SparkParticle[] = Array.from({ length: maxSparks }, () => ({
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    maxLife: 0.4,
    size: 3,
    color: '#F8FAFC',
  }));
  const trails: TrailSegment[] = Array.from({ length: maxTrails }, () => ({
    active: false,
    x: 0,
    y: 0,
    radius: 8,
    life: 0,
    maxLife: 0.35,
    color: 'rgba(56,189,248,0.4)',
  }));
  const confetti: ConfettiParticle[] = Array.from({ length: maxConfetti }, () => ({
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    maxLife: 2.2,
    size: 6,
    color: '#FACC15',
  }));
  const rings: ShockwaveRing[] = Array.from({ length: maxShockwaveRings }, () => ({
    active: false,
    x: 0,
    y: 0,
    radius: 0,
    maxRadius: 320,
    life: 0,
    maxLife: 0.7,
    color: '#38BDF8',
  }));

  let sparkCursor = 0;
  let trailCursor = 0;
  let confettiCursor = 0;
  let ringCursor = 0;
  let cameraY = 0;
  let trailEmitAccum = 0;

  function spawnSpark(x: number, y: number, color: string, seedAngle: number, speed: number): void {
    const p = sparks[sparkCursor % maxSparks]!;
    sparkCursor = (sparkCursor + 1) % maxSparks;
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = Math.cos(seedAngle) * speed;
    p.vy = Math.sin(seedAngle) * speed;
    p.life = 0;
    p.maxLife = 0.28 + (sparkCursor % 5) * 0.05;
    p.size = 2.5 + (sparkCursor % 3);
    p.color = color;
  }

  function spawnTrail(x: number, y: number, radius: number, color: string): void {
    const t = trails[trailCursor % maxTrails]!;
    trailCursor = (trailCursor + 1) % maxTrails;
    t.active = true;
    t.x = x;
    t.y = y;
    t.radius = Math.max(4, radius * 0.58);
    t.life = 0;
    t.maxLife = 0.34;
    t.color = color;
  }

  function spawnRing(x: number, y: number, maxRadius: number, color: string): void {
    const r = rings[ringCursor % maxShockwaveRings]!;
    ringCursor = (ringCursor + 1) % maxShockwaveRings;
    r.active = true;
    r.x = x;
    r.y = y;
    r.radius = 20;
    r.maxRadius = maxRadius;
    r.life = 0;
    r.maxLife = 0.65;
    r.color = color;
  }

  function spawnConfettiBurst(x: number, y: number, count: number): void {
    const total = Math.min(count, maxConfetti);
    for (let i = 0; i < total; i += 1) {
      const c = confetti[confettiCursor % maxConfetti]!;
      confettiCursor = (confettiCursor + 1) % maxConfetti;
      const frac = (i * 0.61803398875) % 1;
      const angle = -Math.PI * 0.92 + frac * Math.PI * 0.84;
      const speed = 160 + ((i * 73) % 240);
      c.active = true;
      c.x = x + ((i % 9) - 4) * 28;
      c.y = y + ((i % 5) - 2) * 10;
      c.vx = Math.cos(angle) * speed;
      c.vy = Math.sin(angle) * speed - 90;
      c.life = 0;
      c.maxLife = 2.1 + (i % 5) * 0.25;
      c.size = 5 + (i % 4) * 2;
      c.color = CONFETTI_COLORS[i % CONFETTI_COLORS.length] ?? '#FACC15';
    }
  }

  function updateCamera(snapshot: RaceSnapshot, dtSec: number): void {
    const maxCamY = Math.max(0, snapshot.course.height - LOGICAL_HEIGHT);
    let targetY = 0;

    if (snapshot.phase === 'lobby' || snapshot.phase === 'countdown') {
      targetY = 0;
    } else if (snapshot.phase === 'photo_finish' || snapshot.phase === 'podium') {
      targetY = maxCamY;
    } else if (snapshot.marbles.length > 0) {
      const racing = snapshot.marbles.filter((m) => !m.finished);
      const leader = racing[0] ?? snapshot.marbles[0]!;
      targetY = leader.y - LOGICAL_HEIGHT * 0.42 + 120;
    }

    const safeTarget = clamp(targetY, 0, maxCamY);
    const alpha = clamp(dtSec * 6.5, 0, 1);
    const nextY = cameraY + (safeTarget - cameraY) * alpha;
    cameraY = Number.isFinite(nextY) ? clamp(nextY, 0, maxCamY) : 0;
  }

  function ingestStep(output: RaceStepOutput, snapshot: RaceSnapshot, dtSec: number): void {
    const safeDt = clamp(dtSec, 0, 0.05);
    const theme = getCourseVisualTheme(snapshot.themeId);

    updateCamera(snapshot, safeDt);

    // Emit sparks on peg/bumper/spinner impacts.
    for (let i = 0; i < output.collisions.length; i += 1) {
      const col = output.collisions[i]!;
      if (col.kind === 'peg' || col.kind === 'bumper' || col.kind === 'spinner') {
        const sparkColor = col.kind === 'bumper' ? theme.bumperGlow : theme.hudAccent;
        const count = col.kind === 'bumper' ? 4 : 2;
        for (let k = 0; k < count; k += 1) {
          const angle = ((i * 7 + k * 19) % 360) * (Math.PI / 180);
          spawnSpark(col.x, col.y, sparkColor, angle, 90 + (k % 3) * 55);
        }
      }
    }

    // Emit shockwaves on Tier 2/3 gifts or Turbo Surge.
    for (const sw of output.shockwaves) {
      spawnRing(sw.x, sw.y, sw.radius, sw.tier === 3 ? '#A855F7' : '#F97316');
    }
    if (output.turboSurgeTriggered && snapshot.marbles.length > 0) {
      const lead = snapshot.marbles[0]!;
      spawnRing(lead.x, lead.y, 260, theme.hudAccent);
    }

    // Emit confetti on finish or entering podium.
    for (const fin of output.finishes) {
      if (fin.rank <= 3) {
        spawnConfettiBurst(TRACK_WIDTH * 0.5, snapshot.course.finishY - 80, 28);
      }
    }
    if (output.phaseChanged?.to === 'podium') {
      spawnConfettiBurst(TRACK_WIDTH * 0.5, snapshot.course.finishY - 120, 48);
    }

    // Emit rolling trails periodically during racing.
    if (snapshot.gateOpen && safeDt > 0) {
      trailEmitAccum += safeDt;
      if (trailEmitAccum >= 0.04) {
        trailEmitAccum = 0;
        for (const m of snapshot.marbles) {
          if (m.finished) {
            continue;
          }
          const speed = Math.hypot(m.vx, m.vy);
          if (speed > 140) {
            const badge = resolveMarbleVisualBadge(avatarCache, {
              uniqueId: m.uniqueId,
              displayName: m.displayName,
            });
            spawnTrail(m.x, m.y, m.radius, getMarbleTrailColor(badge.palette, m.buffs));
          }
        }
      }
    }

    // Step active particles.
    for (const p of sparks) {
      if (!p.active) continue;
      p.life += safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      if (p.life >= p.maxLife) p.active = false;
    }
    for (const t of trails) {
      if (!t.active) continue;
      t.life += safeDt;
      if (t.life >= t.maxLife) t.active = false;
    }
    for (const c of confetti) {
      if (!c.active) continue;
      c.life += safeDt;
      c.vy += 280 * safeDt;
      c.x += c.vx * safeDt;
      c.y += c.vy * safeDt;
      c.vx *= 0.98;
      if (c.life >= c.maxLife) c.active = false;
    }
    for (const r of rings) {
      if (!r.active) continue;
      r.life += safeDt;
      const t = clamp(r.life / r.maxLife, 0, 1);
      r.radius = 20 + (r.maxRadius - 20) * t;
      if (r.life >= r.maxLife) r.active = false;
    }
  }

  function renderPanelBackground(
    ctx: CanvasRenderingContext2D,
    x: number,
    width: number,
    bg: string,
    border: string
  ): void {
    ctx.fillStyle = bg;
    ctx.fillRect(x, 0, width, LOGICAL_HEIGHT);
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x === 0 ? width : x, 0);
    ctx.lineTo(x === 0 ? width : x, LOGICAL_HEIGHT);
    ctx.stroke();
  }

  function renderLeftHud(ctx: CanvasRenderingContext2D, snapshot: RaceSnapshot): void {
    const theme = getCourseVisualTheme(snapshot.themeId);
    renderPanelBackground(ctx, 0, PANEL_WIDTH, theme.hudPanelBg, theme.hudBorder);

    const padX = 28;
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    // Header
    ctx.fillStyle = theme.hudAccent;
    ctx.font = '800 34px system-ui, -apple-system, sans-serif';
    ctx.fillText('MARBLE RACE', padX, 34);

    ctx.fillStyle = theme.hudMuted;
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.fillText(`ROUND #${snapshot.roundNumber}`, padX, 78);

    // Phase badge
    ctx.fillStyle = theme.hudAccent;
    ctx.fillRect(padX, 118, 220, 42);
    ctx.fillStyle = '#0B1220';
    ctx.font = '800 19px system-ui, -apple-system, sans-serif';
    ctx.fillText(formatPhaseLabel(snapshot.phase), padX + 14, 129);

    ctx.fillStyle = theme.hudText;
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${Math.ceil(snapshot.phaseRemainingSec)}s`, padX + 240, 128);

    // Theme badge
    ctx.strokeStyle = theme.hudBorder;
    ctx.lineWidth = 2;
    ctx.fillStyle = 'rgba(15,23,42,0.72)';
    ctx.fillRect(padX, 180, PANEL_WIDTH - padX * 2, 48);
    ctx.strokeRect(padX, 180, PANEL_WIDTH - padX * 2, 48);
    ctx.fillStyle = theme.hudMuted;
    ctx.font = '600 13px system-ui, -apple-system, sans-serif';
    ctx.fillText('TRACK THEME', padX + 14, 188);
    ctx.fillStyle = theme.hudText;
    ctx.font = '800 18px system-ui, -apple-system, sans-serif';
    ctx.fillText(theme.badgeLabel, padX + 14, 204);

    // Leaderboard Title
    ctx.fillStyle = theme.hudAccent;
    ctx.font = '800 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('LIVE TOP 5', padX, 260);

    const rowYStart = 296;
    const rowStep = 76;
    for (let i = 0; i < 5; i += 1) {
      const y = rowYStart + i * rowStep;
      const entry = snapshot.leaderboard[i];
      ctx.fillStyle = i === 0 ? 'rgba(56,189,248,0.16)' : 'rgba(15,23,42,0.58)';
      ctx.fillRect(padX, y, PANEL_WIDTH - padX * 2, 64);
      ctx.strokeStyle = i === 0 ? theme.hudAccent : theme.hudBorder;
      ctx.lineWidth = i === 0 ? 2 : 1;
      ctx.strokeRect(padX, y, PANEL_WIDTH - padX * 2, 64);

      if (!entry) {
        ctx.fillStyle = theme.hudMuted;
        ctx.font = '600 16px system-ui, -apple-system, sans-serif';
        ctx.fillText(`#${i + 1}  Waiting…`, padX + 16, y + 22);
        continue;
      }

      const badge = resolveMarbleVisualBadge(avatarCache, {
        uniqueId: entry.uniqueId,
        displayName: entry.displayName,
      });

      // Rank number
      ctx.fillStyle = i === 0 ? '#FACC15' : theme.hudText;
      ctx.font = '800 22px system-ui, -apple-system, sans-serif';
      ctx.fillText(`${entry.rank}`, padX + 14, y + 20);

      // Mini procedural marble icon matching the player's actual marble.
      renderMarbleSprite(
        ctx,
        {
          x: padX + 66,
          y: y + 32,
          radius: 17,
          angleRad: 0.4,
          palette: badge.palette,
          monogram: badge.monogram,
          badgeCanvas: badge.badgeCanvas,
          buffs: {
            giant: entry.buffs.giant,
            turbo: entry.buffs.turbo,
            vip: entry.buffs.vip,
            finished: entry.finished,
          },
        },
        { themeAccentColor: theme.hudAccent, showShadow: false }
      );

      // Name & status
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = theme.hudText;
      ctx.font = '700 18px system-ui, -apple-system, sans-serif';
      ctx.fillText(truncateLabel(entry.displayName, 14), padX + 98, y + 14);

      const metric = entry.finished
        ? `${(entry.finishTimeSec ?? 0).toFixed(2)}s`
        : entry.dnf
          ? 'DNF'
          : `${Math.round(entry.progress01 * 100)}%`;
      ctx.fillStyle = entry.finished ? '#4ADE80' : theme.hudMuted;
      ctx.font = '600 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(metric, padX + 98, y + 38);

      if (entry.winStreak > 0) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#FACC15';
        ctx.font = '800 15px system-ui, -apple-system, sans-serif';
        ctx.fillText(`★${entry.winStreak}`, PANEL_WIDTH - padX - 14, y + 22);
        ctx.textAlign = 'left';
      }
    }

    // Queue Card
    const queueY = 710;
    ctx.fillStyle = 'rgba(15,23,42,0.72)';
    ctx.fillRect(padX, queueY, PANEL_WIDTH - padX * 2, 108);
    ctx.strokeStyle = theme.hudBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(padX, queueY, PANEL_WIDTH - padX * 2, 108);

    ctx.fillStyle = theme.hudMuted;
    ctx.font = '700 14px system-ui, -apple-system, sans-serif';
    ctx.fillText('ACTIVE MARBLES', padX + 16, queueY + 18);
    ctx.fillStyle = theme.hudText;
    ctx.font = '800 28px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${snapshot.marbles.length} / ${snapshot.maxActiveEntities || 24}`, padX + 16, queueY + 42);

    ctx.textAlign = 'right';
    ctx.fillStyle = theme.hudMuted;
    ctx.font = '700 14px system-ui, -apple-system, sans-serif';
    ctx.fillText('QUEUE', PANEL_WIDTH - padX - 16, queueY + 18);
    ctx.fillStyle = theme.hudAccent;
    ctx.font = '800 28px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${snapshot.queue.size} / ${snapshot.queue.maxQueueSize}`, PANEL_WIDTH - padX - 16, queueY + 42);
    ctx.textAlign = 'left';

    // Champion Card
    const champY = 842;
    ctx.fillStyle = 'rgba(250,204,21,0.12)';
    ctx.fillRect(padX, champY, PANEL_WIDTH - padX * 2, 118);
    ctx.strokeStyle = 'rgba(250,204,21,0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(padX, champY, PANEL_WIDTH - padX * 2, 118);

    ctx.fillStyle = '#FACC15';
    ctx.font = '800 14px system-ui, -apple-system, sans-serif';
    ctx.fillText('REIGNING CHAMPION', padX + 16, champY + 16);

    if (snapshot.champion) {
      ctx.fillStyle = theme.hudText;
      ctx.font = '800 22px system-ui, -apple-system, sans-serif';
      ctx.fillText(truncateLabel(snapshot.champion.displayName, 16), padX + 16, champY + 46);
      ctx.fillStyle = '#FDE047';
      ctx.font = '700 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(`WIN STREAK: ${snapshot.champion.winStreak}`, padX + 16, champY + 80);
    } else {
      ctx.fillStyle = theme.hudMuted;
      ctx.font = '600 18px system-ui, -apple-system, sans-serif';
      ctx.fillText('No champion yet', padX + 16, champY + 52);
    }

    ctx.restore();
  }

  function renderRightHud(ctx: CanvasRenderingContext2D, snapshot: RaceSnapshot): void {
    const theme = getCourseVisualTheme(snapshot.themeId);
    renderPanelBackground(ctx, RIGHT_PANEL_LEFT, PANEL_WIDTH, theme.hudPanelBg, theme.hudBorder);

    const padX = 28;
    const x0 = RIGHT_PANEL_LEFT + padX;
    const innerW = PANEL_WIDTH - padX * 2;

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    // Turbo Surge Meter
    ctx.fillStyle = theme.hudAccent;
    ctx.font = '800 18px system-ui, -apple-system, sans-serif';
    ctx.fillText(snapshot.turboSurgeActive ? 'TURBO SURGE ACTIVE!' : 'TURBO METER (LIKES)', x0, 34);

    const meterY = 66;
    const meterH = 34;
    ctx.fillStyle = 'rgba(15,23,42,0.85)';
    ctx.fillRect(x0, meterY, innerW, meterH);
    const fillRatio = snapshot.turboSurgeActive ? 1 : clamp(snapshot.turboMeter / 100, 0, 1);
    ctx.fillStyle = snapshot.turboSurgeActive ? '#38BDF8' : theme.hudAccent;
    ctx.fillRect(x0 + 2, meterY + 2, (innerW - 4) * fillRatio, meterH - 4);
    ctx.strokeStyle = theme.hudBorder;
    ctx.lineWidth = 2;
    ctx.strokeRect(x0, meterY, innerW, meterH);

    ctx.textAlign = 'center';
    ctx.fillStyle = fillRatio >= 0.52 ? '#0B1220' : '#F8FAFC';
    ctx.font = '800 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      snapshot.turboSurgeActive ? 'BOOST MAX' : `${Math.round(snapshot.turboMeter)}%`,
      x0 + innerW / 2,
      meterY + 8
    );
    ctx.textAlign = 'left';

    // Vertical Progress Minimap
    const mapX = x0 + 20;
    const mapY = 132;
    const mapW = 92;
    const mapH = 540;
    ctx.fillStyle = 'rgba(15,23,42,0.82)';
    ctx.fillRect(mapX, mapY, mapW, mapH);
    ctx.strokeStyle = theme.hudBorder;
    ctx.lineWidth = 2;
    ctx.strokeRect(mapX, mapY, mapW, mapH);

    ctx.fillStyle = theme.hudMuted;
    ctx.font = '700 12px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('START', mapX + mapW / 2, mapY + 8);
    ctx.fillText('FINISH', mapX + mapW / 2, mapY + mapH - 20);
    ctx.textAlign = 'left';

    const usableTop = mapY + 30;
    const usableH = mapH - 60;
    for (let i = snapshot.marbles.length - 1; i >= 0; i -= 1) {
      const m = snapshot.marbles[i]!;
      const dotX = mapX + 12 + (m.x / snapshot.course.width) * (mapW - 24);
      const dotY = usableTop + m.progress01 * usableH;
      const badge = resolveMarbleVisualBadge(avatarCache, {
        uniqueId: m.uniqueId,
        displayName: m.displayName,
      });
      ctx.beginPath();
      ctx.arc(dotX, dotY, m.rank === 1 ? 8 : m.buffs.giant ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = m.rank === 1 ? '#FACC15' : badge.palette.primary;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#0B1220';
      ctx.stroke();
    }

    // Active Chaos Effects (beside minimap)
    const fxX = mapX + mapW + 24;
    const fxW = innerW - mapW - 44;
    ctx.fillStyle = theme.hudAccent;
    ctx.font = '800 16px system-ui, -apple-system, sans-serif';
    ctx.fillText('ACTIVE FX', fxX, mapY);

    if (snapshot.activeEffects.length === 0) {
      ctx.fillStyle = theme.hudMuted;
      ctx.font = '600 15px system-ui, -apple-system, sans-serif';
      ctx.fillText('None active', fxX, mapY + 34);
    } else {
      snapshot.activeEffects.forEach((eff, idx) => {
        const ey = mapY + 32 + idx * 72;
        ctx.fillStyle = 'rgba(249,115,22,0.16)';
        ctx.fillRect(fxX, ey, fxW, 58);
        ctx.strokeStyle = eff.tier === 3 ? '#A855F7' : eff.tier === 2 ? '#F97316' : '#38BDF8';
        ctx.lineWidth = 2;
        ctx.strokeRect(fxX, ey, fxW, 58);
        ctx.fillStyle = theme.hudText;
        ctx.font = '800 15px system-ui, -apple-system, sans-serif';
        ctx.fillText(eff.label, fxX + 10, ey + 10);
        ctx.fillStyle = theme.hudMuted;
        ctx.font = '700 14px system-ui, -apple-system, sans-serif';
        ctx.fillText(`${eff.remainingSec.toFixed(1)}s left`, fxX + 10, ey + 32);
      });
    }

    // Gift Action Legend
    const legY = 710;
    ctx.fillStyle = theme.hudAccent;
    ctx.font = '800 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('GIFT ACTIONS', x0, legY);

    const tiers = [
      { badge: '1–9 COINS', desc: 'Giant Marble + Speed Surge', color: '#38BDF8' },
      { badge: '10–99 COINS', desc: 'Shockwave + Spinner 2x', color: '#F97316' },
      { badge: '100+ COINS', desc: 'Theme Shift + Zero-G Chaos', color: '#A855F7' },
    ] as const;

    tiers.forEach((t, idx) => {
      const ty = legY + 34 + idx * 74;
      ctx.fillStyle = 'rgba(15,23,42,0.78)';
      ctx.fillRect(x0, ty, innerW, 60);
      ctx.strokeStyle = t.color;
      ctx.lineWidth = 2;
      ctx.strokeRect(x0, ty, innerW, 60);

      ctx.fillStyle = t.color;
      ctx.font = '800 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(t.badge, x0 + 14, ty + 11);
      ctx.fillStyle = theme.hudText;
      ctx.font = '600 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(t.desc, x0 + 14, ty + 32);
    });

    ctx.fillStyle = theme.hudMuted;
    ctx.font = '600 14px system-ui, -apple-system, sans-serif';
    ctx.fillText('Comment to JOIN • Like for TURBO', x0, 962);

    ctx.restore();
  }

  function renderTrack(
    ctx: CanvasRenderingContext2D,
    snapshot: RaceSnapshot,
    connectionStatus: GameConnectionStatus,
    timeMs: number
  ): void {
    const theme = getCourseVisualTheme(snapshot.themeId);
    const course = snapshot.course;

    ctx.save();
    ctx.beginPath();
    ctx.rect(TRACK_LEFT, 0, TRACK_WIDTH, LOGICAL_HEIGHT);
    ctx.clip();

    // Track Background
    if (typeof ctx.createLinearGradient === 'function') {
      const bgGrad = ctx.createLinearGradient(TRACK_LEFT, 0, TRACK_LEFT, LOGICAL_HEIGHT);
      bgGrad.addColorStop(0, theme.bgTop);
      bgGrad.addColorStop(1, theme.bgBottom);
      ctx.fillStyle = bgGrad;
    } else {
      ctx.fillStyle = theme.bgTop;
    }
    ctx.fillRect(TRACK_LEFT, 0, TRACK_WIDTH, LOGICAL_HEIGHT);

    // Subtle Parallax Grid
    ctx.strokeStyle = theme.parallaxGrid;
    ctx.lineWidth = 1;
    const parallaxOffset = (cameraY * 0.35) % 80;
    for (let x = TRACK_LEFT; x <= TRACK_LEFT + TRACK_WIDTH; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, LOGICAL_HEIGHT);
      ctx.stroke();
    }
    for (let y = -parallaxOffset; y <= LOGICAL_HEIGHT; y += 80) {
      ctx.beginPath();
      ctx.moveTo(TRACK_LEFT, y);
      ctx.lineTo(TRACK_LEFT + TRACK_WIDTH, y);
      ctx.stroke();
    }

    // World Space Transform
    ctx.save();
    ctx.translate(TRACK_LEFT, -cameraY);

    // Playable Lane Fill & Side Walls
    ctx.fillStyle = theme.laneFill;
    ctx.fillRect(course.leftWallX, 0, course.rightWallX - course.leftWallX, course.height);

    ctx.strokeStyle = theme.wallGlow;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(course.leftWallX, 0);
    ctx.lineTo(course.leftWallX, course.height);
    ctx.moveTo(course.rightWallX, 0);
    ctx.lineTo(course.rightWallX, course.height);
    ctx.stroke();

    ctx.strokeStyle = theme.wallStroke;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(course.leftWallX, 0);
    ctx.lineTo(course.leftWallX, course.height);
    ctx.moveTo(course.rightWallX, 0);
    ctx.lineTo(course.rightWallX, course.height);
    ctx.stroke();

    // Start Gate Barrier (visible when closed)
    if (!snapshot.gateOpen) {
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(course.leftWallX, course.startGateY);
      ctx.lineTo(course.rightWallX, course.startGateY);
      ctx.stroke();
    }

    // Finish Checkerboard Line (clipped flush to playable lane bounds)
    const tile = 32;
    const finishCols = Math.ceil((course.rightWallX - course.leftWallX) / tile);
    for (let row = 0; row < 2; row += 1) {
      for (let col = 0; col < finishCols; col += 1) {
        const tileX = course.leftWallX + col * tile;
        const tileW = Math.min(tile, course.rightWallX - tileX);
        if (tileW <= 0) {
          continue;
        }
        ctx.fillStyle = (row + col) % 2 === 0 ? theme.finishPrimary : theme.finishSecondary;
        ctx.fillRect(tileX, course.finishY + row * tile, tileW, tile);
      }
    }

    // Speed Boost Pads
    const pulse = 0.65 + Math.sin(timeMs * 0.008) * 0.35;
    for (const pad of course.speedPads) {
      ctx.fillStyle = theme.boostPadFill;
      ctx.fillRect(pad.x, pad.y, pad.width, pad.height);
      ctx.strokeStyle = theme.boostPadArrow;
      ctx.lineWidth = 2;
      ctx.strokeRect(pad.x, pad.y, pad.width, pad.height);

      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = theme.boostPadArrow;
      ctx.font = '800 18px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('▼', pad.x + pad.width / 2, pad.y + pad.height / 2 + 1);
      ctx.restore();
    }

    // Static Ramp & Funnel Walls
    ctx.lineCap = 'round';
    for (const wall of course.walls) {
      ctx.strokeStyle = theme.wallGlow;
      ctx.lineWidth = wall.thickness + 6;
      ctx.beginPath();
      ctx.moveTo(wall.x1, wall.y1);
      ctx.lineTo(wall.x2, wall.y2);
      ctx.stroke();

      ctx.strokeStyle = theme.wallStroke;
      ctx.lineWidth = wall.thickness;
      ctx.beginPath();
      ctx.moveTo(wall.x1, wall.y1);
      ctx.lineTo(wall.x2, wall.y2);
      ctx.stroke();
    }

    // Pegs & Bumpers
    for (const obs of course.obstacles) {
      ctx.beginPath();
      ctx.arc(obs.x, obs.y, obs.radius, 0, Math.PI * 2);
      ctx.fillStyle = obs.kind === 'bumper' ? theme.bumperFill : theme.pegFill;
      ctx.fill();
      ctx.lineWidth = obs.kind === 'bumper' ? 4 : 2;
      ctx.strokeStyle = obs.kind === 'bumper' ? theme.bumperGlow : theme.pegStroke;
      ctx.stroke();
    }

    // Rotating Spinner Bars
    for (const sp of snapshot.spinners) {
      const cosA = Math.cos(sp.angleRad);
      const sinA = Math.sin(sp.angleRad);
      const x1 = sp.cx - cosA * sp.halfLength;
      const y1 = sp.cy - sinA * sp.halfLength;
      const x2 = sp.cx + cosA * sp.halfLength;
      const y2 = sp.cy + sinA * sp.halfLength;

      ctx.strokeStyle = theme.spinnerFill;
      ctx.lineWidth = sp.thickness;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.strokeStyle = theme.spinnerAccent;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sp.cx, sp.cy, sp.thickness * 0.65, 0, Math.PI * 2);
      ctx.fillStyle = theme.spinnerAccent;
      ctx.fill();
    }

    // Pooled Trail Segments
    for (const t of trails) {
      if (!t.active) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t.life / t.maxLife) * 0.55;
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.radius * (1 - (t.life / t.maxLife) * 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Pooled Shockwave Rings
    for (const r of rings) {
      if (!r.active) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - r.life / r.maxLife) * 0.85;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Marbles + compact nickname labels during lobby/countdown and on leader during racing.
    for (const m of snapshot.marbles) {
      const badge = resolveMarbleVisualBadge(avatarCache, {
        uniqueId: m.uniqueId,
        displayName: m.displayName,
      });
      const speedFactor = clamp(Math.hypot(m.vx, m.vy) / 850, 0, 1);
      renderMarbleSprite(
        ctx,
        {
          x: m.x,
          y: m.y,
          radius: m.radius,
          angleRad: m.angleRad,
          palette: badge.palette,
          monogram: badge.monogram,
          badgeCanvas: badge.badgeCanvas,
          buffs: {
            giant: m.buffs.giant,
            turbo: m.buffs.turbo,
            vip: m.buffs.vip,
            finished: m.finished,
          },
          speedFactor,
        },
        { themeAccentColor: theme.hudAccent }
      );

      if (snapshot.phase === 'lobby' || snapshot.phase === 'countdown' || m.rank === 1) {
        const tag = truncateLabel(m.displayName, 9);
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.font = '700 12px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = m.rank === 1 ? '#FACC15' : '#F8FAFC';
        ctx.fillText(tag, m.x, m.y + m.radius + 3);
        ctx.restore();
      }
    }

    // Pooled Sparks
    for (const p of sparks) {
      if (!p.active) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Pooled Confetti
    for (const c of confetti) {
      if (!c.active) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - c.life / c.maxLife);
      ctx.fillStyle = c.color;
      ctx.fillRect(c.x - c.size / 2, c.y - c.size / 2, c.size, c.size);
      ctx.restore();
    }

    ctx.restore(); // end world transform

    // Center Screen Overlays
    if (snapshot.phase === 'lobby') {
      const minP = snapshot.minPlayersToStart || 2;
      const maxP = snapshot.maxActiveEntities || 24;
      const hasMin = snapshot.marbles.length >= minP;
      const title = hasMin
        ? `RACE STARTS IN ${Math.max(1, Math.ceil(snapshot.phaseRemainingSec))}s`
        : `WAITING FOR PLAYERS (${snapshot.marbles.length}/${minP})`;
      const sub = hasMin
        ? `Racers: ${snapshot.marbles.length}/${maxP} • Comment to JOIN before start!`
        : `Comment to JOIN (max ${maxP} racers)`;

      const cardW = 660;
      const cardH = 98;
      const cardX = TRACK_LEFT + (TRACK_WIDTH - cardW) / 2;
      const cardY = 890;

      ctx.save();
      ctx.fillStyle = 'rgba(11,18,32,0.9)';
      ctx.fillRect(cardX, cardY, cardW, cardH);
      ctx.strokeStyle = hasMin ? '#FACC15' : theme.hudAccent;
      ctx.lineWidth = 3;
      ctx.strokeRect(cardX, cardY, cardW, cardH);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = hasMin ? '#FDE047' : '#F8FAFC';
      ctx.font = '900 30px system-ui, -apple-system, sans-serif';
      ctx.fillText(title, cardX + cardW / 2, cardY + 16);
      ctx.fillStyle = '#CBD5E1';
      ctx.font = '600 18px system-ui, -apple-system, sans-serif';
      ctx.fillText(sub, cardX + cardW / 2, cardY + 58);
      ctx.restore();
    }

    if (snapshot.phase === 'countdown') {
      const countText = Math.max(1, Math.ceil(snapshot.phaseRemainingSec)).toString();
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(2,6,23,0.45)';
      ctx.beginPath();
      ctx.arc(TRACK_LEFT + TRACK_WIDTH / 2, LOGICAL_HEIGHT / 2, 110, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FACC15';
      ctx.font = '900 124px system-ui, -apple-system, sans-serif';
      ctx.fillText(countText, TRACK_LEFT + TRACK_WIDTH / 2, LOGICAL_HEIGHT / 2);
      ctx.restore();
    }

    if (snapshot.phase === 'podium') {
      const cardW = 620;
      const cardH = 380;
      const cardX = TRACK_LEFT + (TRACK_WIDTH - cardW) / 2;
      const cardY = (LOGICAL_HEIGHT - cardH) / 2;

      ctx.save();
      ctx.fillStyle = 'rgba(11,18,32,0.92)';
      ctx.fillRect(cardX, cardY, cardW, cardH);
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 4;
      ctx.strokeRect(cardX, cardY, cardW, cardH);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#FACC15';
      ctx.font = '900 36px system-ui, -apple-system, sans-serif';
      ctx.fillText(`ROUND #${snapshot.roundNumber} PODIUM`, cardX + cardW / 2, cardY + 28);

      snapshot.podium.slice(0, 3).forEach((entry, idx) => {
        const py = cardY + 102 + idx * 80;
        const medal = idx === 0 ? '1ST' : idx === 1 ? '2ND' : '3RD';
        const color = idx === 0 ? '#FACC15' : idx === 1 ? '#CBD5E1' : '#FB923C';
        ctx.fillStyle = 'rgba(30,41,59,0.75)';
        ctx.fillRect(cardX + 36, py, cardW - 72, 62);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(cardX + 36, py, cardW - 72, 62);

        ctx.textAlign = 'left';
        ctx.fillStyle = color;
        ctx.font = '900 22px system-ui, -apple-system, sans-serif';
        ctx.fillText(medal, cardX + 58, py + 18);

        ctx.fillStyle = '#F8FAFC';
        ctx.font = '800 24px system-ui, -apple-system, sans-serif';
        ctx.fillText(truncateLabel(entry.displayName, 18), cardX + 132, py + 16);

        ctx.textAlign = 'right';
        ctx.fillStyle = entry.finished ? '#4ADE80' : '#94A3B8';
        ctx.font = '700 20px system-ui, -apple-system, sans-serif';
        const timeText = entry.finished ? `${(entry.finishTimeSec ?? 0).toFixed(2)}s` : 'DNF';
        ctx.fillText(timeText, cardX + cardW - 58, py + 19);
      });
      ctx.restore();
    }

    if (connectionStatus !== 'open') {
      ctx.save();
      const pillW = 240;
      const pillX = TRACK_LEFT + (TRACK_WIDTH - pillW) / 2;
      ctx.fillStyle = 'rgba(15,23,42,0.88)';
      ctx.fillRect(pillX, 18, pillW, 34);
      ctx.strokeStyle = connectionStatus === 'reconnecting' ? '#FACC15' : '#F87171';
      ctx.lineWidth = 2;
      ctx.strokeRect(pillX, 18, pillW, 34);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#F8FAFC';
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(`WS: ${connectionStatus.toUpperCase()}`, TRACK_LEFT + TRACK_WIDTH / 2, 35);
      ctx.restore();
    }

    ctx.restore(); // end track clip
  }

  function renderPortrait(
    ctx: CanvasRenderingContext2D,
    snapshot: RaceSnapshot,
    connectionStatus: GameConnectionStatus,
    timeMs: number
  ): void {
    const theme = getCourseVisualTheme(snapshot.themeId);
    const maxP = snapshot.maxActiveEntities || 24;

    if (solidBackground) {
      ctx.fillStyle = theme.bgTop;
      ctx.fillRect(0, 0, PORTRAIT_WIDTH, PORTRAIT_HEIGHT);
    }

    // Top compact HUD + Turbo Meter (y: 28..200).
    ctx.save();
    ctx.fillStyle = theme.hudPanelBg;
    ctx.fillRect(28, 28, 1024, 168);
    ctx.strokeStyle = theme.hudBorder;
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 28, 1024, 168);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = theme.hudAccent;
    ctx.font = '800 30px system-ui, -apple-system, sans-serif';
    ctx.fillText(`MARBLE RACE  #${snapshot.roundNumber}`, 52, 46);

    ctx.fillStyle = theme.hudText;
    ctx.font = '700 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      `${formatPhaseLabel(snapshot.phase)} ${Math.ceil(snapshot.phaseRemainingSec)}s  •  ${theme.badgeLabel}`,
      52,
      88
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = theme.hudText;
    ctx.font = '800 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(`RACERS ${snapshot.marbles.length}/${maxP}  •  Q ${snapshot.queue.size}`, 1028, 52);

    const fillRatio = snapshot.turboSurgeActive ? 1 : clamp(snapshot.turboMeter / 100, 0, 1);
    const meterX = 52;
    const meterY = 132;
    const meterW = 976;
    const meterH = 38;
    ctx.fillStyle = 'rgba(15,23,42,0.88)';
    ctx.fillRect(meterX, meterY, meterW, meterH);
    ctx.fillStyle = snapshot.turboSurgeActive ? '#38BDF8' : theme.hudAccent;
    ctx.fillRect(meterX + 2, meterY + 2, (meterW - 4) * fillRatio, meterH - 4);
    ctx.strokeStyle = theme.hudBorder;
    ctx.strokeRect(meterX, meterY, meterW, meterH);

    ctx.textAlign = 'center';
    ctx.fillStyle = fillRatio >= 0.52 ? '#0B1220' : '#F8FAFC';
    ctx.font = '800 17px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      snapshot.turboSurgeActive ? 'TURBO SURGE ACTIVE!' : `TURBO METER ${Math.round(snapshot.turboMeter)}%`,
      meterX + meterW / 2,
      meterY + 10
    );
    ctx.restore();

    // Center Vertical Track scaled smoothly to fit x: 60..1020, y: 210..1230.
    ctx.save();
    ctx.translate(60, 210);
    ctx.scale(1, 1020 / LOGICAL_HEIGHT);
    ctx.translate(-TRACK_LEFT, 0);
    renderTrack(ctx, snapshot, connectionStatus, timeMs);
    ctx.restore();

    // Bottom 2-column Player Roster with mini marble icons (y: 1246..1624, safe area y>1640 clear).
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = theme.hudAccent;
    ctx.font = '800 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('LIVE RACERS & MARBLES', 40, 1246);
    ctx.restore();

    const colW = 490;
    const rowH = 50;
    const gapY = 6;
    const visible = snapshot.leaderboard.length > 0 ? snapshot.marbles.slice(0, 12) : [];
    visible.forEach((m, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const rx = 40 + col * (colW + 20);
      const ry = 1274 + row * (rowH + gapY);
      const badge = resolveMarbleVisualBadge(avatarCache, {
        uniqueId: m.uniqueId,
        displayName: m.displayName,
      });

      ctx.save();
      ctx.fillStyle = idx === 0 ? 'rgba(56,189,248,0.16)' : 'rgba(15,23,42,0.78)';
      ctx.fillRect(rx, ry, colW, rowH);
      ctx.strokeStyle = idx === 0 ? theme.hudAccent : theme.hudBorder;
      ctx.lineWidth = idx === 0 ? 2 : 1;
      ctx.strokeRect(rx, ry, colW, rowH);

      renderMarbleSprite(
        ctx,
        {
          x: rx + 34,
          y: ry + rowH / 2,
          radius: 15,
          angleRad: 0.4,
          palette: badge.palette,
          monogram: badge.monogram,
          badgeCanvas: badge.badgeCanvas,
          buffs: {
            giant: m.buffs.giant,
            turbo: m.buffs.turbo,
            vip: m.buffs.vip,
            finished: m.finished,
          },
        },
        { themeAccentColor: theme.hudAccent, showShadow: false }
      );

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = theme.hudText;
      ctx.font = '700 18px system-ui, -apple-system, sans-serif';
      ctx.fillText(`#${m.rank}  ${truncateLabel(m.displayName, 15)}`, rx + 62, ry + rowH / 2);

      ctx.textAlign = 'right';
      ctx.fillStyle = m.finished ? '#4ADE80' : theme.hudMuted;
      ctx.font = '700 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        m.finished ? `${(m.finishTimeSec ?? 0).toFixed(2)}s` : `${Math.round(m.progress01 * 100)}%`,
        rx + colW - 14,
        ry + rowH / 2
      );
      ctx.restore();
    });
  }

  function render(
    ctx: CanvasRenderingContext2D,
    snapshot: RaceSnapshot,
    connectionStatus: GameConnectionStatus,
    timeMs: number,
    viewport?: RaceViewportSize
  ): void {
    const logicalW = layout === 'portrait' ? PORTRAIT_WIDTH : LOGICAL_WIDTH;
    const logicalH = layout === 'portrait' ? PORTRAIT_HEIGHT : LOGICAL_HEIGHT;
    const viewW = viewport?.width ?? logicalW;
    const viewH = viewport?.height ?? logicalH;
    const scaleX = viewW / logicalW;
    const scaleY = viewH / logicalH;

    ctx.save();
    if (typeof ctx.clearRect === 'function') {
      ctx.clearRect(0, 0, viewW, viewH);
    }
    if (typeof ctx.scale === 'function' && (scaleX !== 1 || scaleY !== 1)) {
      ctx.scale(scaleX, scaleY);
    }

    if (layout === 'portrait') {
      renderPortrait(ctx, snapshot, connectionStatus, timeMs);
      ctx.restore();
      return;
    }

    if (solidBackground) {
      const theme = getCourseVisualTheme(snapshot.themeId);
      ctx.fillStyle = theme.bgTop;
      ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    }

    renderLeftHud(ctx, snapshot);
    renderTrack(ctx, snapshot, connectionStatus, timeMs);
    renderRightHud(ctx, snapshot);

    ctx.restore();
  }

  function getPoolStats(): RacePoolStats {
    let activeSparks = 0;
    let activeTrails = 0;
    let activeConfetti = 0;
    let activeRings = 0;
    for (const p of sparks) if (p.active) activeSparks += 1;
    for (const t of trails) if (t.active) activeTrails += 1;
    for (const c of confetti) if (c.active) activeConfetti += 1;
    for (const r of rings) if (r.active) activeRings += 1;

    return {
      activeSparks,
      maxSparks,
      activeTrails,
      maxTrails,
      activeConfetti,
      maxConfetti,
      activeRings,
      maxRings: maxShockwaveRings,
      cameraY,
    };
  }

  function reset(): void {
    for (const p of sparks) p.active = false;
    for (const t of trails) t.active = false;
    for (const c of confetti) c.active = false;
    for (const r of rings) r.active = false;
    sparkCursor = 0;
    trailCursor = 0;
    confettiCursor = 0;
    ringCursor = 0;
    cameraY = 0;
    trailEmitAccum = 0;
  }

  return {
    ingestStep,
    render,
    getPoolStats,
    reset,
  };
}
