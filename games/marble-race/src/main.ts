import { createBgmSynth } from '../../../packages/game-kit/src/bgm-synth.js';
import type { AudioContextLike } from '../../../packages/game-kit/src/synth-audio.js';
import {
  createWeareTikClient,
  type WeareTikClient,
} from '../../../packages/sdk-wearetik/src/client.js';
import {
  type ArenaThemeId,
  type GameConnectionStatus,
  type GameInputEvent,
  isLocalWsEndpoint,
  type WebSocketFactory,
} from '../../../packages/sdk-wearetik/src/types.js';
import { createMarbleSfx } from './audio/marble-sfx.js';
import {
  createMarbleRaceState,
  type RaceSnapshot,
  type RaceStepOutput,
} from './engine/race-state.js';
import {
  createRaceCanvasRenderer,
  type RacePoolStats,
} from './render/race-canvas.js';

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

export interface MarbleRaceBootstrapOptions {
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
  readonly nowMs?: () => number;
  readonly autoConnect?: boolean;
  readonly autoStartLoop?: boolean;
  readonly initialSeed?: number;
  readonly initialTheme?: ArenaThemeId;
  readonly onEvent?: (event: GameInputEvent) => void;
}

export interface MarbleRaceApp {
  stepFrame(dtSec: number, timeMs?: number): RaceSnapshot;
  injectEvent(event: GameInputEvent): void;
  setTheme(themeId: ArenaThemeId): void;
  setMuted(muted: boolean): void;
  setHidden(hidden: boolean): void;
  getSnapshot(): RaceSnapshot;
  getPoolStats(): RacePoolStats;
  getConnectionStatus(): GameConnectionStatus;
  getClient(): WeareTikClient;
  dispose(): void;
}

declare global {
  interface Window {
    __weareMarble?: {
      readonly getSnapshot: () => RaceSnapshot;
      readonly setTheme: (themeId: ArenaThemeId) => void;
      readonly injectEvent: (event: GameInputEvent) => void;
      readonly setMuted: (muted: boolean) => void;
      readonly getPoolStats: () => RacePoolStats;
      readonly getConnectionStatus: () => GameConnectionStatus;
      readonly dispose: () => void;
    };
  }
}

export function bootstrapMarbleRace(
  options: MarbleRaceBootstrapOptions = {}
): MarbleRaceApp {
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
      24,
      Math.floor(
        options.maxPlayers ?? (Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 24)
      )
    )
  );
  const parsedLobby = queryParams.has('lobby') ? Number(queryParams.get('lobby')) : NaN;
  const lobbyWaitSec = Math.max(
    0.5,
    Math.min(
      60,
      options.lobbyWaitSec ?? (Number.isFinite(parsedLobby) ? parsedLobby : 10)
    )
  );
  const solidBackground = options.solidBackground ?? queryParams.get('bg') !== 'transparent';

  const ctx: CanvasRenderingContext2D | null =
    options.ctx !== undefined
      ? options.ctx
      : options.canvas
        ? options.canvas.getContext('2d')
        : null;

  const sfx = createMarbleSfx({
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

  const race = createMarbleRaceState({
    maxActiveEntities,
    maxQueueSize: 128,
    lobbyWaitSec,
    lobbyFullCountdownSec: 0,
    initialSeed: options.initialSeed ?? 1,
    initialTheme: options.initialTheme ?? 'default',
  });

  const renderer = createRaceCanvasRenderer({
    maxSparks: 160,
    maxTrails: 192,
    maxConfetti: 120,
    maxShockwaveRings: 8,
    solidBackground,
    layout,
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

  function playSfxFromStep(output: RaceStepOutput): void {
    if (output.collisions.length > 0) {
      const top = [...output.collisions]
        .filter((c) => c.kind === 'peg' || c.kind === 'bumper' || c.kind === 'spinner')
        .sort((a, b) => b.impactSpeed - a.impactSpeed)
        .slice(0, 2);

      for (const col of top) {
        const intensity = Math.min(1, Math.max(0.2, col.impactSpeed / 520));
        if (col.kind === 'bumper') {
          sfx.playBumperHit(intensity);
        } else {
          sfx.playPegPlink(intensity, (col.x % 10) / 10 - 0.5);
        }
      }
    }

    if (output.turboSurgeTriggered || output.padHits.length > 0) {
      sfx.playTurboBoost(output.turboSurgeTriggered ? 0.95 : 0.6);
    }

    if (output.shockwaves.length > 0) {
      sfx.playHazardShock(0.9);
    }

    if (output.finishes.length > 0) {
      const hasWinner = output.finishes.some((f) => f.rank === 1);
      sfx.playFinishFanfare(hasWinner);
    }
  }

  function setMuted(nextMuted: boolean): void {
    sfx.setMuted(nextMuted);
    bgm.setMuted(nextMuted);
  }

  function subscribeClient(): void {
    if (unsubscribeClient) {
      return;
    }
    unsubscribeClient = client.onEvent((event) => {
      eventInbox.push(event);
      options.onEvent?.(event);
    });
  }

  function injectEvent(event: GameInputEvent): void {
    if (disposed) {
      return;
    }
    eventInbox.push(event);
    options.onEvent?.(event);
  }

  function stepFrame(dtSec: number, timeMs = 0): RaceSnapshot {
    const safeDt = Math.min(MAX_FRAME_DT_SEC, Math.max(0, Number.isFinite(dtSec) ? dtSec : 0));

    if (eventInbox.length > 0) {
      const batch = eventInbox.splice(0, eventInbox.length);
      for (const event of batch) {
        race.handleEvent(event);
      }
    }

    const output = race.step(safeDt, timeMs);
    const snapshot = race.getSnapshot();
    renderer.ingestStep(output, snapshot, safeDt);
    playSfxFromStep(output);

    if (ctx) {
      const viewport = options.canvas
        ? { width: options.canvas.width, height: options.canvas.height }
        : undefined;
      renderer.render(ctx, snapshot, client.getStatus(), timeMs, viewport);
    }

    return snapshot;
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
    if (disposed || hidden || rafId !== null || typeof requestAnimationFrame === 'function' === false) {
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
      if (window.__weareMarble?.dispose === dispose) {
        delete window.__weareMarble;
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
    window.__weareMarble = {
      getSnapshot: () => race.getSnapshot(),
      setTheme: (themeId) => race.setTheme(themeId),
      injectEvent,
      setMuted,
      getPoolStats: () => renderer.getPoolStats(),
      getConnectionStatus: () => client.getStatus(),
      dispose,
    };
  }

  return {
    stepFrame,
    injectEvent,
    setTheme: (themeId) => race.setTheme(themeId),
    setMuted,
    setHidden,
    getSnapshot: () => race.getSnapshot(),
    getPoolStats: () => renderer.getPoolStats(),
    getConnectionStatus: () => client.getStatus(),
    getClient: () => client,
    dispose,
  };
}

// Auto-mount when loaded directly in a browser page with #race-canvas.
if (typeof document !== 'undefined') {
  const mount = (): void => {
    const canvas = document.getElementById('race-canvas') as HTMLCanvasElement | null;
    if (!canvas) {
      return;
    }
    bootstrapMarbleRace({ canvas });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
}
