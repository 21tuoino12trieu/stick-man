import { afterEach, describe, expect, it, vi } from 'vitest';
import themesCss from '../../src/themes.css?raw';
import liveCss from '../../src/live/live.css?raw';
import renderSource from '../../src/live/render.ts?raw';
import runtimeSource from '../../src/live/runtime.ts?raw';
import mainSource from '../../src/main.ts?raw';
import data from '../../src/data/poses.json';
import { FIGURE_SCALE } from '../../src/data/figure-scale';
import rules from '../../src/data/rules.json';
import { PALETTE_KEYS, type Palette } from '../../src/platform/theme';
import { STAGE_IDS } from '../../src/render/stages';
import { animations, samplePose } from '../../src/render/skeleton';
import { sampleDepths } from '../../src/render/depth';
import { createGame, snapshot } from '../../src/simulation/state';
import { createDynamicCamera, LIVE_ARENA_HEIGHT, LIVE_ARENA_WIDTH, type DynamicCameraState } from '../../src/live/camera';
import {
  buildLiveMarkup,
  formatCountdownText,
  formatMatchLabel,
  formatRoundLabel,
  formatSummaryWinner,
  isLiveMode,
  isTestMode,
  liveMarkup,
  parseLiveOptions,
  resolveLiveOptions,
  simulatorMarkup,
} from '../../src/live/markup';
import { renderLive } from '../../src/live/render';
import { LiveVfxEngine } from '../../src/live/vfx';

type Point = number[];
type Matrix = [number, number, number, number, number, number];

class RecordedPath {
  centers: Point[] = [];
  arc(x: number, y: number): void {
    this.centers.push([x, y]);
  }
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
  rect(): void {}
}

function matrixRecorder() {
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  let triangle: Point[] = [];
  const stack: Matrix[] = [];
  const seen = new Set<RecordedPath>();
  const segments: Point[][] = [];
  const point = (x: number, y: number): Point => [
    matrix[0] * x + matrix[2] * y + matrix[4],
    matrix[1] * x + matrix[3] * y + matrix[5],
  ];
  const ctx = {
    save() {
      stack.push([...matrix]);
    },
    restore() {
      matrix = stack.pop()!;
    },
    transform(a: number, b: number, c: number, d: number, e: number, f: number) {
      const m = matrix;
      matrix = [
        m[0] * a + m[2] * b,
        m[1] * a + m[3] * b,
        m[0] * c + m[2] * d,
        m[1] * c + m[3] * d,
        m[0] * e + m[2] * f + m[4],
        m[1] * e + m[3] * f + m[5],
      ];
    },
    translate(x: number, y: number) {
      this.transform(1, 0, 0, 1, x, y);
    },
    scale(x: number, y: number) {
      this.transform(x, 0, 0, y, 0, 0);
    },
    rotate(a: number) {
      this.transform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0);
    },
    beginPath() {
      triangle = [];
    },
    moveTo(x: number, y: number) {
      triangle.push(point(x, y));
    },
    lineTo(x: number, y: number) {
      triangle.push(point(x, y));
    },
    closePath() {},
    clip() {},
    stroke() {},
    arc() {},
    clearRect() {},
    fillRect() {},
    fillText() {},
    rect() {},
    ellipse() {},
    quadraticCurveTo() {},
    strokeText() {},
    drawImage() {},
    fill(path?: RecordedPath) {
      if (path && !seen.has(path)) {
        seen.add(path);
        segments.push(path.centers.map(([x, y]) => point(x, y)));
      }
      if (!path && triangle.length === 3) {
        triangle = [];
      }
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, segments };
}

