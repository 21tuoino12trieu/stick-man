import rules from '../data/rules.json';
import { MOVES } from '../data/schema';
import { STAGE_VIEW } from '../render/stages';
import type { GameState } from '../simulation/types';

export const LIVE_ARENA_WIDTH = 1080;
export const LIVE_ARENA_HEIGHT = 960;

const MIN_ZOOM = LIVE_ARENA_WIDTH / STAGE_VIEW.width; // 1.125
const MAX_ZOOM = 2.0;
const FIGHTER_HEIGHT = 132;
const SHADOW_PAD = 16;
const HORIZONTAL_MARGIN = 240;
const VERTICAL_MARGIN = 160;
const MIN_CAM_Y = 140;
const MAX_CAM_Y = 290;
const PAN_SMOOTH_RATE = 0.14;
const ZOOM_SMOOTH_RATE = 0.08;
const HEAVY_DAMAGE_THRESHOLD = 75;
const HEAVY_HITSTOP_THRESHOLD = 13;

export interface HeavyHitEvent {
  attacker: 0 | 1;
  defender: 0 | 1;
  damage: number;
  hitstop: number;
  defenderState: string;
}

export interface DynamicCameraState {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
  shakeIntensity: number;
  shakeFrames: number;
  shakeMaxFrames: number;
  shakeOffsetX: number;
  shakeOffsetY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function createDynamicCamera(): DynamicCameraState {
  return {
    x: STAGE_VIEW.width / 2,
    y: 272,
    zoom: 1.8,
    targetX: STAGE_VIEW.width / 2,
    targetY: 272,
    targetZoom: 1.8,
    shakeIntensity: 0,
    shakeFrames: 0,
    shakeMaxFrames: 0,
    shakeOffsetX: 0,
    shakeOffsetY: 0,
  };
}

export function detectHeavyHit(game: GameState, previous: GameState): HeavyHitEvent | null {
  const contact = game.lastContact;
  const contactChanged = Boolean(contact && contact.frame !== previous.lastContact?.frame);
  const isFreshContact = Boolean(contactChanged && contact && !contact.blocked);

  const damageFor = (attackerId: 0 | 1, defenderId: 0 | 1): number => {
    const hpDrop = Math.max(0, previous.fighters[defenderId].hp - game.fighters[defenderId].hp);
    if (hpDrop > 0) return hpDrop;
    const moveId = game.fighters[attackerId].moveId;
    return moveId && MOVES[moveId] ? MOVES[moveId].damage : 0;
  };

  let best: { tier: number; event: HeavyHitEvent } | null = null;

  for (const defenderId of [0, 1] as const) {
    const attackerId = (1 - defenderId) as 0 | 1;
    if (contactChanged && contact?.blocked && contact.defender === defenderId) {
      continue;
    }

    const prevDef = previous.fighters[defenderId];
    const def = game.fighters[defenderId];
    const justKO = prevDef.state !== 'KO' && def.state === 'KO';
    const justKnockdown = prevDef.state !== 'Knockdown' && def.state === 'Knockdown';
    const hpDrop = Math.max(0, prevDef.hp - def.hp);
    const damage = damageFor(attackerId, defenderId);
    const matchesContact = isFreshContact && contact?.defender === defenderId;

    const isKO = justKO || (matchesContact && def.state === 'KO');
    const isKnockdown = justKnockdown || (matchesContact && def.state === 'Knockdown');
    const isHeavyDamage =
      hpDrop >= HEAVY_DAMAGE_THRESHOLD ||
      (matchesContact && damage >= HEAVY_DAMAGE_THRESHOLD);
    const isHeavyHitstop = matchesContact && game.hitstop >= HEAVY_HITSTOP_THRESHOLD;

    let tier = -1;
    if (isKO) tier = 3;
    else if (isKnockdown) tier = 2;
    else if (isHeavyDamage) tier = 1;
    else if (isHeavyHitstop) tier = 0;

    if (tier < 0) continue;

    if (!best || tier > best.tier || (tier === best.tier && damage > best.event.damage)) {
      best = {
        tier,
        event: {
          attacker: attackerId,
          defender: defenderId,
          damage,
          hitstop: game.hitstop,
          defenderState: def.state,
        },
      };
    }
  }

  return best ? best.event : null;
}

export function triggerCameraShake(camera: DynamicCameraState, intensity: number, frames: number): void {
  const nextFrames = Number.isFinite(frames) ? Math.round(frames) : 0;
  const activeFrames = Number.isFinite(camera.shakeFrames) && camera.shakeFrames > 0
    ? camera.shakeFrames
    : 0;

  if (!Number.isFinite(intensity) || intensity <= 0 || nextFrames <= 0) {
    if (activeFrames <= 0) {
      camera.shakeIntensity = 0;
      camera.shakeFrames = 0;
      camera.shakeMaxFrames = 0;
      camera.shakeOffsetX = 0;
      camera.shakeOffsetY = 0;
    }
    return;
  }

  const remaining = activeFrames > 0 && camera.shakeMaxFrames > 0
    ? camera.shakeIntensity * (activeFrames / camera.shakeMaxFrames)
    : 0;
  const totalFrames = Math.max(activeFrames, nextFrames);
  camera.shakeIntensity = Math.max(remaining, intensity);
  camera.shakeFrames = totalFrames;
  camera.shakeMaxFrames = totalFrames;
}

export function stepDynamicCamera(
  camera: DynamicCameraState,
  game: GameState,
  previous: GameState,
  dtFrames = 1,
): DynamicCameraState {
  const dt = Number.isFinite(dtFrames) ? Math.max(0, dtFrames) : 0;

  const [a, b] = game.fighters;
  const ax = a.x / rules.unit;
  const ay = STAGE_VIEW.ground + a.y / rules.unit;
  const bx = b.x / rules.unit;
  const by = STAGE_VIEW.ground + b.y / rules.unit;

  const dx = Math.abs(ax - bx);
  const topY = Math.min(ay, by) - FIGHTER_HEIGHT;
  const bottomY = Math.max(ay, by) + SHADOW_PAD;
  const dy = bottomY - topY;

  const rawZoom = Math.min(
    LIVE_ARENA_WIDTH / (dx + HORIZONTAL_MARGIN),
    LIVE_ARENA_HEIGHT / (dy + VERTICAL_MARGIN),
  );
  camera.targetZoom = clamp(rawZoom, MIN_ZOOM, MAX_ZOOM);

  const halfVisTarget = (LIVE_ARENA_WIDTH / 2) / camera.targetZoom;
  camera.targetX = clamp((ax + bx) / 2, halfVisTarget, STAGE_VIEW.width - halfVisTarget);
  camera.targetY = clamp((topY + bottomY) / 2, MIN_CAM_Y, MAX_CAM_Y);

  const panFactor = 1 - Math.exp(-PAN_SMOOTH_RATE * dt);
  const zoomFactor = 1 - Math.exp(-ZOOM_SMOOTH_RATE * dt);

  camera.zoom = clamp(
    camera.zoom + (camera.targetZoom - camera.zoom) * zoomFactor,
    MIN_ZOOM,
    MAX_ZOOM,
  );
  const halfVisCurr = (LIVE_ARENA_WIDTH / 2) / camera.zoom;
  camera.x = clamp(
    camera.x + (camera.targetX - camera.x) * panFactor,
    halfVisCurr,
    STAGE_VIEW.width - halfVisCurr,
  );
  camera.y = clamp(
    camera.y + (camera.targetY - camera.y) * panFactor,
    MIN_CAM_Y,
    MAX_CAM_Y,
  );

  const heavy = detectHeavyHit(game, previous);
  if (heavy) {
    const isKO = heavy.defenderState === 'KO';
    const isMajor = heavy.defenderState === 'Knockdown' || heavy.damage >= 95;
    const intensity = isKO ? 16 : isMajor ? 13 : 10;
    const frames = isKO ? 16 : isMajor ? 12 : 10;
    triggerCameraShake(camera, intensity, frames);
  }

  if (dt > 0) {
    camera.shakeFrames = Math.max(0, camera.shakeFrames - dt);
  }

  if (camera.shakeFrames > 0 && camera.shakeMaxFrames > 0 && camera.shakeIntensity > 0) {
    const progress = camera.shakeMaxFrames - camera.shakeFrames;
    const amp = camera.shakeIntensity * (camera.shakeFrames / camera.shakeMaxFrames);
    camera.shakeOffsetX = Math.sin((progress + 0.7) * 2.35) * amp;
    camera.shakeOffsetY = Math.cos((progress + 0.7) * 2.9) * amp * 0.75;
  } else {
    camera.shakeIntensity = 0;
    camera.shakeFrames = 0;
    camera.shakeMaxFrames = 0;
    camera.shakeOffsetX = 0;
    camera.shakeOffsetY = 0;
  }

  return camera;
}
