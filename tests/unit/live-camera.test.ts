import { describe, expect, it } from 'vitest';
import rules from '../../src/data/rules.json';
import { MOVES } from '../../src/data/schema';
import { buttonBit, neutralInput, type RawInput } from '../../src/input/types';
import { FixedLoop } from '../../src/platform/loop';
import { STAGE_VIEW } from '../../src/render/stages';
import { createGame, snapshot, step } from '../../src/simulation/state';
import {
  LIVE_ARENA_HEIGHT,
  LIVE_ARENA_WIDTH,
  createDynamicCamera,
  detectHeavyHit,
  stepDynamicCamera,
  triggerCameraShake,
} from '../../src/live/camera';
import cameraSource from '../../src/live/camera.ts?raw';

function closeGame(distance = 48) {
  const game = createGame();
  game.fighters[0].x = 400 * rules.unit;
  game.fighters[1].x = (400 + distance) * rules.unit;
  return game;
}

describe('FixedLoop pauseOnSuspend option', () => {
  it('defaults pauseOnSuspend to true and preserves suspend-pause behavior', () => {
    const loop = new FixedLoop();
    let steps = 0;
    loop.advance(0, () => steps++);
    loop.advance(4000, () => steps++);
    expect(steps).toBe(0);
    expect(loop.paused).toBe(true);
  });

  it('never pauses and advances 1 frame without catchup debt when pauseOnSuspend is false', () => {
    const loop = new FixedLoop(60, { pauseOnSuspend: false });
    let steps = 0;

    expect(loop.advance(0, () => steps++)).toBe(0);
    expect(steps).toBe(0);

    // Large elapsed > suspendAfterMs (250ms) clamps to 1 frame, drops excess catchup, stays unpaused
    const alpha = loop.advance(4000, () => steps++);
    expect(loop.paused).toBe(false);
    expect(steps).toBe(1);
    expect(alpha).toBe(0);

    // Subsequent normal 60Hz tick runs exactly 1 step (no leftover catchup frames)
    loop.advance(4000 + 1000 / 60, () => steps++);
    expect(steps).toBe(2);
    expect(loop.paused).toBe(false);
  });

  it('respects manual paused = true even when pauseOnSuspend is false', () => {
    const loop = new FixedLoop(60, { pauseOnSuspend: false });
    let steps = 0;
    loop.advance(0, () => steps++);
    loop.paused = true;
    loop.advance(4000, () => steps++);
    expect(steps).toBe(0);
    expect(loop.paused).toBe(true);
  });

  it('clamps negative elapsed timestamps to 0 and runs 0 steps', () => {
    const loop = new FixedLoop(60, { pauseOnSuspend: false });
    let steps = 0;
    loop.advance(100, () => steps++);
    const alpha = loop.advance(50, () => steps++);
    expect(steps).toBe(0);
    expect(alpha).toBe(0);
    expect(loop.paused).toBe(false);
  });

  it('ignores non-finite timestamps without poisoning subsequent ticks', () => {
    const loop = new FixedLoop(60, { pauseOnSuspend: false });
    let steps = 0;

    // Non-finite before initialization leaves previousTime uninitialized
    expect(loop.advance(NaN, () => steps++)).toBe(0);
    expect(loop.advance(Infinity, () => steps++)).toBe(0);
    expect(steps).toBe(0);

    // Normal initialization and mid-run NaN guard
    expect(loop.advance(0, () => steps++)).toBe(0);
    expect(loop.advance(NaN, () => steps++)).toBe(0);
    expect(steps).toBe(0);

    // Subsequent finite frame advances cleanly
    const alpha = loop.advance(1000 / 60 + 0.01, () => steps++);
    expect(steps).toBe(1);
    expect(Number.isFinite(alpha)).toBe(true);
    expect(alpha).toBeGreaterThanOrEqual(0);
    expect(alpha).toBeLessThanOrEqual(1);
  });
});

