export interface BeySpriteRenderState {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly spinAngleRad: number;
  readonly spinFactor: number;
  readonly hitFlash?: number;
  readonly palette: {
    readonly primary: string;
    readonly dark: string;
    readonly glow: string;
    readonly text: string;
  };
  readonly monogram: string;
  readonly badgeCanvas?: CanvasImageSource;
  readonly isChampion?: boolean;
}

export interface BeySpriteRenderOptions {
  readonly themeAccentColor?: string;
  readonly showTrail?: boolean;
  readonly showShadow?: boolean;
}

const THREE_BLADE_STEP = (Math.PI * 2) / 3;

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

export function renderBeySprite(
  ctx: CanvasRenderingContext2D,
  state: BeySpriteRenderState,
  options: BeySpriteRenderOptions = {}
): void {
  const r = Math.max(8, state.radius);
  const spinFactor = clampUnit(state.spinFactor);
  const hitFlash = clampUnit(state.hitFlash ?? 0);
  const showTrail = options.showTrail ?? true;
  const showShadow = options.showShadow ?? true;

  ctx.save();
  ctx.translate(state.x, state.y);

  // Layer 1: Ground shadow and optional champion/high-RPM aura glow.
  if (showShadow) {
    ctx.save();
    const shadowGrad = ctx.createRadialGradient(0, r * 0.16, r * 0.2, 0, r * 0.16, r * 1.18);
    shadowGrad.addColorStop(0, 'rgba(2, 6, 23, 0.55)');
    shadowGrad.addColorStop(0.7, 'rgba(2, 6, 23, 0.22)');
    shadowGrad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.arc(0, r * 0.16, r * 1.18, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  if (state.isChampion || spinFactor > 0.8) {
    ctx.save();
    ctx.globalAlpha = state.isChampion ? 0.85 : (spinFactor - 0.8) * 2.5 + 0.2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.14, 0, Math.PI * 2);
    ctx.closePath();
    ctx.lineWidth = Math.max(2, r * (state.isChampion ? 0.085 : 0.055));
    ctx.strokeStyle = options.themeAccentColor ?? state.palette.glow;
    ctx.stroke();
    ctx.restore();
  }

  // Layer 2: Spin-velocity trail arcs (3-way 120 deg symmetry).
  if (showTrail && spinFactor > 0.15) {
    const trailSpan = 0.35 + spinFactor * 0.95;
    const trailAlpha = 0.18 + spinFactor * 0.42;

    ctx.save();
    ctx.rotate(state.spinAngleRad);
    ctx.globalAlpha = trailAlpha;
    ctx.strokeStyle = options.themeAccentColor ?? state.palette.glow;
    ctx.lineWidth = Math.max(2, r * 0.11);
    ctx.lineCap = 'round';

    for (let i = 0; i < 3; i += 1) {
      const tipAngle = i * THREE_BLADE_STEP;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.02, tipAngle - trailSpan, tipAngle);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Layer 3: Outer metallic Weight Disk (beveled ring + 3 directional sweep notches).
  ctx.save();
  ctx.rotate(state.spinAngleRad);

  const diskGrad = ctx.createRadialGradient(0, 0, r * 0.42, 0, 0, r * 0.96);
  diskGrad.addColorStop(0, '#1E293B');
  diskGrad.addColorStop(0.55, '#64748B');
  diskGrad.addColorStop(0.85, '#E2E8F0');
  diskGrad.addColorStop(1, '#334155');

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = diskGrad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, r * 0.045);
  ctx.strokeStyle = '#0B1220';
  ctx.stroke();

  // 3 metallic sweep notches at 120 deg intervals.
  ctx.fillStyle = '#0F172A';
  for (let i = 0; i < 3; i += 1) {
    ctx.save();
    ctx.rotate(i * THREE_BLADE_STEP);
    ctx.beginPath();
    ctx.moveTo(r * 0.78, -r * 0.11);
    ctx.lineTo(r * 0.97, -r * 0.03);
    ctx.lineTo(r * 0.93, r * 0.12);
    ctx.lineTo(r * 0.76, r * 0.08);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Layer 4: Inner 3-Blade Attack Ring (player hue + dark contrast stroke).
  const contrastStroke = Math.max(1.5, r * 0.045);
  for (let i = 0; i < 3; i += 1) {
    ctx.save();
    ctx.rotate(i * THREE_BLADE_STEP);

    ctx.beginPath();
    ctx.moveTo(r * 0.34, -r * 0.14);
    ctx.quadraticCurveTo(r * 0.68, -r * 0.48, r * 0.9, -r * 0.12);
    ctx.quadraticCurveTo(r * 0.76, r * 0.24, r * 0.36, r * 0.18);
    ctx.closePath();
    ctx.fillStyle = state.palette.primary;
    ctx.fill();
    ctx.lineWidth = contrastStroke;
    ctx.strokeStyle = '#0B1220';
    ctx.stroke();

    // Inner bevel accent ridge for each blade.
    ctx.beginPath();
    ctx.moveTo(r * 0.42, -r * 0.08);
    ctx.quadraticCurveTo(r * 0.65, -r * 0.28, r * 0.78, -r * 0.06);
    ctx.lineWidth = Math.max(1, r * 0.04);
    ctx.strokeStyle = state.palette.dark;
    ctx.stroke();

    ctx.restore();
  }

  ctx.restore();

  // Layer 5: Center Bit Chip (counter-rotated / upright so monogram stays legible).
  const chipRadius = r * 0.38;
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, chipRadius, 0, Math.PI * 2);
  ctx.closePath();

  if (state.badgeCanvas) {
    ctx.clip();
    ctx.drawImage(
      state.badgeCanvas,
      -chipRadius,
      -chipRadius,
      chipRadius * 2,
      chipRadius * 2
    );
  } else {
    ctx.fillStyle = state.palette.dark;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, r * 0.05);
    ctx.strokeStyle = state.palette.primary;
    ctx.stroke();

    const safeMonogram = state.monogram.length > 0 ? state.monogram : '?';
    const fontSize = Math.round(chipRadius * (safeMonogram.length > 1 ? 0.95 : 1.15));
    ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = state.palette.text;
    ctx.fillText(safeMonogram, 0, 1);
  }
  ctx.restore();

  // Crisp outer ring framing the Bit Chip.
  ctx.beginPath();
  ctx.arc(0, 0, chipRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.lineWidth = Math.max(1.25, r * 0.038);
  ctx.strokeStyle = '#0B1220';
  ctx.stroke();

  // Layer 6: Hit-flash / clash highlight overlay.
  if (hitFlash > 0) {
    ctx.save();
    const flashGrad = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 1.1);
    flashGrad.addColorStop(0, `rgba(255, 255, 255, ${hitFlash * 0.75})`);
    flashGrad.addColorStop(0.65, `rgba(255, 248, 220, ${hitFlash * 0.35})`);
    flashGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = flashGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.1, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, r * (1.02 + hitFlash * 0.16), 0, Math.PI * 2);
    ctx.closePath();
    ctx.lineWidth = Math.max(1.5, r * 0.055 * hitFlash);
    ctx.strokeStyle = `rgba(255, 255, 255, ${hitFlash * 0.85})`;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}
