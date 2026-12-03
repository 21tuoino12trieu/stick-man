import { FIGURE_SCALE } from '../data/figure-scale';
import rules from '../data/rules.json';
import type { HitLevel } from '../data/schema';
import type { Palette } from '../platform/theme';
import { fighterDepths } from '../render/depth';
import { facePoint } from '../render/facing';
import { drawFigure, drawTrail } from '../render/figure';
import {
  animationId,
  animations,
  animationTrails,
  fighterPose,
  sampleRotationTrail,
  sampleTrails,
  sampleTurn,
  sampleYaw,
} from '../render/skeleton';
import {
  DEFAULT_STAGE,
  STAGE_VIEW,
  drawContactShadow,
  drawStage,
  stagePan,
  type StageId,
} from '../render/stages';
import type { GameState } from '../simulation/types';
import { LIVE_ARENA_HEIGHT, LIVE_ARENA_WIDTH, type DynamicCameraState } from './camera';
import type { LiveCombatJuice } from './juice';
import { renderDragonBallSkin, type SkinId } from './skins';
import type { LiveVfxEngine, VfxCinematicView, VfxFighterSnapshot } from './vfx';
import type { LiveWeaponRenderer, WeaponId } from './weapons';

const EDGE_FADE_WIDTH = 18;
const ground = STAGE_VIEW.ground;

export interface LiveVfxRenderParams {
  engine: LiveVfxEngine;
  juice?: LiveCombatJuice;
  skins?: [SkinId, SkinId];
  weaponRenderer?: LiveWeaponRenderer;
  weapons?: [WeaponId, WeaponId];
  koImpactActive?: boolean;
  superForms: [boolean, boolean];
  speedBuffs: [boolean, boolean];
  cinematic: VfxCinematicView | null;
}

