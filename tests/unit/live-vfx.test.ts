import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIGURE_SCALE } from '../../src/data/figure-scale';
import { LIVE_ARENA_HEIGHT, LIVE_ARENA_WIDTH } from '../../src/live/camera';
import {
  LiveVfxEngine,
  MAX_AFTERIMAGES,
  MAX_PARTICLES,
  type VfxCinematicView,
  type VfxFighterSnapshot,
} from '../../src/live/vfx';
import vfxSource from '../../src/live/vfx.ts?raw';
import { PALETTE_KEYS, type Palette } from '../../src/platform/theme';
import { samplePose } from '../../src/render/skeleton';
import themesCss from '../../src/themes.css?raw';

const themeBlocks = [...themesCss.matchAll(/\{([^}]+)\}/g)].map(match =>
  Object.fromEntries(
    [...match[1].matchAll(/--([\w-]+):\s*(#[\da-f]{6}|[\d.]+)/g)].map(m => [m[1], m[2]]),
  ),
);

const palettes = themeBlocks.slice(0, 2).map(
  tokens =>
    ({
      ...Object.fromEntries(PALETTE_KEYS.map(key => [key, tokens[key]])),
      boxAlpha: Number(tokens['box-alpha']),
    }) as Palette,
);

const darkPalette = palettes[1];
const lightPalette = palettes[0];

function makeFighters(
  overrides?: [Partial<VfxFighterSnapshot>?, Partial<VfxFighterSnapshot>?],
): [VfxFighterSnapshot, VfxFighterSnapshot] {
  const pose = samplePose('Idle', 0);
  const defaults: [VfxFighterSnapshot, VfxFighterSnapshot] = [
    {
      id: 0,
      worldX: 300,
      worldY: 330,
      facing: 1,
      color: darkPalette.p1,
      superForm: false,
      speedBuff: false,
      pose,
    },
    {
      id: 1,
      worldX: 660,
      worldY: 330,
      facing: -1,
      color: darkPalette.p2,
      superForm: false,
      speedBuff: false,
      pose,
    },
  ];
  return [
    overrides?.[0] ? { ...defaults[0], ...overrides[0] } : defaults[0],
    overrides?.[1] ? { ...defaults[1], ...overrides[1] } : defaults[1],
  ];
}

interface RecordedState {
  alpha: number;
  composite: string;
  matrix: [number, number, number, number, number, number];
}

function createTrackingContext() {
  const stack: RecordedState[] = [];
  let state: RecordedState = {
    alpha: 1,
    composite: 'source-over',
    matrix: [1, 0, 0, 1, 0, 0],
  };

  const log: string[] = [];
  const texts: string[] = [];
  const compositesUsed: string[] = [];
  const arcs: Array<{ x: number; y: number; r: number }> = [];
  const transformedPoints: Array<{ x: number; y: number }> = [];
  let drawImageCalls = 0;
  let maxDepth = 0;

  const transformPoint = (x: number, y: number) => ({
    x: state.matrix[0] * x + state.matrix[2] * y + state.matrix[4],
    y: state.matrix[1] * x + state.matrix[3] * y + state.matrix[5],
  });

  const multiply = (a: number, b: number, c: number, d: number, e: number, f: number) => {
    const m = state.matrix;
    state.matrix = [
      m[0] * a + m[2] * b,
      m[1] * a + m[3] * b,
      m[0] * c + m[2] * d,
      m[1] * c + m[3] * d,
      m[0] * e + m[2] * f + m[4],
      m[1] * e + m[3] * f + m[5],
    ];
  };

  const gradient = () => ({
    addColorStop(offset: number, color: string) {
      log.push(`stop ${offset} ${color}`);
    },
  });

  const ctx = {
    get globalAlpha() {
      return state.alpha;
    },
    set globalAlpha(value: number) {
      if (!Number.isFinite(value)) throw new Error(`Non-finite globalAlpha: ${value}`);
      state.alpha = value;
    },
    get globalCompositeOperation() {
      return state.composite;
    },
    set globalCompositeOperation(value: string) {
      state.composite = value;
      compositesUsed.push(value);
    },
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {
      stack.push({
        alpha: state.alpha,
        composite: state.composite,
        matrix: [...state.matrix] as [number, number, number, number, number, number],
      });
      if (stack.length > maxDepth) maxDepth = stack.length;
    },
    restore() {
      const prev = stack.pop();
      if (!prev) throw new Error('Unbalanced restore()');
      state = prev;
    },
    transform(a: number, b: number, c: number, d: number, e: number, f: number) {
      multiply(a, b, c, d, e, f);
    },
    translate(x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Bad translate ${x},${y}`);
      multiply(1, 0, 0, 1, x, y);
    },
    scale(x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Bad scale ${x},${y}`);
      multiply(x, 0, 0, y, 0, 0);
    },
    rotate(a: number) {
      if (!Number.isFinite(a)) throw new Error(`Bad rotate ${a}`);
      multiply(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0);
    },
    beginPath() {},
    closePath() {},
    clip() {},
    moveTo(x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Bad moveTo ${x},${y}`);
      transformedPoints.push(transformPoint(x, y));
    },
    lineTo(x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Bad lineTo ${x},${y}`);
      transformedPoints.push(transformPoint(x, y));
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number) {
      if (
        !Number.isFinite(cpx) ||
        !Number.isFinite(cpy) ||
        !Number.isFinite(x) ||
        !Number.isFinite(y)
      ) {
        throw new Error('Bad quadraticCurveTo');
      }
    },
    arc(x: number, y: number, r: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r) || r < 0) {
        throw new Error(`Bad arc ${x},${y},${r}`);
      }
      const p = transformPoint(x, y);
      arcs.push({ x: p.x, y: p.y, r });
    },
    fill() {
      log.push(`fill ${String(this.fillStyle)}`);
    },
    stroke() {
      log.push(`stroke ${String(this.strokeStyle)}`);
    },
    fillRect(x: number, y: number, w: number, h: number) {
      if (![x, y, w, h].every(Number.isFinite)) throw new Error('Bad fillRect');
      log.push(`fillRect ${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)} ${String(this.fillStyle)}`);
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      if (![x, y, w, h].every(Number.isFinite)) throw new Error('Bad strokeRect');
      log.push(`strokeRect ${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)}`);
    },
    fillText(text: string, x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Bad fillText');
      texts.push(text);
      log.push(`fillText ${text}`);
    },
    strokeText(text: string, x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Bad strokeText');
      texts.push(text);
      log.push(`strokeText ${text}`);
    },
    drawImage() {
      drawImageCalls++;
      log.push('drawImage');
    },
    createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) {
      if (![x0, y0, r0, x1, y1, r1].every(Number.isFinite)) {
        throw new Error('Bad radial gradient');
      }
      return gradient();
    },
    createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
      if (![x0, y0, x1, y1].every(Number.isFinite)) {
        throw new Error('Bad linear gradient');
      }
      return gradient();
    },
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    depth: () => stack.length,
    maxDepth: () => maxDepth,
    alpha: () => state.alpha,
    composite: () => state.composite,
    compositesUsed,
    log,
    texts,
    arcs,
    transformedPoints,
    drawImageCalls: () => drawImageCalls,
  };
}

