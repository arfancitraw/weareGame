export const ARENA_THEME_IDS = [
  'default',
  'ice',
  'lava',
  'gravity',
  'storm',
] as const;

export type ArenaThemeId = (typeof ARENA_THEME_IDS)[number];

export type AssetPolicyTier = 'tier-1-procedural' | 'tier-2-commercial-safe';

export interface UserIdentity {
  readonly uniqueId: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
}

export interface WeareTikEventBase {
  readonly eventId: string;
  readonly receivedAtMs: number;
  readonly source: 'live' | 'replay';
  readonly user: UserIdentity;
}

export interface ChatEvent extends WeareTikEventBase {
  readonly type: 'chat';
  readonly message: string;
  readonly command?: string;
}

export interface LikeEvent extends WeareTikEventBase {
  readonly type: 'like';
  readonly likeCount: number;
  readonly totalLikeCount?: number;
}

export interface BatchedLikeContribution {
  readonly user: UserIdentity;
  readonly delta: number;
}

export interface BatchedLikeEvent {
  readonly type: 'batched_like';
  readonly windowStartMs: number;
  readonly windowEndMs: number;
  readonly totalDelta: number;
  readonly contributions: readonly BatchedLikeContribution[];
}

export interface GiftEvent extends WeareTikEventBase {
  readonly type: 'gift';
  readonly giftId: string;
  readonly giftName: string;
  readonly repeatCount: number;
  readonly diamondValue: number;
}

export type WeareTikEvent = ChatEvent | LikeEvent | BatchedLikeEvent | GiftEvent;

export interface GameManifestLimits {
  readonly maxActiveEntities: number;
  readonly likeBatchWindowMs: number;
  readonly maxQueuedPlayers: number;
  readonly targetFps: number;
}

export interface GameManifestViewport {
  readonly width: number;
  readonly height: number;
  readonly mode: 'browser-source';
}

export interface ExternalAssetRecord {
  readonly path: string;
  readonly source: string;
  readonly license: string;
  readonly url: string;
  readonly addedAt: string;
  readonly sha256: string;
}

export interface GameManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly wsEndpointDefault: string;
  readonly limits: GameManifestLimits;
  readonly viewport: GameManifestViewport;
  readonly themes: readonly ArenaThemeId[];
  readonly defaultTheme: ArenaThemeId;
  readonly assets: {
    readonly policyTier: AssetPolicyTier;
    readonly externalAssets: readonly ExternalAssetRecord[];
  };
}

export function isLocalWsEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'ws:') {
      return false;
    }
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

export function validateGameManifest(manifest: GameManifest): string[] {
  const errors: string[] = [];

  if (!manifest.id || manifest.id.trim().length === 0) {
    errors.push('Manifest id must be a non-empty string.');
  }
  if (!manifest.name || manifest.name.trim().length === 0) {
    errors.push('Manifest name must be a non-empty string.');
  }
  if (!manifest.version || manifest.version.trim().length === 0) {
    errors.push('Manifest version must be a non-empty string.');
  }

  if (!isLocalWsEndpoint(manifest.wsEndpointDefault)) {
    errors.push(
      `wsEndpointDefault must use loopback ws://127.0.0.1 or ws://localhost (received: ${manifest.wsEndpointDefault}).`
    );
  }

  const { maxActiveEntities, likeBatchWindowMs, maxQueuedPlayers, targetFps } = manifest.limits;
  if (!Number.isInteger(maxActiveEntities) || maxActiveEntities <= 0) {
    errors.push('limits.maxActiveEntities must be a positive integer.');
  }
  if (!Number.isInteger(likeBatchWindowMs) || likeBatchWindowMs <= 0) {
    errors.push('limits.likeBatchWindowMs must be a positive integer.');
  }
  if (!Number.isInteger(maxQueuedPlayers) || maxQueuedPlayers <= 0) {
    errors.push('limits.maxQueuedPlayers must be a positive integer.');
  }
  if (!Number.isInteger(targetFps) || targetFps <= 0) {
    errors.push('limits.targetFps must be a positive integer.');
  }

  if (manifest.viewport.width !== 1920 || manifest.viewport.height !== 1080) {
    errors.push('viewport dimensions must be 1920x1080.');
  }
  if (manifest.viewport.mode !== 'browser-source') {
    errors.push('viewport.mode must be "browser-source".');
  }

  if (manifest.themes.length === 0) {
    errors.push('themes must contain at least one theme id.');
  }
  if (!manifest.themes.includes(manifest.defaultTheme)) {
    errors.push(`defaultTheme "${manifest.defaultTheme}" must be listed in themes.`);
  }

  if (
    manifest.assets.policyTier === 'tier-1-procedural' &&
    manifest.assets.externalAssets.length > 0
  ) {
    errors.push('assets.externalAssets must be empty when policyTier is "tier-1-procedural".');
  }

  return errors;
}
