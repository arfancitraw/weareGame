import { createBgmSynth } from '../../../packages/game-kit/src/bgm-synth.js';
import type { AudioContextLike } from '../../../packages/game-kit/src/synth-audio.js';
import { createWeareTikClient, type WeareTikClient } from '../../../packages/sdk-wearetik/src/client.js';
import {
  isLocalWsEndpoint,
  type GameConnectionStatus,
  type GameInputEvent,
  type WebSocketFactory,
} from '../../../packages/sdk-wearetik/src/types.js';
import { createBeySfx } from './audio/bey-sfx.js';
import {
  type ArenaHudSnapshot,
  createArenaStateMachine,
} from './engine/arena-state.js';
import {
  type ArenaPoolStats,
  createArenaCanvasRenderer,
} from './render/arena-canvas.js';

const DEFAULT_WS_URL = 'ws://127.0.0.1:8080/ws';
const MAX_FRAME_DT_SEC = 0.05;

export function resolveLocalWsUrl(search: string, defaultUrl: string = DEFAULT_WS_URL): string {
  const safeDefault = isLocalWsEndpoint(defaultUrl) ? defaultUrl : DEFAULT_WS_URL;
  try {
    const params = new URLSearchParams(search);
    const candidate = params.get('ws');
    if (candidate && isLocalWsEndpoint(candidate)) {
      return candidate;
    }
  } catch {
    return safeDefault;
  }
  return safeDefault;
}

export interface BeybladeArenaBootstrapOptions {
  readonly wsUrl?: string;
  readonly muted?: boolean;
  readonly bgmEnabled?: boolean;
  readonly maxPlayers?: number;
  readonly lobbyWaitSec?: number;
  readonly layout?: 'landscape' | 'portrait';
  readonly solidBackground?: boolean;
  readonly ctx?: CanvasRenderingContext2D | null;
  readonly canvas?: HTMLCanvasElement | null;
  readonly webSocketFactory?: WebSocketFactory;
  readonly audioContext?: AudioContextLike | null;
  readonly rng?: () => number;
  readonly nowMs?: () => number;
  readonly autoConnect?: boolean;
  readonly autoStartLoop?: boolean;
  readonly onEvent?: (event: GameInputEvent) => void;
}

export interface BeybladeArenaApp {
  stepFrame(dtSec: number, timeMs?: number): ArenaHudSnapshot;
  setHidden(hidden: boolean): void;
  getSnapshot(): ArenaHudSnapshot;
  getPoolStats(): ArenaPoolStats;
  getConnectionStatus(): GameConnectionStatus;
  getClient(): WeareTikClient;
  dispose(): void;
}

declare global {
  interface Window {
    __BEYBLADE_ARENA__?: {
      readonly getSnapshot: () => ArenaHudSnapshot;
      readonly getPoolStats: () => ArenaPoolStats;
      readonly getConnectionStatus: () => GameConnectionStatus;
      readonly dispose: () => void;
    };
  }
}

