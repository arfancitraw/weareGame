import type { ArenaThemeId } from '../../../../packages/sdk-wearetik/src/types.js';

export type ArenaPattern = 'concentric' | 'crystalline' | 'fissure' | 'orbital' | 'arc';

export interface ArenaTheme {
  readonly id: ArenaThemeId;
  readonly label: string;
  readonly rimOuter: string;
  readonly rimInner: string;
  readonly bowlOuter: string;
  readonly bowlMid: string;
  readonly bowlInner: string;
  readonly centerPit: string;
  readonly gridLine: string;
  readonly koRing: string;
  readonly accentGlow: string;
  readonly particleTint: string;
  readonly hudAccent: string;
  readonly contrastText: string;
  readonly pattern: ArenaPattern;
}

export const ARENA_THEMES: Record<ArenaThemeId, ArenaTheme> = {
  default: {
    id: 'default',
    label: 'Classic Arena',
    rimOuter: '#1E293B',
    rimInner: '#475569',
    bowlOuter: '#0F172A',
    bowlMid: '#1E293B',
    bowlInner: '#334155',
    centerPit: '#0B1220',
    gridLine: 'rgba(148,163,184,0.22)',
    koRing: 'rgba(248,113,113,0.55)',
    accentGlow: '#38BDF8',
    particleTint: '#E2E8F0',
    hudAccent: '#38BDF8',
    contrastText: '#F8FAFC',
    pattern: 'concentric',
  },
  ice: {
    id: 'ice',
    label: 'Glacier Bowl',
    rimOuter: '#1E3A5F',
    rimInner: '#7DD3FC',
    bowlOuter: '#0C2438',
    bowlMid: '#173D57',
    bowlInner: '#265D7C',
    centerPit: '#081C2E',
    gridLine: 'rgba(186,230,253,0.26)',
    koRing: 'rgba(125,211,252,0.65)',
    accentGlow: '#BAE6FD',
    particleTint: '#E0F2FE',
    hudAccent: '#7DD3FC',
    contrastText: '#F0F9FF',
    pattern: 'crystalline',
  },
  lava: {
    id: 'lava',
    label: 'Magma Core',
    rimOuter: '#2B1410',
    rimInner: '#9A3412',
    bowlOuter: '#2A1210',
    bowlMid: '#3F1A14',
    bowlInner: '#5C2218',
    centerPit: '#1F0B08',
    gridLine: 'rgba(251,146,60,0.24)',
    koRing: 'rgba(249,115,22,0.75)',
    accentGlow: '#FB923C',
    particleTint: '#FDBA74',
    hudAccent: '#F97316',
    contrastText: '#FFF7ED',
    pattern: 'fissure',
  },
  gravity: {
    id: 'gravity',
    label: 'Void Orbit',
    rimOuter: '#18132B',
    rimInner: '#4C1D95',
    bowlOuter: '#0D0B1E',
    bowlMid: '#1B1438',
    bowlInner: '#2A1F52',
    centerPit: '#070514',
    gridLine: 'rgba(167,139,250,0.26)',
    koRing: 'rgba(192,132,252,0.65)',
    accentGlow: '#A78BFA',
    particleTint: '#DDD6FE',
    hudAccent: '#A855F7',
    contrastText: '#F5F3FF',
    pattern: 'orbital',
  },
  storm: {
    id: 'storm',
    label: 'Volt Tempest',
    rimOuter: '#111C2D',
    rimInner: '#334155',
    bowlOuter: '#0A1424',
    bowlMid: '#13263E',
    bowlInner: '#1D3A58',
    centerPit: '#060E1A',
    gridLine: 'rgba(56,189,248,0.25)',
    koRing: 'rgba(250,204,21,0.65)',
    accentGlow: '#38BDF8',
    particleTint: '#FEF08A',
    hudAccent: '#EAB308',
    contrastText: '#F8FAFC',
    pattern: 'arc',
  },
};

export function getArenaTheme(id?: string): ArenaTheme {
  if (id && id in ARENA_THEMES) {
    return ARENA_THEMES[id as ArenaThemeId];
  }
  return ARENA_THEMES.default;
}

