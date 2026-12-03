import { FIGURE_SCALE } from '../data/figure-scale';
import data from '../data/poses.json';
import { FIGURE_STYLE } from '../platform/theme';
import { facePoint } from '../render/facing';
import type { Pose } from '../render/skeleton';

export const SKIN_IDS = ['goku', 'vegeta', 'broly', 'ultra'] as const;
export type SkinId = (typeof SKIN_IDS)[number];

export const isSkinId = (value: unknown): value is SkinId =>
  SKIN_IDS.includes(value as SkinId);

const HEAD_JOINT = data.skeleton.headJoint;
const TWO_PI = Math.PI * 2;

function worldJoint(
  worldX: number,
  worldY: number,
  pose: Pose,
  joint: string,
  facing: -1 | 1,
): [number, number] | null {
  const pt = pose[joint];
  if (!pt) return null;
  const p = facePoint(pt, facing);
  return [worldX + p[0] * FIGURE_SCALE, worldY + p[1] * FIGURE_SCALE];
}

function drawLimbSegment(
  ctx: CanvasRenderingContext2D,
  a: [number, number] | null,
  b: [number, number] | null,
  color: string,
  width: number,
  strokeOutline?: string,
): void {
  if (!a || !b) return;
  if (strokeOutline) {
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = strokeOutline;
    ctx.lineWidth = width + 2.2;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function drawBand(
  ctx: CanvasRenderingContext2D,
  pt: [number, number] | null,
  color: string,
  radius: number,
  trim?: string,
): void {
  if (!pt) return;
  ctx.beginPath();
  ctx.arc(pt[0], pt[1], radius, 0, TWO_PI);
  ctx.fillStyle = color;
  ctx.fill();
  if (trim) {
    ctx.strokeStyle = trim;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
}

/**
 * Draws iconic Dragon Ball-inspired warrior outfits, Saiyan armor, belts, boots,
 * wristbands, and multi-layered spiky hair directly onto the 60Hz articulated skeleton.
 */
export function renderDragonBallSkin(
  ctx: CanvasRenderingContext2D,
  skin: SkinId,
  worldX: number,
  worldY: number,
  pose: Pose,
  facing: -1 | 1,
  superForm: boolean,
): void {
  const head = worldJoint(worldX, worldY, pose, HEAD_JOINT, facing);
  const neck = worldJoint(worldX, worldY, pose, 'neck', facing);
  const hip = worldJoint(worldX, worldY, pose, 'hip', facing);
  const lShoulder = worldJoint(worldX, worldY, pose, 'leftShoulder', facing);
  const rShoulder = worldJoint(worldX, worldY, pose, 'rightShoulder', facing);
  const lElbow = worldJoint(worldX, worldY, pose, 'leftElbow', facing);
  const rElbow = worldJoint(worldX, worldY, pose, 'rightElbow', facing);
  const lHand = worldJoint(worldX, worldY, pose, 'leftHand', facing);
  const rHand = worldJoint(worldX, worldY, pose, 'rightHand', facing);
  const lKnee = worldJoint(worldX, worldY, pose, 'leftKnee', facing);
  const rKnee = worldJoint(worldX, worldY, pose, 'rightKnee', facing);
  const lFoot = worldJoint(worldX, worldY, pose, 'leftFoot', facing);
  const rFoot = worldJoint(worldX, worldY, pose, 'rightFoot', facing);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Outfit / Armor Layer on Torso, Legs, Wrists & Boots
  if (skin === 'goku') {
    // Orange Gi trousers + Blue boots with gold trim
    drawLimbSegment(ctx, hip, lKnee, '#ea580c', 8.5, '#7c2d12');
    drawLimbSegment(ctx, hip, rKnee, '#f97316', 8.5, '#7c2d12');
    drawLimbSegment(ctx, lKnee, lFoot, '#1d4ed8', 7.2, '#0f172a');
    drawLimbSegment(ctx, rKnee, rFoot, '#2563eb', 7.2, '#0f172a');
    drawBand(ctx, lFoot, '#facc15', 3.4);
    drawBand(ctx, rFoot, '#facc15', 3.4);

    // Orange Gi torso + Deep Blue undershirt & waist sash
    drawLimbSegment(ctx, neck, hip, '#f97316', 13.5, '#9a3412');
    drawLimbSegment(ctx, lShoulder, rShoulder, '#1d4ed8', 9.0, '#0f172a');
    if (hip) {
      // Blue martial-arts belt
      ctx.beginPath();
      ctx.moveTo(hip[0] - 8.5, hip[1] - 1);
      ctx.lineTo(hip[0] + 8.5, hip[1] - 1);
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 4.6;
      ctx.stroke();
    }
    // Blue wristbands
    drawBand(ctx, lHand, '#2563eb', 4.2, '#93c5fd');
    drawBand(ctx, rHand, '#2563eb', 4.2, '#93c5fd');
  } else if (skin === 'vegeta') {
    // Royal Blue Saiyan bodysuit + crisp White gloves & boots
    drawLimbSegment(ctx, hip, lKnee, '#1e3a8a', 8.0, '#0f172a');
    drawLimbSegment(ctx, hip, rKnee, '#1d4ed8', 8.0, '#0f172a');
    drawLimbSegment(ctx, lKnee, lFoot, '#f8fafc', 7.4, '#334155');
    drawLimbSegment(ctx, rKnee, rFoot, '#ffffff', 7.4, '#334155');
    drawBand(ctx, lFoot, '#facc15', 3.2);
    drawBand(ctx, rFoot, '#facc15', 3.2);

    // Blue sleeves + White Saiyan chest armor with gold straps/pauldrons
    drawLimbSegment(ctx, lShoulder, lElbow, '#1d4ed8', 6.8);
    drawLimbSegment(ctx, rShoulder, rElbow, '#2563eb', 6.8);
    drawLimbSegment(ctx, neck, hip, '#f8fafc', 13.8, '#334155');
    if (neck && hip) {
      // Armor horizontal rib lines
      const mx = (neck[0] + hip[0]) * 0.5;
      const my = (neck[1] + hip[1]) * 0.5;
      ctx.beginPath();
      ctx.moveTo(mx - 6.5, my - 3);
      ctx.lineTo(mx + 6.5, my - 3);
      ctx.moveTo(mx - 6, my + 2.5);
      ctx.lineTo(mx + 6, my + 2.5);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    // Iconic Gold Saiyan shoulder armor guards
    drawBand(ctx, lShoulder, '#eab308', 6.2, '#fef08a');
    drawBand(ctx, rShoulder, '#eab308', 6.2, '#fef08a');
    // White battle gloves
    drawBand(ctx, lHand, '#ffffff', 4.4, '#cbd5e1');
    drawBand(ctx, rHand, '#ffffff', 4.4, '#cbd5e1');
  } else if (skin === 'broly') {
    // Purple trousers + Neon green pelt waist wrap + Gold bracers/collar
    drawLimbSegment(ctx, hip, lKnee, '#581c87', 9.2, '#1e1b4b');
    drawLimbSegment(ctx, hip, rKnee, '#6b21a8', 9.2, '#1e1b4b');
    drawLimbSegment(ctx, lKnee, lFoot, '#1e293b', 7.6, '#4ade80');
    drawLimbSegment(ctx, rKnee, rFoot, '#1e293b', 7.6, '#4ade80');
    drawLimbSegment(ctx, neck, hip, '#fcd34d', 13.5, '#78350f');
    if (hip) {
      ctx.beginPath();
      ctx.moveTo(hip[0] - 10, hip[1] - 1);
      ctx.lineTo(hip[0] + 10, hip[1] - 1);
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 6.2;
      ctx.stroke();
    }
    drawBand(ctx, lShoulder, '#22c55e', 4.8, '#86efac');
    drawBand(ctx, rShoulder, '#22c55e', 4.8, '#86efac');
    drawBand(ctx, lHand, '#eab308', 4.6, '#fef08a');
    drawBand(ctx, rHand, '#eab308', 4.6, '#fef08a');
  } else {
    // Ultra Instinct: Orange battle pants + Blue sash + Silver-white aura torso
    drawLimbSegment(ctx, hip, lKnee, '#ea580c', 8.5, '#7c2d12');
    drawLimbSegment(ctx, hip, rKnee, '#f97316', 8.5, '#7c2d12');
    drawLimbSegment(ctx, lKnee, lFoot, '#1e3a8a', 7.2, '#e2e8f0');
    drawLimbSegment(ctx, rKnee, rFoot, '#1e3a8a', 7.2, '#e2e8f0');
    drawLimbSegment(ctx, neck, hip, '#f1f5f9', 12.5, '#38bdf8');
    if (hip) {
      ctx.beginPath();
      ctx.moveTo(hip[0] - 8.5, hip[1] - 1);
      ctx.lineTo(hip[0] + 8.5, hip[1] - 1);
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 4.6;
      ctx.stroke();
    }
    drawBand(ctx, lHand, '#e2e8f0', 4.2, '#38bdf8');
    drawBand(ctx, rHand, '#e2e8f0', 4.2, '#38bdf8');
  }

  // 2. Iconic Dragon Ball Spiky Hair on Head
  if (head) {
    const [hx, hy] = head;
    const r = FIGURE_STYLE.headRadius * FIGURE_SCALE;
    const boost = superForm ? 1.32 : 1.0;

    let hairFill = '#0f172a';
    let hairOutline = '#334155';
    let highlight = '#475569';

    if (skin === 'ultra') {
      hairFill = '#e2e8f0';
      hairOutline = '#38bdf8';
      highlight = '#ffffff';
    } else if (superForm) {
      if (skin === 'broly') {
        hairFill = '#4ade80';
        hairOutline = '#166534';
        highlight = '#dcfce7';
      } else if (skin === 'vegeta') {
        hairFill = '#facc15';
        hairOutline = '#a16207';
        highlight = '#fef9c3';
      } else {
        // Goku Super Saiyan Gold
        hairFill = '#facc15';
        hairOutline = '#ca8a04';
        highlight = '#ffffff';
      }
    }

    ctx.beginPath();
    if (skin === 'vegeta') {
      // Iconic tall flame-shaped swept-up Vegeta hair
      ctx.moveTo(hx - facing * r * 0.9, hy - r * 0.15);
      ctx.lineTo(hx - facing * r * (1.2 * boost), hy - r * (1.45 * boost));
      ctx.lineTo(hx - facing * r * 0.45, hy - r * (1.22 * boost));
      ctx.lineTo(hx - facing * r * (0.25 * boost), hy - r * (2.25 * boost));
      ctx.lineTo(hx + facing * r * 0.25, hy - r * (1.3 * boost));
      ctx.lineTo(hx + facing * r * (0.85 * boost), hy - r * (1.85 * boost));
      ctx.lineTo(hx + facing * r * 0.82, hy - r * 0.3);
      ctx.closePath();
    } else {
      // Iconic asymmetrical Goku / Broly / Ultra Instinct spiky hair
      ctx.moveTo(hx - facing * r * 0.95, hy + r * 0.05);
      ctx.lineTo(hx - facing * r * (2.15 * boost), hy - r * (0.25 * boost));
      ctx.lineTo(hx - facing * r * 0.85, hy - r * (0.58 * boost));
      ctx.lineTo(hx - facing * r * (1.95 * boost), hy - r * (1.15 * boost));
      ctx.lineTo(hx - facing * r * 0.55, hy - r * (1.05 * boost));
      ctx.lineTo(hx - facing * r * (0.95 * boost), hy - r * (2.05 * boost));
      ctx.lineTo(hx + facing * r * 0.05, hy - r * (1.18 * boost));
      ctx.lineTo(hx + facing * r * (0.48 * boost), hy - r * (1.92 * boost));
      ctx.lineTo(hx + facing * r * 0.62, hy - r * (0.95 * boost));
      ctx.lineTo(hx + facing * r * (1.35 * boost), hy - r * (1.08 * boost));
      ctx.lineTo(hx + facing * r * 0.88, hy - r * 0.32);
      ctx.closePath();
    }

    ctx.fillStyle = hairFill;
    ctx.fill();
    ctx.strokeStyle = hairOutline;
    ctx.lineWidth = superForm || skin === 'ultra' ? 2.0 : 1.5;
    ctx.stroke();

    // Crisp anime specular highlight tuft
    ctx.beginPath();
    ctx.moveTo(hx - facing * r * 0.5, hy - r * 0.72);
    ctx.lineTo(hx - facing * r * (0.4 * boost), hy - r * (1.55 * boost));
    ctx.lineTo(hx + facing * r * 0.12, hy - r * 0.86);
    ctx.fillStyle = highlight;
    ctx.globalAlpha = superForm || skin === 'ultra' ? 0.85 : 0.4;
    ctx.fill();
  }

  ctx.restore();
}
