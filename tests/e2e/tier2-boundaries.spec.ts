import { expect, test } from '@playwright/test';
import {
  attachErrorMonitors,
  expectLegendCommentRule,
  getRegionMetrics,
  gotoLiveMode,
  gotoOriginalMode,
  readTelemetry,
  readTopHudMetrics,
  sampleCanvasMetrics,
  waitForCameraShake,
} from './helpers';

test.describe('Tier 2 — Boundary & Corner Case E2E Suite (F1–F7)', () => {
  test.describe('F1 Boundaries: Query Parsing & Storage Isolation', () => {
    test('T2-F1-01: Original mode loads on case-sensitive query ?mode=LIVE', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoOriginalMode(page, '?mode=LIVE');

      await expect(page.locator('#game')).toBeVisible();
      await expect(page.locator('#live-app')).toHaveCount(0);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F1-02: Original mode loads on empty ?mode= and unknown ?mode=tiktok', async ({ page }) => {
      const monitor = attachErrorMonitors(page);

      await gotoOriginalMode(page, '?mode=');
      await expect(page.locator('#game')).toBeVisible();
      await expect(page.locator('#live-app')).toHaveCount(0);

      await gotoOriginalMode(page, '?mode=tiktok');
      await expect(page.locator('#game')).toBeVisible();
      await expect(page.locator('#live-app')).toHaveCount(0);

      expect(monitor.errors).toEqual([]);
    });

    test('T2-F1-03: Extra query parameters + hash /?stage=shrine&mode=live&ref=obs#top activates live mode', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page, '?stage=shrine&mode=live&ref=obs#top');

      await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
      await expect(page.locator('#game')).toHaveCount(0);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F1-04: Corrupt or disabled-CPU localStorage does not stop ?mode=live auto CPU vs CPU', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await page.addInitScript(() => {
        window.localStorage.setItem('stickman-cpu-v1', '{"enabled":false,"demo":false');
      });
      await gotoLiveMode(page);
      const t1 = await readTelemetry(page);
      expect(t1.phase).toBe('fighting');

      await page.waitForTimeout(800);
      const t2 = await readTelemetry(page);
      expect(t2.frame).toBeGreaterThan(t1.frame);

      await page.evaluate(() => {
        window.localStorage.setItem('stickman-cpu-v1', JSON.stringify({ enabled: false, demo: false }));
      });
      await page.reload();
      await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
      await expect.poll(async () => (await readTelemetry(page)).frame).toBeGreaterThan(10);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F1-05: Duplicate mode query keys obey URLSearchParams.get("mode") first-value semantics', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);

      await gotoLiveMode(page, '?mode=live&mode=classic');
      await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
      await expect(page.locator('#game')).toHaveCount(0);

      await gotoOriginalMode(page, '?mode=classic&mode=live');
      await expect(page.locator('#game')).toBeVisible();
      await expect(page.locator('#live-app')).toHaveCount(0);

      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F2 Boundaries: Viewport Scaling & Stage Fallbacks', () => {
    test('T2-F2-01: Half-scale 9:16 viewport (540x960) preserves 9:16 and 20/50/30 proportions', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await page.setViewportSize({ width: 540, height: 960 });
      await gotoLiveMode(page);

      const m = await getRegionMetrics(page);
      expect(m.liveApp).not.toBeNull();
      expect(Math.abs(m.liveApp!.width - 540)).toBeLessThanOrEqual(4);
      expect(Math.abs(m.liveApp!.height - 960)).toBeLessThanOrEqual(4);
      expect(m.scrollWidth).toBeLessThanOrEqual(540);
      expect(m.scrollHeight).toBeLessThanOrEqual(960);

      const h = m.liveApp!.height;
      expect(Math.abs(m.topHud!.height / h - 0.2)).toBeLessThanOrEqual(0.02);
      expect(Math.abs(m.arena!.height / h - 0.5)).toBeLessThanOrEqual(0.02);
      expect(Math.abs(m.bottomSafe!.height / h - 0.3)).toBeLessThanOrEqual(0.02);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F2-02: Mobile narrow viewport (390x844) renders without horizontal overflow or region overlap', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoLiveMode(page);

      const m = await getRegionMetrics(page);
      expect(m.scrollWidth).toBeLessThanOrEqual(390);
      expect(m.topHud).not.toBeNull();
      expect(m.arena).not.toBeNull();
      expect(m.bottomSafe).not.toBeNull();
      expect(m.topHud!.bottom).toBeLessThanOrEqual(m.arena!.top + 1);
      expect(m.arena!.bottom).toBeLessThanOrEqual(m.bottomSafe!.top + 1);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F2-03: Landscape desktop viewport (1440x900) maintains 9:16 aspect with zero page overflow', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoLiveMode(page);

      const m = await getRegionMetrics(page);
      expect(m.liveApp).not.toBeNull();
      expect(m.liveApp!.height).toBeLessThanOrEqual(900 + 2);
      expect(Math.abs(m.liveApp!.width / m.liveApp!.height - 9 / 16)).toBeLessThanOrEqual(0.02);
      expect(m.scrollWidth).toBeLessThanOrEqual(1440);
      expect(m.scrollHeight).toBeLessThanOrEqual(900);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F2-04: Corrupt stickman.stage in localStorage falls back cleanly to valid arena render', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await page.addInitScript(() => {
        window.localStorage.setItem('stickman.stage', 'unknown_stage_999');
      });
      await gotoLiveMode(page);

      const canvas = await sampleCanvasMetrics(page);
      expect(canvas.uniqueColorSampleCount).toBeGreaterThanOrEqual(8);
      expect(canvas.nonBackgroundPixelShare).toBeGreaterThan(0.05);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F2-05: High-DPR (deviceScaleFactor: 2) at 540x960 renders without overflow or legend clipping', async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width: 540, height: 960 },
        deviceScaleFactor: 2,
      });
      try {
        const page = await context.newPage();
        const monitor = attachErrorMonitors(page);
        await gotoLiveMode(page);

        const m = await getRegionMetrics(page);
        expect(m.scrollWidth).toBeLessThanOrEqual(540);
        expect(m.legend).not.toBeNull();
        expect(m.bottomSafe).not.toBeNull();
        expect(m.legend!.bottom).toBeLessThanOrEqual(m.bottomSafe!.bottom + 2);
        expect(monitor.errors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  });

  test.describe('F3 Boundaries: HUD Clamping, Encoding & Overflow', () => {
    test('T2-F3-01: Initial frame scores are 0-0, round=1, and timer is in [90, 99]', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const t = await readTelemetry(page);
      const hud = await readTopHudMetrics(page);
      expect(t.scoreBlue).toBe(0);
      expect(t.scoreRed).toBe(0);
      expect(t.round).toBe(1);
      expect(hud.timerValue).not.toBeNull();
      expect(hud.timerValue!).toBeLessThanOrEqual(99);
      expect(hud.timerValue!).toBeGreaterThanOrEqual(90);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F3-02: HP bar values clamp cleanly in [0, 100]% through round end / KO', async ({ page }) => {
      test.setTimeout(220_000);
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      let minSeenPct = 100;
      const deadline = Date.now() + 200_000;
      while (Date.now() < deadline) {
        const hud = await readTopHudMetrics(page);
        for (const pct of hud.hpPercentages) {
          expect(pct).toBeGreaterThanOrEqual(0);
          expect(pct).toBeLessThanOrEqual(100);
          if (pct < minSeenPct) minSeenPct = pct;
        }
        for (const hp of hud.hpValues) {
          expect(hp).toBeGreaterThanOrEqual(0);
        }
        const t = await readTelemetry(page);
        if (t.round >= 2 || t.phase === 'summary') break;
        await page.waitForTimeout(200);
      }

      expect(minSeenPct).toBeLessThan(100);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F3-03: Vietnamese diacritic & UTF-8 encoding integrity without replacement glyphs', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const bodyText = await page.locator('#live-app').innerText();
      expect(bodyText).not.toContain('\uFFFD');
      expect(bodyText).toMatch(/ĐỎ/);
      expect(bodyText).toMatch(/Hiệp/);
      expect(bodyText).toMatch(/Thả/);
      expect(bodyText).toMatch(/Chưởng/);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F3-04: Top HUD elements do not overflow or escape [data-region="top-hud"] bounds', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);
      await page.waitForTimeout(1000);

      const hud = await readTopHudMetrics(page);
      expect(hud.overflowingChildren).toBe(0);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F3-05: MVP area stays visible, non-empty, and bounded across active combat', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const earlyHud = await readTopHudMetrics(page);
      expect(earlyHud.mvpText.trim().length).toBeGreaterThan(0);
      expect(earlyHud.mvpText).toMatch(/MVP/i);

      await page.waitForTimeout(12_000);

      const laterHud = await readTopHudMetrics(page);
      expect(laterHud.mvpText.trim().length).toBeGreaterThan(0);
      expect(laterHud.mvpText).toMatch(/MVP/i);
      expect(laterHud.overflowingChildren).toBe(0);
      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F4 Boundaries: Static Gift Legend Containment & Readability', () => {
    test('T2-F4-01: Legend stays inside bottom-safe (y >= arena.bottom - 1, bottom <= 1920)', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const m = await getRegionMetrics(page);
      expect(m.arena).not.toBeNull();
      expect(m.legend).not.toBeNull();
      expect(m.legend!.y).toBeGreaterThanOrEqual(m.arena!.bottom - 1);
      expect(m.legend!.bottom).toBeLessThanOrEqual(1920 + 1);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F4-02: Bottom safe-zone legend rows have readable font size (>= 12px) and visible opacity', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const styleStats = await page.evaluate(() => {
        const legend = document.querySelector<HTMLElement>('[data-live-legend]');
        if (!legend) throw new Error('Missing [data-live-legend]');
        const items = Array.from(
          legend.querySelectorAll<HTMLElement>('li, [data-legend-item], tr, p, :scope > div'),
        );
        const targets = items.length > 0 ? items : [legend];
        return targets.map((el) => {
          const cs = window.getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return {
            height: rect.height,
            fontSize: Number.parseFloat(cs.fontSize || '0'),
            opacity: Number.parseFloat(cs.opacity || '1'),
          };
        });
      });

      expect(styleStats.length).toBeGreaterThan(0);
      for (const s of styleStats) {
        expect(s.height).toBeGreaterThan(0);
        expect(s.fontSize).toBeGreaterThanOrEqual(12);
        expect(s.opacity).toBeGreaterThan(0.5);
      }
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F4-03: Legend renders all 5 interaction rule tiers simultaneously without truncation', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const text = await page.locator('[data-live-legend]').innerText();
      expectLegendCommentRule(text);
      expect(text).toMatch(/Thả\s*tim/i);
      expect(text).toMatch(/1\s*[–\-~]\s*10/);
      expect(text).toMatch(/30\s*[–\-~]\s*100/);
      expect(text).toMatch(/200\+/);
      expect(text).toMatch(/Đọ\s*Chưởng/i);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F4-04: Legend stays visible, contained, and complete across light and dark themes', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      for (const theme of ['light', 'dark']) {
        await page.evaluate((th) => {
          window.localStorage.setItem('stickman.theme', th);
        }, theme);
        await page.reload();
        await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();

        const m = await getRegionMetrics(page);
        expect(m.legend).not.toBeNull();
        expect(m.bottomSafe).not.toBeNull();
        expect(m.legend!.y).toBeGreaterThanOrEqual(m.bottomSafe!.y - 1);
        expect(m.legend!.bottom).toBeLessThanOrEqual(m.bottomSafe!.bottom + 1);

        const text = await page.locator('[data-live-legend]').innerText();
        expect(text).toMatch(/Thả\s*tim/i);
        expect(text).toMatch(/200\+/);
      }
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F4-05: Summary overlay is scoped outside legend/top-hud and legend remains immutable', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const legend = page.locator('[data-live-legend]');
      const textBefore = await legend.innerText();
      const boxBefore = await legend.boundingBox();

      const summaryContainment = await page.evaluate(() => {
        const arena = document.querySelector('[data-region="arena"]');
        const summary = document.querySelector('[data-live-summary]');
        if (!arena || !summary) return { exists: false, insideArena: false };
        return {
          exists: true,
          insideArena: arena.contains(summary),
        };
      });
      expect(summaryContainment.exists).toBe(true);
      expect(summaryContainment.insideArena).toBe(true);

      await page.waitForTimeout(2500);
      expect(await legend.innerText()).toBe(textBefore);
      expect(await legend.boundingBox()).toEqual(boxBefore);
      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F5 Boundaries: Camera Clamping, Continuity & Shake Decay', () => {
    test('T2-F5-01: Camera zoom remains clamped within [1.0, 2.5] across 15s of active combat', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      for (let i = 0; i < 60; i++) {
        const t = await readTelemetry(page);
        expect(Number.isFinite(t.camZoom)).toBe(true);
        expect(t.camZoom).toBeGreaterThanOrEqual(1.0);
        expect(t.camZoom).toBeLessThanOrEqual(2.5);
        await page.waitForTimeout(250);
      }
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F5-02: Camera pan coordinates remain finite and bounded within [-1000, 2000]', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      for (let i = 0; i < 60; i++) {
        const t = await readTelemetry(page);
        expect(Number.isFinite(t.camX)).toBe(true);
        expect(Number.isFinite(t.camY)).toBe(true);
        expect(t.camX).toBeGreaterThanOrEqual(-1000);
        expect(t.camX).toBeLessThanOrEqual(2000);
        expect(t.camY).toBeGreaterThanOrEqual(-1000);
        expect(t.camY).toBeLessThanOrEqual(2000);
        await page.waitForTimeout(250);
      }
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F5-03: Camera smoothing continuity prevents abrupt single-step zoom teleports', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      let prevZoom = (await readTelemetry(page)).camZoom;
      for (let i = 0; i < 50; i++) {
        await page.waitForTimeout(100);
        const t = await readTelemetry(page);
        expect(Math.abs(t.camZoom - prevZoom)).toBeLessThanOrEqual(0.5);
        prevZoom = t.camZoom;
      }
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F5-04: Heavy-hit camera shake decays cleanly back to 0 within 2.5s', async ({ page }) => {
      test.setTimeout(75_000);
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const shakeEvent = await waitForCameraShake(page, 45_000);
      expect(shakeEvent.peakShake).toBeGreaterThan(0);

      if (!shakeEvent.decayedToZero) {
        await expect
          .poll(async () => (await readTelemetry(page)).camShake, { timeout: 2500, intervals: [50] })
          .toBeLessThan(0.05);
      }
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F5-05: Camera shake starts at zero baseline at round start before first contact', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const t = await readTelemetry(page);
      const hud = await readTopHudMetrics(page);
      expect(t.frame).toBeLessThanOrEqual(45);
      expect(hud.hpPercentages.length).toBeGreaterThanOrEqual(2);
      for (const pct of hud.hpPercentages) {
        expect(pct).toBeCloseTo(100, 0);
      }
      expect(t.camShake).toBe(0);
      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F6 Boundaries: Match Loop Transitions & Storage Isolation', () => {
    test('T2-F6-01: Summary overlay is strictly hidden during phase === "fighting"', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const t = await readTelemetry(page);
      const regions = await getRegionMetrics(page);
      expect(t.phase).toBe('fighting');
      expect(regions.summaryVisible).toBe(false);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F6-02: Round-over transition resets timer (>= 95) and both HP bars (>= 95%) for Round 2', async ({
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
          { timeout: 200_000, intervals: [200] },
        )
        .toBe(true);

      const t = await readTelemetry(page);
      expect(t.phase).toBe('fighting');
      expect(t.round).toBeGreaterThanOrEqual(2);

      const hud = await readTopHudMetrics(page);
      expect(hud.timerValue).not.toBeNull();
      expect(hud.timerValue!).toBeGreaterThanOrEqual(95);
      expect(hud.hpPercentages.length).toBeGreaterThanOrEqual(2);
      for (const pct of hud.hpPercentages) {
        expect(pct).toBeGreaterThanOrEqual(95);
      }
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F6-03: Summary countdown stays bounded within [0, 5] during post-match overlay', async ({
      page,
    }) => {
      test.setTimeout(360_000);
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      await expect
        .poll(async () => (await readTelemetry(page)).phase, { timeout: 330_000, intervals: [150] })
        .toBe('summary');

      const sampledCountdowns: number[] = [];
      for (let i = 0; i < 30; i++) {
        const t = await readTelemetry(page);
        if (t.phase !== 'summary') break;
        expect(Number.isFinite(t.countdown)).toBe(true);
        expect(t.countdown).toBeGreaterThanOrEqual(0);
        expect(t.countdown).toBeLessThanOrEqual(5);
        sampledCountdowns.push(t.countdown);
        await page.waitForTimeout(150);
      }

      expect(sampledCountdowns.length).toBeGreaterThanOrEqual(1);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F6-04: Session-only score boundary stores no score or match keys in Web Storage', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);
      await page.waitForTimeout(2000);

      const storageKeys = await page.evaluate(() => ({
        local: Object.keys(window.localStorage),
        session: Object.keys(window.sessionStorage),
      }));

      const badKeyPattern = /score|match|faction|live/i;
      expect(storageKeys.local.filter((k) => badKeyPattern.test(k))).toEqual([]);
      expect(storageKeys.session.filter((k) => badKeyPattern.test(k))).toEqual([]);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F6-05: Throwing localStorage (SecurityError) still boots and runs ?mode=live cleanly', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await page.addInitScript(() => {
        const throwErr = () => {
          throw new DOMException('Blocked storage', 'SecurityError');
        };
        Object.defineProperty(Storage.prototype, 'getItem', { value: throwErr, configurable: true });
        Object.defineProperty(Storage.prototype, 'setItem', { value: throwErr, configurable: true });
      });

      await gotoLiveMode(page);
      const t1 = await readTelemetry(page);
      await page.waitForTimeout(1000);
      const t2 = await readTelemetry(page);

      expect(t2.frame).toBeGreaterThan(t1.frame);
      expect(monitor.errors).toEqual([]);
    });
  });

  test.describe('F7 Boundaries: Visibility, Stall Recovery & Stray Input Immunity', () => {
    test('T2-F7-01: Simulated tab-hidden (document.hidden = true + visibilitychange) does not pause live mode', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const f0 = (await readTelemetry(page)).frame;
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });

      await page.waitForTimeout(1500);
      const f1 = (await readTelemetry(page)).frame;
      expect(f1 - f0).toBeGreaterThanOrEqual(45);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F7-02: Live loop recovers and continues advancing after >250ms main-thread stall', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      await page.evaluate(() => {
        const start = performance.now();
        while (performance.now() - start < 350) {
          // Intentional 350ms stall (> suspendAfterMs 250ms)
        }
      });

      const afterStall = (await readTelemetry(page)).frame;
      await page.waitForTimeout(1200);
      const afterRecovery = (await readTelemetry(page)).frame;

      expect(afterRecovery - afterStall).toBeGreaterThanOrEqual(30);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F7-03: Rapid repeated blur/focus bursts (10x in 1s) do not stall live mode', async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const f0 = (await readTelemetry(page)).frame;
      for (let i = 0; i < 10; i++) {
        await page.evaluate(() => {
          window.dispatchEvent(new Event('blur'));
          window.dispatchEvent(new Event('focus'));
        });
        await page.waitForTimeout(80);
      }

      await page.waitForTimeout(1000);
      const f1 = (await readTelemetry(page)).frame;
      expect(f1 - f0).toBeGreaterThanOrEqual(45);
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F7-04: Stray keyboard hotkeys (KeyP, F1, F4, F8, F9, Backspace) do not pause or exit live mode', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);

      const f0 = (await readTelemetry(page)).frame;
      for (const key of ['KeyP', 'F1', 'F4', 'F8', 'F9', 'Backspace']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(100);
      }
      await page.waitForTimeout(1000);

      const t = await readTelemetry(page);
      expect(t.frame - f0).toBeGreaterThanOrEqual(45);
      expect(t.phase).toBe('fighting');
      await expect(page.locator('#live-app[data-mode="live"]')).toBeVisible();
      expect(monitor.errors).toEqual([]);
    });

    test('T2-F7-05: Clean navigation away from ?mode=live to / leaves zero errors or live DOM residue', async ({
      page,
    }) => {
      const monitor = attachErrorMonitors(page);
      await gotoLiveMode(page);
      await page.waitForTimeout(2000);

      await gotoOriginalMode(page);
      await expect(page.locator('#live-app')).toHaveCount(0);
      await expect(page.locator('#game')).toBeVisible();
      await expect(page.locator('#match-status')).toContainText('LOCAL VERSUS');
      expect(monitor.errors).toEqual([]);
    });
  });
});
