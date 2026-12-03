import { FIGURE_SCALE } from '../data/figure-scale';
import data from '../data/poses.json';
import { FIGURE_STYLE, type Palette } from '../platform/theme';
import { facePoint } from '../render/facing';
import type { Pose } from '../render/skeleton';
import { LIVE_ARENA_HEIGHT, LIVE_ARENA_WIDTH } from './camera';

const MAX_POPUPS = 24;
const MAX_SLASHES = 12;
const MAX_DASH_STREAKS = 8;
const SCARF_NODES = 6;
const SCARF_SEG_LEN = 5.2;
const HEAD_JOINT = data.skeleton.headJoint;
const TWO_PI = Math.PI * 2;

interface PopupSlot {
  active: boolean;
  text: string;
  subtext: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  scale: number;
  heavy: boolean;
}

interface SlashSlot {
  active: boolean;
  x: number;
  y: number;
  angle: number;
  radius: number;
  life: number;
  maxLife: number;
  color: string;
  heavy: boolean;
}

interface DashStreakSlot {
  active: boolean;
  fromX: number;
  toX: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
}

interface ScarfNode {
  x: number;
  y: number;
  px: number;
  py: number;
}

interface FighterScarf {
  initialized: boolean;
  upper: ScarfNode[];
  lower: ScarfNode[];
}

function createScarfChain(): ScarfNode[] {
  return Array.from({ length: SCARF_NODES }, () => ({ x: 0, y: 0, px: 0, py: 0 }));
}

export class LiveCombatJuice {
  private readonly popups: PopupSlot[];
  private readonly slashes: SlashSlot[];
  private readonly dashStreaks: DashStreakSlot[];
  private readonly scarves: [FighterScarf, FighterScarf];
  private speedLinesIntensity = 0;
  private screenFlashAlpha = 0;
  private screenFlashColor = '#ffffff';
  private frameTick = 0;

  constructor() {
    this.popups = Array.from({ length: MAX_POPUPS }, () => ({
      active: false,
      text: '',
      subtext: '',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      color: '#ffffff',
      scale: 1,
      heavy: false,
    }));
    this.slashes = Array.from({ length: MAX_SLASHES }, () => ({
      active: false,
      x: 0,
      y: 0,
      angle: 0,
      radius: 20,
      life: 0,
      maxLife: 1,
      color: '#ffffff',
      heavy: false,
    }));
    this.dashStreaks = Array.from({ length: MAX_DASH_STREAKS }, () => ({
      active: false,
      fromX: 0,
      toX: 0,
      y: 0,
      life: 0,
      maxLife: 1,
      color: '#ffffff',
    }));
    this.scarves = [
      { initialized: false, upper: createScarfChain(), lower: createScarfChain() },
      { initialized: false, upper: createScarfChain(), lower: createScarfChain() },
    ];
  }

  reset(): void {
    for (const p of this.popups) p.active = false;
    for (const s of this.slashes) s.active = false;
    for (const d of this.dashStreaks) d.active = false;
    this.scarves[0].initialized = false;
    this.scarves[1].initialized = false;
    this.speedLinesIntensity = 0;
    this.screenFlashAlpha = 0;
  }

  spawnDamagePopup(
    x: number,
    y: number,
    damage: number,
    color: string,
    heavy: boolean,
    comboCount = 0,
  ): void {
    const slot = this.allocPopup();
    slot.active = true;
    slot.text = heavy ? `${damage}!` : `${damage}`;
    slot.subtext = comboCount >= 2 ? `${comboCount} HIT!` : heavy ? 'CRIT!' : '';
    slot.x = x + ((this.frameTick % 5) - 2) * 5;
    slot.y = y - 10;
    slot.vx = ((this.frameTick % 3) - 1) * 0.45;
    slot.vy = heavy ? -1.85 : -1.35;
    slot.life = 0;
    slot.maxLife = heavy ? 42 : 30;
    slot.color = color;
    slot.scale = heavy ? 1.32 : 1;
    slot.heavy = heavy;
  }