function drawArenaPattern(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  bowlRadius: number,
  theme: ArenaTheme,
  timeMs: number
): void {
  const phase = (timeMs * 0.00025) % (Math.PI * 2);

  ctx.save();
  ctx.strokeStyle = theme.gridLine;
  ctx.lineWidth = Math.max(1.25, bowlRadius * 0.004);

  switch (theme.pattern) {
    case 'concentric': {
      for (const ratio of [0.32, 0.56, 0.78]) {
        ctx.beginPath();
        ctx.arc(cx, cy, bowlRadius * ratio, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (let i = 0; i < 6; i += 1) {
        const angle = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * bowlRadius * 0.16, cy + Math.sin(angle) * bowlRadius * 0.16);
        ctx.lineTo(cx + Math.cos(angle) * bowlRadius * 0.92, cy + Math.sin(angle) * bowlRadius * 0.92);
        ctx.stroke();
      }
      break;
    }
    case 'crystalline': {
      for (const ratio of [0.42, 0.74]) {
        const r = bowlRadius * ratio;
        ctx.beginPath();
        for (let i = 0; i < 6; i += 1) {
          const angle = (i * Math.PI) / 3 + (ratio > 0.5 ? Math.PI / 6 : 0);
          const x = cx + Math.cos(angle) * r;
          const y = cy + Math.sin(angle) * r;
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.closePath();
        ctx.stroke();
      }
      for (let i = 0; i < 6; i += 1) {
        const angle = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * bowlRadius * 0.2, cy + Math.sin(angle) * bowlRadius * 0.2);
        ctx.lineTo(cx + Math.cos(angle) * bowlRadius * 0.92, cy + Math.sin(angle) * bowlRadius * 0.92);
        ctx.stroke();
      }
      break;
    }
    case 'fissure': {
      for (let i = 0; i < 5; i += 1) {
        const baseAngle = (i * Math.PI * 2) / 5 + 0.2;
        ctx.beginPath();
        for (let step = 0; step <= 4; step += 1) {
          const t = step / 4;
          const dist = bowlRadius * (0.2 + t * 0.72);
          const jitter = step === 0 || step === 4 ? 0 : (step % 2 === 0 ? 0.08 : -0.07);
          const x = cx + Math.cos(baseAngle + jitter) * dist;
          const y = cy + Math.sin(baseAngle + jitter) * dist;
          if (step === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }
      break;
    }
    case 'orbital': {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase);
      for (let i = 0; i < 3; i += 1) {
        const offset = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.ellipse(0, 0, bowlRadius * 0.84, bowlRadius * 0.34, offset, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
    case 'arc': {
      for (const ratio of [0.36, 0.62, 0.86]) {
        const r = bowlRadius * ratio;
        for (let seg = 0; seg < 4; seg += 1) {
          const start = phase + (seg * Math.PI) / 2 + ratio;
          ctx.beginPath();
          ctx.arc(cx, cy, r, start, start + Math.PI * 0.28);
          ctx.stroke();
        }
      }
      break;
    }
  }

  ctx.restore();
}

export function renderArenaBackdrop(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  theme: ArenaTheme,
  timeMs: number = 0
): void {
  const safeRadius = Math.max(10, radius);
  const rimWidth = safeRadius * 0.075;
  const bowlRadius = safeRadius - rimWidth;
  const pitRadius = bowlRadius * 0.14;
  const pulse = 0.88 + Math.sin(timeMs * 0.003) * 0.12;

  ctx.save();

  // Outer stadium rim.
  ctx.beginPath();
  ctx.arc(cx, cy, safeRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = theme.rimOuter;
  ctx.fill();

  // Inner beveled rim accent.
  ctx.beginPath();
  ctx.arc(cx, cy, safeRadius - rimWidth * 0.28, 0, Math.PI * 2);
  ctx.closePath();
  ctx.lineWidth = Math.max(2, rimWidth * 0.26);
  ctx.strokeStyle = theme.rimInner;
  ctx.stroke();

  // 3-stop bowl radial gradient.
  const bowlGrad = ctx.createRadialGradient(
    cx,
    cy,
    pitRadius * 0.5,
    cx,
    cy,
    bowlRadius
  );
  bowlGrad.addColorStop(0, theme.bowlInner);
  bowlGrad.addColorStop(0.55, theme.bowlMid);
  bowlGrad.addColorStop(1, theme.bowlOuter);

  ctx.beginPath();
  ctx.arc(cx, cy, bowlRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = bowlGrad;
  ctx.fill();

  // Theme procedural floor pattern clipped to the bowl.
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, bowlRadius, 0, Math.PI * 2);
  ctx.clip();
  drawArenaPattern(ctx, cx, cy, bowlRadius, theme, timeMs);
  ctx.restore();

  // KO boundary ring with subtle time-driven pulse.
  ctx.save();
  ctx.globalAlpha = pulse;
  ctx.beginPath();
  ctx.arc(cx, cy, bowlRadius * 0.94, 0, Math.PI * 2);
  ctx.closePath();
  ctx.lineWidth = Math.max(2.5, safeRadius * 0.01);
  ctx.strokeStyle = theme.koRing;
  ctx.stroke();
  ctx.restore();

  // Center pit.
  ctx.beginPath();
  ctx.arc(cx, cy, pitRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = theme.centerPit;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, safeRadius * 0.005);
  ctx.strokeStyle = theme.accentGlow;
  ctx.stroke();

  ctx.restore();
}