export function bootstrapBeybladeArena(
  options: BeybladeArenaBootstrapOptions = {}
): BeybladeArenaApp {
  const search = typeof location !== 'undefined' ? location.search : '';
  const queryParams = (() => {
    try {
      return new URLSearchParams(search);
    } catch {
      return new URLSearchParams();
    }
  })();

  const wsUrl =
    options.wsUrl && isLocalWsEndpoint(options.wsUrl)
      ? options.wsUrl
      : resolveLocalWsUrl(search, DEFAULT_WS_URL);
  const muted = options.muted ?? queryParams.get('mute') === '1';
  const bgmEnabled = options.bgmEnabled ?? queryParams.get('bgm') !== '0';
  const layout: 'landscape' | 'portrait' =
    options.layout ?? (queryParams.get('layout') === 'portrait' ? 'portrait' : 'landscape');
  const parsedMax = Number(queryParams.get('max'));
  const maxActiveEntities = Math.max(
    2,
    Math.min(
      16,
      Math.floor(
        options.maxPlayers ?? (Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 16)
      )
    )
  );
  const parsedLobby = queryParams.has('lobby') ? Number(queryParams.get('lobby')) : NaN;
  const lobbyWaitSec = Math.max(
    0,
    Math.min(
      60,
      options.lobbyWaitSec ?? (Number.isFinite(parsedLobby) ? parsedLobby : 10)
    )
  );
  const solidBackground = options.solidBackground ?? queryParams.get('bg') === 'solid';

  const ctx: CanvasRenderingContext2D | null =
    options.ctx !== undefined
      ? options.ctx
      : options.canvas
        ? options.canvas.getContext('2d')
        : null;

  const sfx = createBeySfx({
    audioContext: options.audioContext,
    initialMuted: muted,
    nowMs: options.nowMs,
  });

  const bgm = createBgmSynth({
    audioContext: options.audioContext,
    initialMuted: muted,
    enabled: bgmEnabled,
    initialVolume: 0.42,
  });

  const arena = createArenaStateMachine({
    maxActiveEntities,
    maxQueueSize: 100,
    lobbyWaitSec,
    minPlayersToStart: 2,
    rng: options.rng,
    nowMs: options.nowMs,
  });

  const renderer = createArenaCanvasRenderer({
    maxSparks: 160,
    maxShockwaveRings: 8,
    solidBackground,
    layout,
    maxActiveEntities,
    maxQueueSize: 100,
  });

  const eventInbox: GameInputEvent[] = [];
  let hidden = false;
  let disposed = false;
  let rafId: number | null = null;
  let lastFrameMs: number | null = null;
  let unsubscribeClient: (() => void) | null = null;

  const client = createWeareTikClient({
    url: wsUrl,
    webSocketFactory: options.webSocketFactory,
    nowMs: options.nowMs,
    throttler: {
      likeBatchWindowMs: 300,
      nowMs: options.nowMs,
    },
  });

  function subscribeClient(): void {
    if (unsubscribeClient) {
      return;
    }
    unsubscribeClient = client.onEvent((event) => {
      eventInbox.push(event);
      options.onEvent?.(event);
    });
  }

  function stepFrame(dtSec: number, timeMs = 0): ArenaHudSnapshot {
    const safeDt = Math.min(MAX_FRAME_DT_SEC, Math.max(0, Number.isFinite(dtSec) ? dtSec : 0));

    if (eventInbox.length > 0) {
      const batch = eventInbox.splice(0, eventInbox.length);
      for (const event of batch) {
        arena.handleEvent(event);
      }
    }

    const output = arena.step(safeDt);
    renderer.ingestStep(output, safeDt);
    sfx.playFromStep(output);

    if (ctx) {
      const viewport = options.canvas
        ? { width: options.canvas.width, height: options.canvas.height }
        : undefined;
      renderer.render(ctx, output.snapshot, client.getStatus(), timeMs, viewport);
    }

    return output.snapshot;
  }

  function cancelLoop(): void {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameMs = null;
  }

  function onFrame(nowMs: number): void {
    if (disposed || hidden) {
      rafId = null;
      return;
    }
    const dtSec = lastFrameMs === null ? 1 / 60 : (nowMs - lastFrameMs) / 1000;
    lastFrameMs = nowMs;
    stepFrame(dtSec, nowMs);
    rafId = requestAnimationFrame(onFrame);
  }

  function startLoop(): void {
    if (disposed || hidden || rafId !== null || typeof requestAnimationFrame !== 'function') {
      return;
    }
    lastFrameMs = null;
    rafId = requestAnimationFrame(onFrame);
  }

  function setHidden(nextHidden: boolean): void {
    if (disposed || hidden === nextHidden) {
      return;
    }
    hidden = nextHidden;
    if (hidden) {
      cancelLoop();
      client.close('hidden');
      bgm.pause();
      eventInbox.length = 0;
    } else {
      subscribeClient();
      client.connect();
      if (!muted && bgmEnabled) {
        bgm.start();
      }
      if (options.autoStartLoop ?? true) {
        startLoop();
      }
    }
  }

  const handleVisibility = (): void => {
    if (typeof document !== 'undefined') {
      setHidden(Boolean(document.hidden));
    }
  };

  const handleUnlockGesture = (): void => {
    void sfx.unlock();
    void bgm.unlock().then(() => {
      if (!disposed && !hidden && bgmEnabled && !muted) {
        bgm.start();
      }
    });
  };

  const handlePageUnload = (): void => {
    dispose();
  };

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    cancelLoop();
    eventInbox.length = 0;

    if (unsubscribeClient) {
      unsubscribeClient();
      unsubscribeClient = null;
    }

    client.dispose();
    sfx.dispose();
    bgm.dispose();
    renderer.reset();

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('pointerdown', handleUnlockGesture);
      document.removeEventListener('keydown', handleUnlockGesture);
      document.removeEventListener('click', handleUnlockGesture);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', handlePageUnload);
      window.removeEventListener('beforeunload', handlePageUnload);
      if (window.__BEYBLADE_ARENA__?.dispose === dispose) {
        delete window.__BEYBLADE_ARENA__;
      }
    }
  }

  subscribeClient();

  if (options.autoConnect ?? true) {
    client.connect();
  }
  if (options.autoStartLoop ?? typeof requestAnimationFrame === 'function') {
    startLoop();
    if (bgmEnabled && !muted) {
      bgm.start();
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('pointerdown', handleUnlockGesture);
    document.addEventListener('keydown', handleUnlockGesture);
    document.addEventListener('click', handleUnlockGesture);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', handlePageUnload);
    window.addEventListener('beforeunload', handlePageUnload);
    window.__BEYBLADE_ARENA__ = {
      getSnapshot: () => arena.getSnapshot(),
      getPoolStats: () => renderer.getPoolStats(),
      getConnectionStatus: () => client.getStatus(),
      dispose,
    };
  }

  return {
    stepFrame,
    setHidden,
    getSnapshot: () => arena.getSnapshot(),
    getPoolStats: () => renderer.getPoolStats(),
    getConnectionStatus: () => client.getStatus(),
    getClient: () => client,
    dispose,
  };
}

// Auto-mount when loaded directly in a browser page with #arena-canvas.
if (typeof document !== 'undefined') {
  const mount = (): void => {
    const canvas = document.getElementById('arena-canvas') as HTMLCanvasElement | null;
    if (!canvas) {
      return;
    }
    bootstrapBeybladeArena({ canvas });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
}
