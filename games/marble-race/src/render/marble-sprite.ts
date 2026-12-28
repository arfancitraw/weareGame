import {
  AvatarCache,
  getUserColorPalette,
  type UserColorPalette,
} from '../../../../packages/game-kit/src/avatar-cache.js';
import type { UserIdentity } from '../../../../packages/sdk-wearetik/src/types.js';

export interface MarbleBuffVisuals {
  readonly giant?: boolean;
  readonly turbo?: boolean;
  readonly vip?: boolean;
  readonly finished?: boolean;
}

export interface MarbleSpriteRenderState {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly angleRad: number;
  readonly palette: UserColorPalette;
  readonly monogram: string;
  readonly badgeCanvas?: CanvasImageSource | null;
  readonly buffs?: MarbleBuffVisuals;
  readonly speedFactor?: number;
}

export interface MarbleSpriteRenderOptions {
  readonly themeAccentColor?: string;
  readonly showShadow?: boolean;
  readonly showSpecular?: boolean;
}

export interface ResolvedMarbleVisualBadge {
  readonly monogram: string;
  readonly palette: UserColorPalette;
  readonly badgeCanvas: CanvasImageSource | null;
}

const DEFAULT_RADIUS = 16;
const MIN_RADIUS = 8;
const MONOGRAM_TEXT_COLOR = '#F8FAFC';

function clampUnit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function safeFinite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

export function getMarbleTrailColor(
  palette: UserColorPalette,
  buffs?: MarbleBuffVisuals
): string {
  if (buffs?.turbo) {
    return 'rgba(56, 189, 248, 0.72)';
  }
  if (buffs?.vip) {
    return 'rgba(250, 204, 21, 0.65)';
  }
  if (buffs?.giant) {
    return 'rgba(245, 158, 11, 0.62)';
  }
  return palette.glow;
}

export function resolveMarbleVisualBadge(
  cache: AvatarCache,
  user: UserIdentity,
  sizePx: number = 64
): ResolvedMarbleVisualBadge {
  const entry = cache.getOrCreate(user, sizePx);
  const palette = entry.palette ?? getUserColorPalette(user.uniqueId);
  return {
    monogram: entry.monogram.length > 0 ? entry.monogram : '?',
    palette,
    badgeCanvas: (entry.canvas as unknown as CanvasImageSource | null) ?? null,
  };
}

