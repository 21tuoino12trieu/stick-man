import { expect, test } from '@playwright/test';
import {
  attachErrorMonitors,
  expectLegendCommentRule,
  getRegionMetrics,
  gotoLiveMode,
  gotoOriginalMode,
  measureRafPacing,
  readTelemetry,
  readTopHudMetrics,
  sampleCanvasMetrics,
  waitForCameraShake,
  waitForNextMatch,
} from './helpers';

test.describe('Tier 1 — Core Feature E2E Suite (F1–F7)', () => {
  test.describe('F1: ?mode=live Routing & Classic Mode Preservation', () => {
    test('T1-F1-01: Original mode loads 960x420 arena & German UI when ?mode=live is absent', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoOriginalMode(page);

      const canvas = page.locator('#game');
      await expect(canvas).toHaveAttribute('width', '960');
      await expect(canvas).toHaveAttribute('height', '420');
      await expect(page.locator('#match-status')).toContainText('LOCAL VERSUS');
      await expect(page.locator('#live-app')).toHaveCount(0);

      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      expect(Math.abs(box!.width / box!.height - 960 / 420)).toBeLessThan(0.05);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F1-02: Original mode preserves keyboard P1 input & pause hotkey', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoOriginalMode(page);

      const canvas = page.locator('#game');
      const initialFrame = Number((await canvas.getAttribute('data-frame')) ?? '0');

      await page.locator('body').click({ position: { x: 10, y: 10 } });
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(200);
      await page.keyboard.up('KeyD');

      const afterMoveFrame = Number((await canvas.getAttribute('data-frame')) ?? '0');
      expect(afterMoveFrame).toBeGreaterThan(initialFrame);

      await page.keyboard.press('KeyP');
      await expect(page.locator('#pause')).toHaveText('Weiter · P');
      await expect(page.locator('#step')).toBeEnabled();

      const pausedFrame = Number((await canvas.getAttribute('data-frame')) ?? '0');
      await page.waitForTimeout(200);
      const afterPauseWaitFrame = Number((await canvas.getAttribute('data-frame')) ?? '0');
      expect(afterPauseWaitFrame).toBe(pausedFrame);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F1-03: ?mode=live mounts live root #live-app[data-mode="live"] and suppresses original toolbar', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
      await expect(page.locator('#game')).toHaveCount(0);
      await expect(page.locator('#pause')).toHaveCount(0);
      await expect(page.locator('#record')).toHaveCount(0);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F1-04: ?mode=live auto-starts CPU vs CPU combat without any user input', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const firstCanvas = await sampleCanvasMetrics(page);
      const firstTelemetry = await readTelemetry(page);
      expect(firstTelemetry.phase).toBe('fighting');

      await page.waitForTimeout(1500);

      const laterTelemetry = await readTelemetry(page);
      const laterCanvas = await sampleCanvasMetrics(page);
      expect(laterTelemetry.frame).toBeGreaterThan(30);
      expect(laterTelemetry.frame).toBeGreaterThan(firstTelemetry.frame);
      expect(laterCanvas.signature).not.toBe(firstCanvas.signature);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F1-05: ?mode=live renders Vietnamese primary HUD without German leaks', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const text = await page.locator('#live-app').innerText();
      expect(text).toMatch(/XANH/i);
      expect(text).toMatch(/ĐỎ/i);
      expect(text).toMatch(/Hiệp/i);
      expect(text).not.toContain('LOCAL VERSUS');
      expect(text).not.toContain('PLAYER 01');
      expect(text).not.toContain('Neustart');
      expect(text).not.toContain('Aufnahme');
      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F2: 9:16 Portrait Layout & Stage Preservation', () => {
    test('T1-F2-01: 1080x1920 viewport renders #live-app edge-to-edge in 9:16 aspect ratio', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await page.setViewportSize({ width: 1080, height: 1920 });
      await gotoLiveMode(page);

      const metrics = await getRegionMetrics(page);
      expect(metrics.liveApp).not.toBeNull();
      expect(Math.abs(metrics.liveApp!.width - 1080)).toBeLessThanOrEqual(2);
      expect(Math.abs(metrics.liveApp!.height - 1920)).toBeLessThanOrEqual(2);
      expect(Math.abs(metrics.liveApp!.width / metrics.liveApp!.height - 9 / 16)).toBeLessThan(0.01);
      expect(metrics.scrollWidth).toBeLessThanOrEqual(1080);
      expect(metrics.scrollHeight).toBeLessThanOrEqual(1920);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F2-02: Vertical layout partitions into Top 20%, Middle 50%, Bottom 30% without overlap', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await page.setViewportSize({ width: 1080, height: 1920 });
      await gotoLiveMode(page);

      const m = await getRegionMetrics(page);
      expect(m.topHud).not.toBeNull();
      expect(m.arena).not.toBeNull();
      expect(m.bottomSafe).not.toBeNull();

      expect(Math.abs(m.topHud!.height - 384)).toBeLessThanOrEqual(16);
      expect(Math.abs(m.arena!.height - 960)).toBeLessThanOrEqual(16);
      expect(Math.abs(m.bottomSafe!.height - 576)).toBeLessThanOrEqual(16);

      expect(m.topHud!.bottom).toBeLessThanOrEqual(m.arena!.top + 1);
      expect(m.arena!.bottom).toBeLessThanOrEqual(m.bottomSafe!.top + 1);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F2-03: #live-canvas renders non-blank arena & fighters inside [data-region="arena"]', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const regions = await getRegionMetrics(page);
      expect(regions.arena).not.toBeNull();
      expect(regions.canvas).not.toBeNull();
      expect(regions.canvas!.width).toBeGreaterThanOrEqual(900);
      expect(regions.canvas!.height).toBeGreaterThanOrEqual(700);
      expect(regions.canvas!.y).toBeGreaterThanOrEqual(regions.arena!.y - 2);
      expect(regions.canvas!.bottom).toBeLessThanOrEqual(regions.arena!.bottom + 2);

      const canvasMetrics = await sampleCanvasMetrics(page);
      expect(canvasMetrics.uniqueColorSampleCount).toBeGreaterThanOrEqual(8);
      expect(canvasMetrics.nonBackgroundPixelShare).toBeGreaterThan(0.05);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F2-04: Existing stage styles (dojo, rooftop, shrine) render distinct live arena backgrounds', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const topBands: string[] = [];
      for (const stageId of ['dojo', 'rooftop', 'shrine']) {
        await page.evaluate((stage) => {
          window.localStorage.setItem('stickman.stage', stage);
        }, stageId);
        await page.reload();
        await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
        await expect
          .poll(async () => (await readTelemetry(page)).frame)
          .toBeGreaterThan(2);

        const metrics = await sampleCanvasMetrics(page);
        expect(metrics.uniqueColorSampleCount).toBeGreaterThanOrEqual(8);
        expect(metrics.nonBackgroundPixelShare).toBeGreaterThan(0.05);
        topBands.push(metrics.topBandSignature);
      }

      const distinctStages = new Set(topBands);
      expect(distinctStages.size).toBeGreaterThanOrEqual(2);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F2-05: light and dark themes render contrasting stage & HUD in live mode', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      await page.evaluate(() => {
        window.localStorage.setItem('stickman.theme', 'light');
      });
      await page.reload();
      await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
      await expect.poll(async () => (await readTelemetry(page)).frame).toBeGreaterThan(2);
      const lightCanvas = await sampleCanvasMetrics(page);

      await page.evaluate(() => {
        window.localStorage.setItem('stickman.theme', 'dark');
      });
      await page.reload();
      await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
      await expect.poll(async () => (await readTelemetry(page)).frame).toBeGreaterThan(2);
      const darkCanvas = await sampleCanvasMetrics(page);

      expect(lightCanvas.topLeftLuminance).toBeGreaterThan(0.5);
      expect(darkCanvas.topLeftLuminance).toBeLessThan(0.3);
      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F3: Vietnamese HUD, Faction Scores & MVP Area', () => {
    test('T1-F3-01: Top HUD displays Vietnamese faction names XANH (Blue) and ĐỎ (Red)', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const topHud = page.locator('[data-region="top-hud"]');
      await expect(topHud).toBeVisible();
      await expect(topHud).toContainText(/XANH/i);
      await expect(topHud).toContainText(/ĐỎ/i);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F3-02: Top HUD renders fighter HP bars that reflect active combat damage', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const initialHud = await readTopHudMetrics(page);
      expect(initialHud.hpPercentages.length).toBeGreaterThanOrEqual(2);
      for (const pct of initialHud.hpPercentages) {
        expect(pct).toBeCloseTo(100, 0);
      }

      await expect
        .poll(
          async () => {
            const hud = await readTopHudMetrics(page);
            return hud.hpPercentages.some((pct) => pct < 100);
          },
          { timeout: 25_000, intervals: [250] },
        )
        .toBe(true);

      const damagedHud = await readTopHudMetrics(page);
      for (const pct of damagedHud.hpPercentages) {
        expect(pct).toBeGreaterThanOrEqual(0);
        expect(pct).toBeLessThanOrEqual(100);
      }
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F3-03: Top HUD displays Vietnamese round label Hiệp, countdown timer, and round win pips', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const hud1 = await readTopHudMetrics(page);
      expect(hud1.text).toMatch(/Hiệp\s*0?1/i);
      expect(hud1.timerValue).not.toBeNull();
      expect(hud1.timerValue!).toBeLessThanOrEqual(99);
      expect(hud1.timerValue!).toBeGreaterThanOrEqual(90);

      const pipCount = await page
        .locator(
          '[data-region="top-hud"] [data-round-pip], [data-region="top-hud"] [data-pip], [data-region="top-hud"] [class*="pip" i], [data-region="top-hud"] .round-wins span, [data-region="top-hud"] [class*="round" i] span, [data-region="top-hud"] [class*="win" i] span',
        )
        .count();
      expect(pipCount).toBeGreaterThanOrEqual(4);

      await page.waitForTimeout(2500);
      const hud2 = await readTopHudMetrics(page);
      expect(hud2.timerValue).not.toBeNull();
      expect(hud2.timerValue!).toBeLessThan(hud1.timerValue!);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F3-04: Top HUD displays initial overall session faction scores 0 vs 0', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const telemetry = await readTelemetry(page);
      expect(telemetry.scoreBlue).toBe(0);
      expect(telemetry.scoreRed).toBe(0);

      const hudText = await page.locator('[data-region="top-hud"]').innerText();
      expect(hudText).toMatch(/\b0\b/);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F3-05: Top HUD includes visible MVP area with waiting state or CPU round stats', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const hud = await readTopHudMetrics(page);
      expect(hud.text).toMatch(/MVP/i);
      expect(hud.text).toMatch(/Chờ|Đang chờ|CPU|Sát thương|Đòn|Combo/i);
      expect(hud.overflowingChildren).toBe(0);
      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F4: Static Vietnamese Gift Legend', () => {
    test('T1-F4-01: [data-live-legend] is visible and strictly contained inside [data-region="bottom-safe"]', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const legend = page.locator('[data-live-legend]');
      await expect(legend).toBeVisible();

      const m = await getRegionMetrics(page);
      expect(m.bottomSafe).not.toBeNull();
      expect(m.legend).not.toBeNull();
      expect(m.legend!.y).toBeGreaterThanOrEqual(m.bottomSafe!.y - 1);
      expect(m.legend!.bottom).toBeLessThanOrEqual(m.bottomSafe!.bottom + 1);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F4-02: Static legend documents Comment rule ("1" / "2" / "đỏ" / "xanh")', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const text = await page.locator('[data-live-legend]').innerText();
      expectLegendCommentRule(text);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F4-03: Static legend documents Like (Thả tim) & Small gift (1–10 / Hoa hồng) rules', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const text = await page.locator('[data-live-legend]').innerText();
      expect(text).toMatch(/Thả\s*tim|Like/i);
      expect(text).toMatch(/1\s*[–\-~]\s*10/);
      expect(text).toMatch(/Hoa\s*hồng|combo|sét/i);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F4-04: Static legend documents Medium gift (30–100 / Super Form / Aura) rule', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const text = await page.locator('[data-live-legend]').innerText();
      expect(text).toMatch(/30\s*[–\-~]\s*100/);
      expect(text).toMatch(/Super\s*Form|Aura/i);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F4-05: Static legend documents Large gift (200+ / Đọ Chưởng) rule & stays static', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const legend = page.locator('[data-live-legend]');
      const initialText = await legend.innerText();
      const initialBox = await legend.boundingBox();

      expect(initialText).toMatch(/200\+/);
      expect(initialText).toMatch(/Đọ\s*Chưởng|Meteor|Beam|Anime/i);

      await page.waitForTimeout(3000);

      const afterText = await legend.innerText();
      const afterBox = await legend.boundingBox();
      expect(afterText).toBe(initialText);
      expect(afterBox).toEqual(initialBox);
      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F5: Dynamic Camera (Pan, Zoom & Heavy-Hit Shake)', () => {
    test('T1-F5-01: Dynamic camera exposes finite telemetry (cam-x, cam-y, cam-zoom, cam-shake)', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const t = await readTelemetry(page);
      expect(Number.isFinite(t.camX)).toBe(true);
      expect(Number.isFinite(t.camY)).toBe(true);
      expect(Number.isFinite(t.camZoom)).toBe(true);
      expect(Number.isFinite(t.camShake)).toBe(true);
      expect(t.camZoom).toBeGreaterThanOrEqual(1.0);
      expect(t.camZoom).toBeLessThanOrEqual(2.5);
      expect(t.camShake).toBeGreaterThanOrEqual(0);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F5-02: Dynamic camera pans horizontally as fighters move during combat', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const camXSamples: number[] = [];
      for (let i = 0; i < 80; i++) {
        const t = await readTelemetry(page);
        camXSamples.push(t.camX);
        if (Math.max(...camXSamples) - Math.min(...camXSamples) > 2) break;
        await page.waitForTimeout(150);
      }

      const span = Math.max(...camXSamples) - Math.min(...camXSamples);
      expect(span).toBeGreaterThan(2);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F5-03: Dynamic camera adjusts zoom smoothly as fighter separation changes', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const zoomSamples: number[] = [];
      for (let i = 0; i < 80; i++) {
        const t = await readTelemetry(page);
        expect(t.camZoom).toBeGreaterThanOrEqual(1.0);
        expect(t.camZoom).toBeLessThanOrEqual(2.5);
        zoomSamples.push(t.camZoom);
        if (Math.max(...zoomSamples) - Math.min(...zoomSamples) > 0.02 && i >= 10) break;
        await page.waitForTimeout(150);
      }

      const zoomSpan = Math.max(...zoomSamples) - Math.min(...zoomSamples);
      expect(zoomSpan).toBeGreaterThan(0.02);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F5-04: Dynamic camera triggers screen shake (data-cam-shake > 0) on heavy hit / KO', async ({
      page,
    }) => {
      test.setTimeout(75_000);
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const result = await waitForCameraShake(page, 45_000);
      expect(result.peakShake).toBeGreaterThan(0);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F5-05: Camera transforms produce visible frame-to-frame visual movement on #live-canvas', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const signatures = new Set<string>();
      for (let i = 0; i < 10; i++) {
        const metrics = await sampleCanvasMetrics(page);
        signatures.add(metrics.signature);
        await page.waitForTimeout(250);
      }

      expect(signatures.size).toBeGreaterThanOrEqual(6);
      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F6: Automated 24/7 CPU vs CPU Best-of-3 Match Loop', () => {
    test('T1-F6-01: Live mode auto-starts in match=1, round=1, phase=fighting', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const t = await readTelemetry(page);
      const regions = await getRegionMetrics(page);
      expect(t.match).toBe(1);
      expect(t.round).toBe(1);
      expect(t.phase).toBe('fighting');
      expect(regions.summaryVisible).toBe(false);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F6-02: Round 1 concludes automatically and transitions to Round 2 with fresh HP', async ({
      page,
    }) => {
      test.setTimeout(220_000);
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      await expect
        .poll(
          async () => {
            const t = await readTelemetry(page);
            return t.round >= 2 || t.phase === 'summary';
          },
          { timeout: 200_000, intervals: [250] },
        )
        .toBe(true);

      const t = await readTelemetry(page);
      expect(t.phase).toBe('fighting');
      expect(t.round).toBeGreaterThanOrEqual(2);

      const hud = await readTopHudMetrics(page);
      expect(hud.text).toMatch(/Hiệp\s*0?2/i);
      expect(hud.hpPercentages.length).toBeGreaterThanOrEqual(2);
      for (const pct of hud.hpPercentages) {
        expect(pct).toBeGreaterThanOrEqual(90);
      }
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F6-03: Winning 2 rounds concludes Match 1, increments winning faction score by +1, shows summary', async ({
      page,
    }) => {
      test.setTimeout(360_000);
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      let maxRoundSeen = 1;
      await expect
        .poll(
          async () => {
            const t = await readTelemetry(page);
            if (Number.isFinite(t.round) && t.round > maxRoundSeen) maxRoundSeen = t.round;
            return t.phase;
          },
          { timeout: 330_000, intervals: [150] },
        )
        .toBe('summary');

      expect(maxRoundSeen).toBeGreaterThanOrEqual(2);
      const t = await readTelemetry(page);
      const regions = await getRegionMetrics(page);
      expect(regions.summaryVisible).toBe(true);
      expect(t.scoreBlue + t.scoreRed).toBe(1);

      const summaryText = await page.locator('[data-live-summary]').innerText();
      expect(summaryText).toMatch(/XANH|ĐỎ|Thắng|Chiến thắng|Hòa/i);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F6-04: Summary overlay shows ~5-second countdown and auto-transitions to Match 2', async ({
      page,
    }) => {
      test.setTimeout(360_000);
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const capture = await waitForNextMatch(page, 340_000);
      expect(capture.roundsSeen).toContain(2);
      expect(Math.max(...capture.roundsSeen)).toBeGreaterThanOrEqual(2);
      expect(capture.summaryObserved).toBe(true);
      expect(capture.summaryVisible).toBe(true);
      expect(capture.countdownSamples.length).toBeGreaterThanOrEqual(2);
      expect(capture.countdownSamples[0]).toBeLessThanOrEqual(5);
      expect(capture.countdownSamples[0]).toBeGreaterThanOrEqual(1);
      expect(capture.countdownSamples[capture.countdownSamples.length - 1]).toBeLessThan(
        capture.countdownSamples[0],
      );
      expect(capture.nextMatch).toBe(2);
      expect(capture.nextMatchRound).toBe(1);
      expect(capture.nextMatchPhase).toBe('fighting');
      expect(capture.summaryHiddenAfter).toBe(true);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F6-05: Reloading page resets session faction scores to 0–0 and Match 1', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);
      await page.waitForTimeout(1500);

      await page.reload();
      await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
      await expect.poll(async () => (await readTelemetry(page)).frame).toBeGreaterThan(0);

      const t = await readTelemetry(page);
      expect(t.scoreBlue).toBe(0);
      expect(t.scoreRed).toBe(0);
      expect(t.match).toBe(1);
      expect(t.round).toBe(1);
      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F7: Core 60Hz Compatibility & Lightweight 60 FPS', () => {
    test('T1-F7-01: Original mode pauses on window.blur as designed', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoOriginalMode(page);

      const canvas = page.locator('#game');
      const f0 = Number((await canvas.getAttribute('data-frame')) ?? '0');
      await page.waitForTimeout(200);
      const f1 = Number((await canvas.getAttribute('data-frame')) ?? '0');
      expect(f1).toBeGreaterThan(f0);

      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
      });

      await expect(page.locator('#pause')).toHaveText('Weiter · P');
      const notice = page.locator('#notice');
      if (await notice.isVisible()) {
        await expect(notice).toContainText(/pausiert/i);
      }

      const frozen = Number((await canvas.getAttribute('data-frame')) ?? '0');
      await page.waitForTimeout(200);
      const afterWait = Number((await canvas.getAttribute('data-frame')) ?? '0');
      expect(afterWait).toBe(frozen);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F7-02: Live mode runs at ~60Hz requestAnimationFrame pacing (>= 45 FPS)', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const startFrame = (await readTelemetry(page)).frame;
      const raf = await measureRafPacing(page, 3000);
      const endFrame = (await readTelemetry(page)).frame;

      expect(raf.fps).toBeGreaterThanOrEqual(45);
      expect(raf.maxGapMs).toBeLessThan(250);
      expect(endFrame - startFrame).toBeGreaterThanOrEqual(120);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F7-03: Live mode does NOT pause on window.blur', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const f0 = (await readTelemetry(page)).frame;
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
      });
      await page.waitForTimeout(1500);
      const f1 = (await readTelemetry(page)).frame;

      expect(f1 - f0).toBeGreaterThanOrEqual(45);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F7-04: Zero uncaught console.error or pageerror during 10s live combat', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);
      await page.waitForTimeout(10_000);

      const t = await readTelemetry(page);
      expect(t.frame).toBeGreaterThan(300);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F7-05: Bounded DOM nodes and <canvas> element count during active combat', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);
      await page.waitForTimeout(1000);

      const countsBefore = await page.evaluate(() => ({
        dom: document.querySelectorAll('*').length,
        canvas: document.querySelectorAll('canvas').length,
      }));
      expect(countsBefore.canvas).toBe(1);

      await page.waitForTimeout(10_000);

      const countsAfter = await page.evaluate(() => ({
        dom: document.querySelectorAll('*').length,
        canvas: document.querySelectorAll('canvas').length,
      }));
      expect(countsAfter.canvas).toBe(1);
      expect(Math.abs(countsAfter.dom - countsBefore.dom)).toBeLessThanOrEqual(5);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F7-06: Original mode maintains ~60Hz rAF pacing & 0 errors on default desktop viewport', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await page.setViewportSize({ width: 1440, height: 1100 });
      await gotoOriginalMode(page);

      const startFrame = Number((await page.locator('#game').getAttribute('data-frame')) ?? '0');
      const raf = await measureRafPacing(page, 2000);
      const endFrame = Number((await page.locator('#game').getAttribute('data-frame')) ?? '0');

      expect(raf.fps).toBeGreaterThanOrEqual(45);
      expect(endFrame).toBeGreaterThan(startFrame);
      expect(monitor.errors).toEqual([]);
    });

    test('T1-F7-07: Live mode updates HUD cleanly without layout thrashing', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);
      await page.waitForTimeout(1000);

      const first = await getRegionMetrics(page);
      await page.waitForTimeout(5000);
      const second = await getRegionMetrics(page);

      expect(Math.abs(second.topHud!.height - first.topHud!.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(second.arena!.height - first.arena!.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(second.bottomSafe!.height - first.bottomSafe!.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(second.scrollHeight - first.scrollHeight)).toBeLessThanOrEqual(1);
      expect(monitor.errors).toEqual([]);
    });
  });
});
