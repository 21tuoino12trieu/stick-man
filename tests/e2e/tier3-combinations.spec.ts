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
} from './helpers';

test.describe('Tier 3 — Pairwise Cross-Feature Combination E2E Suite', () => {
  test('T3-01: F1+F7 Mode routing vs blur pause contract difference', async ({ page }) => {
    const monitor = attachErrorMonitors(page);

    await gotoOriginalMode(page);
    const origCanvas = page.locator('#game');
    await expect.poll(async () => Number((await origCanvas.getAttribute('data-frame')) ?? '0')).toBeGreaterThan(2);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
    });
    await expect(page.locator('#pause')).toHaveText('Weiter · P');
    const origFrozen = Number((await origCanvas.getAttribute('data-frame')) ?? '0');
    await page.waitForTimeout(250);
    expect(Number((await origCanvas.getAttribute('data-frame')) ?? '0')).toBe(origFrozen);

    await gotoLiveMode(page);
    const liveStart = (await readTelemetry(page)).frame;
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForTimeout(1000);
    const liveAfter = (await readTelemetry(page)).frame;
    expect(liveAfter - liveStart).toBeGreaterThanOrEqual(30);
    expect(monitor.errors).toEqual([]);
  });

  test('T3-02: F2+F3 9:16 layout scaling (1080x1920 and 540x960) with Vietnamese HUD & MVP', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);

    for (const vp of [
      { width: 1080, height: 1920 },
      { width: 540, height: 960 },
    ]) {
      await page.setViewportSize(vp);
      await gotoLiveMode(page);

      const hud = await readTopHudMetrics(page);
      expect(hud.text).toMatch(/XANH/i);
      expect(hud.text).toMatch(/ĐỎ/i);
      expect(hud.text).toMatch(/Hiệp/i);
      expect(hud.hpPercentages.length).toBeGreaterThanOrEqual(2);
      expect(hud.mvpText).toMatch(/MVP/i);
      expect(hud.overflowingChildren).toBe(0);
    }
    expect(monitor.errors).toEqual([]);
  });

  test('T3-03: F2+F4 Dark theme & rooftop stage paired with bottom 30% static gift legend', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);
    await page.addInitScript(() => {
      window.localStorage.setItem('stickman.theme', 'dark');
      window.localStorage.setItem('stickman.stage', 'rooftop');
    });
    await gotoLiveMode(page);

    const canvas = await sampleCanvasMetrics(page);
    expect(canvas.topLeftLuminance).toBeLessThan(0.3);
    expect(canvas.uniqueColorSampleCount).toBeGreaterThanOrEqual(8);

    const regions = await getRegionMetrics(page);
    expect(regions.legend).not.toBeNull();
    expect(regions.bottomSafe).not.toBeNull();
    expect(regions.legend!.y).toBeGreaterThanOrEqual(regions.bottomSafe!.y - 1);
    expect(regions.legend!.bottom).toBeLessThanOrEqual(regions.bottomSafe!.bottom + 1);

    const legendText = await page.locator('[data-live-legend]').innerText();
    expectLegendCommentRule(legendText);
    expect(legendText).toMatch(/Thả\s*tim/i);
    expect(legendText).toMatch(/1\s*[–\-~]\s*10/);
    expect(legendText).toMatch(/30\s*[–\-~]\s*100/);
    expect(legendText).toMatch(/200\+/);
    expect(monitor.errors).toEqual([]);
  });

  test('T3-04: F3+F6 Round progression updates Top HUD round pips, HP reset & MVP stats', async ({ page }) => {
    test.setTimeout(220_000);
    const monitor = attachErrorMonitors(page);
    await gotoLiveMode(page);

    await expect
      .poll(
        async () => {
          const t = await readTelemetry(page);
          return t.round >= 2 || t.phase === 'summary';
        },
        { timeout: 200_000, intervals: [200] },
      )
      .toBe(true);

    const t = await readTelemetry(page);
    expect(t.phase).toBe('fighting');
    expect(t.round).toBeGreaterThanOrEqual(2);

    const hud = await readTopHudMetrics(page);
    expect(hud.text).toMatch(/Hiệp\s*0?2/i);
    expect(hud.hpPercentages.length).toBeGreaterThanOrEqual(2);
    for (const pct of hud.hpPercentages) {
      expect(pct).toBeGreaterThanOrEqual(95);
    }
    expect(hud.mvpText.trim().length).toBeGreaterThan(0);
    expect(hud.overflowingChildren).toBe(0);
    expect(monitor.errors).toEqual([]);
  });

  test('T3-05: F5+F6 Dynamic camera framing tracks Round 1 combat and re-centers cleanly at Round 2 reset', async ({
    page,
  }) => {
    test.setTimeout(220_000);
    const monitor = attachErrorMonitors(page);
    await gotoLiveMode(page);

    const initialCam = await readTelemetry(page);
    const camXHistory: number[] = [initialCam.camX];

    const deadline = Date.now() + 200_000;
    let reachedRound2 = false;
    while (Date.now() < deadline) {
      const t = await readTelemetry(page);
      camXHistory.push(t.camX);
      if (t.round >= 2 && t.phase === 'fighting') {
        reachedRound2 = true;
        break;
      }
      if (t.phase === 'summary') break;
      await page.waitForTimeout(200);
    }

    expect(Math.max(...camXHistory) - Math.min(...camXHistory)).toBeGreaterThan(1);
    expect(reachedRound2).toBe(true);

    await expect
      .poll(
        async () => {
          const c = await readTelemetry(page);
          return Math.abs(c.camX - initialCam.camX) < 120 && c.camShake === 0;
        },
        { timeout: 2500, intervals: [100] },
      )
      .toBe(true);

    const r2Cam = await readTelemetry(page);
    expect(Number.isFinite(r2Cam.camX)).toBe(true);
    expect(r2Cam.camZoom).toBeGreaterThanOrEqual(1.0);
    expect(r2Cam.camZoom).toBeLessThanOrEqual(2.5);
    expect(Math.abs(r2Cam.camX - initialCam.camX)).toBeLessThan(120);
    expect(r2Cam.camShake).toBe(0);
    expect(monitor.errors).toEqual([]);
  });

  test('T3-06: F5+F7 Active dynamic camera pan/zoom preserves >= 45 FPS 60Hz rAF pacing', async ({ page }) => {
    const monitor = attachErrorMonitors(page);
    await gotoLiveMode(page);

    const camBefore = await readTelemetry(page);
    const raf = await measureRafPacing(page, 3000);
    const camAfter = await readTelemetry(page);

    expect(raf.fps).toBeGreaterThanOrEqual(45);
    expect(raf.maxGapMs).toBeLessThan(250);
    expect(Number.isFinite(camAfter.camX)).toBe(true);
    expect(Number.isFinite(camAfter.camZoom)).toBe(true);
    expect(camAfter.frame - camBefore.frame).toBeGreaterThanOrEqual(120);
    expect(monitor.errors).toEqual([]);
  });

  test('T3-07: F4+F7 Static gift legend & page DOM node count stay stable over 10s of active combat', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);
    await gotoLiveMode(page);
    await page.waitForTimeout(1000);

    const legend = page.locator('[data-live-legend]');
    const legendTextStart = await legend.innerText();
    const legendBoxStart = await legend.boundingBox();
    const domStart = await page.evaluate(() => document.querySelectorAll('*').length);

    await page.waitForTimeout(10_000);

    const legendTextEnd = await legend.innerText();
    const legendBoxEnd = await legend.boundingBox();
    const domEnd = await page.evaluate(() => document.querySelectorAll('*').length);

    expect(legendTextEnd).toBe(legendTextStart);
    expect(legendBoxEnd).toEqual(legendBoxStart);
    expect(Math.abs(domEnd - domStart)).toBeLessThanOrEqual(5);
    expect(monitor.errors).toEqual([]);
  });

  test('T3-08: F1+F2+F5 Selecting shrine stage on / persists into ?mode=live non-blank arena & active camera', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1440, height: 1100 });
    await gotoOriginalMode(page);

    const shrineBtn = page.locator('[data-stage="shrine"]');
    await shrineBtn.click();
    await expect(shrineBtn).toHaveAttribute('aria-pressed', 'true');

    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page);

    const canvas = await sampleCanvasMetrics(page);
    expect(canvas.uniqueColorSampleCount).toBeGreaterThanOrEqual(8);
    expect(canvas.nonBackgroundPixelShare).toBeGreaterThan(0.05);

    const t1 = await readTelemetry(page);
    await page.waitForTimeout(1500);
    const t2 = await readTelemetry(page);
    expect(t2.frame).toBeGreaterThan(t1.frame);
    expect(Number.isFinite(t2.camX)).toBe(true);
    expect(Number.isFinite(t2.camZoom)).toBe(true);
    expect(monitor.errors).toEqual([]);
  });
});