function createFastBenchmarkContext(): CanvasRenderingContext2D {
  const noop = () => {};
  const grad = { addColorStop: noop };
  return {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000000',
    strokeStyle: '#ffffff',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: noop,
    restore: noop,
    transform: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    beginPath: noop,
    closePath: noop,
    clip: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    strokeRect: noop,
    fillText: noop,
    strokeText: noop,
    drawImage: noop,
    createRadialGradient: () => grad,
    createLinearGradient: () => grad,
  } as unknown as CanvasRenderingContext2D;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LiveVfxEngine static hygiene & bounded pool guarantees', () => {
  it('contains zero shadowBlur or offscreen canvas allocations in vfx.ts', () => {
    expect(vfxSource).not.toMatch(/shadowBlur/);
    expect(vfxSource).not.toMatch(/OffscreenCanvas|createElement/);
  });

  it('caps active particles at MAX_PARTICLES (180) and leaks zero particles over 500 idle frames', () => {
    const vfx = new LiveVfxEngine();
    const fighters = makeFighters();

    // Flood with heavy hit sparks & lightning bursts
    for (let i = 0; i < 40; i++) {
      vfx.emit({
        type: 'hit_spark',
        x: 300 + i * 5,
        y: 260,
        color: darkPalette.special,
        count: 24,
        heavy: true,
      });
      vfx.emit({
        type: 'lightning',
        x: 450,
        groundY: 330,
        color: darkPalette.p1,
      });
    }

    expect(vfx.getActiveParticleCount()).toBe(MAX_PARTICLES);
    expect(vfx.getActiveParticleCount()).toBeLessThanOrEqual(180);

    // Step 500 frames with no emitters; every particle must expire cleanly
    for (let f = 0; f < 500; f++) {
      vfx.step(fighters, null, f);
      expect(vfx.getActiveParticleCount()).toBeLessThanOrEqual(MAX_PARTICLES);
    }
    expect(vfx.getActiveParticleCount()).toBe(0);
  });

  it('reset() clears all active particles, bolts, shockwaves, and afterimages immediately', () => {
    const vfx = new LiveVfxEngine();
    const fighters = makeFighters([
      { superForm: true },
      { superForm: true },
    ]);
    const pose = samplePose('Idle', 0);

    vfx.emit({ type: 'hit_spark', x: 400, y: 260, color: darkPalette.hit, count: 20, heavy: true });
    vfx.emit({ type: 'heal', x: 300, y: 330, color: darkPalette.hurt });
    vfx.emit({ type: 'lightning', x: 500, groundY: 330, color: darkPalette.special });
    vfx.recordAfterimage(0, 300, 330, 1, darkPalette.p1, pose);
    vfx.step(fighters, null, 2);

    expect(vfx.getActiveParticleCount()).toBeGreaterThan(0);

    vfx.reset();
    expect(vfx.getActiveParticleCount()).toBe(0);

    const tracker = createTrackingContext();
    vfx.renderAfterimages(tracker.ctx, darkPalette);
    expect(tracker.arcs.length).toBe(0);
    expect(tracker.transformedPoints.length).toBe(0);
    expect(tracker.depth()).toBe(0);
  });
});