export function renderLive(
  canvas: HTMLCanvasElement,
  game: GameState,
  previous: GameState,
  alpha: number,
  palette: Palette,
  camera: DynamicCameraState,
  hitLevels: (HitLevel | undefined)[] = [],
  koFrames?: number[],
  stage: StageId = DEFAULT_STAGE,
  vfx?: LiveVfxRenderParams,
): void {
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = palette.arena;
  ctx.fillRect(0, 0, LIVE_ARENA_WIDTH, LIVE_ARENA_HEIGHT);

  ctx.save();
  ctx.translate(
    LIVE_ARENA_WIDTH / 2 + camera.shakeOffsetX,
    LIVE_ARENA_HEIGHT / 2 + camera.shakeOffsetY,
  );
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);

  const screenX = (f: GameState['fighters'][number]): number =>
    (previous.fighters[f.id].x + (f.x - previous.fighters[f.id].x) * alpha) / rules.unit;
  const midpoint = (screenX(game.fighters[0]) + screenX(game.fighters[1])) / 2;

  drawStage(ctx, stage, palette, stagePan(midpoint));

  const leftScreenX = LIVE_ARENA_WIDTH / 2 + camera.shakeOffsetX - camera.x * camera.zoom;
  const rightScreenX =
    LIVE_ARENA_WIDTH / 2 + camera.shakeOffsetX + (STAGE_VIEW.width - camera.x) * camera.zoom;
  const edgeHeight = STAGE_VIEW.floorFront + STAGE_VIEW.plinth;

  if (leftScreenX > 0) {
    const leftFade = ctx.createLinearGradient(0, 0, EDGE_FADE_WIDTH, 0);
    leftFade.addColorStop(0, palette.arena);
    leftFade.addColorStop(1, palette.arena + '00');
    ctx.fillStyle = leftFade;
    ctx.fillRect(0, 0, EDGE_FADE_WIDTH, edgeHeight);
  }

  if (rightScreenX < LIVE_ARENA_WIDTH) {
    const rightFade = ctx.createLinearGradient(
      STAGE_VIEW.width - EDGE_FADE_WIDTH,
      0,
      STAGE_VIEW.width,
      0,
    );
    rightFade.addColorStop(0, palette.arena + '00');
    rightFade.addColorStop(1, palette.arena);
    ctx.fillStyle = rightFade;
    ctx.fillRect(STAGE_VIEW.width - EDGE_FADE_WIDTH, 0, EDGE_FADE_WIDTH, edgeHeight);
  }

  const frozen = Boolean(game.hitstop);
  const turnFor = (f: GameState['fighters'][number]): number =>
    sampleTurn(
      animationId(f, hitLevels[f.id]),
      (f.state === 'Attack' ? f.moveFrame : f.stateFrame) + (frozen ? 0 : alpha),
    );

  const drawOrder = [...game.fighters]
    .sort((a, b) => Number(turnFor(a) >= 0.5) - Number(turnFor(b) >= 0.5))
    .map(f => {
      const old = previous.fighters[f.id];
      const x = screenX(f);
      const koTime =
        f.state === 'KO'
          ? (koFrames?.[f.id] ?? f.stateFrame) + (frozen ? 0 : alpha)
          : undefined;
      const fall = koTime === undefined ? 1 : Math.max(0, 1 - koTime / 23);
      const y = ground + ((old.y + (f.y - old.y) * alpha) / rules.unit) * fall;
      const pose = fighterPose(f, old, alpha, frozen, hitLevels[f.id], koTime);
      const facing = f.state === 'Attack' ? f.attackFacing : f.facing;
      return { f, x, y, koTime, pose, facing };
    });

  for (const { x, y, pose, facing } of drawOrder) {
    const xs = Object.values(pose).map(p => p[0] * facing * FIGURE_SCALE);
    const bottom = Math.max(...Object.values(pose).map(p => p[1])) * FIGURE_SCALE;
    drawContactShadow(
      ctx,
      x + (Math.min(...xs) + Math.max(...xs)) / 2,
      (Math.max(...xs) - Math.min(...xs)) / 2,
      ground - (y + bottom),
      palette,
    );
  }

  if (vfx) {
    vfx.engine.renderAfterimages(ctx, palette);
  }

  const snapshotsById: [VfxFighterSnapshot | undefined, VfxFighterSnapshot | undefined] = [
    undefined,
    undefined,
  ];

  for (const { f, x, y, koTime, pose, facing } of drawOrder) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(FIGURE_SCALE, FIGURE_SCALE);
    const color = f.id === 0 ? palette.p1 : palette.p2;
    if (f.state === 'Attack' && f.moveId) {
      const time = f.moveFrame + (frozen ? 0 : alpha);
      const trails = animationTrails(f.moveId);
      const samples = sampleTrails(f.moveId, time);
      trails.forEach((trail, index) => {
        const fade = Math.min(
          1,
          Math.max(0, (trail.toFrame + trail.historyFrames - time) / trail.historyFrames),
        );
        drawTrail(
          ctx,
          samples[index],
          color,
          fade * (trail.directional ? 1 : 0.68),
          trail.directional ?? false,
          facing,
          trail.directional ? palette.revenge : palette.special,
        );
      });
      drawTrail(
        ctx,
        sampleRotationTrail(f.moveId, time),
        palette.revenge,
        0.72,
        true,
        facing,
        palette.special,
      );
    }

    const flash =
      hitLevels[f.id] && ['Hitstun', 'Knockdown', 'KO'].includes(f.state)
        ? Math.max(0, 1 - (koTime ?? f.stateFrame) / 3)
        : 0;
    const id = animationId(f, hitLevels[f.id]);
    drawFigure(
      ctx,
      pose,
      color,
      palette,
      facing,
      flash,
      fighterDepths(f, alpha, frozen, hitLevels[f.id]),
      turnFor(f),
      sampleYaw(id, (f.state === 'Attack' ? f.moveFrame : f.stateFrame) + (frozen ? 0 : alpha)),
      animations[id].fixedLegDepth,
    );

    if (f.state === 'Attack' && f.moveId) {
      for (const trail of animationTrails(f.moveId)) {
        if (trail.directional && f.moveFrame >= trail.fromFrame && f.moveFrame <= trail.toFrame) {
          const anchor = facePoint(pose[trail.joint], facing);
          ctx.fillStyle = palette.special;
          ctx.globalAlpha = 0.85;
          ctx.beginPath();
          ctx.arc(anchor[0], anchor[1], 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }
    }
    ctx.restore();

    if (vfx) {
      const fighterId: 0 | 1 = f.id === 0 ? 0 : 1;
      const isSuper = vfx.superForms[fighterId];
      const isAttacking = f.state === 'Attack';

      if (vfx.juice) {
        vfx.juice.renderFighterScarf(ctx, fighterId, x, y, pose, facing, color, isSuper);
      }
      if (vfx.skins) {
        renderDragonBallSkin(ctx, vfx.skins[fighterId], x, y, pose, facing, isSuper);
      } else if (vfx.weaponRenderer) {
        vfx.weaponRenderer.renderAnimeCharacterStyle(ctx, x, y, pose, facing, color, isSuper);
      }
      if (vfx.weaponRenderer) {
        const equipped = vfx.weapons?.[fighterId] ?? 'none';
        vfx.weaponRenderer.renderWeapon(
          ctx,
          fighterId,
          equipped,
          x,
          y,
          pose,
          facing,
          color,
          isAttacking,
          isSuper,
          frozen,
        );
      }
      if (vfx.juice) {
        vfx.juice.renderFighterFlair(ctx, x, y, pose, facing, color, isAttacking, isSuper);
      }

      const fastStrike =
        isAttacking &&
        Boolean(f.moveId && (f.moveId.includes('Spin') || f.moveId.includes('Tornado') || f.moveId === 'Wirbel'));
      if ((isSuper || fastStrike) && !frozen && game.frame % 2 === 0) {
        vfx.engine.recordAfterimage(fighterId, x, y, facing, color, pose);
      }
      snapshotsById[fighterId] = {
        id: fighterId,
        worldX: x,
        worldY: y,
        facing,
        color,
        superForm: isSuper,
        speedBuff: vfx.speedBuffs[fighterId],
        pose,
      };
    }
  }

  if (vfx && snapshotsById[0] && snapshotsById[1]) {
    vfx.engine.renderWorld(ctx, [snapshotsById[0], snapshotsById[1]], vfx.cinematic, palette);
  }
  if (vfx?.juice) {
    vfx.juice.renderWorld(ctx, palette);
  }

  ctx.restore();

  if (vfx?.juice) {
    vfx.juice.renderScreen(ctx, Boolean(vfx.koImpactActive));
  }
  if (vfx) {
    vfx.engine.renderScreen(ctx, vfx.cinematic, palette);
  }
}