describe('DynamicCamera framing, bounds, and damping', () => {
  it('exports expected live arena constants and initial spawn framing', () => {
    expect(LIVE_ARENA_WIDTH).toBe(1080);
    expect(LIVE_ARENA_HEIGHT).toBe(960);

    const cam = createDynamicCamera();
    expect(cam.x).toBe(480);
    expect(cam.y).toBe(272);
    expect(cam.zoom).toBe(1.8);
    expect(cam.shakeFrames).toBe(0);
    expect(cam.shakeOffsetX).toBe(0);
    expect(cam.shakeOffsetY).toBe(0);
  });

  it('pans left and right symmetrically to track fighter midpoint', () => {
    const gameLeft = createGame();
    const prevLeft = snapshot(gameLeft);
    gameLeft.fighters[0].x = 250 * rules.unit;
    gameLeft.fighters[1].x = 370 * rules.unit;

    const camLeft = createDynamicCamera();
    for (let i = 0; i < 40; i++) {
      stepDynamicCamera(camLeft, gameLeft, prevLeft, 1);
    }

    const gameRight = createGame();
    const prevRight = snapshot(gameRight);
    gameRight.fighters[0].x = (STAGE_VIEW.width - 370) * rules.unit;
    gameRight.fighters[1].x = (STAGE_VIEW.width - 250) * rules.unit;

    const camRight = createDynamicCamera();
    for (let i = 0; i < 40; i++) {
      stepDynamicCamera(camRight, gameRight, prevRight, 1);
    }

    expect(camLeft.targetX).toBeCloseTo(310, 1);
    expect(camRight.targetX).toBeCloseTo(STAGE_VIEW.width - 310, 1);
    expect(camLeft.x + camRight.x).toBeCloseTo(STAGE_VIEW.width, 1);
  });

  it('zooms in toward 2.0 when fighters are close and zooms out to 1.125 when far apart', () => {
    const close = createGame();
    const prevClose = snapshot(close);
    close.fighters[0].x = 455 * rules.unit;
    close.fighters[1].x = 505 * rules.unit; // 50px separation

    const camClose = createDynamicCamera();
    for (let i = 0; i < 60; i++) {
      stepDynamicCamera(camClose, close, prevClose, 1);
    }
    expect(camClose.targetZoom).toBe(2.0);
    expect(camClose.zoom).toBeGreaterThan(1.98);
    expect(camClose.zoom).toBeLessThanOrEqual(2.0);

    const far = createGame();
    const prevFar = snapshot(far);
    far.fighters[0].x = 55 * rules.unit;
    far.fighters[1].x = 905 * rules.unit; // 850px separation

    const camFar = createDynamicCamera();
    for (let i = 0; i < 60; i++) {
      stepDynamicCamera(camFar, far, prevFar, 1);
    }
    expect(camFar.targetZoom).toBe(1.125);
    expect(camFar.zoom).toBeGreaterThanOrEqual(1.125);
    expect(camFar.zoom).toBeLessThan(1.15);
  });

  it('tracks airborne jumps upward and returns downward on landing', () => {
    const game = createGame();
    const prev = snapshot(game);
    const cam = createDynamicCamera();

    game.fighters[0].y = -26880; // -105px jump peak
    for (let i = 0; i < 25; i++) {
      stepDynamicCamera(cam, game, prev, 1);
    }
    const airY = cam.y;
    expect(cam.targetY).toBeLessThan(272);
    expect(airY).toBeLessThan(272);

    game.fighters[0].y = 0;
    for (let i = 0; i < 40; i++) {
      stepDynamicCamera(cam, game, prev, 1);
    }
    expect(cam.targetY).toBe(272);
    expect(cam.y).toBeGreaterThan(airY);
  });

  it('clamps horizontal pan to stage edges so viewport never leaves [0, 960]', () => {
    const cam = createDynamicCamera();
    const game = createGame();
    const prev = snapshot(game);

    // Extreme left corner
    game.fighters[0].x = 20 * rules.unit;
    game.fighters[1].x = 60 * rules.unit;
    for (let i = 0; i < 60; i++) {
      stepDynamicCamera(cam, game, prev, 1);
      const halfVis = (LIVE_ARENA_WIDTH / 2) / cam.zoom;
      expect(cam.x - halfVis).toBeGreaterThanOrEqual(-1e-6);
      expect(cam.x + halfVis).toBeLessThanOrEqual(STAGE_VIEW.width + 1e-6);
    }

    // Extreme right corner
    game.fighters[0].x = 900 * rules.unit;
    game.fighters[1].x = 940 * rules.unit;
    for (let i = 0; i < 60; i++) {
      stepDynamicCamera(cam, game, prev, 1);
      const halfVis = (LIVE_ARENA_WIDTH / 2) / cam.zoom;
      expect(cam.x - halfVis).toBeGreaterThanOrEqual(-1e-6);
      expect(cam.x + halfVis).toBeLessThanOrEqual(STAGE_VIEW.width + 1e-6);
    }
  });

  it('provides dt-independent exponential damping and safe dtFrames = 0', () => {
    const game = createGame();
    const prev = snapshot(game);
    game.fighters[0].x = 180 * rules.unit;
    game.fighters[1].x = 240 * rules.unit;

    const camTenSteps = createDynamicCamera();
    for (let i = 0; i < 10; i++) {
      stepDynamicCamera(camTenSteps, game, prev, 1);
    }

    const camSingleBigStep = createDynamicCamera();
    stepDynamicCamera(camSingleBigStep, game, prev, 10);

    expect(camTenSteps.x).toBeCloseTo(camSingleBigStep.x, 6);
    expect(camTenSteps.y).toBeCloseTo(camSingleBigStep.y, 6);
    expect(camTenSteps.zoom).toBeCloseTo(camSingleBigStep.zoom, 6);

    const camZero = createDynamicCamera();
    const before = { ...camZero };
    stepDynamicCamera(camZero, game, prev, 0);
    expect(camZero.x).toBe(before.x);
    expect(camZero.y).toBe(before.y);
    expect(camZero.zoom).toBe(before.zoom);
    expect(Number.isNaN(camZero.x)).toBe(false);
    expect(Number.isNaN(camZero.zoom)).toBe(false);
  });
});