  spawnLabelPopup(x: number, y: number, text: string, color: string, heavy = false): void {
    const slot = this.allocPopup();
    slot.active = true;
    slot.text = text;
    slot.subtext = '';
    slot.x = x;
    slot.y = y - 16;
    slot.vx = 0;
    slot.vy = -1.2;
    slot.life = 0;
    slot.maxLife = heavy ? 44 : 26;
    slot.color = color;
    slot.scale = heavy ? 1.35 : 0.92;
    slot.heavy = heavy;
  }

  spawnSlashArc(x: number, y: number, facing: -1 | 1, color: string, heavy: boolean): void {
    const slot = this.allocSlash();
    slot.active = true;
    slot.x = x;
    slot.y = y;
    const jitter = ((this.frameTick * 37) % 100) / 100 - 0.5;
    slot.angle = (facing === 1 ? -0.35 : Math.PI + 0.35) + jitter * 0.9;
    slot.radius = heavy ? 44 : 26;
    slot.life = 0;
    slot.maxLife = heavy ? 12 : 8;
    slot.color = color;
    slot.heavy = heavy;

    if (heavy) {
      this.boostSpeedLines(0.82);
      this.triggerScreenFlash(color, 0.22);
    }
  }

  spawnFlashDash(fromX: number, toX: number, y: number, color: string): void {
    let slot = this.dashStreaks.find(d => !d.active);
    if (!slot) slot = this.dashStreaks[0];
    slot.active = true;
    slot.fromX = fromX;
    slot.toX = toX;
    slot.y = y - 54;
    slot.life = 0;
    slot.maxLife = 14;
    slot.color = color;
    this.boostSpeedLines(0.75);
  }

  boostSpeedLines(level: number): void {
    if (level > this.speedLinesIntensity) {
      this.speedLinesIntensity = Math.min(1, level);
    }
  }

  triggerScreenFlash(color: string, alpha: number): void {
    if (alpha > this.screenFlashAlpha) {
      this.screenFlashAlpha = Math.min(0.45, alpha);
      this.screenFlashColor = color;
    }
  }

  step(superActive: boolean, maxCombo: number, koDramaActive: boolean): void {
    this.frameTick++;

    const floorIntensity = koDramaActive
      ? 0.95
      : superActive
        ? 0.42
        : maxCombo >= 3
          ? 0.55
          : maxCombo >= 2
            ? 0.28
            : 0;
    if (this.speedLinesIntensity < floorIntensity) {
      this.speedLinesIntensity += (floorIntensity - this.speedLinesIntensity) * 0.22;
    } else {
      this.speedLinesIntensity = Math.max(floorIntensity, this.speedLinesIntensity - 0.045);
    }

    if (this.screenFlashAlpha > 0) {
      this.screenFlashAlpha = Math.max(0, this.screenFlashAlpha - 0.04);
    }

    for (const p of this.popups) {
      if (!p.active) continue;
      p.life++;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      p.x += p.vx;
      p.y += p.vy;
      p.vy *= 0.93;
    }

    for (const s of this.slashes) {
      if (!s.active) continue;
      s.life++;
      if (s.life >= s.maxLife) s.active = false;
    }

    for (const d of this.dashStreaks) {
      if (!d.active) continue;
      d.life++;
      if (d.life >= d.maxLife) d.active = false;
    }
  }

