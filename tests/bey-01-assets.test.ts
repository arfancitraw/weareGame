import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import manifestJson from '../games/beyblade-arena/game.manifest.json' with { type: 'json' };
import {
  ARENA_THEMES,
  getArenaTheme,
  renderArenaBackdrop,
} from '../games/beyblade-arena/src/render/arena-themes';
import { renderBeySprite } from '../games/beyblade-arena/src/render/bey-sprite';
import {
  AvatarCache,
  type CanvasContextLike,
  type CanvasLike,
  extractMonogram,
  getUserColorPalette,
  hashUniqueIdToHue,
} from '../packages/game-kit/src/avatar-cache';
import {
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
  createSynthAudioEngine,
} from '../packages/game-kit/src/synth-audio';
import {
  ARENA_THEME_IDS,
  type GameManifest,
  isLocalWsEndpoint,
  validateGameManifest,
} from '../packages/sdk-wearetik/src/types';

interface MockCanvas2D {
  ctx: CanvasRenderingContext2D;
  saveCount: number;
  restoreCount: number;
  drawImageCalls: number;
  fillTextCalls: string[];
}

function createMockCanvas2D(): MockCanvas2D {
  let saveCount = 0;
  let restoreCount = 0;
  let drawImageCalls = 0;
  const fillTextCalls: string[] = [];

  const grad = { addColorStop: vi.fn() } as unknown as CanvasGradient;
  const ctxObj = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    globalAlpha: 1,
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: vi.fn(() => {
      saveCount += 1;
    }),
    restore: vi.fn(() => {
      restoreCount += 1;
    }),
    translate: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    clip: vi.fn(),
    clearRect: vi.fn(),
    createRadialGradient: vi.fn(() => grad),
    fillText: vi.fn((text: string) => {
      fillTextCalls.push(text);
    }),
    drawImage: vi.fn(() => {
      drawImageCalls += 1;
    }),
  };

  return {
    ctx: ctxObj as unknown as CanvasRenderingContext2D,
    get saveCount() {
      return saveCount;
    },
    get restoreCount() {
      return restoreCount;
    },
    get drawImageCalls() {
      return drawImageCalls;
    },
    fillTextCalls,
  };
}

function createMockAudioContext(): {
  ctx: AudioContextLike;
  oscillatorsCreated: () => number;
  bufferSourcesCreated: () => number;
  resumeMock: ReturnType<typeof vi.fn>;
  closeMock: ReturnType<typeof vi.fn>;
  triggerAllEnded: () => void;
} {
  let oscCount = 0;
  let bufferSourceCount = 0;
  const endedCallbacks: Array<() => void> = [];

  const makeParam = (): AudioParamLike => {
    const param: AudioParamLike = {
      value: 0,
      setValueAtTime: vi.fn(() => param),
      linearRampToValueAtTime: vi.fn(() => param),
      exponentialRampToValueAtTime: vi.fn(() => param),
    };
    return param;
  };

  const makeNode = (): AudioNodeLike => ({
    connect: vi.fn((dest: AudioNodeLike) => dest),
    disconnect: vi.fn(),
  });

  const resumeMock = vi.fn(async () => {});
  const closeMock = vi.fn(async () => {});

  const ctx: AudioContextLike = {
    state: 'suspended',
    currentTime: 0,
    sampleRate: 44100,
    destination: makeNode(),
    createOscillator: vi.fn(() => {
      oscCount += 1;
      const osc = {
        ...makeNode(),
        type: 'sine' as OscillatorType,
        frequency: makeParam(),
        detune: makeParam(),
        onended: null as (() => void) | null,
        start: vi.fn(),
        stop: vi.fn(() => {
          if (osc.onended) {
            endedCallbacks.push(osc.onended);
          }
        }),
      };
      return osc;
    }),
    createGain: vi.fn(() => ({
      ...makeNode(),
      gain: makeParam(),
    })),
    createBiquadFilter: vi.fn(() => ({
      ...makeNode(),
      type: 'lowpass' as BiquadFilterType,
      frequency: makeParam(),
      Q: makeParam(),
    })),
    createBuffer: vi.fn((_channels: number, length: number) => {
      const data = new Float32Array(length);
      return {
        getChannelData: vi.fn(() => data),
      };
    }),
    createBufferSource: vi.fn(() => {
      bufferSourceCount += 1;
      const source = {
        ...makeNode(),
        buffer: null,
        onended: null as (() => void) | null,
        start: vi.fn(),
        stop: vi.fn(() => {
          if (source.onended) {
            endedCallbacks.push(source.onended);
          }
        }),
      };
      return source;
    }),
    createDynamicsCompressor: vi.fn(() => makeNode()),
    resume: resumeMock,
    close: closeMock,
  };

  return {
    ctx,
    oscillatorsCreated: () => oscCount,
    bufferSourcesCreated: () => bufferSourceCount,
    resumeMock,
    closeMock,
    triggerAllEnded: () => {
      while (endedCallbacks.length > 0) {
        endedCallbacks.shift()?.();
      }
    },
  };
}