export function renderMarbleSprite(
  ctx: CanvasRenderingContext2D,
  state: MarbleSpriteRenderState,
  options: MarbleSpriteRenderOptions = {}
): void {
  const r = Math.max(MIN_RADIUS, safeFinite(state.radius, DEFAULT_RADIUS));
  const x = safeFinite(state.x, 0);
  const y = safeFinite(state.y, 0);
  const angleRad = safeFinite(state.angleRad, 0);
  const speedFactor = clampUnit(state.speedFactor);
  const showShadow = options.showShadow ?? true;
  const showSpecular = options.showSpecular ?? true;
  const buffs = state.buffs ?? {};

  ctx.save();
  ctx.translate(x, y);

  // Layer 1: Subtle bottom contact shadow.
  if (showShadow) {
    ctx.save();
    const shadowGrad = ctx.createRadialGradient(0, r * 0.24, r * 0.15, 0, r * 0.24, r * 1.18);
    shadowGrad.addColorStop(0, 'rgba(2, 6, 23, 0.52)');
    shadowGrad.addColorStop(0.7, 'rgba(2, 6, 23, 0.2)');
    shadowGrad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.arc(0, r * 0.24, r * 1.18, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Layer 2: Buff auras (giant, turbo, vip, finished).
  if (buffs.giant) {
    ctx.save();
    ctx.globalAlpha = 0.88;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.18, 0, Math.PI * 2);
    ctx.closePath();
    ctx.lineWidth = Math.max(2.5, r * 0.16);
    ctx.strokeStyle = '#F59E0B';
    ctx.stroke();

    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.32, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = '#F59E0B';
    ctx.fill();
    ctx.restore();
  }

  if (buffs.turbo || speedFactor > 0.78) {
    ctx.save();
    const alpha = buffs.turbo ? 0.85 : (speedFactor - 0.78) * 2.2 + 0.18;
    ctx.globalAlpha = Math.min(0.95, alpha);
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.16, 0, Math.PI * 2);
    ctx.closePath();
    ctx.lineWidth = Math.max(2, r * 0.11);
    ctx.strokeStyle = options.themeAccentColor ?? '#38BDF8';
    ctx.stroke();
    ctx.restore();
  }

  if (buffs.vip) {
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.09, 0, Math.PI * 2);
    ctx.closePath();
    ctx.lineWidth = Math.max(1.5, r * 0.08);
    ctx.strokeStyle = '#FACC15';
    ctx.stroke();
    ctx.restore();
  }

  // Layer 3: Glossy glass/metallic sphere body.
  const bodyGrad = ctx.createRadialGradient(-r * 0.28, -r * 0.3, r * 0.12, 0, 0, r);
  bodyGrad.addColorStop(0, state.palette.primary);
  bodyGrad.addColorStop(0.68, state.palette.dark);
  bodyGrad.addColorStop(1, '#0B1220');

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // Layer 4: Rotating orientation stripe clipped to marble circle.
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  ctx.rotate(angleRad);
  ctx.globalAlpha = 0.42;
  ctx.strokeStyle = state.palette.primary;
  ctx.lineWidth = Math.max(2, r * 0.22);
  ctx.beginPath();
  ctx.moveTo(-r * 1.05, -r * 0.22);
  ctx.lineTo(r * 1.05, r * 0.22);
  ctx.stroke();

  ctx.globalAlpha = 0.28;
  ctx.strokeStyle = '#F8FAFC';
  ctx.lineWidth = Math.max(1.25, r * 0.08);
  ctx.beginPath();
  ctx.moveTo(-r * 1.05, -r * 0.22);
  ctx.lineTo(r * 1.05, r * 0.22);
  ctx.stroke();
  ctx.restore();

  // Outer contrast rim framing the marble.
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.lineWidth = Math.max(1.5, r * 0.09);
  ctx.strokeStyle = '#0B1220';
  ctx.stroke();

  // Layer 5: Upright monogram core.
  const coreRadius = r * 0.62;
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, coreRadius, 0, Math.PI * 2);
  ctx.closePath();

  if (state.badgeCanvas) {
    ctx.clip();
    ctx.drawImage(
      state.badgeCanvas,
      -coreRadius,
      -coreRadius,
      coreRadius * 2,
      coreRadius * 2
    );
  } else {
    ctx.fillStyle = state.palette.dark;
    ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.055);
    ctx.strokeStyle = state.palette.primary;
    ctx.stroke();

    const safeMonogram = state.monogram.trim().length > 0 ? state.monogram.trim() : '?';
    const fontSize = Math.max(8, Math.round(coreRadius * (safeMonogram.length > 1 ? 0.92 : 1.12)));
    ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = MONOGRAM_TEXT_COLOR;
    ctx.fillText(safeMonogram, 0, 1);
  }
  ctx.restore();

  // Layer 6: Top-left radial specular glass highlight.
  if (showSpecular) {
    ctx.save();
    const specX = -r * 0.34;
    const specY = -r * 0.36;
    const specRadius = r * 0.44;
    const specGrad = ctx.createRadialGradient(specX, specY, r * 0.04, specX, specY, specRadius);
    specGrad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
    specGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.2)');
    specGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = specGrad;
    ctx.beginPath();
    ctx.arc(specX, specY, specRadius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Optional crown/laurel indicator dot when finished.
  if (buffs.finished) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, -r * 1.18, Math.max(3, r * 0.2), 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = '#FACC15';
    ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.06);
    ctx.strokeStyle = '#0B1220';
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}
