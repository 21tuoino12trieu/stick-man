import { FIGURE_SCALE } from '../data/figure-scale';
import data from '../data/poses.json';
import { FIGURE_STYLE } from '../platform/theme';
import { facePoint } from '../render/facing';
import type { Pose } from '../render/skeleton';

export const WEAPON_IDS = ['none', 'katana', 'greatsword', 'spear', 'dual_blades'] as const;
export type WeaponId = (typeof WEAPON_IDS)[number];

export const isWeaponId = (value: unknown): value is WeaponId =>
  WEAPON_IDS.includes(value as WeaponId);

const HEAD_JOINT = data.skeleton.headJoint;
const TRAIL_SAMPLES = 7;

interface BladeSample {
  baseX: number;
  baseY: number;
  tipX: number;
  tipY: number;
}

interface FighterWeaponTrail {
  primary: BladeSample[];
  secondary: BladeSample[];
}

export class LiveWeaponRenderer {
  private readonly trails: [FighterWeaponTrail, FighterWeaponTrail] = [
    { primary: [], secondary: [] },
    { primary: [], secondary: [] },
  ];

  reset(): void {
    this.trails[0].primary.length = 0;
    this.trails[0].secondary.length = 0;
    this.trails[1].primary.length = 0;
    this.trails[1].secondary.length = 0;
  }

  /**
   * Draws spiky anime hair, glowing warrior wrist/ankle wraps, and shoulder accents
   * directly on top of the articulated stickman pose.
   */
  renderAnimeCharacterStyle(
    ctx: CanvasRenderingContext2D,
    worldX: number,
    worldY: number,
    pose: Pose,
    facing: -1 | 1,
    color: string,
    superForm: boolean,
  ): void {
    const head = facePoint(pose[HEAD_JOINT], facing);
    const hx = worldX + head[0] * FIGURE_SCALE;
    const hy = worldY + head[1] * FIGURE_SCALE;
    const r = FIGURE_STYLE.headRadius * FIGURE_SCALE;

    ctx.save();

    // 1. Spiky Anime Hair crest (grows taller & golden-bright in Super Form)
    const spikeScale = superForm ? 1.38 : 1.0;
    const hairFill = superForm ? '#fde047' : color;
    const hairCore = superForm ? '#ffffff' : '#0f172a';

    ctx.beginPath();
    ctx.moveTo(hx - facing * r * 0.92, hy - r * 0.12);
    ctx.lineTo(hx - facing * r * (1.85 * spikeScale), hy - r * (0.65 * spikeScale));
    ctx.lineTo(hx - facing * r * 0.72, hy - r * (0.72 * spikeScale));
    ctx.lineTo(hx - facing * r * (1.35 * spikeScale), hy - r * (1.58 * spikeScale));
    ctx.lineTo(hx - facing * r * 0.12, hy - r * (1.02 * spikeScale));
    ctx.lineTo(hx + facing * r * (0.28 * spikeScale), hy - r * (1.72 * spikeScale));
    ctx.lineTo(hx + facing * r * 0.56, hy - r * (0.95 * spikeScale));
    ctx.lineTo(hx + facing * r * (1.15 * spikeScale), hy - r * (1.18 * spikeScale));
    ctx.lineTo(hx + facing * r * 0.85, hy - r * 0.35);
    ctx.closePath();

    ctx.fillStyle = hairCore;
    ctx.globalAlpha = 0.92;
    ctx.fill();
    ctx.strokeStyle = hairFill;
    ctx.lineWidth = superForm ? 2.4 : 1.8;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Inner bright highlight tuft
    ctx.beginPath();
    ctx.moveTo(hx - facing * r * 0.45, hy - r * 0.65);
    ctx.lineTo(hx - facing * r * (0.85 * spikeScale), hy - r * (1.25 * spikeScale));
    ctx.lineTo(hx + facing * r * 0.1, hy - r * 0.82);
    ctx.fillStyle = hairFill;
    ctx.globalAlpha = superForm ? 0.9 : 0.68;
    ctx.fill();

    // 2. Warrior Shoulder Pauldrons & Wrist/Ankle Energy Wraps
    const wrapColor = superForm ? '#fde047' : color;
    const drawAccent = (joint: string, radius: number, alpha: number): void => {
      const pt = pose[joint];
      if (!pt) return;
      const p = facePoint(pt, facing);
      const px = worldX + p[0] * FIGURE_SCALE;
      const py = worldY + p[1] * FIGURE_SCALE;
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.fillStyle = wrapColor;
      ctx.globalAlpha = alpha;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.1;
      ctx.globalAlpha = alpha * 0.8;
      ctx.stroke();
    };

    drawAccent('leftShoulder', 4.6, 0.88);
    drawAccent('rightShoulder', 4.6, 0.88);
    drawAccent('leftHand', 3.4, 0.9);
    drawAccent('rightHand', 3.4, 0.9);
    drawAccent('leftFoot', 3.2, 0.78);
    drawAccent('rightFoot', 3.2, 0.78);

    ctx.restore();
  }