function proxyRecorder() {
  const log: string[] = [];
  const colors: string[] = [];
  const alphaStack: number[] = [];
  let depth = 0;
  let alpha = 1;
  const gradient = () => ({
    addColorStop: (offset: number, color: string) => {
      colors.push(color);
      log.push(`stop ${offset} ${color}`);
    },
  });
  const target: Record<string, unknown> = {
    save: () => {
      depth++;
      alphaStack.push(alpha);
      log.push('save');
    },
    restore: () => {
      depth--;
      alpha = alphaStack.pop() ?? 1;
      log.push('restore');
    },
    createLinearGradient: gradient,
    createRadialGradient: gradient,
  };
  const ctx = new Proxy(target, {
    get: (t, key: string) =>
      key === 'globalAlpha'
        ? alpha
        : key in t
          ? t[key]
          : (...args: unknown[]) => {
              log.push(
                `${key} ${args
                  .map(a => (typeof a === 'number' ? a.toFixed(2) : String(a)))
                  .join(',')}`,
              );
            },
    set: (t, key: string, value) => {
      if (key === 'globalAlpha') alpha = value as number;
      if ((key === 'fillStyle' || key === 'strokeStyle') && typeof value === 'string') {
        colors.push(value);
      }
      log.push(`${key}=${String(value)}`);
      t[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, log, colors, depth: () => depth, alpha: () => alpha };
}

const themeBlocks = [...themesCss.matchAll(/\{([^}]+)\}/g)].map(match =>
  Object.fromEntries(
    [...match[1].matchAll(/--([\w-]+):\s*(#[\da-f]{6}|[\d.]+)/g)].map(m => [m[1], m[2]]),
  ),
);
const palettes = themeBlocks.slice(0, 2).map(tokens => ({
  ...Object.fromEntries(PALETTE_KEYS.map(key => [key, tokens[key]])),
  boxAlpha: Number(tokens['box-alpha']),
}) as Palette);

afterEach(() => vi.unstubAllGlobals());

describe('live mode pure routing & formatting helpers', () => {
  it('detects ?mode=live accurately', () => {
    expect(isLiveMode('?mode=live')).toBe(true);
    expect(isLiveMode('?stage=shrine&mode=live&theme=light')).toBe(true);
    expect(isLiveMode('')).toBe(false);
    expect(isLiveMode('?mode=1v1')).toBe(false);
    expect(isLiveMode('?mode=LIVE')).toBe(false);
    expect(isLiveMode('?live=1')).toBe(false);
  });

  it('parses stage and theme query options with safe defaults', () => {
    expect(parseLiveOptions('?mode=live')).toEqual({ stage: 'dojo', theme: 'dark' });
    expect(parseLiveOptions('?mode=live&stage=rooftop&theme=light')).toEqual({
      stage: 'rooftop',
      theme: 'light',
    });
    expect(parseLiveOptions('?mode=live&stage=shrine&theme=dark')).toEqual({
      stage: 'shrine',
      theme: 'dark',
    });
    expect(parseLiveOptions('?mode=live&stage=unknown&theme=neon')).toEqual({
      stage: 'dojo',
      theme: 'dark',
    });
  });

  it('resolves stage and theme from URL override first, then localStorage, then safe defaults', () => {
    // No window/localStorage (Node default) -> defaults
    expect(resolveLiveOptions('?mode=live')).toEqual({ stage: 'dojo', theme: 'dark' });

    const store = new Map<string, string>([
      ['stickman.stage', 'shrine'],
      ['stickman.theme', 'light'],
    ]);
    const mockStorage = {
      getItem: (key: string) => store.get(key) ?? null,
    };
    vi.stubGlobal('localStorage', mockStorage);
    vi.stubGlobal('window', { localStorage: mockStorage });

    // Falls back to localStorage when query params are absent
    expect(resolveLiveOptions('?mode=live')).toEqual({ stage: 'shrine', theme: 'light' });

    // URL query overrides localStorage when valid
    expect(resolveLiveOptions('?mode=live&stage=rooftop&theme=dark')).toEqual({
      stage: 'rooftop',
      theme: 'dark',
    });

    // Invalid URL params fall back to valid localStorage values
    expect(resolveLiveOptions('?mode=live&stage=invalid&theme=sepia')).toEqual({
      stage: 'shrine',
      theme: 'light',
    });

    // Corrupt localStorage values fall back to safe defaults
    store.set('stickman.stage', 'unknown_stage');
    store.set('stickman.theme', 'neon');
    expect(resolveLiveOptions('?mode=live')).toEqual({ stage: 'dojo', theme: 'dark' });

    // SecurityError from localStorage.getItem never throws and falls back safely
    const throwingStorage = {
      getItem: () => {
        throw new DOMException('Blocked storage', 'SecurityError');
      },
    };
    vi.stubGlobal('localStorage', throwingStorage);
    vi.stubGlobal('window', { localStorage: throwingStorage });
    expect(resolveLiveOptions('?mode=live')).toEqual({ stage: 'dojo', theme: 'dark' });
    expect(resolveLiveOptions('?mode=live&stage=rooftop&theme=light')).toEqual({
      stage: 'rooftop',
      theme: 'light',
    });
  });

  it('formats Vietnamese round, match, winner, and countdown labels', () => {
    expect(formatRoundLabel(1)).toBe('Hiệp 01');
    expect(formatRoundLabel(12)).toBe('Hiệp 12');
    expect(formatMatchLabel(1)).toBe('Trận 1');
    expect(formatMatchLabel(7)).toBe('Trận 7');
    expect(formatSummaryWinner(0)).toBe('XANH THẮNG TRẬN!');
    expect(formatSummaryWinner(1)).toBe('ĐỎ THẮNG TRẬN!');
    expect(formatSummaryWinner('draw')).toBe('TRẬN HÒA!');
    expect(formatSummaryWinner(null)).toBe('TRẬN HÒA!');
    expect(formatCountdownText(5)).toBe('Trận tiếp theo sau 5s');
    expect(formatCountdownText(0)).toBe('Trận tiếp theo sau 0s');
  });
});

describe('liveMarkup portrait structure & Vietnamese gift legend', () => {
  it('includes 1080x1920 root, 20%/50%/30% regions, canvas, summary overlay, and HUD targets', () => {
    expect(liveMarkup).toContain('id="live-app"');
    expect(liveMarkup).toContain('data-mode="live"');
    expect(liveMarkup).toContain('data-region="top-hud"');
    expect(liveMarkup).toContain('data-region="arena"');
    expect(liveMarkup).toContain('data-region="bottom-safe"');
    expect(liveMarkup).toContain(
      `<canvas id="live-canvas" width="${LIVE_ARENA_WIDTH}" height="${LIVE_ARENA_HEIGHT}"`,
    );
    expect(liveMarkup).toContain('data-live-summary');
    expect(liveMarkup).toContain('data-live-legend');
    expect(liveMarkup).toContain('data-live-mvp');
    expect(liveMarkup).toContain('data-live-score-blue');
    expect(liveMarkup).toContain('data-live-score-red');
    expect(liveMarkup).toContain('data-live-fighter="0"');
    expect(liveMarkup).toContain('data-live-fighter="1"');
    expect(liveMarkup).toContain(`${rules.maxHealth} / ${rules.maxHealth}`);
    expect(liveMarkup.match(/class="live-pip"/g)).toHaveLength(rules.winsRequired * 2);
  });

  it('includes Vietnamese HUD labels and all 5 TikTok LIVE interaction rules', () => {
    for (const phrase of [
      'TRỰC TIẾP · CPU VS CPU',
      'XANH',
      'ĐỎ',
      'Hiệp 01',
      'Trận 1',
      'Chờ MVP khán giả...',
      'Sát thương',
      'Đòn trúng',
      'Combo tối đa',
      'Bảng chú thích quà tặng',
      'Tỉ số hiệp',
      'Điểm phiên',
      'Trận tiếp theo sau',
    ]) {
      expect(liveMarkup).toContain(phrase);
    }

    // All 5 gift rules from R1
    expect(liveMarkup).toContain('"1" / "2"');
    expect(liveMarkup).toContain('"đỏ" / "xanh"');
    expect(liveMarkup).toContain('Thả tim (Like)');
    expect(liveMarkup).toContain('1–10 xu');
    expect(liveMarkup).toContain('Hoa hồng');
    expect(liveMarkup).toContain('combo 7 đòn');
    expect(liveMarkup).toContain('30–100 xu');
    expect(liveMarkup).toContain('Siêu Cấp');
    expect(liveMarkup).toContain('Super Form / Aura');
    expect(liveMarkup).toContain('15s');
    expect(liveMarkup).toContain('200+ xu');
    expect(liveMarkup).toContain('Anime Cut-in');
    expect(liveMarkup).toContain('Đọ Chưởng');
    expect(liveMarkup).toContain('Beam Clash');
  });
});

describe('renderLive camera transform, framing, and canvas hygiene', () => {
  it('applies exact camera pan, zoom, and shake affine transform to fighter joints without mutating game state', () => {
    vi.stubGlobal('Path2D', RecordedPath);
    const cameras: DynamicCameraState[] = [
      createDynamicCamera(),
      {
        ...createDynamicCamera(),
        x: 360,
        y: 210,
        zoom: 1.35,
        shakeOffsetX: 12,
        shakeOffsetY: -7,
      },
      {
        ...createDynamicCamera(),
        x: 480,
        y: 272,
        zoom: 1.125,
        shakeOffsetX: 15,
        shakeOffsetY: 0,
      },
      {
        ...createDynamicCamera(),
        x: 480,
        y: 272,
        zoom: 1.125,
        shakeOffsetX: -15,
        shakeOffsetY: 0,
      },
    ];

    const expectedBones = [
      ...data.skeleton.bones.map(b => ({ id: b.joint, points: [b.joint, b.parent] as const })),
      { id: 'headCircle', points: ['head'] as const },
    ];
    const idlePose = samplePose('Idle', 0);
    const idleDepths = sampleDepths('Idle', 0);
    const expectedOrder = [...expectedBones].sort((a, b) => idleDepths[a.id] - idleDepths[b.id]);

    for (const camera of cameras) {
      const game = createGame();
      const before = snapshot(game);
      const record = matrixRecorder();
      renderLive(
        { getContext: () => record.ctx } as unknown as HTMLCanvasElement,
        game,
        before,
        0,
        palettes[1],
        camera,
      );

      expect(record.segments.length).toBe(expectedOrder.length * 2);
      for (const f of game.fighters) {
        const ordered = [...expectedOrder].sort((a, b) => {
          const depthVal = (id: string, value: number) => {
            if (f.facing === -1 || ['neck', 'head', 'headCircle'].includes(id)) return value;
            for (const side of ['left', 'right']) {
              if (['Shoulder', 'Elbow', 'Hand'].some(part => id === side + part)) {
                return value - 2 * idleDepths[side + 'Shoulder'];
              }
            }
            return -value;
          };
          return depthVal(a.id, idleDepths[a.id]) - depthVal(b.id, idleDepths[b.id]);
        });

        for (const [i, segment] of ordered.entries()) {
          for (const [j, jointName] of segment.points.entries()) {
            const [x, y] = idlePose[jointName];
            const drawn = record.segments[f.id * expectedOrder.length + i][j];
            const worldX =
              (drawn[0] - LIVE_ARENA_WIDTH / 2 - camera.shakeOffsetX) / camera.zoom + camera.x;
            const worldY =
              (drawn[1] - LIVE_ARENA_HEIGHT / 2 - camera.shakeOffsetY) / camera.zoom + camera.y;
            expect((worldX - f.x / 256) / FIGURE_SCALE).toBeCloseTo(x * f.facing, 10);
            expect((worldY - 330) / FIGURE_SCALE).toBeCloseTo(y, 10);
          }
        }
      }

      expect(game).toEqual(before);
      expect(animations.Idle.durationFrames).toBeGreaterThan(0);
    }
  });

  it.each(STAGE_IDS.flatMap(stage => [0, 1].map(theme => [stage, theme] as const)))(
    'paints %s (theme %s) with balanced canvas state, palette colors only, and zero German banners',
    (stage, theme) => {
      vi.stubGlobal('Path2D', RecordedPath);
      const game = createGame();
      const before = snapshot(game);
      const r = proxyRecorder();
      renderLive(
        { getContext: () => r.ctx } as unknown as HTMLCanvasElement,
        game,
        before,
        0,
        palettes[theme],
        createDynamicCamera(),
        [],
        undefined,
        stage,
      );

      expect(r.depth()).toBe(0);
      expect(r.alpha()).toBe(1);
      const joined = r.log.join('\n');
      expect(joined).not.toMatch(/undefined|NaN|Infinity/);
      expect(joined).toContain(`fillStyle=${palettes[theme].arena}`);
      expect(joined).toContain(`fillRect 0.00,0.00,${LIVE_ARENA_WIDTH}.00,${LIVE_ARENA_HEIGHT}.00`);
      for (const color of r.colors) {
        expect(color).toMatch(/^#[\da-f]{6}([\da-f]{2})?$/);
      }
      expect(joined).not.toMatch(/fillText|strokeText/);
      expect(joined).not.toMatch(/PAUSE|RUNDE|PLAYER|NEUSTART|UNENTSCHIEDEN|WINS/);
    },
  );

  it('draws conditional 18px edge-fade strips only when shake exposes stage borders at wide zoom', () => {
    vi.stubGlobal('Path2D', RecordedPath);
    const game = createGame();
    const before = snapshot(game);

    const normal = proxyRecorder();
    renderLive(
      { getContext: () => normal.ctx } as unknown as HTMLCanvasElement,
      game,
      before,
      0,
      palettes[1],
      createDynamicCamera(),
    );
    expect(normal.log.join('\n')).not.toContain('fillRect 0.00,0.00,18.00,359.00');
    expect(normal.log.join('\n')).not.toContain('fillRect 942.00,0.00,18.00,359.00');

    const shakenLeft = proxyRecorder();
    renderLive(
      { getContext: () => shakenLeft.ctx } as unknown as HTMLCanvasElement,
      game,
      before,
      0,
      palettes[1],
      { ...createDynamicCamera(), x: 480, zoom: 1.125, shakeOffsetX: 15 },
    );
    expect(shakenLeft.log.join('\n')).toContain('fillRect 0.00,0.00,18.00,359.00');
    expect(shakenLeft.log.join('\n')).not.toContain('fillRect 942.00,0.00,18.00,359.00');
    expect(shakenLeft.depth()).toBe(0);
    expect(shakenLeft.alpha()).toBe(1);

    const shakenRight = proxyRecorder();
    renderLive(
      { getContext: () => shakenRight.ctx } as unknown as HTMLCanvasElement,
      game,
      before,
      0,
      palettes[1],
      { ...createDynamicCamera(), x: 480, zoom: 1.125, shakeOffsetX: -15 },
    );
    expect(shakenRight.log.join('\n')).toContain('fillRect 942.00,0.00,18.00,359.00');
    expect(shakenRight.log.join('\n')).not.toContain('fillRect 0.00,0.00,18.00,359.00');
    expect(shakenRight.depth()).toBe(0);
    expect(shakenRight.alpha()).toBe(1);
  });
});

describe('live mode static hygiene & isolation contracts', () => {
  it('keeps live.css free of color literals and cleanly scoped to 1080x1920 20/50/30 grid', () => {
    expect(liveCss).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(/i);
    expect(liveCss).toContain('#live-app[data-mode="live"]');
    expect(liveCss).toContain('width: 1080px');
    expect(liveCss).toContain('height: 1920px');
    expect(liveCss).toContain('grid-template-rows: 384px 960px 576px');
    expect(liveCss).toContain('aspect-ratio: 1080 / 960');
    expect(liveCss).toContain('[hidden]');

    const appRule = liveCss.match(/#app:has\(>\s*#live-app\[data-mode="live"\]\)\s*\{([^}]+)\}/);
    expect(appRule).not.toBeNull();
    expect(appRule![1]).toContain('overflow: hidden');
    expect(appRule![1]).toContain('place-items: center');
    expect(appRule![1]).toContain('place-content: center');
  });

  it('keeps live render.ts free of color literals, shadowBlur, offscreen canvases, and German banners', () => {
    expect(renderSource).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(/i);
    expect(renderSource).not.toMatch(/shadowBlur/);
    expect(renderSource).not.toMatch(/OffscreenCanvas|createElement/);
    expect(renderSource).not.toMatch(/PAUSE|NEUSTART|UNENTSCHIEDEN|RUNDE AN|PLAYER .* WINS/);
  });

  it('keeps live runtime.ts 24/7 uninterrupted with no auto-pause listeners or storage calls', () => {
    expect(runtimeSource).toContain('pauseOnSuspend: false');
    expect(runtimeSource).toContain("new CpuPlayer('hard', 0)");
    expect(runtimeSource).toContain("new CpuPlayer('hard', 1)");
    expect(runtimeSource).not.toMatch(/blur|visibilitychange|gamepaddisconnected/);
    expect(runtimeSource).not.toMatch(/localStorage|sessionStorage/);
  });

  it('routes ?mode=live cleanly in main.ts without statically importing style.css', () => {
    expect(mainSource).not.toMatch(/^import\s+['"]\.\/style\.css['"]/m);
    expect(mainSource).toContain("import './themes.css'");
    expect(mainSource).toContain('isLiveMode(window.location.search)');
    expect(mainSource).toContain("import('./live/runtime')");
    expect(mainSource).toContain("import('./style.css')");
  });
});

describe('Phase 2 HUD, clean OBS mode, simulator markup, and VFX render integration', () => {
  it('detects ?test=1 accurately via isTestMode', () => {
    expect(isTestMode('?mode=live&test=1')).toBe(true);
    expect(isTestMode('?test=1')).toBe(true);
    expect(isTestMode('?mode=live')).toBe(false);
    expect(isTestMode('?mode=live&test=0')).toBe(false);
    expect(isTestMode('?mode=live&test=true')).toBe(false);
    expect(isTestMode('')).toBe(false);
  });

  it('keeps clean OBS mode free of simulator controls and preserves shared energy & hidden super badges', () => {
    const obsMarkup = buildLiveMarkup(false);
    expect(obsMarkup).toBe(liveMarkup);
    expect(obsMarkup).toContain('data-live-legend');
    expect(obsMarkup).not.toContain('data-live-simulator');
    expect(obsMarkup).not.toContain('data-sim-action');
    expect(obsMarkup).not.toContain('data-sim-faction');

    // Shared energy bar must never match E2E fighter HP selectors
    expect(obsMarkup).toContain('data-live-energy-track');
    expect(obsMarkup).toContain('aria-label="Thanh năng lượng chung"');
    expect(obsMarkup).toContain('aria-valuemax="100"');
    expect(obsMarkup).toContain('data-live-energy-fill');
    expect(obsMarkup).toContain('data-live-energy-text');
    const energyRow = obsMarkup.match(/<div class="live-energy-row">[\s\S]*?<\/div>\s*<section class="live-mvp-bar"/);
    expect(energyRow).not.toBeNull();
    expect(energyRow![0].toLowerCase()).not.toMatch(/máu|hp|leben|aria-valuemax="1000"|\.live-hp-fill|\.hp-fill/);

    // Pre-mounted hidden Super Form badges inside .live-pips
    expect(obsMarkup).toContain('data-live-super="0" hidden');
    expect(obsMarkup).toContain('data-live-super="1" hidden');
    expect(obsMarkup).toContain('data-live-super-name="0"');
    expect(obsMarkup).toContain('data-live-super-name="1"');
    expect(obsMarkup).toContain('data-live-super-time="0"');
    expect(obsMarkup).toContain('data-live-super-time="1"');
  });

  it('mounts Vietnamese simulator panel in ?mode=live&test=1 with zero extra <canvas> elements', () => {
    expect(simulatorMarkup).not.toMatch(/<canvas\b/i);

    const testMarkup = buildLiveMarkup(true);
    expect(testMarkup).toContain('data-live-simulator');
    expect(testMarkup).not.toContain('data-live-legend');
    expect(testMarkup.match(/<canvas\b/gi)).toHaveLength(1);

    expect(testMarkup).toContain('data-sim-faction="blue"');
    expect(testMarkup).toContain('data-sim-faction="red"');
    for (const action of [
      'comment-blue',
      'comment-red',
      'like-burst',
      'like-full',
      'small-combo',
      'small-lightning',
      'small-heal',
      'medium-super',
      'large-beam',
      'large-meteor',
      'beam-clash',
      'toggle-mute',
    ]) {
      expect(testMarkup).toContain(`data-sim-action="${action}"`);
    }
  });

  it('integrates LiveVfxEngine cleanly in renderLive with balanced state and Super Form afterimages', () => {
    vi.stubGlobal('Path2D', RecordedPath);
    const game = createGame();
    game.frame = 2;
    const before = snapshot(game);
    const vfx = new LiveVfxEngine();
    const r = proxyRecorder();

    renderLive(
      { getContext: () => r.ctx } as unknown as HTMLCanvasElement,
      game,
      before,
      0,
      palettes[1],
      createDynamicCamera(),
      [],
      undefined,
      'dojo',
      {
        engine: vfx,
        superForms: [true, false],
        speedBuffs: [false, true],
        cinematic: {
          kind: 'energy_beam',
          phase: 'cut_in',
          progress: 0.4,
          faction: 'blue',
          username: 'Khán giả VIP',
          skillTitle: 'TIA NĂNG LƯỢNG',
          clashBalance: 0,
        },
      },
    );

    expect(r.depth()).toBe(0);
    expect(r.alpha()).toBe(1);
    const joined = r.log.join('\n');
    expect(joined).not.toMatch(/undefined|NaN|Infinity/);
    expect(joined).toContain('fillText');
    expect(game).toEqual(before);

    // Ensure Super Form afterimage was recorded and renders on the subsequent pass
    const secondPass = proxyRecorder();
    renderLive(
      { getContext: () => secondPass.ctx } as unknown as HTMLCanvasElement,
      game,
      before,
      0,
      palettes[1],
      createDynamicCamera(),
      [],
      undefined,
      'dojo',
      {
        engine: vfx,
        superForms: [true, false],
        speedBuffs: [false, false],
        cinematic: null,
      },
    );
    expect(secondPass.depth()).toBe(0);
    expect(secondPass.alpha()).toBe(1);
    expect(secondPass.log.join('\n')).toContain('globalCompositeOperation=lighter');
  });

  it('enforces reduced-motion and minimum 44px hit targets in live.css simulator styles', () => {
    expect(liveCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(liveCss).toContain('min-height: 44px');
    expect(liveCss).toContain(':focus-visible');
    expect(liveCss).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(/i);
    expect(renderSource).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(/i);
    expect(renderSource).not.toMatch(/fillText|strokeText/);
  });
});
