import type {
  GameInputEvent,
  NormalizedTrafficEvent,
  RawLikeSignal,
  ThrottlerOptions,
} from './types.js';

export interface EventThrottlerStats {
  readonly seenCount: number;
  readonly pendingLikes: number;
  readonly cooldownCount: number;
}

export interface EventThrottler {
  push(event: NormalizedTrafficEvent): boolean;
  flush(): GameInputEvent[];
  dispose(): void;
  getStats(): EventThrottlerStats;
}

interface PendingLikeBatch {
  roomId: string;
  firstTimestampMs: number;
  lastTimestampMs: number;
  likeCount: number;
  totalLikes: number;
  contributors: Set<string>;
}

const DEFAULT_LIKE_BATCH_WINDOW_MS = 300;
const DEFAULT_CHAT_SPAWN_COOLDOWN_MS = 3000;
const DEFAULT_MAX_SEEN_IDS = 2048;
const DEFAULT_DEDUPE_TTL_MS = 60_000;
const DEFAULT_MAX_COOLDOWN_ENTRIES = 2048;

export function createEventThrottler(
  onEmit: (event: GameInputEvent) => void,
  options: ThrottlerOptions = {}
): EventThrottler {
  const likeBatchWindowMs = Math.max(1, Math.floor(options.likeBatchWindowMs ?? DEFAULT_LIKE_BATCH_WINDOW_MS));
  const chatSpawnCooldownMs = Math.max(0, Math.floor(options.chatSpawnCooldownMs ?? DEFAULT_CHAT_SPAWN_COOLDOWN_MS));
  const maxSeenIds = Math.max(1, Math.floor(options.maxSeenIds ?? DEFAULT_MAX_SEEN_IDS));
  const dedupeTtlMs = Math.max(1, Math.floor(options.dedupeTtlMs ?? DEFAULT_DEDUPE_TTL_MS));
  const maxCooldownEntries = Math.max(1, Math.floor(options.maxCooldownEntries ?? DEFAULT_MAX_COOLDOWN_ENTRIES));
  const nowMs = options.nowMs ?? (() => Date.now());

  const seenIds = new Map<string, number>();
  const spawnCooldowns = new Map<string, number>();

  let pendingBatch: PendingLikeBatch | null = null;
  let batchTimer: ReturnType<typeof setTimeout> | null = null;
  let windowSeq = 0;
  let disposed = false;

  function pruneSeenIds(now: number): void {
    for (const [id, expiresAt] of seenIds) {
      if (expiresAt <= now) {
        seenIds.delete(id);
      }
    }
    while (seenIds.size > maxSeenIds) {
      const oldestKey = seenIds.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      seenIds.delete(oldestKey);
    }
  }

  function recordEventIdIfNew(eventId: string, now: number): boolean {
    const existingExpiry = seenIds.get(eventId);
    if (existingExpiry !== undefined) {
      seenIds.delete(eventId);
      if (existingExpiry > now) {
        // Refresh LRU recency for active duplicate.
        seenIds.set(eventId, existingExpiry);
        return false;
      }
    }

    seenIds.set(eventId, now + dedupeTtlMs);
    if (seenIds.size > maxSeenIds) {
      pruneSeenIds(now);
    }
    return true;
  }

  function pruneCooldowns(now: number): void {
    for (const [userKey, nextAllowedAt] of spawnCooldowns) {
      if (nextAllowedAt <= now) {
        spawnCooldowns.delete(userKey);
      }
    }
    while (spawnCooldowns.size > maxCooldownEntries) {
      const oldestKey = spawnCooldowns.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      spawnCooldowns.delete(oldestKey);
    }
  }

  function checkAndSetSpawnCooldown(uniqueId: string, now: number): boolean {
    if (chatSpawnCooldownMs === 0) {
      return true;
    }

    const userKey = uniqueId.trim().toLowerCase();
    const nextAllowedAt = spawnCooldowns.get(userKey);
    if (nextAllowedAt !== undefined && nextAllowedAt > now) {
      return false;
    }

    if (nextAllowedAt !== undefined) {
      spawnCooldowns.delete(userKey);
    }
    spawnCooldowns.set(userKey, now + chatSpawnCooldownMs);
    if (spawnCooldowns.size > maxCooldownEntries) {
      pruneCooldowns(now);
    }
    return true;
  }

  function clearBatchTimer(): void {
    if (batchTimer !== null) {
      clearTimeout(batchTimer);
      batchTimer = null;
    }
  }

  function flushLikeBatch(): GameInputEvent | null {
    clearBatchTimer();
    if (!pendingBatch) {
      return null;
    }

    const batch = pendingBatch;
    pendingBatch = null;
    windowSeq += 1;

    const event: GameInputEvent = {
      kind: 'arena_like_batch',
      eventId: `like-batch:${windowSeq}:${batch.lastTimestampMs}`,
      roomId: batch.roomId,
      timestampMs: batch.lastTimestampMs,
      likeCount: batch.likeCount,
      totalLikes: batch.totalLikes,
      contributors: Array.from(batch.contributors),
    };

    onEmit(event);
    return event;
  }

  function queueLike(event: RawLikeSignal): void {
    if (!pendingBatch) {
      pendingBatch = {
        roomId: event.roomId,
        firstTimestampMs: event.timestampMs,
        lastTimestampMs: event.timestampMs,
        likeCount: event.likeCount,
        totalLikes: event.totalLikes,
        contributors: new Set<string>([event.uniqueId]),
      };
    } else {
      pendingBatch.lastTimestampMs = Math.max(pendingBatch.lastTimestampMs, event.timestampMs);
      pendingBatch.likeCount += event.likeCount;
      pendingBatch.totalLikes = Math.max(pendingBatch.totalLikes, event.totalLikes);
      pendingBatch.contributors.add(event.uniqueId);
    }

    if (batchTimer === null) {
      batchTimer = setTimeout(() => {
        batchTimer = null;
        if (!disposed) {
          flushLikeBatch();
        }
      }, likeBatchWindowMs);
    }
  }

  function push(event: NormalizedTrafficEvent): boolean {
    if (disposed) {
      return false;
    }

    if (event.kind === 'connection_state') {
      onEmit(event);
      return true;
    }

    const now = nowMs();
    if (!recordEventIdIfNew(event.eventId, now)) {
      return false;
    }

    if (event.kind === 'raw_like') {
      queueLike(event);
      return true;
    }

    if (event.kind === 'spawn_player') {
      if (!checkAndSetSpawnCooldown(event.uniqueId, now)) {
        return false;
      }
      onEmit(event);
      return true;
    }

    // arena_gift and already-batched arena_like_batch pass straight through after dedupe.
    onEmit(event);
    return true;
  }

  function flush(): GameInputEvent[] {
    if (disposed) {
      return [];
    }
    const emitted = flushLikeBatch();
    return emitted ? [emitted] : [];
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    clearBatchTimer();
    pendingBatch = null;
    seenIds.clear();
    spawnCooldowns.clear();
  }

  function getStats(): EventThrottlerStats {
    return {
      seenCount: seenIds.size,
      pendingLikes: pendingBatch ? pendingBatch.likeCount : 0,
      cooldownCount: spawnCooldowns.size,
    };
  }

  return {
    push,
    flush,
    dispose,
    getStats,
  };
}