  /**
   * Renders the fighter's equipped anime energy weapon attached to their articulated
   * forearm/hand joints, plus a smooth velocity-driven slash ribbon trail.
   */
  renderWeapon(
    ctx: CanvasRenderingContext2D,
    fighterId: 0 | 1,
    weapon: WeaponId,
    worldX: number,
    worldY: number,
    pose: Pose,
    facing: -1 | 1,
    color: string,
    isAttacking: boolean,
    superForm: boolean,
    frozen: boolean,
  ): void {
    const scaleBoost = superForm ? 1.24 : 1.0;
    const bladeAccent = superForm ? '#fde047' : color;
    const trail = this.trails[fighterId];
    if (weapon === 'none') {
      trail.primary.length = 0;
      trail.secondary.length = 0;
      return;
    }

    const drawHandWeapon = (
      elbowJoint: string,
      handJoint: string,
      samples: BladeSample[],
      spec: {
        len: number;
        backLen: number;
        width: number;
        style: 'katana' | 'greatsword' | 'spear' | 'dagger';
      },
    ): void => {
      const elbowRaw = pose[elbowJoint];
      const handRaw = pose[handJoint];
      if (!elbowRaw || !handRaw) return;

      const e = facePoint(elbowRaw, facing);
      const h = facePoint(handRaw, facing);
      const ex = worldX + e[0] * FIGURE_SCALE;
      const ey = worldY + e[1] * FIGURE_SCALE;
      const hx = worldX + h[0] * FIGURE_SCALE;
      const hy = worldY + h[1] * FIGURE_SCALE;

      let angle = Math.atan2(hy - ey, hx - ex);
      if (!Number.isFinite(angle)) angle = facing === 1 ? 0 : Math.PI;
      // Slight anime grip tilt when holding blades so idle stance looks badass
      const tilt = isAttacking ? 0.08 * facing : -0.32 * facing;
      angle += tilt;

      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const nx = -sin;
      const ny = cos;

      const totalLen = spec.len * scaleBoost;
      const backLen = spec.backLen * scaleBoost;
      const baseX = hx - cos * backLen;
      const baseY = hy - sin * backLen;
      const tipX = hx + cos * totalLen;
      const tipY = hy + sin * totalLen;

      if (!frozen) {
        // Reset trail if fighter teleported (Flash-Step)
        const prev = samples[samples.length - 1];
        if (prev && Math.hypot(tipX - prev.tipX, tipY - prev.tipY) > 130) {
          samples.length = 0;
        }
        samples.push({ baseX: hx, baseY: hy, tipX, tipY });
        if (samples.length > TRAIL_SAMPLES) samples.shift();
      }

      // 1. Velocity-driven Anime Slash Ribbon Trail
      if (samples.length >= 2) {
        const last = samples[samples.length - 1];
        const prev = samples[samples.length - 2];
        const tipSpeed = Math.hypot(last.tipX - prev.tipX, last.tipY - prev.tipY);
        if (isAttacking || superForm || tipSpeed > 5.5) {
          ctx.save();
          for (let i = 1; i < samples.length; i++) {
            const a = samples[i - 1];
            const b = samples[i];
            const ratio = i / (samples.length - 1);
            ctx.beginPath();
            ctx.moveTo(a.baseX, a.baseY);
            ctx.lineTo(a.tipX, a.tipY);
            ctx.lineTo(b.tipX, b.tipY);
            ctx.lineTo(b.baseX, b.baseY);
            ctx.closePath();
            ctx.fillStyle = bladeAccent;
            ctx.globalAlpha = ratio * (isAttacking ? 0.42 : 0.24);
            ctx.fill();
          }
          // Bright leading edge along the tips
          ctx.beginPath();
          ctx.moveTo(samples[0].tipX, samples[0].tipY);
          for (let i = 1; i < samples.length; i++) {
            ctx.lineTo(samples[i].tipX, samples[i].tipY);
          }
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = isAttacking ? 2.6 : 1.6;
          ctx.globalAlpha = isAttacking ? 0.78 : 0.42;
          ctx.stroke();
          ctx.restore();
        }
      }

      // 2. Render Weapon Geometry
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (spec.style === 'spear') {
        // Long dark shaft
        ctx.beginPath();
        ctx.moveTo(baseX, baseY);
        ctx.lineTo(hx + cos * (totalLen * 0.72), hy + sin * (totalLen * 0.72));
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 4.2;
        ctx.stroke();
        ctx.strokeStyle = bladeAccent;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Glowing spearhead
        const headBaseX = hx + cos * (totalLen * 0.68);
        const headBaseY = hy + sin * (totalLen * 0.68);
        const w = spec.width * scaleBoost;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(headBaseX + nx * w, headBaseY + ny * w);
        ctx.lineTo(hx + cos * (totalLen * 0.6), hy + sin * (totalLen * 0.6));
        ctx.lineTo(headBaseX - nx * w, headBaseY - ny * w);
        ctx.closePath();
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = bladeAccent;
        ctx.lineWidth = 2.6;
        ctx.stroke();
      } else {
        // Hilt + Tsuba guard
        ctx.beginPath();
        ctx.moveTo(baseX, baseY);
        ctx.lineTo(hx + cos * 6, hy + sin * 6);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 4.6;
        ctx.stroke();

        const guardW = spec.style === 'greatsword' ? 9.5 : 6.2;
        const gx = hx + cos * 6;
        const gy = hy + sin * 6;
        ctx.beginPath();
        ctx.moveTo(gx - nx * guardW, gy - ny * guardW);
        ctx.lineTo(gx + nx * guardW, gy + ny * guardW);
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 3.0;
        ctx.stroke();

        // Blade body (curved katana / broad greatsword / twin dagger)
        const w = spec.width * scaleBoost;
        const midX = hx + cos * (totalLen * 0.56) + (spec.style === 'katana' ? nx * 3.5 * facing : 0);
        const midY = hy + sin * (totalLen * 0.56) + (spec.style === 'katana' ? ny * 3.5 * facing : 0);

        ctx.beginPath();
        ctx.moveTo(gx + nx * (w * 0.6), gy + ny * (w * 0.6));
        ctx.quadraticCurveTo(midX + nx * w, midY + ny * w, tipX, tipY);
        ctx.quadraticCurveTo(midX - nx * (w * 0.35), midY - ny * (w * 0.35), gx - nx * (w * 0.6), gy - ny * (w * 0.6));
        ctx.closePath();

        // Outer energy glow
        ctx.strokeStyle = bladeAccent;
        ctx.lineWidth = isAttacking || superForm ? 4.4 : 3.0;
        ctx.globalAlpha = 0.85;
        ctx.stroke();

        // Crisp white-hot core
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = 0.96;
        ctx.fill();

        // Greatsword center energy fuller
        if (spec.style === 'greatsword') {
          ctx.beginPath();
          ctx.moveTo(gx + cos * 6, gy + sin * 6);
          ctx.lineTo(hx + cos * (totalLen * 0.78), hy + sin * (totalLen * 0.78));
          ctx.strokeStyle = bladeAccent;
          ctx.lineWidth = 2.4;
          ctx.stroke();
        }
      }

      ctx.restore();
    };

    switch (weapon) {
      case 'katana':
        drawHandWeapon('rightElbow', 'rightHand', trail.primary, {
          len: 54,
          backLen: 12,
          width: 3.4,
          style: 'katana',
        });
        trail.secondary.length = 0;
        break;
      case 'greatsword':
        drawHandWeapon('rightElbow', 'rightHand', trail.primary, {
          len: 64,
          backLen: 15,
          width: 7.4,
          style: 'greatsword',
        });
        trail.secondary.length = 0;
        break;
      case 'spear':
        drawHandWeapon('rightElbow', 'rightHand', trail.primary, {
          len: 72,
          backLen: 36,
          width: 6.2,
          style: 'spear',
        });
        trail.secondary.length = 0;
        break;
      case 'dual_blades':
        drawHandWeapon('rightElbow', 'rightHand', trail.primary, {
          len: 42,
          backLen: 9,
          width: 3.2,
          style: 'dagger',
        });
        drawHandWeapon('leftElbow', 'leftHand', trail.secondary, {
          len: 42,
          backLen: 9,
          width: 3.2,
          style: 'dagger',
        });
        break;
    }
  }
}