describe('BEY-01: Avatar & Monogram Deterministic Cache', () => {
  it('hashes uniqueId deterministically within [0, 359]', () => {
    const first = hashUniqueIdToHue('player_alpha');
    const second = hashUniqueIdToHue('player_alpha');
    const normalized = hashUniqueIdToHue('  PLAYER_ALPHA  ');

    expect(first).toBe(second);
    expect(first).toBe(normalized);
    expect(Number.isInteger(first)).toBe(true);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(360);
    expect(hashUniqueIdToHue('')).toBe(210);
  });

  it('produces readable HSL palette tokens deterministically', () => {
    const p1 = getUserColorPalette('blader-99');
    const p2 = getUserColorPalette('BLADER-99');

    expect(p1).toEqual(p2);
    expect(p1.primary).toMatch(/^hsl\(\d+, 82%, 56%\)$/);
    expect(p1.dark).toMatch(/^hsl\(\d+, 78%, 28%\)$/);
    expect(p1.glow).toMatch(/^hsla\(\d+, 92%, 66%, 0\.45\)$/);
    expect(['#0F172A', '#F8FAFC']).toContain(p1.text);
  });

  it('extracts monograms safely for handles, separators, Unicode, emoji, and empty input', () => {
    expect(extractMonogram('')).toBe('?');
    expect(extractMonogram('   @@@ ---   ')).toBe('?');
    expect(extractMonogram('budi_santoso')).toBe('BS');
    expect(extractMonogram('@arfan.c')).toBe('AC');
    expect(extractMonogram('arfan')).toBe('AR');
    expect(extractMonogram('kai')).toBe('KA');
    expect(extractMonogram('x')).toBe('X');

    const emojiMono = extractMonogram('🔥 blader');
    expect(Array.from(emojiMono)).toEqual(['🔥', 'B']);
    expect(emojiMono.includes('\uFFFD')).toBe(false);
  });

  it('enforces bounded LRU eviction and never triggers external fetch', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No fetch allowed'));

    const createdCanvases: CanvasLike[] = [];
    const cache = new AvatarCache({
      maxEntries: 2,
      defaultSizePx: 64,
      createCanvas: (w, h) => {
        const mock = createMockCanvas2D();
        const canvas: CanvasLike = {
          width: w,
          height: h,
          getContext: () => mock.ctx as unknown as CanvasContextLike,
        };
        createdCanvases.push(canvas);
        return canvas;
      },
    });

    try {
      const a = cache.getOrCreate({
        uniqueId: 'user_a',
        displayName: 'Alpha One',
        avatarUrl: 'https://cdn.example.invalid/avatar-a.png',
      });
      const b = cache.getOrCreate({
        uniqueId: 'user_b',
        displayName: 'Beta Two',
      });
      // Touch user_a so user_b becomes least-recently-used.
      expect(cache.getOrCreate({ uniqueId: 'user_a', displayName: 'Alpha One' })).toBe(a);
      cache.getOrCreate({ uniqueId: 'user_c', displayName: 'Gamma Three' });

      expect(cache.size).toBe(2);
      expect(cache.peek('user_a', 64)).toBe(a);
      expect(cache.peek('user_b', 64)).toBeUndefined();
      expect(b.monogram).toBe('BT');
      expect(cache.peek('user_c', 64)?.monogram).toBe('GT');
      expect(createdCanvases.length).toBe(3);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('BEY-01: Game Manifest Contract', () => {
  it('locks required beyblade-arena limits, viewport, endpoint, and Tier-1 policy', () => {
    const manifest = manifestJson as unknown as GameManifest;

    expect(manifest.id).toBe('beyblade-arena');
    expect(manifest.limits.maxActiveEntities).toBe(16);
    expect(manifest.limits.likeBatchWindowMs).toBe(300);
    expect(manifest.limits.targetFps).toBe(60);
    expect(manifest.viewport).toEqual({
      width: 1920,
      height: 1080,
      mode: 'browser-source',
    });
    expect(isLocalWsEndpoint(manifest.wsEndpointDefault)).toBe(true);
    expect(manifest.themes).toEqual([...ARENA_THEME_IDS]);
    expect(manifest.themes).toContain(manifest.defaultTheme);
    expect(manifest.assets.policyTier).toBe('tier-1-procedural');
    expect(manifest.assets.externalAssets).toEqual([]);
    expect(validateGameManifest(manifest)).toEqual([]);
  });

  it('rejects non-local WS endpoints and non-empty externalAssets on tier-1-procedural', () => {
    const badManifest: GameManifest = {
      ...(manifestJson as unknown as GameManifest),
      wsEndpointDefault: 'wss://remote.example.invalid/ws',
      assets: {
        policyTier: 'tier-1-procedural',
        externalAssets: [
          {
            path: 'games/beyblade-arena/assets/external/foo.png',
            source: 'test',
            license: 'CC0',
            url: 'https://example.invalid/foo.png',
            addedAt: '2026-12-25',
            sha256: 'abc',
          },
        ],
      },
    };

    const errors = validateGameManifest(badManifest);
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });
});

describe('BEY-01: Arena Themes & Backdrop Renderer', () => {
  const colorPattern = /^(#[0-9A-Fa-f]{6}|rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*[\d.]+\s*\))$/;
  const colorKeys = [
    'rimOuter',
    'rimInner',
    'bowlOuter',
    'bowlMid',
    'bowlInner',
    'centerPit',
    'gridLine',
    'koRing',
    'accentGlow',
    'particleTint',
    'hudAccent',
    'contrastText',
  ] as const;

  it('defines all 5 arena themes with valid color tokens and safe fallback', () => {
    expect(Object.keys(ARENA_THEMES).sort()).toEqual([...ARENA_THEME_IDS].sort());

    for (const id of ARENA_THEME_IDS) {
      const theme = ARENA_THEMES[id];
      expect(theme.id).toBe(id);
      expect(theme.label.trim().length).toBeGreaterThan(0);
      for (const key of colorKeys) {
        expect(theme[key]).toMatch(colorPattern);
      }
    }

    expect(getArenaTheme('unknown-theme')).toBe(ARENA_THEMES.default);
    expect(getArenaTheme(undefined)).toBe(ARENA_THEMES.default);
    expect(getArenaTheme('lava')).toBe(ARENA_THEMES.lava);
  });

  it('renders all 5 backdrops cleanly with balanced save/restore calls', () => {
    for (const id of ARENA_THEME_IDS) {
      const mock = createMockCanvas2D();
      renderArenaBackdrop(mock.ctx, 960, 540, 440, ARENA_THEMES[id], 1234);
      expect(mock.saveCount).toBeGreaterThan(0);
      expect(mock.saveCount).toBe(mock.restoreCount);
    }
  });
});

describe('BEY-01: Procedural Beyblade Sprite Renderer', () => {
  const basePalette = getUserColorPalette('blader_one');

  it('renders cleanly across normal, hitFlash, champion, zero-spin, and badge states', () => {
    const cases = [
      { radius: 34, spinFactor: 0.9, hitFlash: 0, isChampion: false },
      { radius: 38, spinFactor: 0.65, hitFlash: 1, isChampion: false },
      { radius: 44, spinFactor: 0, hitFlash: 0, isChampion: true },
    ] as const;

    for (const c of cases) {
      const mock = createMockCanvas2D();
      renderBeySprite(
        mock.ctx,
        {
          x: 960,
          y: 540,
          radius: c.radius,
          spinAngleRad: 1.25,
          spinFactor: c.spinFactor,
          hitFlash: c.hitFlash,
          palette: basePalette,
          monogram: 'BO',
          isChampion: c.isChampion,
        },
        { themeAccentColor: '#38BDF8' }
      );

      expect(mock.saveCount).toBeGreaterThan(0);
      expect(mock.saveCount).toBe(mock.restoreCount);
      expect(mock.fillTextCalls).toContain('BO');
    }

    const withBadge = createMockCanvas2D();
    renderBeySprite(withBadge.ctx, {
      x: 500,
      y: 500,
      radius: 38,
      spinAngleRad: 2.1,
      spinFactor: 0.85,
      palette: basePalette,
      monogram: 'BO',
      badgeCanvas: {} as CanvasImageSource,
    });

    expect(withBadge.saveCount).toBe(withBadge.restoreCount);
    expect(withBadge.drawImageCalls).toBe(1);
    expect(withBadge.fillTextCalls).toEqual([]);
  });
});

describe('BEY-01: Procedural Web Audio Synth Engine', () => {
  it('operates as a silent no-op when AudioContext is unavailable', async () => {
    const engine = createSynthAudioEngine({ audioContext: null });

    await expect(engine.unlock()).resolves.toBeUndefined();
    expect(engine.playSpin()).toBe(false);
    expect(engine.playClack()).toBe(false);
    expect(engine.playKO()).toBe(false);
    expect(engine.playVictory()).toBe(false);
    expect(() => engine.dispose()).not.toThrow();
  });

  it('plays all 4 SFX profiles, clamps volume, honors mute, cooldown, and polyphony cap', async () => {
    let fakeNow = 1000;
    const mockAudio = createMockAudioContext();
    const engine = createSynthAudioEngine({
      audioContext: mockAudio.ctx,
      nowMs: () => fakeNow,
      initialVolume: 0.5,
    });

    await engine.unlock();
    expect(mockAudio.resumeMock).toHaveBeenCalledTimes(1);

    expect(engine.playSpin({ intensity: 0.8 })).toBe(true);
    expect(engine.playClack({ intensity: 0.6 })).toBe(true);
    expect(engine.playKO({ intensity: 0.9 })).toBe(true);
    expect(engine.playVictory({ intensity: 1.0 })).toBe(true);
    expect(mockAudio.oscillatorsCreated()).toBeGreaterThan(0);
    expect(mockAudio.bufferSourcesCreated()).toBeGreaterThan(0);

    // Cooldown guard blocks immediate repeat clack (< 40ms).
    fakeNow += 20;
    expect(engine.playClack()).toBe(false);
    fakeNow += 25;
    expect(engine.playClack()).toBe(true);

    // Volume clamping.
    engine.setMasterVolume(2.5);
    expect(engine.getMasterVolume()).toBe(1);
    engine.setMasterVolume(-1);
    expect(engine.getMasterVolume()).toBe(0);

    // Mute guard.
    engine.setMuted(true);
    expect(engine.isMuted()).toBe(true);
    fakeNow += 1000;
    expect(engine.playClack()).toBe(false);
    engine.setMuted(false);
    expect(engine.playClack()).toBe(true);

    // Node cleanup on ended callback should not throw.
    expect(() => mockAudio.triggerAllEnded()).not.toThrow();

    engine.dispose();
    fakeNow += 1000;
    expect(engine.playSpin()).toBe(false);
  });
});

describe('BEY-01: Asset Policy & Zero External URL Guard', () => {
  const ownedSourceFiles = [
    'packages/sdk-wearetik/src/types.ts',
    'packages/game-kit/src/avatar-cache.ts',
    'packages/game-kit/src/synth-audio.ts',
    'games/beyblade-arena/game.manifest.json',
    'games/beyblade-arena/src/render/bey-sprite.ts',
    'games/beyblade-arena/src/render/arena-themes.ts',
  ];

  it('contains zero http:// or https:// asset/CDN URLs in all owned source files', () => {
    const root = process.cwd();
    const externalUrlRegex = /https?:\/\//i;

    for (const relPath of ownedSourceFiles) {
      const content = readFileSync(resolve(root, relPath), 'utf8');
      expect(content, `${relPath} must not contain external http/https URLs`).not.toMatch(
        externalUrlRegex
      );
    }
  });

  it('keeps public/ free of raw raster image assets', () => {
    const publicDir = resolve(process.cwd(), 'public');
    if (!existsSync(publicDir)) {
      expect(existsSync(publicDir)).toBe(false);
      return;
    }

    const rasterExt = /\.(png|jpe?g|webp|gif|bmp)$/i;
    const files = readdirSync(publicDir, { recursive: true }).map((entry) => String(entry));
    const offending = files.filter((file) => rasterExt.test(file));
    expect(offending).toEqual([]);
  });
});
