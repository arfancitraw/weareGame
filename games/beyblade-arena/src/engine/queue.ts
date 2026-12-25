export interface QueuedPlayer {
  readonly uniqueId: string;
  readonly nickname: string;
  readonly avatarUrl?: string;
  readonly enqueuedAtMs: number;
}

export type EnqueueResult =
  | { readonly ok: true; readonly position: number }
  | { readonly ok: false; readonly reason: 'duplicate' | 'full' | 'invalid_id' };

export interface WaitingQueueOptions {
  readonly maxQueueSize?: number;
}

export interface WaitingQueue {
  enqueue(player: QueuedPlayer): EnqueueResult;
  dequeueNext(): QueuedPlayer | undefined;
  dequeueMany(count: number): QueuedPlayer[];
  remove(uniqueId: string): boolean;
  hasPlayer(uniqueId: string): boolean;
  size(): number;
  getDroppedCount(): number;
  peekAll(): readonly QueuedPlayer[];
  clear(): void;
}

const DEFAULT_MAX_QUEUE_SIZE = 100;

function normalizeId(uniqueId: string): string {
  return uniqueId.trim().toLowerCase();
}

export function createWaitingQueue(options: WaitingQueueOptions = {}): WaitingQueue {
  const maxQueueSize = Math.max(1, Math.floor(options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE));
  const items: QueuedPlayer[] = [];
  const memberIds = new Set<string>();
  let droppedCount = 0;

  function enqueue(player: QueuedPlayer): EnqueueResult {
    const key = normalizeId(player.uniqueId);
    if (key.length === 0) {
      return { ok: false, reason: 'invalid_id' };
    }

    if (memberIds.has(key)) {
      return { ok: false, reason: 'duplicate' };
    }

    if (items.length >= maxQueueSize) {
      droppedCount += 1;
      return { ok: false, reason: 'full' };
    }

    const normalizedEntry: QueuedPlayer = {
      uniqueId: player.uniqueId.trim(),
      nickname: player.nickname.trim().length > 0 ? player.nickname.trim() : player.uniqueId.trim(),
      ...(player.avatarUrl ? { avatarUrl: player.avatarUrl } : {}),
      enqueuedAtMs: player.enqueuedAtMs,
    };

    items.push(normalizedEntry);
    memberIds.add(key);
    return { ok: true, position: items.length };
  }

  function dequeueNext(): QueuedPlayer | undefined {
    const next = items.shift();
    if (!next) {
      return undefined;
    }
    memberIds.delete(normalizeId(next.uniqueId));
    return next;
  }

  function dequeueMany(count: number): QueuedPlayer[] {
    const target = Math.max(0, Math.floor(count));
    const taken: QueuedPlayer[] = [];
    for (let i = 0; i < target && items.length > 0; i += 1) {
      const next = dequeueNext();
      if (next) {
        taken.push(next);
      }
    }
    return taken;
  }

  function remove(uniqueId: string): boolean {
    const key = normalizeId(uniqueId);
    if (!memberIds.has(key)) {
      return false;
    }
    const index = items.findIndex((item) => normalizeId(item.uniqueId) === key);
    if (index === -1) {
      memberIds.delete(key);
      return false;
    }
    items.splice(index, 1);
    memberIds.delete(key);
    return true;
  }

  function hasPlayer(uniqueId: string): boolean {
    return memberIds.has(normalizeId(uniqueId));
  }

  function size(): number {
    return items.length;
  }

  function getDroppedCount(): number {
    return droppedCount;
  }

  function peekAll(): readonly QueuedPlayer[] {
    return items.map((item) => ({ ...item }));
  }

  function clear(): void {
    items.length = 0;
    memberIds.clear();
  }

  return {
    enqueue,
    dequeueNext,
    dequeueMany,
    remove,
    hasPlayer,
    size,
    getDroppedCount,
    peekAll,
    clear,
  };
}
