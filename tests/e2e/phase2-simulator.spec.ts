import { expect, test, type Page } from '@playwright/test';
import {
  attachErrorMonitors,
  expectLegendCommentRule,
  getRegionMetrics,
  gotoLiveMode,
  measureRafPacing,
  readTelemetry,
  readTopHudMetrics,
  sampleCanvasMetrics,
} from './helpers';

interface Phase2Telemetry {
  sharedEnergy: number;
  superBlue: number;
  superRed: number;
  activeSkill: string;
  skillPhase: string;
  clashBalance: number;
  vfxParticles: number;
  frameMs: number;
}

async function readPhase2Telemetry(page: Page): Promise<Phase2Telemetry> {
  return page.evaluate(() => {
    const el = document.querySelector('#live-app');
    const num = (attr: string): number => {
      const raw = el?.getAttribute(attr);
      const parsed = raw !== null && raw !== undefined && raw.trim() !== '' ? Number(raw) : Number.NaN;
      return Number.isFinite(parsed) ? parsed : 0;
    };
    return {
      sharedEnergy: num('data-shared-energy'),
      superBlue: num('data-super-blue'),
      superRed: num('data-super-red'),
      activeSkill: el?.getAttribute('data-active-skill') ?? '',
      skillPhase: el?.getAttribute('data-skill-phase') ?? '',
      clashBalance: num('data-clash-balance'),
      vfxParticles: num('data-vfx-particles'),
      frameMs: num('data-frame-ms'),
    };
  });
}

async function observeSkillPhases(
  page: Page,
  targetSkill: string,
  trigger: () => Promise<void>,
  maxWaitMs = 4500,
): Promise<{ phases: string[]; maxParticles: number }> {
  const watcherPromise = page.evaluate(
    ({ skill, timeout }) =>
      new Promise<{ phases: string[]; maxParticles: number }>((resolve) => {
        const start = performance.now();
        const phases: string[] = [];
        let maxParticles = 0;
        let sawTarget = false;

        function tick(): void {
          const el = document.querySelector('#live-app');
          const activeSkill = el?.getAttribute('data-active-skill') ?? '';
          const skillPhase = el?.getAttribute('data-skill-phase') ?? '';
          const particles = Number(el?.getAttribute('data-vfx-particles') ?? '0');
          if (Number.isFinite(particles) && particles > maxParticles) {
            maxParticles = particles;
          }

          if (activeSkill === skill && skillPhase) {
            sawTarget = true;
            if (phases[phases.length - 1] !== skillPhase) {
              phases.push(skillPhase);
            }
          }

          const hasActive = phases.includes('active');
          if ((sawTarget && hasActive && activeSkill !== skill) || performance.now() - start >= timeout) {
            resolve({ phases, maxParticles });
            return;
          }
          requestAnimationFrame(tick);
        }

        requestAnimationFrame(tick);
      }),
    { skill: targetSkill, timeout: maxWaitMs },
  );

  await trigger();
  return watcherPromise;
}