describe('detectHeavyHit and deterministic camera shake', () => {
  it('detects standing_hp once on impact frame and returns null during hitstop', () => {
    const game = closeGame();
    let prev = snapshot(game);
    step(game, [{ ...neutralInput(), buttons: buttonBit('HP') }, neutralInput()]);

    let detected = 0;
    for (let i = 0; i < MOVES.standing_hp.startup + MOVES.standing_hp.hitstop + 2; i++) {
      prev = snapshot(game);
      step(game);
      const event = detectHeavyHit(game, prev);
      if (event) {
        detected++;
        expect(event.attacker).toBe(0);
        expect(event.defender).toBe(1);
        expect(event.damage).toBe(85);
        expect(event.hitstop).toBe(14);
      }
    }
    expect(detected).toBe(1);
  });

  it('detects tornado_mk (80 dmg, 9 hitstop) via damage >= 75', () => {
    const game = closeGame(60);
    let prev = snapshot(game);
    const holdFwdMk: RawInput = { ...neutralInput(), right: true, buttons: buttonBit('MK') };
    step(game, [holdFwdMk, neutralInput()]);
    expect(game.fighters[0].moveId).toBe('tornado_mk');

    let event = null;
    for (let i = 0; i < MOVES.tornado_mk.duration; i++) {
      prev = snapshot(game);
      step(game);
      const hit = detectHeavyHit(game, prev);
      if (hit) {
        event = hit;
        break;
      }
    }
    expect(event).not.toBeNull();
    expect(event!.damage).toBe(80);
    expect(event!.hitstop).toBe(9);
  });

  it('detects both hits of multi-hit tornado_spin_combo (80 + 100)', () => {
    const game = closeGame(60);
    let prev = snapshot(game);
    const holdFwdMkHk: RawInput = {
      ...neutralInput(),
      right: true,
      buttons: buttonBit('MK') | buttonBit('HK'),
    };
    step(game, [holdFwdMkHk, neutralInput()]);
    expect(game.fighters[0].moveId).toBe('tornado_spin_combo');

    const events = [];
    for (let i = 0; i < MOVES.tornado_spin_combo.duration + 25; i++) {
      prev = snapshot(game);
      step(game);
      const hit = detectHeavyHit(game, prev);
      if (hit) events.push(hit);
    }

    expect(events.length).toBe(2);
    expect(events[0].damage).toBe(80);
    expect(events[1].damage).toBe(100);
  });

  it('ignores blocked standing_hk (hitstop 15, blocked true) and unblocked standing_lp', () => {
    // Blocked standing_hk
    const blockedGame = closeGame();
    let prev = snapshot(blockedGame);
    const holdBack: RawInput = { ...neutralInput(), right: true };
    step(blockedGame, [{ ...neutralInput(), buttons: buttonBit('HK') }, holdBack]);
    for (let i = 0; i < MOVES.standing_hk.duration; i++) {
      prev = snapshot(blockedGame);
      step(blockedGame, [neutralInput(), holdBack]);
      expect(detectHeavyHit(blockedGame, prev)).toBeNull();
    }
    expect(blockedGame.fighters[1].hp).toBe(1000);

    // Unblocked standing_lp (30 dmg, 8 hitstop)
    const lightGame = closeGame();
    step(lightGame, [{ ...neutralInput(), buttons: buttonBit('LP') }, neutralInput()]);
    for (let i = 0; i < MOVES.standing_lp.duration; i++) {
      prev = snapshot(lightGame);
      step(lightGame);
      expect(detectHeavyHit(lightGame, prev)).toBeNull();
    }
    expect(lightGame.fighters[1].hp).toBe(970);
  });

  it('detects light air hit causing Knockdown and low-HP lethal hit causing KO', () => {
    // Air hit -> Knockdown
    const kdGame = closeGame();
    kdGame.fighters[1].state = 'Airborne';
    kdGame.fighters[1].y = -20 * rules.unit;
    kdGame.fighters[1].vy = -5 * rules.unit;
    let prev = snapshot(kdGame);
    step(kdGame, [{ ...neutralInput(), buttons: buttonBit('LP') }, neutralInput()]);
    let kdEvent = null;
    for (let i = 0; i < MOVES.standing_lp.duration; i++) {
      prev = snapshot(kdGame);
      step(kdGame);
      const hit = detectHeavyHit(kdGame, prev);
      if (hit) {
        kdEvent = hit;
        break;
      }
    }
    expect(kdEvent).not.toBeNull();
    expect(kdEvent!.defenderState).toBe('Knockdown');

    // Low-HP lethal light hit -> KO
    const koGame = closeGame();
    koGame.fighters[1].hp = 20;
    step(koGame, [{ ...neutralInput(), buttons: buttonBit('LP') }, neutralInput()]);
    let koEvent = null;
    for (let i = 0; i < MOVES.standing_lp.duration; i++) {
      prev = snapshot(koGame);
      step(koGame);
      const hit = detectHeavyHit(koGame, prev);
      if (hit) {
        koEvent = hit;
        break;
      }
    }
    expect(koEvent).not.toBeNull();
    expect(koEvent!.defenderState).toBe('KO');
  });

  it('oscillates camera shake deterministically within bounds and decays to exact 0', () => {
    const cam = createDynamicCamera();
    const game = createGame();
    const prev = snapshot(game);

    triggerCameraShake(cam, 12, 10);
    expect(cam.shakeFrames).toBe(10);

    // dtFrames = 0 still yields deterministic non-zero offsets on both axes
    stepDynamicCamera(cam, game, prev, 0);
    expect(cam.shakeOffsetX).not.toBe(0);
    expect(cam.shakeOffsetY).not.toBe(0);
    expect(Math.abs(cam.shakeOffsetX)).toBeLessThanOrEqual(12);
    expect(Math.abs(cam.shakeOffsetY)).toBeLessThanOrEqual(12);

    // Steps 1..9 remain bounded and active; step 10 reaches exact 0
    const seenX: number[] = [];
    for (let i = 1; i <= 9; i++) {
      stepDynamicCamera(cam, game, prev, 1);
      expect(cam.shakeFrames).toBe(10 - i);
      expect(Math.abs(cam.shakeOffsetX)).toBeLessThanOrEqual(12);
      expect(Math.abs(cam.shakeOffsetY)).toBeLessThanOrEqual(12);
      seenX.push(cam.shakeOffsetX);
    }
    expect(seenX.some(v => v > 0) && seenX.some(v => v < 0)).toBe(true);

    stepDynamicCamera(cam, game, prev, 1);
    expect(cam.shakeFrames).toBe(0);
    expect(cam.shakeIntensity).toBe(0);
    expect(cam.shakeOffsetX).toBe(0);
    expect(cam.shakeOffsetY).toBe(0);
  });

  it('preserves or boosts active shake amplitude on overlapping and invalid triggers', () => {
    const game = createGame();
    const prev = snapshot(game);
    const effectiveAmp = (c: ReturnType<typeof createDynamicCamera>) =>
      c.shakeMaxFrames > 0 ? c.shakeIntensity * (c.shakeFrames / c.shakeMaxFrames) : 0;

    // Inactive camera cleans up cleanly on invalid triggers without NaNs
    const inactive = createDynamicCamera();
    triggerCameraShake(inactive, NaN, 10);
    triggerCameraShake(inactive, 10, NaN);
    triggerCameraShake(inactive, -5, 10);
    triggerCameraShake(inactive, 5, 0);
    expect(inactive.shakeIntensity).toBe(0);
    expect(inactive.shakeFrames).toBe(0);
    expect(inactive.shakeMaxFrames).toBe(0);
    expect(inactive.shakeOffsetX).toBe(0);
    expect(inactive.shakeOffsetY).toBe(0);

    // Active (16, 16) stepped 6 frames -> remaining effective amplitude === 10
    const setupActive = () => {
      const cam = createDynamicCamera();
      triggerCameraShake(cam, 16, 16);
      for (let i = 0; i < 6; i++) stepDynamicCamera(cam, game, prev, 1);
      expect(cam.shakeFrames).toBe(10);
      expect(effectiveAmp(cam)).toBeCloseTo(10, 9);
      return cam;
    };

    const camWeak = setupActive();
    triggerCameraShake(camWeak, 5, 10);
    expect(effectiveAmp(camWeak)).toBeCloseTo(10, 9);

    const camNeg = setupActive();
    triggerCameraShake(camNeg, -5, 10);
    expect(effectiveAmp(camNeg)).toBeCloseTo(10, 9);

    const camZero = setupActive();
    triggerCameraShake(camZero, 5, 0);
    expect(effectiveAmp(camZero)).toBeCloseTo(10, 9);

    const camNanIntensity = setupActive();
    triggerCameraShake(camNanIntensity, NaN, 10);
    expect(effectiveAmp(camNanIntensity)).toBeCloseTo(10, 9);

    const camNanFrames = setupActive();
    triggerCameraShake(camNanFrames, 10, NaN);
    expect(effectiveAmp(camNanFrames)).toBeCloseTo(10, 9);

    const camBoost = setupActive();
    triggerCameraShake(camBoost, 12, 10);
    expect(effectiveAmp(camBoost)).toBeCloseTo(12, 9);
    for (let i = 0; i < 10; i++) stepDynamicCamera(camBoost, game, prev, 1);
    expect(camBoost.shakeFrames).toBe(0);
    expect(camBoost.shakeOffsetX).toBe(0);
    expect(camBoost.shakeOffsetY).toBe(0);
  });

  it('attributes simultaneous asymmetric trade to the heavier hit instead of lastContact jab', () => {
    const game = closeGame(40);
    const delay = MOVES.standing_hp.startup - MOVES.standing_lp.startup;
    expect(delay).toBeGreaterThanOrEqual(0);

    let prev = snapshot(game);
    step(game, [{ ...neutralInput(), buttons: buttonBit('HP') }, neutralInput()]);
    for (let i = 1; i < delay; i++) {
      prev = snapshot(game);
      step(game);
    }

    if (delay === 0) {
      // Restart with simultaneous frame-0 press if startups ever matched
      const simGame = closeGame(40);
      prev = snapshot(simGame);
      step(simGame, [
        { ...neutralInput(), buttons: buttonBit('HP') },
        { ...neutralInput(), buttons: buttonBit('LP') },
      ]);
      const hit = detectHeavyHit(simGame, prev);
      expect(hit).toEqual({
        attacker: 0,
        defender: 1,
        damage: 85,
        hitstop: 14,
        defenderState: 'Hitstun',
      });
      return;
    }

    prev = snapshot(game);
    step(game, [neutralInput(), { ...neutralInput(), buttons: buttonBit('LP') }]);

    let tradeEvent = null;
    for (let i = 0; i <= MOVES.standing_lp.startup + 2; i++) {
      prev = snapshot(game);
      step(game);
      const hit = detectHeavyHit(game, prev);
      if (hit) {
        tradeEvent = hit;
        break;
      }
    }

    // Both hits landed on the same frame; P1's contact overwrote lastContact
    expect(game.fighters[0].hp).toBe(970);
    expect(game.fighters[1].hp).toBe(915);
    expect(game.lastContact?.attacker).toBe(1);
    expect(tradeEvent).toEqual({
      attacker: 0,
      defender: 1,
      damage: 85,
      hitstop: 14,
      defenderState: 'Hitstun',
    });
  });

  it('keeps camera.ts deterministic without Math.random or DOM/Canvas references', () => {
    expect(cameraSource).not.toMatch(/Math\.random/);
    expect(cameraSource).not.toMatch(/CanvasRenderingContext2D|\bwindow\b|\bdocument\b/);
  });
});