  /**
   * Updates and renders two Verlet physics headband/scarf tails anchored to the stickman's head.
   */
  renderFighterScarf(
    ctx: CanvasRenderingContext2D,
    fighterId: 0 | 1,
    worldX: number,
    worldY: number,
    pose: Pose,
    facing: -1 | 1,
    color: string,
    superForm: boolean,
  ): void {
    const headLocal = facePoint(pose[HEAD_JOINT], facing);
    const anchorX = worldX + (headLocal[0] - facing * 4.2) * FIGURE_SCALE;
    const anchorY = worldY + (headLocal[1] - 1.2) * FIGURE_SCALE;
    const scarf = this.scarves[fighterId];

    if (!scarf.initialized) {
      for (const chain of [scarf.upper, scarf.lower]) {
        for (let i = 0; i < SCARF_NODES; i++) {
          const nx = anchorX - facing * i * SCARF_SEG_LEN;
          const ny = anchorY + i * 1.1;
          chain[i].x = nx;
          chain[i].y = ny;
          chain[i].px = nx;
          chain[i].py = ny;
        }
      }
      scarf.initialized = true;
    }

    const stepChain = (chain: ScarfNode[], phaseOffset: number, gravityY: number): void => {
      const wind = (superForm ? 2.4 : 1.15) * -facing;
      const flutter = Math.sin(this.frameTick * (superForm ? 0.42 : 0.24) + phaseOffset) * (superForm ? 1.45 : 0.65);

      // Snap if fighter teleported (Flash-Step) so the scarf trails cleanly without stretching across the whole map
      const dxAnchor = anchorX - chain[0].x;
      const dyAnchor = anchorY - chain[0].y;
      if (dxAnchor * dxAnchor + dyAnchor * dyAnchor > 110 * 110) {
        for (let i = 0; i < SCARF_NODES; i++) {
          chain[i].x = anchorX - facing * i * SCARF_SEG_LEN * 1.25;
          chain[i].y = anchorY + (i * 0.6);
          chain[i].px = chain[i].x + facing * 3;
          chain[i].py = chain[i].y;
        }
      }

      chain[0].x = anchorX;
      chain[0].y = anchorY;
      for (let i = 1; i < SCARF_NODES; i++) {
        const n = chain[i];
        const vx = (n.x - n.px) * 0.82;
        const vy = (n.y - n.py) * 0.82;
        n.px = n.x;
        n.py = n.y;
        n.x += vx + wind * 0.35;
        n.y += vy + gravityY + flutter * (i / SCARF_NODES) * 0.55;
      }

      for (let iter = 0; iter < 3; iter++) {
        chain[0].x = anchorX;
        chain[0].y = anchorY;
        for (let i = 1; i < SCARF_NODES; i++) {
          const a = chain[i - 1];
          const b = chain[i];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.001;
          const diff = (dist - SCARF_SEG_LEN) / dist;
          b.x -= dx * diff;
          b.y -= dy * diff;
        }
      }
    };

    stepChain(scarf.upper, fighterId * 1.9, -0.05);
    stepChain(scarf.lower, fighterId * 1.9 + 1.5, 0.22);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const tailColor = superForm ? '#fde047' : color;

    for (const [idx, chain] of [scarf.upper, scarf.lower].entries()) {
      ctx.beginPath();
      ctx.moveTo(chain[0].x, chain[0].y);
      for (let i = 1; i < SCARF_NODES; i++) {
        ctx.lineTo(chain[i].x, chain[i].y);
      }
      ctx.strokeStyle = tailColor;
      ctx.lineWidth = idx === 0 ? 3.2 : 2.3;
      ctx.globalAlpha = superForm ? 0.96 : 0.86;
      ctx.stroke();

      if (superForm) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.globalAlpha = 0.72;
        ctx.stroke();
      }
    }

