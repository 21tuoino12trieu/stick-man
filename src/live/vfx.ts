import { FIGURE_SCALE } from '../data/figure-scale';
import data from '../data/poses.json';
import { FIGURE_STYLE, type Palette } from '../platform/theme';
import { applyFacing } from '../render/facing';
import { mixColor } from '../render/figure';
import { segmentWidths } from '../render/figure-geometry';
import { LIVE_ARENA_HEIGHT, LIVE_ARENA_WIDTH } from './camera';

export const MAX_PARTICLES = 180;
export const MAX_AFTERIMAGES = 12; // 6 per fighter
export const MAX_BOLTS = 4;
export const MAX_SHOCKWAVES = 8;

const AFTERIMAGES_PER_FIGHTER = MAX_AFTERIMAGES / 2;
const BOLT_POINTS = 9; // 8 segments
const MAX_HEAL_BEAMS = 4;
const MAX_AVATAR_CACHE = 32;
const TWO_PI = Math.PI * 2;

export interface VfxFighterSnapshot {
  id: 0 | 1;
  worldX: number; // canvas world coords (fighter.x / rules.unit)
  worldY: number; // canvas world coords (STAGE_VIEW.ground + fighter.y / rules.unit)
  facing: -1 | 1;
  color: string;
  superForm: boolean;
  speedBuff: boolean;
  pose?: Record<string, readonly number[]>;
}

export type VfxSpawnEvent =
  | { type: 'hit_spark'; x: number; y: number; color: string; count?: number; heavy?: boolean }
  | { type: 'heal'; x: number; y: number; color: string }
  | { type: 'lightning'; x: number; groundY: number; color: string }
  | { type: 'shockwave'; x: number; y: number; color: string; maxRadius?: number };

export interface VfxCinematicView {
  kind: 'revenge_combo' | 'energy_beam' | 'meteor' | 'beam_clash';
  phase: 'cut_in' | 'impact_frame' | 'active' | 'resolve';
  progress: number; // 0..1
  faction: 'blue' | 'red';
  username: string;
  avatarUrl?: string;
  opposingUsername?: string;
  opposingAvatarUrl?: string;
  skillTitle: string;
  clashBalance: number; // [-1, 1]
}

type ParticleKind = 'spark' | 'aura' | 'heal' | 'ember' | 'beam' | 'clash';

interface ParticleSlot {
  active: boolean;
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
  alpha: number;
  rotation: number;
  gravity: number;
  drag: number;
}

interface AfterimageSlot {
  active: boolean;
  alpha: number;
  color: string;
  x: number;
  y: number;
  facing: -1 | 1;
  pose: Record<string, [number, number]>;
}

interface BoltSlot {
  active: boolean;
  life: number;
  maxLife: number;
  color: string;
  width: number;
  isSky: boolean;
  points: [number, number][];
}

interface ShockwaveSlot {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
  lineWidth: number;
  squashY: number;
}

interface HealBeamSlot {
  active: boolean;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
}

interface AvatarEntry {
  img: HTMLImageElement;
  loaded: boolean;
  failed: boolean;
}

const HEAD_JOINT = data.skeleton.headJoint;
const SKELETON_JOINTS: readonly string[] = [
  data.skeleton.rootJoint,
  ...data.skeleton.bones.map(b => b.joint),
];

const SKELETON_BONES = data.skeleton.bones.map(b => {
  const [w0, w1] = segmentWidths(b.joint);
  return {
    parent: b.parent,
    joint: b.joint,
    lineWidth: (w0 + w1) * 0.5,
  };
});

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function isHex6(color: string): boolean {
  return /^#[\da-fA-F]{6}$/.test(color);
}

function safeHex(color: string, fallback: string): string {
  return isHex6(color) ? color : isHex6(fallback) ? fallback : '#ffffff';
}

function hexWithAlpha(color: string, alphaHex: string, fallback: string): string {
  const hex = safeHex(color, fallback);
  return `${hex}${alphaHex}`;
}

function safeMix(color: string, other: string, amount: number, fallback: string): string {
  const a = safeHex(color, fallback);
  const b = safeHex(other, fallback);
  return mixColor(a, b, clamp01(amount));
}

function createEmptyPose(): Record<string, [number, number]> {
  const pose: Record<string, [number, number]> = {};
  for (let i = 0; i < SKELETON_JOINTS.length; i++) {
    pose[SKELETON_JOINTS[i]] = [0, 0];
  }
  return pose;
}

