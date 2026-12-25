import type { UserIdentity } from '../../sdk-wearetik/src/types.js';

export interface UserColorPalette {
  readonly hue: number;
  readonly primary: string;
  readonly dark: string;
  readonly glow: string;
  readonly text: string;
}

export interface CanvasContextLike {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  beginPath(): void;
  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean
  ): void;
  closePath(): void;
  fill(): void;
  stroke(): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  save(): void;
  restore(): void;
}

export interface CanvasLike {
  width: number;
  height: number;
  getContext(contextId: '2d'): CanvasContextLike | null;
}

export interface AvatarBadgeEntry {
  readonly key: string;
  readonly uniqueId: string;
  readonly monogram: string;
  readonly palette: UserColorPalette;
  readonly sizePx: number;
  readonly canvas: CanvasLike | null;
}

export interface AvatarCacheOptions {
  readonly maxEntries?: number;
  readonly defaultSizePx?: number;
  readonly createCanvas?: (width: number, height: number) => CanvasLike;
}

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const FALLBACK_HUE = 210;
const USABLE_CHAR_REGEX = /[\p{L}\p{N}\p{Extended_Pictographic}]/gu;

function normalizeUniqueId(uniqueId: string): string {
  return uniqueId.trim().toLowerCase();
}

export function hashUniqueIdToHue(uniqueId: string): number {
  const normalized = normalizeUniqueId(uniqueId);
  if (normalized.length === 0) {
    return FALLBACK_HUE;
  }

  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME);
  }

  return (hash >>> 0) % 360;
}

export function getUserColorPalette(uniqueId: string): UserColorPalette {
  const hue = hashUniqueIdToHue(uniqueId);
  // Bit Chip backgrounds use palette.dark (L=28%), so light ink preserves contrast across all hues.
  const text = '#F8FAFC';

  return {
    hue,
    primary: `hsl(${hue}, 82%, 56%)`,
    dark: `hsl(${hue}, 78%, 28%)`,
    glow: `hsla(${hue}, 92%, 66%, 0.45)`,
    text,
  };
}

function extractUsableGraphemes(token: string): string[] {
  const matches = token.match(USABLE_CHAR_REGEX);
  return matches ? Array.from(matches) : [];
}

export function extractMonogram(input: string): string {
  const stripped = input.trim().replace(/^@+/, '').trim();
  if (stripped.length === 0) {
    return '?';
  }

  const rawTokens = stripped
    .split(/[\s_.\-]+/)
    .map((token) => extractUsableGraphemes(token))
    .filter((chars) => chars.length > 0);

  if (rawTokens.length === 0) {
    return '?';
  }

  if (rawTokens.length >= 2) {
    const first = rawTokens[0]?.[0] ?? '';
    const second = rawTokens[1]?.[0] ?? '';
    const combined = `${first}${second}`.toUpperCase();
    return combined.length > 0 ? combined : '?';
  }

  const singleChars = rawTokens[0] ?? [];
  const monogram = singleChars.slice(0, 2).join('').toUpperCase();
  return monogram.length > 0 ? monogram : '?';
}

function defaultCanvasFactory(width: number, height: number): CanvasLike | null {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas as unknown as CanvasLike;
  }
  return null;
}

function renderMonogramBadge(
  canvas: CanvasLike,
  sizePx: number,
  monogram: string,
  palette: UserColorPalette
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  const cx = sizePx / 2;
  const cy = sizePx / 2;
  const radius = sizePx * 0.48;
  const strokeWidth = Math.max(2, sizePx * 0.08);

  ctx.save();
  ctx.clearRect(0, 0, sizePx, sizePx);

  ctx.beginPath();
  ctx.arc(cx, cy, radius - strokeWidth / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = palette.dark;
  ctx.fill();
  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = palette.primary;
  ctx.stroke();

  const fontSize = Math.round(sizePx * (monogram.length > 1 ? 0.38 : 0.46));
  ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.text;
  ctx.fillText(monogram, cx, cy + 1);

  ctx.restore();
}

export class AvatarCache {
  private readonly maxEntries: number;
  private readonly defaultSizePx: number;
  private readonly createCanvas: (width: number, height: number) => CanvasLike | null;
  private readonly entries = new Map<string, AvatarBadgeEntry>();

  constructor(options: AvatarCacheOptions = {}) {
    const maxEntries = options.maxEntries ?? 128;
    const defaultSizePx = options.defaultSizePx ?? 64;

    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.defaultSizePx = Math.max(16, Math.floor(defaultSizePx));
    this.createCanvas = options.createCanvas ?? defaultCanvasFactory;
  }

  get size(): number {
    return this.entries.size;
  }

  getOrCreate(user: UserIdentity, sizePx: number = this.defaultSizePx): AvatarBadgeEntry {
    const normalizedId = normalizeUniqueId(user.uniqueId);
    const resolvedSize = Math.max(16, Math.floor(sizePx));
    const key = `${normalizedId}:${resolvedSize}`;

    const cached = this.entries.get(key);
    if (cached) {
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached;
    }

    const monogramSource = user.displayName.trim().length > 0 ? user.displayName : user.uniqueId;
    const monogram = extractMonogram(monogramSource);
    const palette = getUserColorPalette(user.uniqueId);

    const canvas = this.createCanvas(resolvedSize, resolvedSize);
    if (canvas) {
      canvas.width = resolvedSize;
      canvas.height = resolvedSize;
      renderMonogramBadge(canvas, resolvedSize, monogram, palette);
    }

    const entry: AvatarBadgeEntry = {
      key,
      uniqueId: normalizedId,
      monogram,
      palette,
      sizePx: resolvedSize,
      canvas,
    };

    this.entries.set(key, entry);
    this.evictIfNeeded();
    return entry;
  }

  peek(uniqueId: string, sizePx: number = this.defaultSizePx): AvatarBadgeEntry | undefined {
    const normalizedId = normalizeUniqueId(uniqueId);
    const resolvedSize = Math.max(16, Math.floor(sizePx));
    const key = `${normalizedId}:${resolvedSize}`;
    return this.entries.get(key);
  }

  clear(): void {
    this.entries.clear();
  }

  private evictIfNeeded(): void {
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
  }
}
