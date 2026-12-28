export interface QueuedMarbleEntrant {
  readonly uniqueId: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
  readonly vip: boolean;
  readonly enqueuedAtMs: number;
}

export interface MarbleQueueStats {
  readonly size: number;
  readonly maxQueueSize: number;
  readonly enqueued: number;
  readonly deduped: number;
  readonly promoted: number;
  readonly droppedOverflow: number;
}

export interface MarbleQueueOptions {
  readonly maxQueueSize?: number;
}

export type EnqueueResult = 'enqueued' | 'deduped' | 'dropped';
export type PriorityEnqueueResult = 'enqueued' | 'promoted' | 'evicted_and_enqueued';

function normalizeId(uniqueId: string): string {
  return uniqueId.trim().toLowerCase();
}

export class MarblePlayerQueue {
  private readonly maxQueueSize: number;
  private readonly items: QueuedMarbleEntrant[] = [];
  private readonly indexById = new Set<string>();

  private enqueuedCount = 0;
  private dedupedCount = 0;
  private promotedCount = 0;
  private droppedOverflowCount = 0;

  constructor(options: MarbleQueueOptions = {}) {
    const rawMax = options.maxQueueSize ?? 128;
    this.maxQueueSize = Math.max(1, Math.floor(Number.isFinite(rawMax) ? rawMax : 128));
  }

  get size(): number {
    return this.items.length;
  }

  has(uniqueId: string): boolean {
    const key = normalizeId(uniqueId);
    if (key.length === 0) {
      return false;
    }
    return this.indexById.has(key);
  }

  enqueue(entrant: QueuedMarbleEntrant): EnqueueResult {
    const key = normalizeId(entrant.uniqueId);
    if (key.length === 0) {
      return 'dropped';
    }

    if (this.indexById.has(key)) {
      this.dedupedCount += 1;
      return 'deduped';
    }

    if (this.items.length >= this.maxQueueSize) {
      this.droppedOverflowCount += 1;
      return 'dropped';
    }

    this.items.push({
      uniqueId: key,
      displayName: entrant.displayName.trim() || key,
      avatarUrl: entrant.avatarUrl,
      vip: entrant.vip,
      enqueuedAtMs: entrant.enqueuedAtMs,
    });
    this.indexById.add(key);
    this.enqueuedCount += 1;
    return 'enqueued';
  }

  enqueuePriority(entrant: QueuedMarbleEntrant): PriorityEnqueueResult {
    const key = normalizeId(entrant.uniqueId);
    if (key.length === 0) {
      return 'enqueued';
    }

    if (this.indexById.has(key)) {
      const existingIndex = this.items.findIndex((item) => item.uniqueId === key);
      if (existingIndex >= 0) {
        const [existing] = this.items.splice(existingIndex, 1);
        if (existing) {
          const promoted: QueuedMarbleEntrant = {
            ...existing,
            displayName: entrant.displayName.trim() || existing.displayName,
            avatarUrl: entrant.avatarUrl ?? existing.avatarUrl,
            vip: true,
          };
          this.items.unshift(promoted);
          this.promotedCount += 1;
        }
      }
      return 'promoted';
    }

    let evicted = false;
    if (this.items.length >= this.maxQueueSize) {
      let evictIndex = -1;
      for (let i = this.items.length - 1; i >= 0; i -= 1) {
        if (!this.items[i]!.vip) {
          evictIndex = i;
          break;
        }
      }
      if (evictIndex < 0) {
        evictIndex = this.items.length - 1;
      }
      const [removed] = this.items.splice(evictIndex, 1);
      if (removed) {
        this.indexById.delete(removed.uniqueId);
        this.droppedOverflowCount += 1;
        evicted = true;
      }
    }

    this.items.unshift({
      uniqueId: key,
      displayName: entrant.displayName.trim() || key,
      avatarUrl: entrant.avatarUrl,
      vip: true,
      enqueuedAtMs: entrant.enqueuedAtMs,
    });
    this.indexById.add(key);
    this.enqueuedCount += 1;
    return evicted ? 'evicted_and_enqueued' : 'enqueued';
  }

  dequeue(count: number): QueuedMarbleEntrant[] {
    const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
    if (n === 0 || this.items.length === 0) {
      return [];
    }
    const pulled = this.items.splice(0, Math.min(n, this.items.length));
    for (const item of pulled) {
      this.indexById.delete(item.uniqueId);
    }
    return pulled;
  }

  peekAll(): readonly QueuedMarbleEntrant[] {
    return [...this.items];
  }

  clear(): void {
    this.items.length = 0;
    this.indexById.clear();
  }

  getStats(): MarbleQueueStats {
    return {
      size: this.items.length,
      maxQueueSize: this.maxQueueSize,
      enqueued: this.enqueuedCount,
      deduped: this.dedupedCount,
      promoted: this.promotedCount,
      droppedOverflow: this.droppedOverflowCount,
    };
  }
}