    // Headband wrap around forehead
    const headX = worldX + headLocal[0] * FIGURE_SCALE;
    const headY = worldY + (headLocal[1] - 1.6) * FIGURE_SCALE;
    const bandHalf = FIGURE_STYLE.headRadius * FIGURE_SCALE * 0.92;
    ctx.beginPath();
    ctx.moveTo(headX - bandHalf, headY);
    ctx.lineTo(headX + bandHalf, headY);
    ctx.strokeStyle = tailColor;
    ctx.lineWidth = 2.6;
    ctx.globalAlpha = 0.95;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Renders glowing anime eyes and charged ki aura on active attacking limbs.
   */
  renderFighterFlair(
    ctx: CanvasRenderingContext2D,
    worldX: number,
    worldY: number,
    pose: Pose,
    facing: -1 | 1,
    color: string,
    isAttacking: boolean,
    superForm: boolean,
  ): void {
    const headLocal = facePoint(pose[HEAD_JOINT], facing);
    const eyeX = worldX + (headLocal[0] + facing * 3.1) * FIGURE_SCALE;
    const eyeY = worldY + (headLocal[1] - 0.5) * FIGURE_SCALE;

    ctx.save();

    // Anime eye gleam + horizontal energy streak when attacking or Super Form
    const eyeGlowColor = superForm ? '#fef08a' : color;
    const streakLen = superForm ? 14 : isAttacking ? 9 : 4.5;
    ctx.fillStyle = eyeGlowColor;
    ctx.globalAlpha = superForm ? 0.9 : isAttacking ? 0.78 : 0.55;
    ctx.beginPath();
    ctx.arc(eyeX, eyeY, superForm ? 3.2 : 2.1, 0, TWO_PI);
    ctx.fill();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = superForm ? 1.8 : 1.1;
    ctx.globalAlpha = superForm ? 0.9 : isAttacking ? 0.7 : 0.4;
    ctx.beginPath();
    ctx.moveTo(eyeX - facing * streakLen, eyeY);
    ctx.lineTo(eyeX + facing * (streakLen * 0.45), eyeY);
    ctx.stroke();

    // Charged ki flare on attacking hands/feet (batched into a single path)
    if (isAttacking || superForm) {
      const strikeJoints = ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as const;
      const radius = superForm ? 6.4 : 4.6;
      ctx.fillStyle = superForm ? '#fde047' : color;
      ctx.globalAlpha = superForm ? 0.55 : 0.42;
      ctx.beginPath();
      for (const j of strikeJoints) {
        const pt = pose[j];
        if (!pt) continue;
        const p = facePoint(pt, facing);
        const sx = worldX + p[0] * FIGURE_SCALE;
        const sy = worldY + p[1] * FIGURE_SCALE;
        ctx.moveTo(sx + radius, sy);
        ctx.arc(sx, sy, radius, 0, TWO_PI);
      }
      ctx.fill();
    }

    ctx.restore();
  }

