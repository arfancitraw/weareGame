import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import manifestJson from '../games/marble-race/game.manifest.json' with { type: 'json' };
import { createMarbleSfx } from '../games/marble-race/src/audio/marble-sfx';
import {
  COURSE_VISUAL_THEMES,
  getCourseVisualTheme,
  listCourseThemes,
} from '../games/marble-race/src/render/course-themes';
import {
  getMarbleTrailColor,
  renderMarbleSprite,
  resolveMarbleVisualBadge,
} from '../games/marble-race/src/render/marble-sprite';
import {
  AvatarCache,
  type CanvasContextLike,
  type CanvasLike,
  getUserColorPalette,
} from '../packages/game-kit/src/avatar-cache';
import type {
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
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
  arcCalls: number;
  fillTextCalls: string[];
  fillStylesOnText: Array<string | CanvasGradient | CanvasPattern>;
}

function createMockCanvas2D(): MockCanvas2D {
  let saveCount = 0;
  let restoreCount = 0;
  let drawImageCalls = 0;
  let arcCalls = 0;
  const fillTextCalls: string[] = [];
  const fillStylesOnText: Array<string | CanvasGradient | CanvasPattern> = [];

  const grad = { addColorStop: vi.fn() } as unknown as CanvasGradient;
  const ctxObj = {
    fillStyle: '#000000' as string | CanvasGradient | CanvasPattern,
    strokeStyle: '#000000' as string | CanvasGradient | CanvasPattern,
    lineWidth: 1,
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
    arc: vi.fn(() => {
      arcCalls += 1;
    }),
    fill: vi.fn(),
    stroke: vi.fn(),
    clip: vi.fn(),
    clearRect: vi.fn(),
    createRadialGradient: vi.fn(() => grad),
    fillText: vi.fn((text: string) => {
      fillTextCalls.push(text);
      fillStylesOnText.push(ctxObj.fillStyle);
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
    get arcCalls() {
      return arcCalls;
    },
    fillTextCalls,
    fillStylesOnText,
  };
}

function createMockAudioContext(): {
  ctx: AudioContextLike;
  oscillatorsCreated: () => number;
  bufferSourcesCreated: () => number;
  resumeMock: ReturnType<typeof vi.fn>;
  detuneValues: number[];
  triggerAllEnded: () => void;
} {
  let oscCount = 0;
  let bufferSourceCount = 0;
  const detuneValues: number[] = [];
  const endedCallbacks: Array<() => void> = [];

  const makeParam = (recordDetune = false): AudioParamLike => {
    const param: AudioParamLike = {
      value: 0,
      setValueAtTime: vi.fn((val: number) => {
        if (recordDetune) {
          detuneValues.push(val);
        }
        return param;
      }),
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
        detune: makeParam(true),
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
    close: vi.fn(async () => {}),
  };

  return {
    ctx,
    oscillatorsCreated: () => oscCount,
    bufferSourcesCreated: () => bufferSourceCount,
    resumeMock,
    detuneValues,
    triggerAllEnded: () => {
      while (endedCallbacks.length > 0) {
        endedCallbacks.shift()?.();
      }
    },
  };
}

describe('MRB-01: Game Manifest Contract', () => {
  it('validates marble-race limits, viewport, loopback endpoint, and Tier-1 policy', () => {
    const manifest = manifestJson as unknown as GameManifest;

    expect(manifest.id).toBe('marble-race');
    expect(manifest.name).toBe('Marble Race');
    expect(manifest.version).toBe('0.1.0');
    expect(manifest.limits).toEqual({
      maxActiveEntities: 24,
      likeBatchWindowMs: 300,
      maxQueuedPlayers: 128,
      targetFps: 60,
    });
    expect(manifest.viewport).toEqual({
      width: 1920,
      height: 1080,
      mode: 'browser-source',
    });
    expect(isLocalWsEndpoint(manifest.wsEndpointDefault)).toBe(true);
    expect(manifest.themes).toEqual([...ARENA_THEME_IDS]);
    expect(manifest.defaultTheme).toBe('default');
    expect(manifest.assets.policyTier).toBe('tier-1-procedural');
    expect(manifest.assets.externalAssets).toEqual([]);
    expect(validateGameManifest(manifest)).toEqual([]);
  });
});

describe('MRB-01: Course Visual Themes', () => {
  const colorPattern = /^(#[0-9A-Fa-f]{6}|rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*[\d.]+\s*\))$/;
  const colorKeys = [
    'bgTop',
    'bgBottom',
    'parallaxGrid',
    'laneFill',
    'laneEdge',
    'wallStroke',
    'wallGlow',
    'pegFill',
    'pegStroke',
    'bumperFill',
    'bumperGlow',
    'spinnerFill',
    'spinnerAccent',
    'boostPadFill',
    'boostPadArrow',
    'finishPrimary',
    'finishSecondary',
    'hudPanelBg',
    'hudBorder',
    'hudAccent',
    'hudText',
    'hudMuted',
  ] as const;

  it('defines all 5 shared ARENA_THEME_IDS with valid color tokens and distinct display names', () => {
    expect(Object.keys(COURSE_VISUAL_THEMES).sort()).toEqual([...ARENA_THEME_IDS].sort());

    const names = new Set<string>();
    for (const id of ARENA_THEME_IDS) {
      const theme = COURSE_VISUAL_THEMES[id];
      expect(theme.id).toBe(id);
      expect(theme.displayName.trim().length).toBeGreaterThan(0);
      expect(theme.badgeLabel.trim().length).toBeGreaterThan(0);
      names.add(theme.displayName);

      for (const key of colorKeys) {
        expect(theme[key], `${id}.${key}`).toMatch(colorPattern);
      }
    }

    expect(names.size).toBe(ARENA_THEME_IDS.length);
    expect(listCourseThemes().map((t) => t.id)).toEqual([...ARENA_THEME_IDS]);
  });

  it('falls back safely to default theme for unknown or undefined ids', () => {
    expect(getCourseVisualTheme('unknown')).toBe(COURSE_VISUAL_THEMES.default);
    expect(getCourseVisualTheme(undefined)).toBe(COURSE_VISUAL_THEMES.default);
    expect(getCourseVisualTheme('storm')).toBe(COURSE_VISUAL_THEMES.storm);
  });
});

describe('MRB-01: Procedural Marble Sprite Renderer', () => {
  const palette = getUserColorPalette('racer_alpha');

  it('renders normal and buffed marbles cleanly with balanced save/restore and #F8FAFC monogram ink', () => {
    const cases = [
      { label: 'normal', buffs: undefined, badgeCanvas: null },
      { label: 'giant', buffs: { giant: true }, badgeCanvas: null },
      { label: 'turbo', buffs: { turbo: true }, badgeCanvas: null },
      { label: 'vip', buffs: { vip: true }, badgeCanvas: null },
      { label: 'finished', buffs: { finished: true }, badgeCanvas: null },
      {
        label: 'all-buffs',
        buffs: { giant: true, turbo: true, vip: true, finished: true },
        badgeCanvas: null,
      },
    ] as const;

    let normalArcCount = 0;
    let allBuffArcCount = 0;

    for (const c of cases) {
      const mock = createMockCanvas2D();
      renderMarbleSprite(
        mock.ctx,
        {
          x: 480,
          y: 320,
          radius: 16,
          angleRad: 1.1,
          palette,
          monogram: 'RA',
          badgeCanvas: c.badgeCanvas,
          buffs: c.buffs,
          speedFactor: 0.9,
        },
        { themeAccentColor: '#38BDF8' }
      );

      expect(mock.saveCount, c.label).toBeGreaterThan(0);
      expect(mock.saveCount, c.label).toBe(mock.restoreCount);
      expect(mock.fillTextCalls, c.label).toEqual(['RA']);
      expect(mock.fillStylesOnText, c.label).toEqual(['#F8FAFC']);

      if (c.label === 'normal') {
        normalArcCount = mock.arcCalls;
      }
      if (c.label === 'all-buffs') {
        allBuffArcCount = mock.arcCalls;
      }
    }

    expect(allBuffArcCount).toBeGreaterThan(normalArcCount);
  });

  it('uses badgeCanvas when provided and resolves badges cleanly via AvatarCache', () => {
    const cache = new AvatarCache({
      createCanvas: (w, h) => {
        const mock = createMockCanvas2D();
        return {
          width: w,
          height: h,
          getContext: () => mock.ctx as unknown as CanvasContextLike,
        } satisfies CanvasLike;
      },
    });

    const resolved = resolveMarbleVisualBadge(cache, {
      uniqueId: 'marble_user',
      displayName: 'Marble User',
    });
    expect(resolved.monogram).toBe('MU');
    expect(resolved.badgeCanvas).not.toBeNull();

    const mock = createMockCanvas2D();
    renderMarbleSprite(mock.ctx, {
      x: 200,
      y: 200,
      radius: 18,
      angleRad: 0.4,
      palette: resolved.palette,
      monogram: resolved.monogram,
      badgeCanvas: resolved.badgeCanvas,
    });

    expect(mock.saveCount).toBe(mock.restoreCount);
    expect(mock.drawImageCalls).toBe(1);
    expect(mock.fillTextCalls).toEqual([]);
  });

  it('returns deterministic trail colors matching buff priority', () => {
    expect(getMarbleTrailColor(palette)).toBe(palette.glow);
    expect(getMarbleTrailColor(palette, { giant: true })).toBe('rgba(245, 158, 11, 0.62)');
    expect(getMarbleTrailColor(palette, { vip: true, giant: true })).toBe(
      'rgba(250, 204, 21, 0.65)'
    );
    expect(getMarbleTrailColor(palette, { turbo: true, vip: true })).toBe(
      'rgba(56, 189, 248, 0.72)'
    );
  });
});

describe('MRB-01: Procedural SFX Adapter', () => {
  it('operates silently without throwing when AudioContext is null', async () => {
    const sfx = createMarbleSfx({ audioContext: null });

    await expect(sfx.unlock()).resolves.toBeUndefined();
    expect(sfx.playPegPlink(0.5, 0.2)).toBe(false);
    expect(sfx.playBumperHit(0.9)).toBe(false);
    expect(sfx.playTurboBoost(0.8)).toBe(false);
    expect(sfx.playHazardShock(0.7)).toBe(false);
    expect(sfx.playFinishFanfare(true)).toBe(false);
    expect(() => sfx.dispose()).not.toThrow();
  });

  it('delegates all events, clamps NaN/extreme inputs, honors mute, cooldown, volume, and dispose', async () => {
    let fakeNow = 1000;
    const mockAudio = createMockAudioContext();
    const sfx = createMarbleSfx({
      audioContext: mockAudio.ctx,
      nowMs: () => fakeNow,
      initialVolume: 0.6,
    });

    await sfx.unlock();
    expect(mockAudio.resumeMock).toHaveBeenCalledTimes(1);

    expect(sfx.playPegPlink(Number.NaN, 5)).toBe(true);
    expect(mockAudio.detuneValues.every((d) => Number.isFinite(d) && Math.abs(d) <= 180)).toBe(
      true
    );

    // Cooldown guard blocks immediate bumper hit (< 40ms after clack).
    fakeNow += 15;
    expect(sfx.playBumperHit(1.8)).toBe(false);
    fakeNow += 30;
    expect(sfx.playBumperHit(1.8)).toBe(true);

    expect(sfx.playTurboBoost(Number.POSITIVE_INFINITY)).toBe(true);
    expect(sfx.playHazardShock(-10)).toBe(true);
    expect(sfx.playFinishFanfare(true)).toBe(true);
    expect(mockAudio.oscillatorsCreated()).toBeGreaterThan(0);
    expect(mockAudio.bufferSourcesCreated()).toBeGreaterThan(0);

    // Volume clamping.
    sfx.setMasterVolume(9);
    expect(sfx.getMasterVolume()).toBe(1);
    sfx.setMasterVolume(Number.NaN);
    expect(sfx.getMasterVolume()).toBe(0);

    // Mute guard.
    sfx.setMuted(true);
    expect(sfx.isMuted()).toBe(true);
    fakeNow += 1000;
    expect(sfx.playPegPlink(0.6)).toBe(false);
    sfx.setMuted(false);
    expect(sfx.playPegPlink(0.6)).toBe(true);

    expect(() => mockAudio.triggerAllEnded()).not.toThrow();

    sfx.dispose();
    fakeNow += 1000;
    expect(sfx.playTurboBoost(0.8)).toBe(false);
  });
});

describe('MRB-01: Asset Policy & ESM Import Hygiene', () => {
  const ownedFiles = [
    'games/marble-race/game.manifest.json',
    'games/marble-race/src/render/course-themes.ts',
    'games/marble-race/src/render/marble-sprite.ts',
    'games/marble-race/src/audio/marble-sfx.ts',
  ];

  it('contains zero external http/https URLs and uses explicit .js extensions on relative imports', () => {
    const root = process.cwd();
    const externalUrlRegex = /https?:\/\//i;
    const relativeImportRegex = /from\s+['"](\.[^'"]+)['"]/g;

    for (const relPath of ownedFiles) {
      const content = readFileSync(resolve(root, relPath), 'utf8');
      expect(content, `${relPath} must not contain external http/https URLs`).not.toMatch(
        externalUrlRegex
      );

      if (relPath.endsWith('.ts')) {
        for (const match of content.matchAll(relativeImportRegex)) {
          const specifier = match[1] ?? '';
          expect(specifier, `${relPath} relative import "${specifier}" must end with .js`).toMatch(
            /\.js$/
          );
        }
      }
    }
  });
});
