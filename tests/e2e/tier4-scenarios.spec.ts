import { expect, test } from '@playwright/test';
import {
  attachErrorMonitors,
  getRegionMetrics,
  gotoLiveMode,
  gotoOriginalMode,
  measureRafPacing,
  readTelemetry,
  sampleCanvasMetrics,
  waitForNextMatch,
} from './helpers';

test.describe('Tier 4 — Real-World Application Scenarios', () => {
  test('T4-01: OBS Browser Source 1080x1920 Sustained 30s Soak', async ({ page }) => {
    test.setTimeout(120_000);
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page);

    const initialRegions = await getRegionMetrics(page);
    expect(initialRegions.topHud).not.toBeNull();
    expect(initialRegions.arena).not.toBeNull();
    expect(initialRegions.bottomSafe).not.toBeNull();
    expect(Math.abs(initialRegions.topHud!.height - 384)).toBeLessThanOrEqual(16);
    expect(Math.abs(initialRegions.arena!.height - 960)).toBeLessThanOrEqual(16);
    expect(Math.abs(initialRegions.bottomSafe!.height - 576)).toBeLessThanOrEqual(16);

    const legendText = await page.locator('[data-live-legend]').innerText();
    expect(legendText).toMatch(/Thả\s*tim/i);
    expect(legendText).toMatch(/200\+/);

    const startDomCount = await page.evaluate(() => document.querySelectorAll('*').length);
    const initTelemetry = await readTelemetry(page);
    let prevFrame = initTelemetry.frame;
    let totalFrames = 0;
    const addRafWindow = (raf: {
      dataFrameAdvances: number;
      startFrame: number | null;
      lastFrame: number | null;
    }): void => {
      if (raf.startFrame !== null) {
        totalFrames +=
          raf.startFrame >= prevFrame
            ? raf.startFrame - prevFrame
            : raf.startFrame <= 10
              ? raf.startFrame
              : 0;
      }
      totalFrames += raf.dataFrameAdvances;
      if (raf.lastFrame !== null) {
        prevFrame = raf.lastFrame;
      }
    };
    const camXSamples: number[] = [initTelemetry.camX];
    const camZoomSamples: number[] = [initTelemetry.camZoom];
    const fpsWindows: number[] = [];

    for (let windowIdx = 0; windowIdx < 6; windowIdx++) {
      const raf = await measureRafPacing(page, 3000);
      fpsWindows.push(raf.fps);
      expect(raf.fps).toBeGreaterThanOrEqual(45);
      expect(raf.maxGapMs).toBeLessThan(250);
      expect(raf.dataFrameAdvances).toBeGreaterThanOrEqual(100);
      addRafWindow(raf);
      const mid = await readTelemetry(page);
      camXSamples.push(mid.camX);
      camZoomSamples.push(mid.camZoom);

      const gapRaf = await measureRafPacing(page, 2000);
      fpsWindows.push(gapRaf.fps);
      expect(gapRaf.fps).toBeGreaterThanOrEqual(45);
      expect(gapRaf.maxGapMs).toBeLessThan(250);
      expect(gapRaf.dataFrameAdvances).toBeGreaterThanOrEqual(65);
      addRafWindow(gapRaf);

      const t = await readTelemetry(page);
      camXSamples.push(t.camX);
      camZoomSamples.push(t.camZoom);
    }

    const endCounts = await page.evaluate(() => ({
      dom: document.querySelectorAll('*').length,
      canvas: document.querySelectorAll('canvas').length,
    }));

    expect(totalFrames).toBeGreaterThanOrEqual(1350);
    expect(Math.max(...camXSamples) - Math.min(...camXSamples)).toBeGreaterThan(1);
    expect(Math.max(...camZoomSamples) - Math.min(...camZoomSamples)).toBeGreaterThan(0.01);
    expect(endCounts.canvas).toBe(1);
    expect(Math.abs(endCounts.dom - startDomCount)).toBeLessThanOrEqual(10);
    expect(fpsWindows.every((fps) => fps >= 45)).toBe(true);
    expect(monitor.errors).toEqual([]);
  });

  test('T4-02: Full Bo3 Match -> 5s Vietnamese Summary Countdown -> Auto Next Match', async ({ page }) => {
    test.setTimeout(360_000);
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page);

    const init = await readTelemetry(page);
    expect(init.match).toBe(1);
    expect(init.round).toBe(1);
    expect(init.scoreBlue).toBe(0);
    expect(init.scoreRed).toBe(0);
    expect(init.phase).toBe('fighting');

    const capture = await waitForNextMatch(page, 340_000);
    expect(capture.roundsSeen).toContain(2);
    expect(Math.max(...capture.roundsSeen)).toBeGreaterThanOrEqual(2);
    expect(capture.summaryObserved).toBe(true);
    expect(capture.summaryVisible).toBe(true);
    expect(capture.summaryText).toMatch(/XANH|ĐỎ|Hòa|Chiến thắng|Thắng/i);
    expect(capture.scoreBlueAtSummary + capture.scoreRedAtSummary).toBe(1);
    expect(capture.countdownSamples.length).toBeGreaterThanOrEqual(2);
    expect(capture.countdownSamples[0]).toBeLessThanOrEqual(5);
    expect(capture.countdownSamples[capture.countdownSamples.length - 1]).toBeLessThan(
      capture.countdownSamples[0],
    );
    expect(capture.summaryDurationMs).toBeGreaterThanOrEqual(3000);
    expect(capture.summaryDurationMs).toBeLessThanOrEqual(8000);

    expect(capture.nextMatch).toBe(2);
    expect(capture.nextMatchRound).toBe(1);
    expect(capture.nextMatchPhase).toBe('fighting');
    expect(capture.summaryHiddenAfter).toBe(true);
    expect(capture.nextMatchScoreBlue).toBe(capture.scoreBlueAtSummary);
    expect(capture.nextMatchScoreRed).toBe(capture.scoreRedAtSummary);

    const m2Start = (await readTelemetry(page)).frame;
    await page.waitForTimeout(3000);
    const m2End = (await readTelemetry(page)).frame;
    expect(m2End - m2Start).toBeGreaterThanOrEqual(100);
    expect(monitor.errors).toEqual([]);
  });

  test('T4-03: Session Reload Score Reset Verification after Match 1 completes', async ({ page }) => {
    test.setTimeout(360_000);
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page);

    const capture = await waitForNextMatch(page, 340_000);
    expect(capture.nextMatch).toBe(2);
    expect(capture.nextMatchScoreBlue + capture.nextMatchScoreRed).toBe(1);

    await page.reload();
    await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
    await expect.poll(async () => (await readTelemetry(page)).frame).toBeGreaterThan(0);

    const afterReload = await readTelemetry(page);
    expect(afterReload.scoreBlue).toBe(0);
    expect(afterReload.scoreRed).toBe(0);
    expect(afterReload.match).toBe(1);
    expect(afterReload.round).toBe(1);
    expect(afterReload.phase).toBe('fighting');

    const storageKeys = await page.evaluate(() => ({
      local: Object.keys(window.localStorage),
      session: Object.keys(window.sessionStorage),
    }));
    expect(storageKeys.local.filter((k) => /score|match|faction|live/i.test(k))).toEqual([]);
    expect(storageKeys.session.filter((k) => /score|match|faction|live/i.test(k))).toEqual([]);
    expect(monitor.errors).toEqual([]);
  });

  test('T4-04: Unfocused OBS Window Resilience across blur, visibilitychange, tab switch & 350ms stall', async ({
    context,
    page,
  }) => {
    test.setTimeout(90_000);
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page);

    const f0 = (await readTelemetry(page)).frame;

    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await page.waitForTimeout(3500);
    const fAfterUnfocused = (await readTelemetry(page)).frame;
    expect(fAfterUnfocused - f0).toBeGreaterThanOrEqual(120);

    const bgPage = await context.newPage();
    try {
      await bgPage.setContent('<html><body><p>OBS Switcher</p></body></html>');
      await bgPage.bringToFront();
      await page.waitForTimeout(2000);
    } finally {
      await bgPage.close();
    }

    await page.bringToFront();
    await page.evaluate(() => {
      const start = performance.now();
      while (performance.now() - start < 350) {
        // Simulated 350ms frame stall
      }
    });

    await page.waitForTimeout(2500);
    const fFinal = (await readTelemetry(page)).frame;
    const finalTelemetry = await readTelemetry(page);
    const canvas = await sampleCanvasMetrics(page);

    expect(fFinal - f0).toBeGreaterThanOrEqual(200);
    expect(Number.isFinite(finalTelemetry.camX)).toBe(true);
    expect(Number.isFinite(finalTelemetry.camZoom)).toBe(true);
    expect(canvas.uniqueColorSampleCount).toBeGreaterThanOrEqual(8);
    expect(monitor.errors).toEqual([]);
  });

  test('T4-05: Initial desktop gameplay & live mode isolation', async ({ page }) => {
    test.setTimeout(60_000);
    const monitor = attachErrorMonitors(page);

    await page.setViewportSize({ width: 1440, height: 1100 });
    await gotoOriginalMode(page);

    await expect(page.locator('#game')).toHaveAttribute('width', '960');
    await expect(page.locator('#game')).toHaveAttribute('height', '420');
    await expect(page.locator('#match-status')).toContainText('LOCAL VERSUS');

    await page.keyboard.press('F8');
    await expect(page.locator('#cpu')).toHaveAttribute('aria-pressed', 'true');
    const cpuFrame0 = Number((await page.locator('#game').getAttribute('data-frame')) ?? '0');
    await page.waitForTimeout(500);
    const cpuFrame1 = Number((await page.locator('#game').getAttribute('data-frame')) ?? '0');
    expect(cpuFrame1).toBeGreaterThan(cpuFrame0);

    await page.keyboard.press('KeyP');
    await expect(page.locator('#pause')).toHaveText('Weiter · P');
    await page.locator('#reset').click();

    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page);
    await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
    await expect(page.locator('#game')).toHaveCount(0);
    const liveHudText = await page.locator('[data-region="top-hud"]').innerText();
    expect(liveHudText).toMatch(/XANH/i);
    expect(liveHudText).toMatch(/ĐỎ/i);

    await page.setViewportSize({ width: 1440, height: 1100 });
    await gotoOriginalMode(page);
    await expect(page.locator('#live-app')).toHaveCount(0);
    await expect(page.locator('#game')).toBeVisible();
    await expect(page.locator('#pause')).toHaveText('Pause · P');
    expect(monitor.errors).toEqual([]);
  });
});