describe('LiveVfxEngine world-space rendering & transforms', () => {
  it('renders afterimages in world space matching FIGURE_SCALE and applyFacing, decaying to 0', () => {
    const vfx = new LiveVfxEngine();
    const pose = samplePose('Idle', 0);
    const fighters = makeFighters();

    // Record > 6 afterimages per fighter to verify per-fighter ring buffer cap
    for (let i = 0; i < MAX_AFTERIMAGES; i++) {
      vfx.recordAfterimage(0, 310 + i * 2, 330, 1, darkPalette.p1, pose);
      vfx.recordAfterimage(1, 650 - i * 2, 330, -1, darkPalette.p2, pose);
    }

    const tracker = createTrackingContext();
    vfx.renderAfterimages(tracker.ctx, darkPalette);

    expect(tracker.depth()).toBe(0);
    expect(tracker.alpha()).toBe(1);
    expect(tracker.composite()).toBe('source-over');
    expect(tracker.compositesUsed).toContain('lighter');
    // 6 per fighter = 12 head circles
    expect(tracker.arcs).toHaveLength(MAX_AFTERIMAGES);

    // Verify head coordinates match x + head[0] * facing * FIGURE_SCALE
    const expectedHead0X = 310 + 6 * 2 + pose.head[0] * 1 * FIGURE_SCALE;
    const expectedHead0Y = 330 + pose.head[1] * FIGURE_SCALE;
    expect(tracker.arcs[0].x).toBeCloseTo(expectedHead0X, 5);
    expect(tracker.arcs[0].y).toBeCloseTo(expectedHead0Y, 5);

    const expectedHead1X = 650 - 6 * 2 + pose.head[0] * -1 * FIGURE_SCALE;
    expect(tracker.arcs[6].x).toBeCloseTo(expectedHead1X, 5);

    // Step 10 frames so alpha (0.35 - 10*0.055) decays completely
    for (let f = 0; f < 10; f++) {
      vfx.step(fighters, null, f);
    }
    const afterDecay = createTrackingContext();
    vfx.renderAfterimages(afterDecay.ctx, darkPalette);
    expect(afterDecay.arcs).toHaveLength(0);
    expect(afterDecay.depth()).toBe(0);
  });

  it('renders Super Form aura, Speed Buff streaks, Heal sparkles, Sky Lightning, and Hit Sparks with balanced lighter blending', () => {
    const vfx = new LiveVfxEngine();
    const fighters = makeFighters([
      { superForm: true },
      { speedBuff: true },
    ]);

    vfx.emit({ type: 'heal', x: 300, y: 330, color: darkPalette.hurt });
    vfx.emit({ type: 'lightning', x: 660, groundY: 330, color: darkPalette.special });
    vfx.emit({ type: 'hit_spark', x: 480, y: 260, color: darkPalette.hit, heavy: true });
    vfx.emit({ type: 'shockwave', x: 480, y: 280, color: darkPalette.revenge, maxRadius: 95 });

    for (let f = 0; f < 8; f++) {
      vfx.step(fighters, null, f);
    }

    const tracker = createTrackingContext();
    vfx.renderWorld(tracker.ctx, fighters, null, darkPalette);

    expect(tracker.depth()).toBe(0);
    expect(tracker.alpha()).toBe(1);
    expect(tracker.composite()).toBe('source-over');
    expect(tracker.compositesUsed).toContain('lighter');
    expect(tracker.log.length).toBeGreaterThan(20);
    expect(tracker.log.join('\n')).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('renders Energy Beam, Meteor Ultimate, and Beam Clash world visuals cleanly across phases', () => {
    const vfx = new LiveVfxEngine();
    const fighters = makeFighters();

    const cinematics: VfxCinematicView[] = [
      {
        kind: 'energy_beam',
        phase: 'active',
        progress: 0.15, // charge
        faction: 'blue',
        username: 'Nam',
        skillTitle: 'TIA NĂNG LƯỢNG',
        clashBalance: 0,
      },
      {
        kind: 'energy_beam',
        phase: 'active',
        progress: 0.65, // blast
        faction: 'blue',
        username: 'Nam',
        skillTitle: 'TIA NĂNG LƯỢNG',
        clashBalance: 0,
      },
      {
        kind: 'meteor',
        phase: 'active',
        progress: 0.2, // descent
        faction: 'red',
        username: 'Linh',
        skillTitle: 'THIÊN THẠCH HỦY DIỆT',
        clashBalance: 0,
      },
      {
        kind: 'meteor',
        phase: 'active',
        progress: 0.6, // crater explosion
        faction: 'red',
        username: 'Linh',
        skillTitle: 'THIÊN THẠCH HỦY DIỆT',
        clashBalance: 0,
      },
      {
        kind: 'beam_clash',
        phase: 'active',
        progress: 0.5,
        faction: 'blue',
        username: 'BlueKing',
        opposingUsername: 'RedQueen',
        skillTitle: 'ĐỌ CHƯỞNG!',
        clashBalance: 0.45,
      },
      {
        kind: 'beam_clash',
        phase: 'resolve',
        progress: 0.4,
        faction: 'blue',
        username: 'BlueKing',
        opposingUsername: 'RedQueen',
        skillTitle: 'ĐỌ CHƯỞNG!',
        clashBalance: 1,
      },
    ];

    for (const [idx, cin] of cinematics.entries()) {
      vfx.step(fighters, cin, idx);
      const tracker = createTrackingContext();
      vfx.renderWorld(tracker.ctx, fighters, cin, darkPalette);
      expect(tracker.depth()).toBe(0);
      expect(tracker.alpha()).toBe(1);
      expect(tracker.composite()).toBe('source-over');
      expect(tracker.compositesUsed).toContain('lighter');
      expect(tracker.log.length).toBeGreaterThan(5);
    }
  });
});

describe('LiveVfxEngine screen-space Cut-in, B&W Impact Frame, Beam Clash HUD & Avatar safety', () => {
  it('never renders Cut-in or Impact Frame for null or revenge_combo', () => {
    const vfx = new LiveVfxEngine();

    const tNull = createTrackingContext();
    vfx.renderScreen(tNull.ctx, null, darkPalette);
    expect(tNull.log).toHaveLength(0);
    expect(tNull.depth()).toBe(0);

    for (const phase of ['cut_in', 'impact_frame', 'active', 'resolve'] as const) {
      const tracker = createTrackingContext();
      vfx.renderScreen(
        tracker.ctx,
        {
          kind: 'revenge_combo',
          phase,
          progress: 0.5,
          faction: 'blue',
          username: 'Viewer1',
          skillTitle: 'LIÊN HOÀN 7 ĐÒN',
          clashBalance: 0,
        },
        darkPalette,
      );
      expect(tracker.log).toHaveLength(0);
      expect(tracker.depth()).toBe(0);
      expect(tracker.alpha()).toBe(1);
    }
  });

  it('renders B&W Impact Frame with stageShadow/rigLight contrast for Ultimates and Beam Clash', () => {
    const vfx = new LiveVfxEngine();
    for (const kind of ['energy_beam', 'meteor', 'beam_clash'] as const) {
      for (const pal of [lightPalette, darkPalette]) {
        const tracker = createTrackingContext();
        vfx.renderScreen(
          tracker.ctx,
          {
            kind,
            phase: 'impact_frame',
            progress: 0.1,
            faction: 'red',
            username: 'Tester',
            skillTitle: 'TUYỆT KỸ',
            clashBalance: 0,
          },
          pal,
        );
        expect(tracker.depth()).toBe(0);
        expect(tracker.alpha()).toBe(1);
        const joined = tracker.log.join('\n');
        expect(joined).toContain(`fillRect 0.0,0.0,${LIVE_ARENA_WIDTH}.0,${LIVE_ARENA_HEIGHT}.0`);
        expect(joined).toContain(pal.stageShadow);
        expect(joined).toContain(pal.rigLight);
      }
    }
  });

  it('renders Cut-in banner safely in Node when Image is undefined using stylized monogram crest', () => {
    expect(typeof Image).toBe('undefined');
    const vfx = new LiveVfxEngine();
    const tracker = createTrackingContext();

    vfx.renderScreen(
      tracker.ctx,
      {
        kind: 'energy_beam',
        phase: 'cut_in',
        progress: 0.4,
        faction: 'blue',
        username: 'Minh Anh',
        avatarUrl: 'https://example.com/avatar.png',
        skillTitle: 'TIA NĂNG LƯỢNG',
        clashBalance: 0,
      },
      darkPalette,
    );

    expect(tracker.depth()).toBe(0);
    expect(tracker.alpha()).toBe(1);
    expect(tracker.drawImageCalls()).toBe(0);
    expect(tracker.texts).toContain('MA'); // monogram initials
    expect(tracker.texts.some(t => t.includes('Minh Anh'))).toBe(true);
    expect(tracker.texts).toContain('TIA NĂNG LƯỢNG');
  });

  it('handles Image loading, loaded, error, tainted drawImage, and 32-entry cache eviction gracefully', () => {
    const created: Array<{
      src: string;
      crossOrigin: string;
      complete: boolean;
      naturalWidth: number;
      onload?: () => void;
      onerror?: () => void;
    }> = [];

    class MockImage {
      src = '';
      crossOrigin = '';
      complete = false;
      naturalWidth = 0;
      onload?: () => void;
      onerror?: () => void;
      constructor() {
        created.push(this);
      }
    }

    vi.stubGlobal('Image', MockImage);
    const vfx = new LiveVfxEngine();

    // 1. Loading state -> draws monogram fallback
    const tLoading = createTrackingContext();
    vfx.renderScreen(
      tLoading.ctx,
      {
        kind: 'meteor',
        phase: 'cut_in',
        progress: 0.3,
        faction: 'red',
        username: 'Bao Long',
        avatarUrl: 'https://example.com/a1.png',
        skillTitle: 'THIÊN THẠCH HỦY DIỆT',
        clashBalance: 0,
      },
      darkPalette,
    );
    expect(created).toHaveLength(1);
    expect(tLoading.drawImageCalls()).toBe(0);
    expect(tLoading.texts).toContain('BL');

    // 2. Loaded state -> draws image
    created[0].complete = true;
    created[0].naturalWidth = 128;
    created[0].onload?.();

    const tLoaded = createTrackingContext();
    vfx.renderScreen(
      tLoaded.ctx,
      {
        kind: 'meteor',
        phase: 'cut_in',
        progress: 0.4,
        faction: 'red',
        username: 'Bao Long',
        avatarUrl: 'https://example.com/a1.png',
        skillTitle: 'THIÊN THẠCH HỦY DIỆT',
        clashBalance: 0,
      },
      darkPalette,
    );
    expect(tLoaded.drawImageCalls()).toBe(1);
    expect(tLoaded.texts).not.toContain('BL');
    expect(tLoaded.depth()).toBe(0);

    // 3. Error state -> falls back to monogram crest
    created[0].onerror?.();
    const tError = createTrackingContext();
    vfx.renderScreen(
      tError.ctx,
      {
        kind: 'meteor',
        phase: 'cut_in',
        progress: 0.5,
        faction: 'red',
        username: 'Bao Long',
        avatarUrl: 'https://example.com/a1.png',
        skillTitle: 'THIÊN THẠCH HỦY DIỆT',
        clashBalance: 0,
      },
      darkPalette,
    );
    expect(tError.drawImageCalls()).toBe(0);
    expect(tError.texts).toContain('BL');

    // 4. Cache cap (32 entries) eviction check: inserting 40 distinct URLs keeps cache bounded and re-fetches evicted URL
    for (let i = 0; i < 40; i++) {
      const t = createTrackingContext();
      vfx.renderScreen(
        t.ctx,
        {
          kind: 'energy_beam',
          phase: 'cut_in',
          progress: 0.3,
          faction: 'blue',
          username: `U${i}`,
          avatarUrl: `https://example.com/u-${i}.png`,
          skillTitle: 'TIA NĂNG LƯỢNG',
          clashBalance: 0,
        },
        darkPalette,
      );
    }
    const countBeforeEvictCheck = created.length;
    const tCheck = createTrackingContext();
    vfx.renderScreen(
      tCheck.ctx,
      {
        kind: 'energy_beam',
        phase: 'cut_in',
        progress: 0.3,
        faction: 'blue',
        username: 'U0',
        avatarUrl: 'https://example.com/u-0.png',
        skillTitle: 'TIA NĂNG LƯỢNG',
        clashBalance: 0,
      },
      darkPalette,
    );
    expect(created.length).toBe(countBeforeEvictCheck + 1);
  });

  it('renders Beam Clash cut-in and active tug-of-war HUD bar reflecting clashBalance', () => {
    const vfx = new LiveVfxEngine();

    const tCutIn = createTrackingContext();
    vfx.renderScreen(
      tCutIn.ctx,
      {
        kind: 'beam_clash',
        phase: 'cut_in',
        progress: 0.5,
        faction: 'blue',
        username: 'PlayerBlue',
        opposingUsername: 'PlayerRed',
        skillTitle: 'ĐỌ CHƯỞNG!',
        clashBalance: 0,
      },
      darkPalette,
    );
    expect(tCutIn.depth()).toBe(0);
    expect(tCutIn.texts).toContain('PlayerBlue');
    expect(tCutIn.texts).toContain('PlayerRed');
    expect(tCutIn.texts).toContain('ĐỌ CHƯỞNG!');

    const tHud = createTrackingContext();
    vfx.renderScreen(
      tHud.ctx,
      {
        kind: 'beam_clash',
        phase: 'active',
        progress: 0.5,
        faction: 'blue',
        username: 'PlayerBlue',
        opposingUsername: 'PlayerRed',
        skillTitle: 'ĐỌ CHƯỞNG!',
        clashBalance: 0.5,
      },
      darkPalette,
    );
    expect(tHud.depth()).toBe(0);
    expect(tHud.texts).toContain('ĐỌ CHƯỞNG!');
    expect(tHud.texts).toContain('75%');
    expect(tHud.texts).toContain('25%');
  });

  it('ignores non-finite inputs safely without emitting NaN or Infinity into canvas calls', () => {
    const vfx = new LiveVfxEngine();
    const badFighters = makeFighters([
      { worldX: Number.NaN, worldY: Number.POSITIVE_INFINITY, superForm: true },
      { worldX: 500, worldY: 330, speedBuff: true },
    ]);

    vfx.emit({ type: 'hit_spark', x: Number.NaN, y: 200, color: darkPalette.hit });
    vfx.emit({ type: 'heal', x: 200, y: Number.NEGATIVE_INFINITY, color: darkPalette.hurt });
    vfx.emit({ type: 'lightning', x: Number.NaN, groundY: 330, color: darkPalette.special });
    vfx.recordAfterimage(0, Number.NaN, 330, 1, darkPalette.p1, { hip: [Number.NaN, 0] });

    vfx.step(badFighters, {
      kind: 'beam_clash',
      phase: 'active',
      progress: Number.NaN,
      faction: 'blue',
      username: '',
      skillTitle: '',
      clashBalance: Number.NaN,
    }, Number.NaN);

    const tracker = createTrackingContext();
    vfx.renderAfterimages(tracker.ctx, darkPalette);
    vfx.renderWorld(tracker.ctx, badFighters, null, darkPalette);
    vfx.renderScreen(
      tracker.ctx,
      {
        kind: 'beam_clash',
        phase: 'active',
        progress: Number.NaN,
        faction: 'blue',
        username: '',
        skillTitle: '',
        clashBalance: Number.NaN,
      },
      darkPalette,
    );

    expect(tracker.depth()).toBe(0);
    expect(tracker.alpha()).toBe(1);
  });
});

describe('LiveVfxEngine 120-frame active-VFX performance benchmark', () => {
  it('stays under 16.7ms/frame (target < 5ms) with <= 180 particles during simultaneous Super Form + Beam Clash', () => {
    const vfx = new LiveVfxEngine();
    const ctx = createFastBenchmarkContext();
    const pose = samplePose('Idle', 0);
    const fighters = makeFighters([
      { superForm: true, worldX: 300, worldY: 330 },
      { superForm: true, worldX: 660, worldY: 330 },
    ]);
    const clash: VfxCinematicView = {
      kind: 'beam_clash',
      phase: 'active',
      progress: 0.5,
      faction: 'blue',
      username: 'BlueStar',
      opposingUsername: 'RedNova',
      skillTitle: 'ĐỌ CHƯỞNG!',
      clashBalance: 0.2,
    };

    // Pre-saturate particle pool to 180
    for (let i = 0; i < 12; i++) {
      vfx.emit({
        type: 'hit_spark',
        x: 480,
        y: 260,
        color: darkPalette.special,
        count: 20,
        heavy: true,
      });
    }
    expect(vfx.getActiveParticleCount()).toBe(MAX_PARTICLES);

    // Warmup 10 frames
    for (let f = 0; f < 10; f++) {
      vfx.step(fighters, clash, f);
      vfx.renderAfterimages(ctx, darkPalette);
      vfx.renderWorld(ctx, fighters, clash, darkPalette);
      vfx.renderScreen(ctx, clash, darkPalette);
    }

    const frames = 120;
    const start = performance.now();
    for (let f = 0; f < frames; f++) {
      if (f % 2 === 0) {
        vfx.recordAfterimage(0, 300 + (f % 10), 330, 1, darkPalette.p1, pose);
        vfx.recordAfterimage(1, 660 - (f % 10), 330, -1, darkPalette.p2, pose);
      }
      if (f % 4 === 0) {
        vfx.emit({
          type: 'hit_spark',
          x: 480,
          y: 274,
          color: darkPalette.revenge,
          count: 10,
          heavy: f % 12 === 0,
        });
      }
      clash.progress = (f % 120) / 120;
      clash.clashBalance = Math.sin(f * 0.1) * 0.6;

      vfx.step(fighters, clash, f);
      vfx.renderAfterimages(ctx, darkPalette);
      vfx.renderWorld(ctx, fighters, clash, darkPalette);
      vfx.renderScreen(ctx, clash, darkPalette);

      expect(vfx.getActiveParticleCount()).toBeLessThanOrEqual(MAX_PARTICLES);
    }
    const elapsedMs = performance.now() - start;
    const meanFrameMs = elapsedMs / frames;

    expect(meanFrameMs).toBeLessThanOrEqual(16.7);
    expect(meanFrameMs).toBeLessThan(5);
  });
});