function hash01(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function truncateText(text: string, maxLen: number): string {
  const trimmed = (text || '').trim();
  if (!trimmed) return 'Khán giả';
  return trimmed.length <= maxLen ? trimmed : `${trimmed.slice(0, maxLen - 1)}…`;
}

function initialsFrom(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return 'K';
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

export class LiveVfxEngine {
  private readonly particles: ParticleSlot[];
  private readonly afterimages: AfterimageSlot[];
  private readonly bolts: BoltSlot[];
  private readonly shockwaves: ShockwaveSlot[];
  private readonly healBeams: HealBeamSlot[];
  private readonly avatarCache = new Map<string, AvatarEntry>();

  private particleCursor = 0;
  private afterimageCursors: [number, number] = [0, 0];
  private boltCursor = 0;
  private shockwaveCursor = 0;
  private healBeamCursor = 0;
  private rngSeed = 1;
  private currentFrame = 0;

  constructor() {
    this.particles = Array.from({ length: MAX_PARTICLES }, () => ({
      active: false,
      kind: 'spark',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 2,
      life: 0,
      maxLife: 1,
      color: '#ffffff',
      alpha: 1,
      rotation: 0,
      gravity: 0,
      drag: 0.96,
    }));

    this.afterimages = Array.from({ length: MAX_AFTERIMAGES }, () => ({
      active: false,
      alpha: 0,
      color: '#ffffff',
      x: 0,
      y: 0,
      facing: 1,
      pose: createEmptyPose(),
    }));

    this.bolts = Array.from({ length: MAX_BOLTS }, () => ({
      active: false,
      life: 0,
      maxLife: 1,
      color: '#ffffff',
      width: 2,
      isSky: false,
      points: Array.from({ length: BOLT_POINTS }, () => [0, 0] as [number, number]),
    }));

    this.shockwaves = Array.from({ length: MAX_SHOCKWAVES }, () => ({
      active: false,
      x: 0,
      y: 0,
      radius: 4,
      maxRadius: 48,
      life: 0,
      maxLife: 1,
      color: '#ffffff',
      lineWidth: 3,
      squashY: 1,
    }));

    this.healBeams = Array.from({ length: MAX_HEAL_BEAMS }, () => ({
      active: false,
      x: 0,
      y: 0,
      life: 0,
      maxLife: 1,
      color: '#ffffff',
    }));
  }

  reset(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles[i].active = false;
      this.particles[i].life = 0;
    }
    for (let i = 0; i < MAX_AFTERIMAGES; i++) {
      this.afterimages[i].active = false;
      this.afterimages[i].alpha = 0;
    }
    for (let i = 0; i < MAX_BOLTS; i++) {
      this.bolts[i].active = false;
      this.bolts[i].life = 0;
    }
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      this.shockwaves[i].active = false;
      this.shockwaves[i].life = 0;
    }
    for (let i = 0; i < MAX_HEAL_BEAMS; i++) {
      this.healBeams[i].active = false;
      this.healBeams[i].life = 0;
    }
    this.particleCursor = 0;
    this.afterimageCursors[0] = 0;
    this.afterimageCursors[1] = 0;
    this.boltCursor = 0;
    this.shockwaveCursor = 0;
    this.healBeamCursor = 0;
    this.rngSeed = 1;
    this.currentFrame = 0;
  }

  getActiveParticleCount(): number {
    let count = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.particles[i].active) count++;
    }
    return count;
  }

  private nextRand(): number {
    this.rngSeed = (this.rngSeed * 1664525 + 1013904223) >>> 0;
    return this.rngSeed / 4294967296;
  }

  private allocParticle(): ParticleSlot {
    for (let offset = 0; offset < MAX_PARTICLES; offset++) {
      const idx = (this.particleCursor + offset) % MAX_PARTICLES;
      if (!this.particles[idx].active) {
        this.particleCursor = (idx + 1) % MAX_PARTICLES;
        return this.particles[idx];
      }
    }
    const slot = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    return slot;
  }

  private spawnParticle(
    kind: ParticleKind,
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    maxLife: number,
    color: string,
    alpha: number,
    rotation: number,
    gravity: number,
    drag: number,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(vx) || !Number.isFinite(vy)) {
      return;
    }
    const p = this.allocParticle();
    p.active = true;
    p.kind = kind;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.size = Math.max(0.5, Number.isFinite(size) ? size : 2);
    p.maxLife = Math.max(1, Number.isFinite(maxLife) ? Math.round(maxLife) : 12);
    p.life = p.maxLife;
    p.color = color || '#ffffff';
    p.alpha = clamp01(alpha);
    p.rotation = Number.isFinite(rotation) ? rotation : 0;
    p.gravity = Number.isFinite(gravity) ? gravity : 0;
    p.drag = clamp(drag, 0.5, 1);
  }

  private spawnShockwave(
    x: number,
    y: number,
    maxRadius: number,
    maxLife: number,
    color: string,
    lineWidth: number,
    squashY = 1,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    let slot: ShockwaveSlot | null = null;
    for (let offset = 0; offset < MAX_SHOCKWAVES; offset++) {
      const idx = (this.shockwaveCursor + offset) % MAX_SHOCKWAVES;
      if (!this.shockwaves[idx].active) {
        slot = this.shockwaves[idx];
        this.shockwaveCursor = (idx + 1) % MAX_SHOCKWAVES;
        break;
      }
    }
    if (!slot) {
      slot = this.shockwaves[this.shockwaveCursor];
      this.shockwaveCursor = (this.shockwaveCursor + 1) % MAX_SHOCKWAVES;
    }
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.radius = 6;
    slot.maxRadius = Math.max(12, Number.isFinite(maxRadius) ? maxRadius : 56);
    slot.maxLife = Math.max(4, Number.isFinite(maxLife) ? Math.round(maxLife) : 16);
    slot.life = slot.maxLife;
    slot.color = color || '#ffffff';
    slot.lineWidth = Math.max(1, Number.isFinite(lineWidth) ? lineWidth : 3);
    slot.squashY = clamp(squashY, 0.2, 1);
  }

  private spawnBolt(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    jitter: number,
    maxLife: number,
    color: string,
    width: number,
    isSky: boolean,
  ): void {
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1)
    ) {
      return;
    }
    let slot: BoltSlot | null = null;
    for (let offset = 0; offset < MAX_BOLTS; offset++) {
      const idx = (this.boltCursor + offset) % MAX_BOLTS;
      if (!this.bolts[idx].active) {
        slot = this.bolts[idx];
        this.boltCursor = (idx + 1) % MAX_BOLTS;
        break;
      }
    }
    if (!slot) {
      slot = this.bolts[this.boltCursor];
      this.boltCursor = (this.boltCursor + 1) % MAX_BOLTS;
    }

    slot.active = true;
    slot.maxLife = Math.max(2, Math.round(maxLife));
    slot.life = slot.maxLife;
    slot.color = color || '#ffffff';
    slot.width = Math.max(1, width);
    slot.isSky = isSky;

    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / len;
    const ny = dx / len;

    for (let i = 0; i < BOLT_POINTS; i++) {
      const t = i / (BOLT_POINTS - 1);
      const envelope = i === 0 || i === BOLT_POINTS - 1 ? 0 : Math.sin(t * Math.PI);
      const offset = (this.nextRand() - 0.5) * 2 * jitter * envelope;
      slot.points[i][0] = x0 + dx * t + nx * offset;
      slot.points[i][1] = y0 + dy * t + ny * offset;
    }
  }

  private spawnHealBeam(x: number, y: number, color: string): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    let slot: HealBeamSlot | null = null;
    for (let offset = 0; offset < MAX_HEAL_BEAMS; offset++) {
      const idx = (this.healBeamCursor + offset) % MAX_HEAL_BEAMS;
      if (!this.healBeams[idx].active) {
        slot = this.healBeams[idx];
        this.healBeamCursor = (idx + 1) % MAX_HEAL_BEAMS;
        break;
      }
    }
    if (!slot) {
      slot = this.healBeams[this.healBeamCursor];
      this.healBeamCursor = (this.healBeamCursor + 1) % MAX_HEAL_BEAMS;
    }
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.maxLife = 28;
    slot.life = 28;
    slot.color = color || '#ffffff';
  }

  emit(event: VfxSpawnEvent): void {
    switch (event.type) {
      case 'hit_spark': {
        if (!Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
        const count = clamp(
          event.count !== undefined ? Math.round(event.count) : event.heavy ? 16 : 9,
          1,
          32,
        );
        const speedBase = event.heavy ? 7.5 : 5.2;
        for (let i = 0; i < count; i++) {
          const angle = this.nextRand() * TWO_PI;
          const speed = speedBase * (0.45 + this.nextRand() * 0.95);
          this.spawnParticle(
            'spark',
            event.x,
            event.y,
            Math.cos(angle) * speed,
            Math.sin(angle) * speed - 0.8,
            event.heavy ? 5 + this.nextRand() * 4 : 3.2 + this.nextRand() * 3,
            event.heavy ? 14 + Math.floor(this.nextRand() * 8) : 10 + Math.floor(this.nextRand() * 6),
            event.color,
            0.95,
            angle,
            0.14,
            0.91,
          );
        }
        if (event.heavy) {
          this.spawnShockwave(event.x, event.y, 68, 14, event.color, 3.5, 1);
        }
        break;
      }
      case 'heal': {
        if (!Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
        this.spawnHealBeam(event.x, event.y, event.color);
        this.spawnShockwave(event.x, event.y, 52, 22, event.color, 2.5, 0.32);
        for (let i = 0; i < 14; i++) {
          const offsetX = (this.nextRand() - 0.5) * 44;
          const offsetY = -this.nextRand() * 65;
          this.spawnParticle(
            'heal',
            event.x + offsetX,
            event.y + offsetY,
            (this.nextRand() - 0.5) * 0.8,
            -(1.4 + this.nextRand() * 2.1),
            3.5 + this.nextRand() * 3.5,
            24 + Math.floor(this.nextRand() * 14),
            event.color,
            0.9,
            this.nextRand() * TWO_PI,
            -0.02,
            0.98,
          );
        }
        break;
      }
      case 'lightning': {
        if (!Number.isFinite(event.x) || !Number.isFinite(event.groundY)) return;
        const skyY = event.groundY - 420;
        const topOffset = (this.nextRand() - 0.5) * 38;
        this.spawnBolt(
          event.x + topOffset,
          skyY,
          event.x,
          event.groundY,
          28,
          16,
          event.color,
          4.2,
          true,
        );
        this.spawnShockwave(event.x, event.groundY, 82, 18, event.color, 4, 0.32);
        for (let i = 0; i < 16; i++) {
          const angle = -Math.PI * this.nextRand();
          const speed = 3 + this.nextRand() * 7;
          this.spawnParticle(
            'spark',
            event.x + (this.nextRand() - 0.5) * 14,
            event.groundY - 4,
            Math.cos(angle) * speed,
            Math.sin(angle) * speed * 0.7 - 1.2,
            3.5 + this.nextRand() * 3,
            12 + Math.floor(this.nextRand() * 8),
            event.color,
            0.95,
            angle,
            0.18,
            0.9,
          );
        }
        break;
      }
      case 'shockwave': {
        if (!Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
        this.spawnShockwave(
          event.x,
          event.y,
          event.maxRadius ?? 110,
          20,
          event.color,
          4,
          1,
        );
        break;
      }
    }
  }

  recordAfterimage(
    id: 0 | 1,
    worldX: number,
    worldY: number,
    facing: -1 | 1,
    color: string,
    pose: Record<string, readonly number[]>,
  ): void {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return;
    const base = id * AFTERIMAGES_PER_FIGHTER;
    const cursor = this.afterimageCursors[id];
    const slot = this.afterimages[base + cursor];
    this.afterimageCursors[id] = (cursor + 1) % AFTERIMAGES_PER_FIGHTER;

    slot.active = true;
    slot.alpha = 0.35;
    slot.color = color || '#ffffff';
    slot.x = worldX;
    slot.y = worldY;
    slot.facing = facing === -1 ? -1 : 1;

    for (let i = 0; i < SKELETON_JOINTS.length; i++) {
      const joint = SKELETON_JOINTS[i];
      const src = pose[joint];
      const dst = slot.pose[joint];
      if (src && src.length >= 2 && Number.isFinite(src[0]) && Number.isFinite(src[1])) {
        dst[0] = src[0];
        dst[1] = src[1];
      } else {
        dst[0] = 0;
        dst[1] = 0;
      }
    }
  }

  step(
    fighters: [VfxFighterSnapshot, VfxFighterSnapshot],
    cinematic: VfxCinematicView | null,
    frame: number,
  ): void {
    this.currentFrame = Number.isFinite(frame) ? frame : this.currentFrame + 1;

    // 1. Advance particles
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= 1;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vx *= p.drag;
      p.vy = p.vy * p.drag + p.gravity;
      p.x += p.vx;
      p.y += p.vy;
      p.rotation += 0.08;
    }

    // 2. Decay afterimages
    for (let i = 0; i < MAX_AFTERIMAGES; i++) {
      const slot = this.afterimages[i];
      if (!slot.active) continue;
      slot.alpha -= 0.055;
      if (slot.alpha <= 0.01) {
        slot.active = false;
        slot.alpha = 0;
      }
    }

    // 3. Advance bolts
    for (let i = 0; i < MAX_BOLTS; i++) {
      const bolt = this.bolts[i];
      if (!bolt.active) continue;
      bolt.life -= 1;
      if (bolt.life <= 0) {
        bolt.active = false;
      }
    }

    // 4. Advance shockwaves
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.life -= 1;
      if (sw.life <= 0) {
        sw.active = false;
        continue;
      }
      const t = 1 - sw.life / sw.maxLife;
      const eased = 1 - (1 - t) * (1 - t);
      sw.radius = 6 + (sw.maxRadius - 6) * eased;
    }

    // 5. Advance heal beams
    for (let i = 0; i < MAX_HEAL_BEAMS; i++) {
      const hb = this.healBeams[i];
      if (!hb.active) continue;
      hb.life -= 1;
      if (hb.life <= 0) {
        hb.active = false;
      }
    }

    // 6. Super Form / Speed Buff continuous emission
    for (let idx = 0; idx < 2; idx++) {
      const f = fighters[idx];
      if (!Number.isFinite(f.worldX) || !Number.isFinite(f.worldY)) continue;
      if (f.superForm) {
        if ((this.currentFrame + idx) % 2 === 0) {
          for (let k = 0; k < 2; k++) {
            const ox = (this.nextRand() - 0.5) * 48;
            this.spawnParticle(
              'aura',
              f.worldX + ox,
              f.worldY - this.nextRand() * 18,
              -ox * 0.025,
              -(1.8 + this.nextRand() * 2.4),
              3 + this.nextRand() * 3.5,
              14 + Math.floor(this.nextRand() * 10),
              f.color,
              0.75,
              0,
              -0.05,
              0.98,
            );
          }
        }
        if ((this.currentFrame + idx * 3) % 7 === 0) {
          const angle0 = this.nextRand() * TWO_PI;
          const angle1 = angle0 + (this.nextRand() - 0.5) * 2.4;
          const r0 = 20 + this.nextRand() * 18;
          const r1 = 28 + this.nextRand() * 22;
          const cy = f.worldY - 58;
          this.spawnBolt(
            f.worldX + Math.cos(angle0) * r0,
            cy + Math.sin(angle0) * r0 * 1.4,
            f.worldX + Math.cos(angle1) * r1,
            cy + Math.sin(angle1) * r1 * 1.4,
            10,
            5,
            f.color,
            2,
            false,
          );
        }
      } else if (f.speedBuff && (this.currentFrame + idx) % 3 === 0) {
        this.spawnParticle(
          'aura',
          f.worldX - f.facing * (10 + this.nextRand() * 14),
          f.worldY - 22 - this.nextRand() * 64,
          -f.facing * (1.8 + this.nextRand() * 1.5),
          -0.4,
          2.2 + this.nextRand() * 1.8,
          10,
          f.color,
          0.55,
          0,
          0,
          0.92,
        );
      }
    }

    // 7. Cinematic active particles (energy_beam, meteor, beam_clash)
    if (cinematic && cinematic.phase === 'active') {
      const p = clamp01(cinematic.progress);
      if (cinematic.kind === 'energy_beam') {
        const casterIdx = cinematic.faction === 'blue' ? 0 : 1;
        const targetIdx = 1 - casterIdx;
        const caster = fighters[casterIdx];
        const target = fighters[targetIdx];
        if (
          Number.isFinite(caster.worldX) &&
          Number.isFinite(caster.worldY) &&
          Number.isFinite(target.worldX)
        ) {
          const dir = target.worldX >= caster.worldX ? 1 : -1;
          const muzzleX = caster.worldX + dir * 28;
          const muzzleY = caster.worldY - 56;
          if (p >= 0.28) {
            const beamSpan = Math.max(220, Math.abs(target.worldX - caster.worldX) + 180);
            for (let k = 0; k < 3; k++) {
              const dist = this.nextRand() * beamSpan;
              this.spawnParticle(
                'beam',
                muzzleX + dir * dist,
                muzzleY + (this.nextRand() - 0.5) * 34,
                dir * (4 + this.nextRand() * 6),
                (this.nextRand() - 0.5) * 2.2,
                3 + this.nextRand() * 3.5,
                10,
                caster.color,
                0.85,
                0,
                0,
                0.96,
              );
            }
          } else {
            const ang = this.nextRand() * TWO_PI;
            const dist = 36 + this.nextRand() * 28;
            this.spawnParticle(
              'beam',
              muzzleX + Math.cos(ang) * dist,
              muzzleY + Math.sin(ang) * dist,
              -Math.cos(ang) * 3.2,
              -Math.sin(ang) * 3.2,
              3,
              10,
              caster.color,
              0.8,
              0,
              0,
              0.96,
            );
          }
        }
      } else if (cinematic.kind === 'meteor') {
        const casterIdx = cinematic.faction === 'blue' ? 0 : 1;
        const target = fighters[1 - casterIdx];
        const caster = fighters[casterIdx];
        if (Number.isFinite(target.worldX) && Number.isFinite(target.worldY)) {
          const dir = target.worldX >= caster.worldX ? 1 : -1;
          if (p < 0.38) {
            const t = p / 0.38;
            const mx = target.worldX - dir * 260 * (1 - t);
            const my = target.worldY - 24 - 430 * (1 - t);
            for (let k = 0; k < 3; k++) {
              this.spawnParticle(
                'ember',
                mx + (this.nextRand() - 0.5) * 26,
                my + (this.nextRand() - 0.5) * 26,
                -dir * (1.2 + this.nextRand() * 2.2),
                -(2 + this.nextRand() * 2.5),
                4 + this.nextRand() * 4,
                14,
                caster.color,
                0.9,
                0,
                -0.02,
                0.95,
              );
            }
          } else if (p < 0.48) {
            for (let k = 0; k < 5; k++) {
              const ang = -Math.PI * this.nextRand();
              const spd = 4 + this.nextRand() * 8;
              this.spawnParticle(
                'ember',
                target.worldX + (this.nextRand() - 0.5) * 20,
                target.worldY - 6,
                Math.cos(ang) * spd,
                Math.sin(ang) * spd - 1,
                4.5 + this.nextRand() * 4,
                18,
                caster.color,
                0.95,
                ang,
                0.18,
                0.92,
              );
            }
          }
        }
      } else if (cinematic.kind === 'beam_clash') {
        const blue = fighters[0];
        const red = fighters[1];
        if (
          Number.isFinite(blue.worldX) &&
          Number.isFinite(red.worldX) &&
          Number.isFinite(blue.worldY) &&
          Number.isFinite(red.worldY)
        ) {
          const leftX = Math.min(blue.worldX, red.worldX) + 26;
          const rightX = Math.max(blue.worldX, red.worldX) - 26;
          const midX = (leftX + rightX) * 0.5;
          const span = Math.max(40, (rightX - leftX) * 0.38);
          const balance = clamp(cinematic.clashBalance, -1, 1);
          const clashX = midX + balance * span;
          const clashY = (blue.worldY + red.worldY) * 0.5 - 56;

          for (let k = 0; k < 3; k++) {
            const ang = this.nextRand() * TWO_PI;
            const spd = 2.5 + this.nextRand() * 6;
            const col = k % 2 === 0 ? blue.color : red.color;
            this.spawnParticle(
              'clash',
              clashX,
              clashY,
              Math.cos(ang) * spd,
              Math.sin(ang) * spd,
              3 + this.nextRand() * 3.5,
              12,
              col,
              0.92,
              ang,
              0,
              0.92,
            );
          }

          if (this.currentFrame % 4 === 0) {
            const ang = this.nextRand() * TWO_PI;
            const r = 34 + this.nextRand() * 24;
            this.spawnBolt(
              clashX,
              clashY,
              clashX + Math.cos(ang) * r,
              clashY + Math.sin(ang) * r,
              9,
              5,
              balance >= 0 ? blue.color : red.color,
              2.4,
              false,
            );
          }
        }
      }
    }
  }

  renderAfterimages(ctx: CanvasRenderingContext2D, _palette: Palette): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < MAX_AFTERIMAGES; i++) {
      const slot = this.afterimages[i];
      if (!slot.active || slot.alpha <= 0.01) continue;
      if (!Number.isFinite(slot.x) || !Number.isFinite(slot.y)) continue;

      ctx.save();
      ctx.globalAlpha = clamp01(slot.alpha);
      ctx.translate(slot.x, slot.y);
      ctx.scale(FIGURE_SCALE, FIGURE_SCALE);
      applyFacing(ctx, slot.facing);
      ctx.strokeStyle = slot.color;
      ctx.fillStyle = slot.color;

      for (let b = 0; b < SKELETON_BONES.length; b++) {
        const bone = SKELETON_BONES[b];
        const p0 = slot.pose[bone.parent];
        const p1 = slot.pose[bone.joint];
        if (!p0 || !p1) continue;
        ctx.lineWidth = bone.lineWidth;
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        ctx.lineTo(p1[0], p1[1]);
        ctx.stroke();
      }

      const head = slot.pose[HEAD_JOINT];
      if (head) {
        ctx.beginPath();
        ctx.arc(head[0], head[1], FIGURE_STYLE.headRadius, 0, TWO_PI);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();
  }

  renderWorld(
    ctx: CanvasRenderingContext2D,
    fighters: [VfxFighterSnapshot, VfxFighterSnapshot],
    cinematic: VfxCinematicView | null,
    palette: Palette,
  ): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Super Form / Speed Buff fighter auras
    for (let idx = 0; idx < 2; idx++) {
      const f = fighters[idx];
      if (!Number.isFinite(f.worldX) || !Number.isFinite(f.worldY)) continue;
      if (f.superForm) {
        this.drawSuperAura(ctx, f, palette);
      } else if (f.speedBuff) {
        this.drawSpeedStreaks(ctx, f, palette);
      }
    }

    // 2. Heal vertical beams
    for (let i = 0; i < MAX_HEAL_BEAMS; i++) {
      const hb = this.healBeams[i];
      if (!hb.active) continue;
      const t = clamp01(hb.life / hb.maxLife);
      const col = safeHex(hb.color, palette.hurt);
      const grad = ctx.createLinearGradient(hb.x, hb.y - 160, hb.x, hb.y);
      grad.addColorStop(0, hexWithAlpha(col, '00', palette.hurt));
      grad.addColorStop(0.5, col);
      grad.addColorStop(1, palette.rigLight);

      ctx.globalAlpha = 0.35 * t;
      ctx.fillStyle = grad;
      ctx.fillRect(hb.x - 24 * t, hb.y - 160, 48 * t, 160);

      ctx.globalAlpha = 0.55 * t;
      ctx.fillStyle = palette.rigLight;
      ctx.fillRect(hb.x - 6 * t, hb.y - 140, 12 * t, 140);
    }

    // 3. Shockwaves
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      const t = clamp01(sw.life / sw.maxLife);
      ctx.save();
      ctx.translate(sw.x, sw.y);
      ctx.scale(1, sw.squashY);

      ctx.globalAlpha = 0.65 * t;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = sw.lineWidth * (0.6 + t);
      ctx.beginPath();
      ctx.arc(0, 0, sw.radius, 0, TWO_PI);
      ctx.stroke();

      ctx.globalAlpha = 0.8 * t * t;
      ctx.strokeStyle = palette.rigLight;
      ctx.lineWidth = Math.max(1, sw.lineWidth * 0.45 * t);
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(2, sw.radius * 0.92), 0, TWO_PI);
      ctx.stroke();
      ctx.restore();
    }

    // 4. Lightning bolts (sky + super aura arcs)
    for (let i = 0; i < MAX_BOLTS; i++) {
      const bolt = this.bolts[i];
      if (!bolt.active) continue;
      const t = clamp01(bolt.life / bolt.maxLife);

      if (bolt.isSky) {
        const top = bolt.points[0];
        const bottom = bolt.points[BOLT_POINTS - 1];
        ctx.globalAlpha = 0.16 * t;
        ctx.fillStyle = safeHex(bolt.color, palette.special);
        ctx.fillRect(bottom[0] - 28, top[1], 56, bottom[1] - top[1]);
      }

      ctx.beginPath();
      ctx.moveTo(bolt.points[0][0], bolt.points[0][1]);
      for (let p = 1; p < BOLT_POINTS; p++) {
        ctx.lineTo(bolt.points[p][0], bolt.points[p][1]);
      }

      ctx.globalAlpha = 0.45 * t;
      ctx.strokeStyle = bolt.color;
      ctx.lineWidth = bolt.width * 2.4;
      ctx.stroke();

      ctx.globalAlpha = 0.95 * t;
      ctx.strokeStyle = palette.rigLight;
      ctx.lineWidth = Math.max(1.2, bolt.width * 0.55);
      ctx.stroke();
    }

    // 5. Cinematic world effects (Energy Beam, Meteor, Beam Clash)
    if (cinematic && (cinematic.phase === 'active' || cinematic.phase === 'resolve')) {
      if (cinematic.kind === 'energy_beam') {
        this.drawEnergyBeam(ctx, fighters, cinematic, palette);
      } else if (cinematic.kind === 'meteor') {
        this.drawMeteor(ctx, fighters, cinematic, palette);
      } else if (cinematic.kind === 'beam_clash') {
        this.drawBeamClash(ctx, fighters, cinematic, palette);
      }
    }

    // 6. Active pooled particles
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      const t = clamp01(p.life / p.maxLife);
      const alpha = p.alpha * t;
      if (alpha <= 0.01) continue;

      if (p.kind === 'spark' || p.kind === 'clash') {
        // Directional diamond hit spark
        const speed = Math.hypot(p.vx, p.vy);
        const len = p.size * (1.8 + Math.min(2.2, speed * 0.25));
        const wid = p.size * 0.48 * t;
        const angle = speed > 0.2 ? Math.atan2(p.vy, p.vx) : p.rotation;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);

        ctx.globalAlpha = alpha * 0.75;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(p.x + cos * len, p.y + sin * len);
        ctx.lineTo(p.x - sin * wid, p.y + cos * wid);
        ctx.lineTo(p.x - cos * len * 0.55, p.y - sin * len * 0.55);
        ctx.lineTo(p.x + sin * wid, p.y - cos * wid);
        ctx.closePath();
        ctx.fill();

        ctx.globalAlpha = alpha * 0.9;
        ctx.fillStyle = palette.rigLight;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.8, p.size * 0.32 * t), 0, TWO_PI);
        ctx.fill();
      } else if (p.kind === 'heal') {
        // 4-point star sparkle
        const r = p.size * (0.6 + 0.5 * Math.sin(t * Math.PI));
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - r * 1.4);
        ctx.lineTo(p.x + r * 0.35, p.y - r * 0.35);
        ctx.lineTo(p.x + r * 1.4, p.y);
        ctx.lineTo(p.x + r * 0.35, p.y + r * 0.35);
        ctx.lineTo(p.x, p.y + r * 1.4);
        ctx.lineTo(p.x - r * 0.35, p.y + r * 0.35);
        ctx.lineTo(p.x - r * 1.4, p.y);
        ctx.lineTo(p.x - r * 0.35, p.y - r * 0.35);
        ctx.closePath();
        ctx.fill();

        ctx.globalAlpha = alpha * 0.85;
        ctx.fillStyle = palette.rigLight;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.8, r * 0.3), 0, TWO_PI);
        ctx.fill();
      } else {
        // Concentric soft orb (aura / ember / beam)
        const r = p.size * (0.4 + 0.6 * t);
        ctx.globalAlpha = alpha * 0.55;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 1.6, 0, TWO_PI);
        ctx.fill();

        ctx.globalAlpha = alpha * 0.85;
        ctx.fillStyle = palette.rigLight;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.65, 0, TWO_PI);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawSuperAura(
    ctx: CanvasRenderingContext2D,
    f: VfxFighterSnapshot,
    palette: Palette,
  ): void {
    const pulse = 0.88 + 0.12 * Math.sin(this.currentFrame * 0.24 + f.id * 2.1);
    const outerCol = safeMix(f.color, palette.revenge, 0.45, palette.revenge);
    const innerCol = safeMix(f.color, palette.special, 0.55, palette.special);
    const cx = f.worldX;
    const cy = f.worldY - 56;

    // Ground aura ring
    ctx.save();
    ctx.translate(cx, f.worldY + 1);
    ctx.scale(1, 0.28);
    const groundGrad = ctx.createRadialGradient(0, 0, 6, 0, 0, 62 * pulse);
    groundGrad.addColorStop(0, palette.rigLight);
    groundGrad.addColorStop(0.4, innerCol);
    groundGrad.addColorStop(1, hexWithAlpha(outerCol, '00', palette.revenge));
    ctx.globalAlpha = 0.65;
    ctx.fillStyle = groundGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 62 * pulse, 0, TWO_PI);
    ctx.fill();
    ctx.restore();

    // Flame-shaped layered aura envelope
    const w = 40 * pulse;
    const h = 76 * pulse;
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = outerCol;
    ctx.beginPath();
    ctx.moveTo(cx, cy - h);
    ctx.quadraticCurveTo(cx + w * 1.15, cy - h * 0.15, cx + w * 0.72, f.worldY);
    ctx.lineTo(cx - w * 0.72, f.worldY);
    ctx.quadraticCurveTo(cx - w * 1.15, cy - h * 0.15, cx, cy - h);
    ctx.closePath();
    ctx.fill();

    ctx.globalAlpha = 0.26;
    ctx.fillStyle = innerCol;
    ctx.beginPath();
    ctx.moveTo(cx, cy - h * 0.78);
    ctx.quadraticCurveTo(cx + w * 0.7, cy - h * 0.1, cx + w * 0.42, f.worldY);
    ctx.lineTo(cx - w * 0.42, f.worldY);
    ctx.quadraticCurveTo(cx - w * 0.7, cy - h * 0.1, cx, cy - h * 0.78);
    ctx.closePath();
    ctx.fill();
  }

  private drawSpeedStreaks(
    ctx: CanvasRenderingContext2D,
    f: VfxFighterSnapshot,
    palette: Palette,
  ): void {
    const col = safeMix(f.color, palette.special, 0.6, palette.special);
    ctx.globalAlpha = 0.42;
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 3; i++) {
      const y = f.worldY - 26 - i * 24;
      const offset = ((this.currentFrame * 6 + i * 19) % 36);
      const x0 = f.worldX - f.facing * (12 + offset * 0.35);
      const x1 = x0 - f.facing * (24 + (i % 2) * 14);
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
    }
  }

  private drawEnergyBeam(
    ctx: CanvasRenderingContext2D,
    fighters: [VfxFighterSnapshot, VfxFighterSnapshot],
    cinematic: VfxCinematicView,
    palette: Palette,
  ): void {
    const casterIdx = cinematic.faction === 'blue' ? 0 : 1;
    const targetIdx = 1 - casterIdx;
    const caster = fighters[casterIdx];
    const target = fighters[targetIdx];
    if (
      !Number.isFinite(caster.worldX) ||
      !Number.isFinite(caster.worldY) ||
      !Number.isFinite(target.worldX) ||
      !Number.isFinite(target.worldY)
    ) {
      return;
    }

    const dir = target.worldX >= caster.worldX ? 1 : -1;
    const startX = caster.worldX + dir * 28;
    const startY = caster.worldY - 56;
    const p = clamp01(cinematic.progress);
    const beamColor = safeMix(
      caster.color,
      casterIdx === 0 ? palette.special : palette.hit,
      0.35,
      palette.special,
    );

    if (p < 0.28) {
      // Charge sphere
      const chargeT = p / 0.28;
      const r = 12 + chargeT * 26;
      const grad = ctx.createRadialGradient(startX, startY, 2, startX, startY, r * 1.8);
      grad.addColorStop(0, palette.rigLight);
      grad.addColorStop(0.45, beamColor);
      grad.addColorStop(1, hexWithAlpha(beamColor, '00', palette.special));
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(startX, startY, r * 1.8, 0, TWO_PI);
      ctx.fill();

      ctx.globalAlpha = 0.95;
      ctx.fillStyle = palette.rigLight;
      ctx.beginPath();
      ctx.arc(startX, startY, r * 0.55, 0, TWO_PI);
      ctx.fill();
      return;
    }

    const fireT = (p - 0.28) / 0.72;
    const env = fireT < 0.15 ? fireT / 0.15 : fireT > 0.78 ? (1 - fireT) / 0.22 : 1;
    const fullReach = Math.max(300, Math.abs(target.worldX - caster.worldX) + 260);
    const reach = fullReach * Math.min(1, fireT * 4.5);
    const endX = startX + dir * reach;

    // 3 concentric beam layers (outer sheath, mid plasma, white core)
    ctx.globalAlpha = 0.42 * env;
    ctx.strokeStyle = beamColor;
    ctx.lineWidth = 54 * env;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, startY);
    ctx.stroke();

    ctx.globalAlpha = 0.72 * env;
    ctx.strokeStyle = safeMix(beamColor, palette.special, 0.5, palette.special);
    ctx.lineWidth = 28 * env;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, startY);
    ctx.stroke();

    ctx.globalAlpha = 0.96 * env;
    ctx.strokeStyle = palette.rigLight;
    ctx.lineWidth = 11 * env;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, startY);
    ctx.stroke();

    // Travelling energy rings along beam
    for (let i = 0; i < 3; i++) {
      const ringT = (fireT * 2.4 + i / 3) % 1;
      const rx = startX + dir * reach * ringT;
      ctx.save();
      ctx.translate(rx, startY);
      ctx.scale(0.32, 1);
      ctx.globalAlpha = 0.75 * env * (1 - ringT * 0.4);
      ctx.strokeStyle = palette.rigLight;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, 34 * env, 0, TWO_PI);
      ctx.stroke();
      ctx.restore();
    }

    // Muzzle flare & target impact burst
    ctx.globalAlpha = 0.85 * env;
    ctx.fillStyle = palette.rigLight;
    ctx.beginPath();
    ctx.arc(startX, startY, 22 * env, 0, TWO_PI);
    ctx.fill();

    if (reach >= Math.abs(target.worldX - startX)) {
      const impactX = target.worldX;
      const impactY = target.worldY - 54;
      const blastGrad = ctx.createRadialGradient(impactX, impactY, 4, impactX, impactY, 72 * env);
      blastGrad.addColorStop(0, palette.rigLight);
      blastGrad.addColorStop(0.45, beamColor);
      blastGrad.addColorStop(1, hexWithAlpha(beamColor, '00', palette.special));
      ctx.globalAlpha = 0.85 * env;
      ctx.fillStyle = blastGrad;
      ctx.beginPath();
      ctx.arc(impactX, impactY, 72 * env, 0, TWO_PI);
      ctx.fill();
    }
  }

  private drawMeteor(
    ctx: CanvasRenderingContext2D,
    fighters: [VfxFighterSnapshot, VfxFighterSnapshot],
    cinematic: VfxCinematicView,
    palette: Palette,
  ): void {
    const casterIdx = cinematic.faction === 'blue' ? 0 : 1;
    const caster = fighters[casterIdx];
    const target = fighters[1 - casterIdx];
    if (
      !Number.isFinite(target.worldX) ||
      !Number.isFinite(target.worldY) ||
      !Number.isFinite(caster.worldX)
    ) {
      return;
    }

    const dir = target.worldX >= caster.worldX ? 1 : -1;
    const p = clamp01(cinematic.progress);
    const fireColor = safeMix(caster.color, palette.hit, 0.5, palette.hit);
    const coreColor = safeMix(palette.revenge, palette.rigLight, 0.45, palette.rigLight);

    if (p < 0.38) {
      const t = p / 0.38;
      const mx = target.worldX - dir * 260 * (1 - t);
      const my = target.worldY - 24 - 430 * (1 - t);

      // Ground warning reticle
      ctx.save();
      ctx.translate(target.worldX, target.worldY + 1);
      ctx.scale(1, 0.28);
      ctx.globalAlpha = 0.35 + 0.45 * t;
      ctx.strokeStyle = fireColor;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, 74 * (1.2 - 0.55 * t), 0, TWO_PI);
      ctx.stroke();
      ctx.restore();

      // Fiery meteor tail
      const tailX = mx - dir * 130;
      const tailY = my - 210;
      const tailGrad = ctx.createLinearGradient(mx, my, tailX, tailY);
      tailGrad.addColorStop(0, palette.rigLight);
      tailGrad.addColorStop(0.35, fireColor);
      tailGrad.addColorStop(1, hexWithAlpha(fireColor, '00', palette.hit));
      ctx.globalAlpha = 0.78;
      ctx.strokeStyle = tailGrad;
      ctx.lineWidth = 56;
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();

      // Meteor core
      const glow = ctx.createRadialGradient(mx, my, 6, mx, my, 64);
      glow.addColorStop(0, palette.rigLight);
      glow.addColorStop(0.45, coreColor);
      glow.addColorStop(0.75, fireColor);
      glow.addColorStop(1, hexWithAlpha(fireColor, '00', palette.hit));
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(mx, my, 64, 0, TWO_PI);
      ctx.fill();
      return;
    }

    // Crater explosion
    const impactT = (p - 0.38) / 0.62;
    const env = Math.max(0, 1 - impactT);
    const radius = 32 + impactT * 155;

    const domeGrad = ctx.createRadialGradient(
      target.worldX,
      target.worldY - 12,
      8,
      target.worldX,
      target.worldY - 12,
      radius,
    );
    domeGrad.addColorStop(0, palette.rigLight);
    domeGrad.addColorStop(0.4, coreColor);
    domeGrad.addColorStop(0.75, fireColor);
    domeGrad.addColorStop(1, hexWithAlpha(fireColor, '00', palette.hit));

    ctx.globalAlpha = 0.88 * env;
    ctx.fillStyle = domeGrad;
    ctx.beginPath();
    ctx.arc(target.worldX, target.worldY - 12, radius, 0, TWO_PI);
    ctx.fill();

    // Rising impact pillar
    ctx.globalAlpha = 0.5 * env;
    ctx.fillStyle = fireColor;
    ctx.fillRect(
      target.worldX - 38 * env,
      target.worldY - 360 * (0.4 + impactT * 0.6),
      76 * env,
      360 * (0.4 + impactT * 0.6),
    );

    // Ground crater shockwave ring
    ctx.save();
    ctx.translate(target.worldX, target.worldY + 1);
    ctx.scale(1, 0.3);
    ctx.globalAlpha = 0.85 * env;
    ctx.strokeStyle = palette.rigLight;
    ctx.lineWidth = 6 * env + 1;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.1, 0, TWO_PI);
    ctx.stroke();
    ctx.restore();
  }

  private drawBeamClash(
    ctx: CanvasRenderingContext2D,
    fighters: [VfxFighterSnapshot, VfxFighterSnapshot],
    cinematic: VfxCinematicView,
    palette: Palette,
  ): void {
    const blue = fighters[0];
    const red = fighters[1];
    if (
      !Number.isFinite(blue.worldX) ||
      !Number.isFinite(blue.worldY) ||
      !Number.isFinite(red.worldX) ||
      !Number.isFinite(red.worldY)
    ) {
      return;
    }

    const leftX = Math.min(blue.worldX, red.worldX) + 26;
    const rightX = Math.max(blue.worldX, red.worldX) - 26;
    const midX = (leftX + rightX) * 0.5;
    const span = Math.max(40, (rightX - leftX) * 0.38);
    const balance = clamp(cinematic.clashBalance, -1, 1);
    const clashX = midX + balance * span;
    const clashY = (blue.worldY + red.worldY) * 0.5 - 56;
    const blueY = blue.worldY - 56;
    const redY = red.worldY - 56;

    const blueCol = safeMix(blue.color, palette.special, 0.3, palette.p1);
    const redCol = safeMix(red.color, palette.hit, 0.3, palette.p2);
    const pulse = 0.88 + 0.14 * Math.sin(this.currentFrame * 0.45);
    const isResolve = cinematic.phase === 'resolve';
    const env = isResolve ? Math.max(0.15, 1 - clamp01(cinematic.progress)) : 1;

    // Blue left beam
    ctx.globalAlpha = 0.44 * env;
    ctx.strokeStyle = blueCol;
    ctx.lineWidth = 42 * env;
    ctx.beginPath();
    ctx.moveTo(leftX, blueY);
    ctx.lineTo(clashX, clashY);
    ctx.stroke();

    ctx.globalAlpha = 0.92 * env;
    ctx.strokeStyle = palette.rigLight;
    ctx.lineWidth = 10 * env;
    ctx.beginPath();
    ctx.moveTo(leftX, blueY);
    ctx.lineTo(clashX, clashY);
    ctx.stroke();

    // Red right beam
    ctx.globalAlpha = 0.44 * env;
    ctx.strokeStyle = redCol;
    ctx.lineWidth = 42 * env;
    ctx.beginPath();
    ctx.moveTo(rightX, redY);
    ctx.lineTo(clashX, clashY);
    ctx.stroke();

    ctx.globalAlpha = 0.92 * env;
    ctx.strokeStyle = palette.rigLight;
    ctx.lineWidth = 10 * env;
    ctx.beginPath();
    ctx.moveTo(rightX, redY);
    ctx.lineTo(clashX, clashY);
    ctx.stroke();

    // Central pulsing clash orb
    const orbR = (isResolve ? 74 * (1 + clamp01(cinematic.progress)) : 54 * pulse);
    const orbGrad = ctx.createRadialGradient(clashX, clashY, 4, clashX, clashY, orbR);
    orbGrad.addColorStop(0, palette.rigLight);
    orbGrad.addColorStop(0.45, palette.revenge);
    orbGrad.addColorStop(0.75, balance >= 0 ? blueCol : redCol);
    orbGrad.addColorStop(1, hexWithAlpha(palette.revenge, '00', palette.special));

    ctx.globalAlpha = 0.95 * env;
    ctx.fillStyle = orbGrad;
    ctx.beginPath();
    ctx.arc(clashX, clashY, orbR, 0, TWO_PI);
    ctx.fill();

    // Rotating interference spikes
    ctx.globalAlpha = 0.85 * env;
    ctx.strokeStyle = palette.rigLight;
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 6; i++) {
      const ang = this.currentFrame * 0.14 + (i * Math.PI) / 3;
      const rIn = orbR * 0.25;
      const rOut = orbR * (0.85 + 0.2 * (i % 2));
      ctx.beginPath();
      ctx.moveTo(clashX + Math.cos(ang) * rIn, clashY + Math.sin(ang) * rIn);
      ctx.lineTo(clashX + Math.cos(ang) * rOut, clashY + Math.sin(ang) * rOut);
      ctx.stroke();
    }
  }

  renderScreen(
    ctx: CanvasRenderingContext2D,
    cinematic: VfxCinematicView | null,
    palette: Palette,
  ): void {
    if (!cinematic) return;
    const isUltimateOrClash =
      cinematic.kind === 'energy_beam' ||
      cinematic.kind === 'meteor' ||
      cinematic.kind === 'beam_clash';
    if (!isUltimateOrClash) return;

    const p = clamp01(cinematic.progress);

    if (cinematic.phase === 'impact_frame') {
      this.drawImpactFrame(ctx, p, palette);
      return;
    }

    if (cinematic.phase === 'cut_in') {
      if (cinematic.kind === 'beam_clash') {
        this.drawClashCutIn(ctx, cinematic, p, palette);
      } else {
        this.drawUltimateCutIn(ctx, cinematic, p, palette);
      }
      return;
    }

    if (cinematic.kind === 'beam_clash' && cinematic.phase === 'active') {
      this.drawBeamClashHudBar(ctx, cinematic, palette);
    }
  }

  private drawImpactFrame(
    ctx: CanvasRenderingContext2D,
    progress: number,
    palette: Palette,
  ): void {
    ctx.save();
    const invert = Math.floor(progress * 4) % 2 === 0;
    const bg = invert ? palette.stageShadow : palette.rigLight;
    const fg = invert ? palette.rigLight : palette.stageShadow;

    ctx.globalAlpha = 0.92;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, LIVE_ARENA_WIDTH, LIVE_ARENA_HEIGHT);

    // Stark radial manga impact spikes from arena center
    const cx = LIVE_ARENA_WIDTH * 0.5;
    const cy = LIVE_ARENA_HEIGHT * 0.5;
    ctx.globalAlpha = 1;
    ctx.fillStyle = fg;
    const spikeCount = 24;
    for (let i = 0; i < spikeCount; i++) {
      const a0 = (i / spikeCount) * TWO_PI + progress * 0.3;
      const spread = 0.045 + (i % 3) * 0.015;
      const innerR = 90 + hash01(i + 1) * 140;
      const outerR = 820;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a0) * innerR, cy + Math.sin(a0) * innerR);
      ctx.lineTo(cx + Math.cos(a0 - spread) * outerR, cy + Math.sin(a0 - spread) * outerR);
      ctx.lineTo(cx + Math.cos(a0 + spread) * outerR, cy + Math.sin(a0 + spread) * outerR);
      ctx.closePath();
      ctx.fill();
    }

    // Sharp diagonal impact slash
    ctx.strokeStyle = fg;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(40, LIVE_ARENA_HEIGHT - 120);
    ctx.lineTo(LIVE_ARENA_WIDTH - 40, 120);
    ctx.stroke();

    ctx.restore();
  }

  private drawUltimateCutIn(
    ctx: CanvasRenderingContext2D,
    cinematic: VfxCinematicView,
    progress: number,
    palette: Palette,
  ): void {
    ctx.save();
    const isBlue = cinematic.faction === 'blue';
    const factionCol = isBlue ? palette.p1 : palette.p2;
    const accentCol = isBlue ? palette.special : palette.hit;
    const slideIn = Math.min(1, progress / 0.18);
    const easedSlide = 1 - (1 - slideIn) * (1 - slideIn) * (1 - slideIn);
    const fadeOut = progress > 0.88 ? (1 - progress) / 0.12 : 1;
    const dir = isBlue ? 1 : -1;
    const slideOffset = (1 - easedSlide) * -dir * 420;

    // Dim arena backdrop for dramatic contrast
    ctx.globalAlpha = 0.54 * fadeOut;
    ctx.fillStyle = palette.stageShadow;
    ctx.fillRect(0, 0, LIVE_ARENA_WIDTH, LIVE_ARENA_HEIGHT);

    // Angled parallelogram slash strip across upper-middle arena
    const topY = 230;
    const botY = 400;
    const slant = isBlue ? 56 : -56;

    ctx.save();
    ctx.translate(slideOffset, 0);
    ctx.globalAlpha = 0.96 * fadeOut;

    const stripGrad = ctx.createLinearGradient(0, topY, LIVE_ARENA_WIDTH, botY);
    if (isBlue) {
      stripGrad.addColorStop(0, palette.stageShadow);
      stripGrad.addColorStop(0.45, safeMix(factionCol, palette.stageShadow, 0.35, factionCol));
      stripGrad.addColorStop(1, accentCol);
    } else {
      stripGrad.addColorStop(0, accentCol);
      stripGrad.addColorStop(0.55, safeMix(factionCol, palette.stageShadow, 0.35, factionCol));
      stripGrad.addColorStop(1, palette.stageShadow);
    }

    ctx.fillStyle = stripGrad;
    ctx.beginPath();
    ctx.moveTo(-40, topY);
    ctx.lineTo(LIVE_ARENA_WIDTH + 40, topY + slant * 0.4);
    ctx.lineTo(LIVE_ARENA_WIDTH + 40, botY + slant * 0.4);
    ctx.lineTo(-40, botY);
    ctx.closePath();
    ctx.fill();

    // Crisp top & bottom slash borders
    ctx.strokeStyle = palette.rigLight;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-40, topY);
    ctx.lineTo(LIVE_ARENA_WIDTH + 40, topY + slant * 0.4);
    ctx.moveTo(-40, botY);
    ctx.lineTo(LIVE_ARENA_WIDTH + 40, botY + slant * 0.4);
    ctx.stroke();

    // Radiating horizontal speed lines inside banner
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-40, topY);
    ctx.lineTo(LIVE_ARENA_WIDTH + 40, topY + slant * 0.4);
    ctx.lineTo(LIVE_ARENA_WIDTH + 40, botY + slant * 0.4);
    ctx.lineTo(-40, botY);
    ctx.closePath();
    ctx.clip();

    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = palette.rigLight;
    for (let i = 0; i < 12; i++) {
      const ly = topY + 12 + i * 14;
      const lineLen = 140 + hash01(i * 13 + 7) * 260;
      const travel = ((progress * 1100 + i * 137) % (LIVE_ARENA_WIDTH + lineLen)) - lineLen;
      const lx = isBlue ? travel : LIVE_ARENA_WIDTH - travel - lineLen;
      ctx.globalAlpha = (0.14 + (i % 3) * 0.08) * fadeOut;
      ctx.lineWidth = 1.5 + (i % 2) * 1.5;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + lineLen, ly);
      ctx.stroke();
    }
    ctx.restore();

    // Avatar emblem + gifter + ultimate skill title
    const avatarX = isBlue ? 148 : LIVE_ARENA_WIDTH - 148;
    const avatarY = (topY + botY) * 0.5 + (isBlue ? 4 : 12);
    this.drawAvatarBadge(
      ctx,
      avatarX,
      avatarY,
      44,
      cinematic.avatarUrl,
      cinematic.username,
      factionCol,
      accentCol,
      palette,
      fadeOut,
    );

    const textX = isBlue ? 220 : LIVE_ARENA_WIDTH - 220;
    ctx.textAlign = isBlue ? 'left' : 'right';
    ctx.textBaseline = 'middle';

    ctx.globalAlpha = 0.92 * fadeOut;
    ctx.fillStyle = palette.rigLight;
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    const userLabel = `${truncateText(cinematic.username, 20)} · ${isBlue ? 'PHE XANH' : 'PHE ĐỎ'}`;
    ctx.fillText(userLabel, textX, avatarY - 28);

    ctx.globalAlpha = fadeOut;
    ctx.font = 'italic 900 44px system-ui, -apple-system, sans-serif';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = palette.stageShadow;
    ctx.lineWidth = 7;
    const title = truncateText(cinematic.skillTitle || 'TUYỆT KỸ', 24);
    ctx.strokeText(title, textX, avatarY + 18);
    ctx.fillStyle = palette.rigLight;
    ctx.fillText(title, textX, avatarY + 18);

    ctx.restore();
    ctx.restore();
  }

  private drawClashCutIn(
    ctx: CanvasRenderingContext2D,
    cinematic: VfxCinematicView,
    progress: number,
    palette: Palette,
  ): void {
    ctx.save();
    const slideIn = Math.min(1, progress / 0.18);
    const eased = 1 - (1 - slideIn) * (1 - slideIn) * (1 - slideIn);
    const fadeOut = progress > 0.88 ? (1 - progress) / 0.12 : 1;

    ctx.globalAlpha = 0.6 * fadeOut;
    ctx.fillStyle = palette.stageShadow;
    ctx.fillRect(0, 0, LIVE_ARENA_WIDTH, LIVE_ARENA_HEIGHT);

    // Top Blue slash strip
    ctx.save();
    ctx.translate((1 - eased) * -420, 0);
    ctx.globalAlpha = 0.95 * fadeOut;
    ctx.fillStyle = safeMix(palette.p1, palette.stageShadow, 0.25, palette.p1);
    ctx.beginPath();
    ctx.moveTo(-20, 175);
    ctx.lineTo(LIVE_ARENA_WIDTH + 20, 145);
    ctx.lineTo(LIVE_ARENA_WIDTH + 20, 275);
    ctx.lineTo(-20, 305);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = palette.special;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    this.drawAvatarBadge(
      ctx,
      128,
      240,
      36,
      cinematic.avatarUrl,
      cinematic.username,
      palette.p1,
      palette.special,
      palette,
      fadeOut,
    );

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.rigLight;
    ctx.font = '800 26px system-ui, -apple-system, sans-serif';
    ctx.fillText(truncateText(cinematic.username, 18), 184, 236);
    ctx.restore();

    // Bottom Red slash strip
    ctx.save();
    ctx.translate((1 - eased) * 420, 0);
    ctx.globalAlpha = 0.95 * fadeOut;
    ctx.fillStyle = safeMix(palette.p2, palette.stageShadow, 0.25, palette.p2);
    ctx.beginPath();
    ctx.moveTo(-20, 355);
    ctx.lineTo(LIVE_ARENA_WIDTH + 20, 325);
    ctx.lineTo(LIVE_ARENA_WIDTH + 20, 455);
    ctx.lineTo(-20, 485);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = palette.hit;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    this.drawAvatarBadge(
      ctx,
      LIVE_ARENA_WIDTH - 128,
      392,
      36,
      cinematic.opposingAvatarUrl,
      cinematic.opposingUsername ?? 'PHE ĐỎ',
      palette.p2,
      palette.hit,
      palette,
      fadeOut,
    );

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.rigLight;
    ctx.font = '800 26px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      truncateText(cinematic.opposingUsername ?? 'PHE ĐỎ', 18),
      LIVE_ARENA_WIDTH - 184,
      396,
    );
    ctx.restore();

    // Center clash title badge
    ctx.globalAlpha = fadeOut;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 900 50px system-ui, -apple-system, sans-serif';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = palette.stageShadow;
    ctx.lineWidth = 9;
    const title = truncateText(cinematic.skillTitle || 'ĐỌ CHƯỞNG!', 20);
    ctx.strokeText(title, LIVE_ARENA_WIDTH * 0.5, 315);
    ctx.fillStyle = palette.rigLight;
    ctx.fillText(title, LIVE_ARENA_WIDTH * 0.5, 315);

    ctx.restore();
  }

  private drawBeamClashHudBar(
    ctx: CanvasRenderingContext2D,
    cinematic: VfxCinematicView,
    palette: Palette,
  ): void {
    ctx.save();
    const balance = clamp(cinematic.clashBalance, -1, 1);
    const blueFraction = clamp(0.5 + balance * 0.5, 0.06, 0.94);

    const barW = 460;
    const barH = 22;
    const barX = (LIVE_ARENA_WIDTH - barW) * 0.5;
    const barY = 128;

    // Label header
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.font = 'italic 900 22px system-ui, -apple-system, sans-serif';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = palette.stageShadow;
    ctx.lineWidth = 5;
    ctx.strokeText('ĐỌ CHƯỞNG!', LIVE_ARENA_WIDTH * 0.5, barY - 6);
    ctx.fillStyle = palette.rigLight;
    ctx.fillText('ĐỌ CHƯỞNG!', LIVE_ARENA_WIDTH * 0.5, barY - 6);

    // Skewed container
    ctx.save();
    ctx.translate(LIVE_ARENA_WIDTH * 0.5, barY + barH * 0.5);
    ctx.transform(1, 0, -0.22, 1, 0, 0);

    const halfW = barW * 0.5;
    const halfH = barH * 0.5;
    const splitX = -halfW + barW * blueFraction;

    ctx.fillStyle = palette.stageShadow;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(-halfW - 3, -halfH - 3, barW + 6, barH + 6);

    ctx.globalAlpha = 0.96;
    ctx.fillStyle = palette.p1;
    ctx.fillRect(-halfW, -halfH, splitX + halfW, barH);

    ctx.fillStyle = palette.p2;
    ctx.fillRect(splitX, -halfH, halfW - splitX, barH);

    // Center clash spark notch
    ctx.fillStyle = palette.rigLight;
    ctx.fillRect(splitX - 3, -halfH - 4, 6, barH + 8);

    ctx.strokeStyle = palette.rigLight;
    ctx.lineWidth = 2;
    ctx.strokeRect(-halfW, -halfH, barW, barH);
    ctx.restore();

    // Percentage readouts flanking bar
    const bluePct = Math.round(blueFraction * 100);
    const redPct = 100 - bluePct;
    ctx.textBaseline = 'middle';
    ctx.font = '800 18px system-ui, -apple-system, sans-serif';
    ctx.strokeStyle = palette.stageShadow;
    ctx.lineWidth = 4;

    ctx.textAlign = 'right';
    ctx.strokeText(`${bluePct}%`, barX - 14, barY + barH * 0.5);
    ctx.fillStyle = palette.rigLight;
    ctx.fillText(`${bluePct}%`, barX - 14, barY + barH * 0.5);

    ctx.textAlign = 'left';
    ctx.strokeText(`${redPct}%`, barX + barW + 14, barY + barH * 0.5);
    ctx.fillStyle = palette.rigLight;
    ctx.fillText(`${redPct}%`, barX + barW + 14, barY + barH * 0.5);

    ctx.restore();
  }

  private getAvatar(url?: string): AvatarEntry | null {
    if (!url || typeof Image === 'undefined') return null;
    const cached = this.avatarCache.get(url);
    if (cached) return cached;

    if (this.avatarCache.size >= MAX_AVATAR_CACHE) {
      const oldest = this.avatarCache.keys().next().value;
      if (oldest !== undefined) {
        this.avatarCache.delete(oldest);
      }
    }

    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const entry: AvatarEntry = { img, loaded: false, failed: false };
      img.onload = () => {
        entry.loaded = true;
      };
      img.onerror = () => {
        entry.failed = true;
      };
      img.src = url;
      this.avatarCache.set(url, entry);
      return entry;
    } catch {
      return null;
    }
  }

  private drawAvatarBadge(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    avatarUrl: string | undefined,
    username: string,
    factionColor: string,
    accentColor: string,
    palette: Palette,
    alpha: number,
  ): void {
    ctx.save();
    ctx.globalAlpha = alpha;

    // Outer hexagonal/circular energy ring
    ctx.fillStyle = palette.stageShadow;
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 4, 0, TWO_PI);
    ctx.fill();

    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 2, 0, TWO_PI);
    ctx.stroke();

    const entry = this.getAvatar(avatarUrl);
    const canDrawImg =
      entry !== null &&
      entry.loaded &&
      !entry.failed &&
      (entry.img.complete === undefined || entry.img.complete) &&
      (entry.img.naturalWidth === undefined || entry.img.naturalWidth > 0);

    let drewImage = false;
    if (canDrawImg && entry) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, TWO_PI);
      ctx.clip();
      try {
        ctx.drawImage(entry.img, cx - radius, cy - radius, radius * 2, radius * 2);
        drewImage = true;
      } catch {
        drewImage = false;
      }
      ctx.restore();
    }

    if (!drewImage) {
      // Stylized anime monogram crest fallback
      const crestGrad = ctx.createRadialGradient(
        cx - radius * 0.25,
        cy - radius * 0.25,
        4,
        cx,
        cy,
        radius,
      );
      crestGrad.addColorStop(0, accentColor);
      crestGrad.addColorStop(0.6, factionColor);
      crestGrad.addColorStop(1, palette.stageShadow);

      ctx.fillStyle = crestGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, TWO_PI);
      ctx.fill();

      // Inner geometric crest diamond
      ctx.strokeStyle = palette.rigLight;
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = 0.5 * alpha;
      ctx.beginPath();
      ctx.moveTo(cx, cy - radius * 0.72);
      ctx.lineTo(cx + radius * 0.72, cy);
      ctx.lineTo(cx, cy + radius * 0.72);
      ctx.lineTo(cx - radius * 0.72, cy);
      ctx.closePath();
      ctx.stroke();

      ctx.globalAlpha = alpha;
      ctx.fillStyle = palette.rigLight;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${Math.round(radius * 0.72)}px system-ui, -apple-system, sans-serif`;
      ctx.fillText(initialsFrom(username), cx, cy + 1);
    }

    ctx.restore();
  }
}
