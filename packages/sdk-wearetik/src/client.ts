import { createEventNormalizer } from './normalizer.js';
import { createEventThrottler } from './throttler.js';
import {
  isLocalWsEndpoint,
  type GameConnectionStatus,
  type GameInputEvent,
  type WeareTikClientOptions,
  type WebSocketFactory,
  type WebSocketLike,
} from './types.js';

export interface WeareTikClient {
  connect(): void;
  close(reason?: string): void;
  dispose(): void;
  flush(): GameInputEvent[];
  onEvent(listener: (event: GameInputEvent) => void): () => void;
  getStatus(): GameConnectionStatus;
}

const DEFAULT_WS_URL = 'ws://127.0.0.1:8080/ws';
const DEFAULT_INITIAL_RECONNECT_MS = 500;
const DEFAULT_MAX_RECONNECT_MS = 15_000;
const DEFAULT_BACKOFF_FACTOR = 2;
const DEFAULT_JITTER_RATIO = 0.2;

function defaultWebSocketFactory(url: string): WebSocketLike {
  const GlobalWs = (globalThis as { WebSocket?: new (target: string) => WebSocketLike }).WebSocket;
  if (!GlobalWs) {
    throw new Error('No WebSocket implementation available. Provide options.webSocketFactory.');
  }
  return new GlobalWs(url);
}

export function createWeareTikClient(options: WeareTikClientOptions = {}): WeareTikClient {
  const url = options.url ?? DEFAULT_WS_URL;
  const allowNonLocalUrl = options.allowNonLocalUrl ?? false;

  if (!allowNonLocalUrl && !isLocalWsEndpoint(url)) {
    throw new Error(
      `Refusing non-local WebSocket endpoint "${url}". Default to ws://127.0.0.1:8080/ws or set allowNonLocalUrl: true explicitly.`
    );
  }

  const webSocketFactory: WebSocketFactory = options.webSocketFactory ?? defaultWebSocketFactory;
  const initialReconnectMs = Math.max(1, options.initialReconnectMs ?? DEFAULT_INITIAL_RECONNECT_MS);
  const maxReconnectMs = Math.max(initialReconnectMs, options.maxReconnectMs ?? DEFAULT_MAX_RECONNECT_MS);
  const backoffFactor = Math.max(1, options.backoffFactor ?? DEFAULT_BACKOFF_FACTOR);
  const jitterRatio = Math.min(1, Math.max(0, options.jitterRatio ?? DEFAULT_JITTER_RATIO));
  const maxRetries = options.maxRetries ?? Number.POSITIVE_INFINITY;
  const random = options.random ?? (() => Math.random());
  const nowMs = options.nowMs ?? (() => Date.now());

  const onDrop = options.onDrop ?? options.normalizer?.onDrop;
  const normalizer = createEventNormalizer({
    ...options.normalizer,
    ...(onDrop ? { onDrop } : {}),
  });

  const listeners = new Set<(event: GameInputEvent) => void>();
  if (options.onEvent) {
    listeners.add(options.onEvent);
  }

  let status: GameConnectionStatus = 'closed';
  let socket: WebSocketLike | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let stateSeq = 0;
  let closedByUser = false;
  let disposed = false;

  function dispatchToListeners(event: GameInputEvent): void {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch (err) {
        onDrop?.('listener_error', err);
      }
    }
  }

  const throttler = createEventThrottler(dispatchToListeners, {
    ...options.throttler,
    nowMs: options.throttler?.nowMs ?? nowMs,
  });

  function emitConnectionState(nextStatus: GameConnectionStatus, reason?: string): void {
    if (status === nextStatus && reason === undefined) {
      return;
    }
    status = nextStatus;
    stateSeq += 1;
    const event: GameInputEvent = {
      kind: 'connection_state',
      eventId: `conn:${stateSeq}:${nowMs()}`,
      timestampMs: nowMs(),
      status: nextStatus,
      ...(reason !== undefined ? { reason } : {}),
    };
    dispatchToListeners(event);
  }

  function clearReconnectTimer(): void {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function detachAndCloseSocket(code?: number, reason?: string): void {
    const active = socket;
    socket = null;
    if (!active) {
      return;
    }
    active.onopen = null;
    active.onmessage = null;
    active.onerror = null;
    active.onclose = null;
    try {
      active.close(code, reason);
    } catch {
      // Ignore errors thrown while closing an already closed socket.
    }
  }

  function computeReconnectDelayMs(currentAttempt: number): number {
    const base = Math.min(maxReconnectMs, initialReconnectMs * backoffFactor ** currentAttempt);
    const jitterOffset = (random() * 2 - 1) * jitterRatio * base;
    return Math.max(0, Math.round(base + jitterOffset));
  }

  function scheduleReconnect(reason?: string): void {
    if (closedByUser || disposed || reconnectTimer !== null) {
      return;
    }

    if (attempt >= maxRetries) {
      emitConnectionState('closed', 'max_retries_exceeded');
      return;
    }

    const delayMs = computeReconnectDelayMs(attempt);
    attempt += 1;
    emitConnectionState('reconnecting', reason ?? `retry_in_${delayMs}ms`);

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!closedByUser && !disposed) {
        openSocket(true);
      }
    }, delayMs);
  }

  function openSocket(isReconnect: boolean): void {
    if (closedByUser || disposed) {
      return;
    }

    clearReconnectTimer();
    detachAndCloseSocket();

    if (!isReconnect) {
      emitConnectionState('connecting');
    }

    let nextSocket: WebSocketLike;
    try {
      nextSocket = webSocketFactory(url);
    } catch (err) {
      onDrop?.('socket_create_error', err);
      scheduleReconnect('socket_create_error');
      return;
    }

    socket = nextSocket;

    nextSocket.onopen = () => {
      if (socket !== nextSocket || closedByUser || disposed) {
        return;
      }
      attempt = 0;
      emitConnectionState('open');
    };

    nextSocket.onmessage = (msg) => {
      if (socket !== nextSocket || disposed) {
        return;
      }
      const events = normalizer.parseAndNormalize(msg.data);
      for (const event of events) {
        throttler.push(event);
      }
    };

    nextSocket.onerror = (err) => {
      if (socket !== nextSocket || disposed) {
        return;
      }
      onDrop?.('socket_error', err);
    };

    nextSocket.onclose = (ev) => {
      if (socket !== nextSocket) {
        return;
      }
      socket = null;
      if (closedByUser || disposed) {
        emitConnectionState('closed', ev?.reason);
        return;
      }
      scheduleReconnect(ev?.reason);
    };
  }

  function connect(): void {
    if (disposed) {
      return;
    }
    if (socket !== null && (status === 'connecting' || status === 'open')) {
      return;
    }
    closedByUser = false;
    attempt = 0;
    openSocket(false);
  }

  function close(reason?: string): void {
    if (disposed) {
      return;
    }
    closedByUser = true;
    clearReconnectTimer();
    detachAndCloseSocket(1000, reason);
    if (status !== 'closed') {
      emitConnectionState('closed', reason);
    }
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    closedByUser = true;
    clearReconnectTimer();
    detachAndCloseSocket(1000, 'disposed');
    throttler.dispose();
    if (status !== 'closed') {
      emitConnectionState('closed', 'disposed');
    }
    listeners.clear();
  }

  function flush(): GameInputEvent[] {
    return throttler.flush();
  }

  function onEvent(listener: (event: GameInputEvent) => void): () => void {
    if (disposed) {
      return () => {};
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function getStatus(): GameConnectionStatus {
    return status;
  }

  return {
    connect,
    close,
    dispose,
    flush,
    onEvent,
    getStatus,
  };
}