  /**
   * Renders world-space slash arcs, flash-dash wind streaks, and floating damage/combo popups.
   */
  renderWorld(ctx: CanvasRenderingContext2D, palette: Palette): void {
    ctx.save();

    // Flash-step dash wind streaks
    ctx.globalCompositeOperation = 'lighter';
    for (const d of this.dashStreaks) {
      if (!d.active) continue;
      const t = d.life / d.maxLife;
      const alpha = (1 - t) * 0.85;
      ctx.strokeStyle = d.color;
      ctx.lineWidth = 4.5 * (1 - t * 0.6);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(d.fromX, d.y);
      ctx.lineTo(d.toX, d.y);
      ctx.moveTo(d.fromX, d.y - 16);
      ctx.lineTo(d.toX, d.y - 14);
      ctx.moveTo(d.fromX, d.y + 16);
      ctx.lineTo(d.toX, d.y + 14);
      ctx.stroke();
    }

    // Directional hit slash arcs
    for (const s of this.slashes) {
      if (!s.active) continue;
      const t = s.life / s.maxLife;
      const alpha = 1 - t;
      const r = s.radius * (0.65 + t * 0.6);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = (s.heavy ? 6.5 : 3.8) * (1 - t * 0.55);
      ctx.globalAlpha = alpha * 0.92;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, s.angle - 0.85, s.angle + 0.85);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = (s.heavy ? 2.8 : 1.5) * (1 - t * 0.5);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r * 0.95, s.angle - 0.65, s.angle + 0.65);
      ctx.stroke();
    }

    ctx.globalCompositeOperation = 'source-over';

    // Floating damage & combo callouts (fast drop-shadow fillText, zero expensive strokeText)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of this.popups) {
      if (!p.active) continue;
      const t = p.life / p.maxLife;
      const popScale = t < 0.16 ? 0.55 + (t / 0.16) * 0.65 : 1.2 - Math.min(0.2, (t - 0.16) * 0.5);
      const alpha = t > 0.68 ? Math.max(0, 1 - (t - 0.68) / 0.32) : 1;
      const fontSize = Math.round((p.heavy ? 22 : 16) * p.scale * popScale);

      ctx.globalAlpha = alpha;
      ctx.font = `900 ${fontSize}px system-ui, "Segoe UI", sans-serif`;
      ctx.fillStyle = palette.arena;
      ctx.fillText(p.text, p.x + 1.5, p.y + 1.5);
      ctx.fillStyle = p.heavy ? '#fef08a' : p.color;
      ctx.fillText(p.text, p.x, p.y);

      if (p.subtext) {
        ctx.font = `900 ${Math.round(fontSize * 0.58)}px system-ui, "Segoe UI", sans-serif`;
        ctx.fillStyle = palette.arena;
        ctx.fillText(p.subtext, p.x + 1, p.y - fontSize * 0.72 + 1);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(p.subtext, p.x, p.y - fontSize * 0.72);
      }
    }

    ctx.restore();
  }

  /**
   * Renders screen-space radial anime speed lines, heavy-hit micro-flash, and KO Impact Frame.
   */
  renderScreen(ctx: CanvasRenderingContext2D, koImpactActive: boolean): void {
    if (!koImpactActive && this.speedLinesIntensity <= 0.05 && this.screenFlashAlpha <= 0.01) {
      return;
    }
    ctx.save();

    if (koImpactActive) {
      // Dramatic high-contrast anime KO Impact Frame
      ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.fillRect(0, 0, LIVE_ARENA_WIDTH, LIVE_ARENA_HEIGHT);
      ctx.restore();
      return;
    }

    if (this.speedLinesIntensity > 0.05) {
      const cx = LIVE_ARENA_WIDTH * 0.5;
      const cy = LIVE_ARENA_HEIGHT * 0.5;
      const count = 20;
      const phase = (this.frameTick % 4) * 0.045;
      const outerR = Math.hypot(cx, cy) + 20;
      const innerBase = LIVE_ARENA_WIDTH * (0.5 - this.speedLinesIntensity * 0.11);

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.globalAlpha = this.speedLinesIntensity * 0.28;
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * TWO_PI + phase;
        const inner = innerBase + ((i * 29 + this.frameTick * 7) % 52);
        ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
        ctx.lineTo(cx + Math.cos(angle) * outerR, cy + Math.sin(angle) * outerR);
      }
      ctx.stroke();
    }

    if (this.screenFlashAlpha > 0.01) {
      ctx.fillStyle = this.screenFlashColor;
      ctx.globalAlpha = this.screenFlashAlpha * 0.55;
      ctx.fillRect(0, 0, LIVE_ARENA_WIDTH, LIVE_ARENA_HEIGHT);
    }

    ctx.restore();
  }

  private allocPopup(): PopupSlot {
    for (const p of this.popups) {
      if (!p.active) return p;
    }
    let oldest = this.popups[0];
    for (let i = 1; i < this.popups.length; i++) {
      if (this.popups[i].life > oldest.life) oldest = this.popups[i];
    }
    return oldest;
  }

  private allocSlash(): SlashSlot {
    for (const s of this.slashes) {
      if (!s.active) return s;
    }
    let oldest = this.slashes[0];
    for (let i = 1; i < this.slashes.length; i++) {
      if (this.slashes[i].life > oldest.life) oldest = this.slashes[i];
    }
    return oldest;
  }
}