test.describe('Phase 2 — OBS Clean Mode, Simulator Controls & Performance', () => {
  test('P2-01: Clean OBS mode (?mode=live without test=1) hides simulator and keeps legend & HUD intact', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page, '?mode=live');

    await expect(page.locator('[data-live-simulator]')).toHaveCount(0);
    await expect(page.locator('[data-sim-action]')).toHaveCount(0);
    await expect(page.locator('[data-sim-faction]')).toHaveCount(0);

    const legend = page.locator('[data-live-legend]');
    await expect(legend).toBeVisible();
    const legendText = await legend.innerText();
    expectLegendCommentRule(legendText);
    expect(legendText).toMatch(/Thả tim/i);
    expect(legendText).toMatch(/Super Form/i);
    expect(legendText).toMatch(/Đọ Chưởng/i);

    const energyTrack = page.locator('[data-live-energy-track]');
    await expect(energyTrack).toBeVisible();
    await expect(energyTrack).toHaveAttribute('role', 'progressbar');
    await expect(energyTrack).toHaveAttribute('aria-valuemax', '100');

    const hpTracks = page.locator('[data-region="top-hud"] [role="progressbar"][aria-valuemax="1000"]');
    await expect(hpTracks).toHaveCount(2);

    const topHud = await readTopHudMetrics(page);
    expect(topHud.hpValues.length).toBe(2);
    expect(topHud.hpValues[0]).toBeGreaterThan(0);
    expect(topHud.hpValues[0]).toBeLessThanOrEqual(1000);
    expect(topHud.hpValues[1]).toBeGreaterThan(0);
    expect(topHud.hpValues[1]).toBeLessThanOrEqual(1000);
    expect(topHud.overflowingChildren).toBe(0);

    await expect(page.locator('canvas')).toHaveCount(1);
    expect(monitor.errors).toEqual([]);
  });

  test('P2-02: Test simulator mode (?mode=live&test=1) fits 1080x1920 with Vietnamese labels and >=44px buttons', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page, '?mode=live&test=1');

    const simulator = page.locator('[data-live-simulator]');
    await expect(simulator).toBeVisible();
    await expect(page.locator('[data-live-legend]')).toHaveCount(0);
    await expect(page.locator('canvas')).toHaveCount(1);

    const simText = await simulator.innerText();
    expect(simText).toContain('Bảng mô phỏng TikTok LIVE');
    expect(simText).toContain('Phe Xanh (2)');
    expect(simText).toContain('Phe Đỏ (1)');
    expect(simText).toContain('Âm thanh: Bật');
    expect(simText).toContain('Bình luận Xanh ("2")');
    expect(simText).toContain('Bình luận Đỏ ("1")');
    expect(simText).toContain('Thả tim (+25%)');
    expect(simText).toContain('Spam Thả tim (Đầy thanh)');
    expect(simText).toContain('Combo 7 đòn');
    expect(simText).toContain('Sét đánh');
    expect(simText).toContain('Hồi máu');
    expect(simText).toContain('Super Form 15s');
    expect(simText).toContain('Cut-in + Tia Năng Lượng');
    expect(simText).toContain('Cut-in + Thiên Thạch');
    expect(simText).toContain('Đọ Chưởng (2 Phe)');

    const regions = await getRegionMetrics(page);
    expect(regions.liveApp).not.toBeNull();
    expect(regions.bottomSafe).not.toBeNull();
    expect(Math.abs(regions.liveApp!.width - 1080)).toBeLessThanOrEqual(2);
    expect(Math.abs(regions.liveApp!.height - 1920)).toBeLessThanOrEqual(2);
    expect(regions.scrollWidth).toBeLessThanOrEqual(1080);
    expect(regions.scrollHeight).toBeLessThanOrEqual(1920);

    const simBox = await simulator.boundingBox();
    expect(simBox).not.toBeNull();
    expect(simBox!.y).toBeGreaterThanOrEqual(regions.bottomSafe!.top - 2);
    expect(simBox!.y + simBox!.height).toBeLessThanOrEqual(regions.bottomSafe!.bottom + 2);
    expect(simBox!.x).toBeGreaterThanOrEqual(regions.bottomSafe!.left - 2);
    expect(simBox!.x + simBox!.width).toBeLessThanOrEqual(regions.bottomSafe!.right + 2);

    const buttonBoxes = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-live-simulator] button')).map((btn) => {
        const r = btn.getBoundingClientRect();
        return {
          text: (btn.textContent ?? '').trim(),
          width: r.width,
          height: r.height,
        };
      }),
    );
    expect(buttonBoxes.length).toBe(14);
    for (const btn of buttonBoxes) {
      expect(btn.height, `Button "${btn.text}" height`).toBeGreaterThanOrEqual(44);
      expect(btn.width, `Button "${btn.text}" width`).toBeGreaterThanOrEqual(44);
    }

    const topHud = await readTopHudMetrics(page);
    expect(topHud.overflowingChildren).toBe(0);
    expect(monitor.errors).toEqual([]);
  });

  test('P2-03: Faction toggle, Comments, and Like spam charge shared energy & update MVP', async ({ page }) => {
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page, '?mode=live&test=1');

    const blueBtn = page.locator('[data-sim-faction="blue"]');
    const redBtn = page.locator('[data-sim-faction="red"]');
    await expect(blueBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(redBtn).toHaveAttribute('aria-pressed', 'false');

    await redBtn.click();
    await expect(redBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(blueBtn).toHaveAttribute('aria-pressed', 'false');
    await blueBtn.click();
    await expect(blueBtn).toHaveAttribute('aria-pressed', 'true');

    await page.locator('[data-sim-action="comment-blue"]').click();
    await expect(page.locator('[data-live-mvp-status]')).toContainText(/Fan Phe Xanh.*XANH/);
    await expect.poll(async () => (await readPhase2Telemetry(page)).sharedEnergy).toBeGreaterThanOrEqual(4);

    // 2 red comments -> 10 pts > 5 pts, so MVP flips to Fan Phe Đỏ
    await page.locator('[data-sim-action="comment-red"]').click();
    await page.locator('[data-sim-action="comment-red"]').click();
    await expect(page.locator('[data-live-mvp-status]')).toContainText(/Fan Phe Đỏ.*ĐỎ/);
    await expect.poll(async () => (await readPhase2Telemetry(page)).sharedEnergy).toBeGreaterThanOrEqual(12);

    // Like burst adds 13 * 2 = 26 energy
    const beforeBurst = (await readPhase2Telemetry(page)).sharedEnergy;
    await page.locator('[data-sim-action="like-burst"]').click();
    await expect
      .poll(async () => (await readPhase2Telemetry(page)).sharedEnergy)
      .toBeGreaterThanOrEqual(beforeBurst + 26);

    const energyNow = Number(await page.locator('[data-live-energy-track]').getAttribute('aria-valuenow'));
    expect(energyNow).toBeGreaterThanOrEqual(38);

    // Like full adds 50 * 2 = 100 energy, overflowing 100 and wrapping cleanly into [0, 99]
    await page.locator('[data-sim-action="like-full"]').click();
    await page.waitForTimeout(120);
    const afterFull = await readPhase2Telemetry(page);
    expect(afterFull.sharedEnergy).toBeGreaterThanOrEqual(0);
    expect(afterFull.sharedEnergy).toBeLessThan(100);
    expect(afterFull.sharedEnergy).toBeLessThan(beforeBurst + 50);

    expect(monitor.errors).toEqual([]);
  });

  test('P2-04: Small gifts (Combo 7 hits, Lightning, Heal) execute cleanly and update HP/VFX/Canvas', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page, '?mode=live&test=1');

    // Select Blue so small skills target Red / heal Blue
    await page.locator('[data-sim-faction="blue"]').click();

    // Combo 7 đòn -> active skill 'revenge_combo' directly in 'active' phase
    const comboResult = await observeSkillPhases(page, 'revenge_combo', async () => {
      await page.locator('[data-sim-action="small-combo"]').click();
    });
    expect(comboResult.phases).toEqual(['active']);
    expect(comboResult.maxParticles).toBeGreaterThan(0);

    // Sét đánh -> damages Red & emits lightning VFX particles
    const redHpBeforeLightning = (await readTopHudMetrics(page)).hpValues[1];
    const beforeLightningCanvas = await sampleCanvasMetrics(page);
    await page.locator('[data-sim-action="small-lightning"]').click();
    await expect
      .poll(async () => (await readTopHudMetrics(page)).hpValues[1], { timeout: 2000 })
      .toBeLessThanOrEqual(redHpBeforeLightning - 100);
    await expect.poll(async () => (await readPhase2Telemetry(page)).vfxParticles).toBeGreaterThan(0);
    const afterLightningCanvas = await sampleCanvasMetrics(page);
    expect(afterLightningCanvas.signature).not.toBe(beforeLightningCanvas.signature);

    // Switch to Red and cast Hồi máu -> heals Red (HP increases and particles emit)
    await page.locator('[data-sim-faction="red"]').click();
    const redHpBeforeHeal = (await readTopHudMetrics(page)).hpValues[1];
    expect(redHpBeforeHeal).toBeLessThan(1000);
    await page.locator('[data-sim-action="small-heal"]').click();
    await expect
      .poll(async () => (await readTopHudMetrics(page)).hpValues[1], { timeout: 2000 })
      .toBeGreaterThan(redHpBeforeHeal);

    expect(monitor.errors).toEqual([]);
  });

  test('P2-05: Medium gift activates 15s Super Form HUD badge & countdown without HUD overflow', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page, '?mode=live&test=1');

    await page.locator('[data-sim-faction="blue"]').click();
    await page.locator('[data-sim-action="medium-super"]').click();

    await expect.poll(async () => (await readPhase2Telemetry(page)).superBlue).toBeGreaterThanOrEqual(13);
    const blueBadge = page.locator('[data-live-super="0"]');
    await expect(blueBadge).toBeVisible();
    await expect(page.locator('[data-live-super-name="0"]')).toContainText('Siêu Sao Xanh');
    await expect(page.locator('[data-live-super-time="0"]')).toHaveText(/^(1[0-5]|[1-9])s$/);

    // Also activate Red Super Form simultaneously to stress HUD containment
    await page.locator('[data-sim-faction="red"]').click();
    await page.locator('[data-sim-action="medium-super"]').click();

    await expect.poll(async () => (await readPhase2Telemetry(page)).superRed).toBeGreaterThanOrEqual(13);
    const redBadge = page.locator('[data-live-super="1"]');
    await expect(redBadge).toBeVisible();
    await expect(page.locator('[data-live-super-name="1"]')).toContainText('Siêu Sao Đỏ');
    await expect(page.locator('[data-live-super-time="1"]')).toHaveText(/^(1[0-5]|[1-9])s$/);

    const initialBlueSecs = (await readPhase2Telemetry(page)).superBlue;
    await page.waitForTimeout(1300);
    const laterBlueSecs = (await readPhase2Telemetry(page)).superBlue;
    expect(laterBlueSecs).toBeGreaterThan(0);
    expect(laterBlueSecs).toBeLessThanOrEqual(initialBlueSecs);

    const topHud = await readTopHudMetrics(page);
    expect(topHud.overflowingChildren).toBe(0);
    expect(monitor.errors).toEqual([]);
  });

  test('P2-06: Large gifts (Energy Beam & Meteor) transition cut_in -> impact_frame -> active & update canvas', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page, '?mode=live&test=1');

    await page.locator('[data-sim-faction="blue"]').click();
    const baselineCanvas = await sampleCanvasMetrics(page);
    const beamStartFrame = (await readTelemetry(page)).frame;

    const beamObs = await observeSkillPhases(page, 'energy_beam', async () => {
      await page.locator('[data-sim-action="large-beam"]').click();
      await expect
        .poll(async () => (await readPhase2Telemetry(page)).activeSkill, { timeout: 1500 })
        .toBe('energy_beam');
      const cutInCanvas = await sampleCanvasMetrics(page);
      expect(cutInCanvas.signature).not.toBe(baselineCanvas.signature);
    });
    expect(beamObs.phases).toEqual(['cut_in', 'impact_frame', 'active']);

    // Wait for energy_beam to finish AND for the 180-frame (3s) Beam Clash window to expire
    await expect
      .poll(async () => {
        const t = await readTelemetry(page);
        const p2 = await readPhase2Telemetry(page);
        return p2.activeSkill === '' && t.frame >= beamStartFrame + 190;
      }, { timeout: 5000 })
      .toBe(true);

    await page.locator('[data-sim-faction="red"]').click();
    const beforeMeteorCanvas = await sampleCanvasMetrics(page);
    const meteorObs = await observeSkillPhases(page, 'meteor', async () => {
      await page.locator('[data-sim-action="large-meteor"]').click();
      await expect
        .poll(async () => (await readPhase2Telemetry(page)).activeSkill, { timeout: 1500 })
        .toBe('meteor');
      const meteorCutInCanvas = await sampleCanvasMetrics(page);
      expect(meteorCutInCanvas.signature).not.toBe(beforeMeteorCanvas.signature);
    });
    expect(meteorObs.phases).toEqual(['cut_in', 'impact_frame', 'active']);

    expect(monitor.errors).toEqual([]);
  });

  test('P2-07: Beam Clash initiates tug-of-war and responds to Blue/Red pushes plus mute toggle', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page, '?mode=live&test=1');

    // Audio mute toggle check (unlocked via click)
    const muteBtn = page.locator('[data-sim-action="toggle-mute"]');
    await expect(muteBtn).toHaveText('Âm thanh: Bật');
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'false');
    await muteBtn.click();
    await expect(muteBtn).toHaveText('Âm thanh: Tắt');
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'true');
    await muteBtn.click();
    await expect(muteBtn).toHaveText('Âm thanh: Bật');
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'false');

    // Start Beam Clash
    await page.locator('[data-sim-action="beam-clash"]').click();
    await expect
      .poll(async () => {
        const t = await readPhase2Telemetry(page);
        return `${t.activeSkill}:${t.skillPhase}`;
      }, { timeout: 3500 })
      .toBe('beam_clash:active');

    // Push Blue positive
    await page.locator('[data-sim-faction="blue"]').click();
    await page.locator('[data-sim-action="small-combo"]').click();
    await expect
      .poll(async () => (await readPhase2Telemetry(page)).clashBalance, { timeout: 1500 })
      .toBeGreaterThan(0.1);

    const balanceAfterBlue = (await readPhase2Telemetry(page)).clashBalance;

    // Push Red negative (Super Form pushes -0.25, small gift pushes -0.16)
    await page.locator('[data-sim-faction="red"]').click();
    await page.locator('[data-sim-action="medium-super"]').click();
    await page.locator('[data-sim-action="small-lightning"]').click();
    await expect
      .poll(async () => (await readPhase2Telemetry(page)).clashBalance, { timeout: 1500 })
      .toBeLessThan(balanceAfterBlue);

    expect(monitor.errors).toEqual([]);
  });

  test('P2-08: Sustained 60Hz pacing & <=16.7ms frame time at 1080x1920 under active Phase 2 VFX', async ({
    page,
  }) => {
    const monitor = attachErrorMonitors(page);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await gotoLiveMode(page, '?mode=live&test=1');

    // Activate Super Form on both factions + Beam Clash for maximum simultaneous VFX
    await page.locator('[data-sim-faction="blue"]').click();
    await page.locator('[data-sim-action="medium-super"]').click();
    await page.locator('[data-sim-faction="red"]').click();
    await page.locator('[data-sim-action="medium-super"]').click();
    await page.locator('[data-sim-action="beam-clash"]').click();

    const perfSample = await page.evaluate(
      () =>
        new Promise<{ frameMsSamples: number[]; maxParticles: number }>((resolve) => {
          const frameMsSamples: number[] = [];
          let maxParticles = 0;
          const start = performance.now();

          function sample(): void {
            const el = document.querySelector('#live-app');
            const frameMs = Number(el?.getAttribute('data-frame-ms') ?? '0');
            const particles = Number(el?.getAttribute('data-vfx-particles') ?? '0');
            if (Number.isFinite(frameMs)) frameMsSamples.push(frameMs);
            if (Number.isFinite(particles) && particles > maxParticles) {
              maxParticles = particles;
            }
            if (performance.now() - start >= 2000) {
              resolve({ frameMsSamples, maxParticles });
              return;
            }
            requestAnimationFrame(sample);
          }

          requestAnimationFrame(sample);
        }),
    );

    expect(perfSample.frameMsSamples.length).toBeGreaterThanOrEqual(60);
    const meanFrameMs =
      perfSample.frameMsSamples.reduce((sum, v) => sum + v, 0) / perfSample.frameMsSamples.length;
    const sorted = [...perfSample.frameMsSamples].sort((a, b) => a - b);
    const p95FrameMs = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];

    expect(meanFrameMs).toBeLessThanOrEqual(16.7);
    expect(p95FrameMs).toBeLessThanOrEqual(16.7);
    expect(perfSample.maxParticles).toBeGreaterThan(0);
    expect(perfSample.maxParticles).toBeLessThanOrEqual(180);

    // Re-trigger Super Form + Energy Beam during rAF pacing check
    await page.locator('[data-sim-action="large-beam"]').click();
    const startFrame = (await readTelemetry(page)).frame;
    const raf = await measureRafPacing(page, 3000);
    const endFrame = (await readTelemetry(page)).frame;

    expect(raf.fps).toBeGreaterThanOrEqual(45);
    expect(raf.maxGapMs).toBeLessThan(250);
    expect(endFrame - startFrame).toBeGreaterThanOrEqual(120);
    await expect(page.locator('canvas')).toHaveCount(1);
    expect(monitor.errors).toEqual([]);
  });
});
