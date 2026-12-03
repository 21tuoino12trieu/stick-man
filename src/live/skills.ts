import rules from '../data/rules.json';
import { MOVES } from '../data/schema';
import { STAGE_VIEW } from '../render/stages';
import { clampToStage, resolvePushboxes } from '../simulation/collision';
import { transition } from '../simulation/movement';
import { resolveRound } from '../simulation/rounds';
import type { GameState } from '../simulation/types';
import {
  truncateDisplayName,
  type InteractionAction,
  type LargeGiftVariant,
} from './interactions';
import type { LiveFaction } from './match-loop';

export const SHARED_ENERGY_MAX = 100;
export const LIKE_ENERGY_PER_HEART = 2;
export const SPEED_BUFF_DURATION_FRAMES = 360;
export const SPEED_BUFF_MULTIPLIER = 1.25;
export const LIKE_HEAL_AMOUNT = 80;
export const SMALL_COMBO_HITS = 7;
export const SMALL_COMBO_STEP_FRAMES = 7;
export const SMALL_COMBO_DAMAGE_PER_HIT = 18;
export const SMALL_LIGHTNING_DAMAGE = 110;
export const SMALL_HEAL_AMOUNT = 120;
export const SUPER_FORM_DURATION_FRAMES = 900;
export const SUPER_FORM_DAMAGE_MULTIPLIER = 1.35;
export const SUPER_FORM_SPEED_MULTIPLIER = 1.3;
export const BEAM_CLASH_WINDOW_FRAMES = 180;
export const CUT_IN_DURATION_FRAMES = 66;
export const IMPACT_FRAME_DURATION_FRAMES = 5;
export const ULTIMATE_ACTIVE_FRAMES = 48;
export const ULTIMATE_DAMAGE_FRAME = 18;
export const ULTIMATE_BEAM_DAMAGE = 240;
export const ULTIMATE_METEOR_DAMAGE = 250;
export const BEAM_CLASH_DURATION_FRAMES = 240;
export const BEAM_CLASH_RESOLVE_FRAMES = 18;
export const BEAM_CLASH_WIN_DAMAGE = 280;
export const BEAM_CLASH_DRAW_DAMAGE = 100;
export const MAX_SKILL_QUEUE = 6;
export const MAX_INSTANT_QUEUE = 12;

export interface CameraShakeRequest {
  intensity: number;
  frames: number;
}

export type SfxTrigger =
  | { type: 'hit'; heavy?: boolean }
  | { type: 'combo_hit'; stepIndex: number }
  | { type: 'heal' }
  | { type: 'lightning' }
  | { type: 'transform' }
  | { type: 'beam_charge' }
  | { type: 'beam_blast' }
  | { type: 'meteor' }
  | { type: 'beam_clash' }
  | { type: 'ko' };

export type SkillVfxTrigger =
  | { type: 'hit_spark'; x: number; y: number; faction: LiveFaction; count?: number; heavy?: boolean }
  | { type: 'heal'; x: number; y: number; faction: LiveFaction }
  | { type: 'lightning'; x: number; groundY: number; faction: LiveFaction }
  | { type: 'shockwave'; x: number; y: number; faction: LiveFaction; maxRadius?: number };

export type SkillEmitEvent =
  | { kind: 'shared_trigger'; faction: LiveFaction; effect: 'speed_buff' | 'heal' }
  | { kind: 'super_form_start'; faction: LiveFaction; gifterName: string }
  | { kind: 'cinematic_start'; skill: ActiveCinematicSkill['kind']; faction: LiveFaction }
  | { kind: 'beam_clash_start'; blueUser: string; redUser: string }
  | { kind: 'clash_push'; faction: LiveFaction; balance: number }
  | { kind: 'queued'; actionKind: InteractionAction['kind']; queueLength: number };

export interface SkillStepResult {
  vfxTriggers: SkillVfxTrigger[];
  sfxTriggers: SfxTrigger[];
  cameraShakes: CameraShakeRequest[];
  emitEvents: SkillEmitEvent[];
}

export interface SuperFormState {
  active: boolean;
  remainingFrames: number;
  totalFrames: number;
  gifterName: string;
  damageMultiplier: number;
  speedMultiplier: number;
}

export interface SpeedBuffState {
  active: boolean;
  remainingFrames: number;
  multiplier: number;
}

export interface PendingLargeGift {
  faction: LiveFaction;
  username: string;
  avatarUrl?: string;
  variant: LargeGiftVariant;
  expiresAtFrame: number;
}

export interface ImmediateSkillEffect {
  kind: 'heal' | 'lightning' | 'speed_buff';
  faction: LiveFaction;
  amount: number;
}

export interface ActiveCinematicSkill {
  kind: 'revenge_combo' | 'energy_beam' | 'meteor' | 'beam_clash';
  faction: LiveFaction;
  username: string;
  avatarUrl?: string;
  opposingUsername?: string;
  opposingAvatarUrl?: string;
  skillTitle: string;
  phase: 'cut_in' | 'impact_frame' | 'active' | 'resolve';
  phaseFrame: number;
  totalPhaseFrames: number;
  damageApplied: boolean;
  hitsDelivered: number;
  clashBalance: number;
  clashBluePower: number;
  clashRedPower: number;
}

export interface SkillEngineState {
  frame: number;
  sharedEnergy: number;
  sharedEnergyMax: number;
  energyContributions: [number, number];
  lastSharedTrigger: { faction: LiveFaction; effect: 'speed_buff' | 'heal'; frame: number } | null;
  speedBuffs: [SpeedBuffState, SpeedBuffState];
  superForms: [SuperFormState, SuperFormState];
  pendingLargeGift: PendingLargeGift | null;
  activeCinematic: ActiveCinematicSkill | null;
  queue: InteractionAction[];
  immediateEffects: ImmediateSkillEffect[];
  pendingSfx: SfxTrigger[];
  pendingVfx: SkillVfxTrigger[];
  pendingShakes: CameraShakeRequest[];
  speedAccumulators: [number, number];
}

function createEmptySpeedBuff(): SpeedBuffState {
  return {
    active: false,
    remainingFrames: 0,
    multiplier: 1,
  };
}

function createEmptySuperForm(): SuperFormState {
  return {
    active: false,
    remainingFrames: 0,
    totalFrames: SUPER_FORM_DURATION_FRAMES,
    gifterName: '',
    damageMultiplier: 1,
    speedMultiplier: 1,
  };
}

export function createSkillEngineState(): SkillEngineState {
  return {
    frame: 0,
    sharedEnergy: 0,
    sharedEnergyMax: SHARED_ENERGY_MAX,
    energyContributions: [0, 0],
    lastSharedTrigger: null,
    speedBuffs: [createEmptySpeedBuff(), createEmptySpeedBuff()],
    superForms: [createEmptySuperForm(), createEmptySuperForm()],
    pendingLargeGift: null,
    activeCinematic: null,
    queue: [],
    immediateEffects: [],
    pendingSfx: [],
    pendingVfx: [],
    pendingShakes: [],
    speedAccumulators: [0, 0],
  };
}

export function resetRoundSkills(skills: SkillEngineState): void {
  skills.activeCinematic = null;
  skills.pendingLargeGift = null;
  skills.queue = [];
  skills.immediateEffects = [];
  skills.pendingSfx = [];
  skills.pendingVfx = [];
  skills.pendingShakes = [];
  skills.speedAccumulators = [0, 0];
}

export function resetMatchSkills(skills: SkillEngineState): void {
  const fresh = createSkillEngineState();
  Object.assign(skills, fresh);
}

export function isCombatFrozenBySkill(skills: SkillEngineState): boolean {
  const active = skills.activeCinematic;
  if (!active) return false;
  return active.phase === 'cut_in' || active.phase === 'impact_frame' || active.kind === 'beam_clash';
}

function fighterIndex(faction: LiveFaction): 0 | 1 {
  return faction === 'blue' ? 0 : 1;
}

function clampClashBalance(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

function pushImmediateEffect(skills: SkillEngineState, effect: ImmediateSkillEffect): void {
  if (skills.immediateEffects.length >= MAX_INSTANT_QUEUE) {
    skills.immediateEffects.shift();
  }
  skills.immediateEffects.push(effect);
}

function addSharedEnergy(
  skills: SkillEngineState,
  action: InteractionAction,
  game: GameState,
  delta: number,
  emitEvents: SkillEmitEvent[],
): void {
  if (!Number.isFinite(delta) || delta <= 0) return;

  const idx = fighterIndex(action.faction);
  skills.sharedEnergy += delta;
  skills.energyContributions[idx] += delta;

  let iterations = 0;
  while (skills.sharedEnergy >= skills.sharedEnergyMax && iterations < 5) {
    iterations++;
    skills.sharedEnergy -= skills.sharedEnergyMax;
    const beneficiary: LiveFaction =
      skills.energyContributions[0] === skills.energyContributions[1]
        ? action.faction
        : skills.energyContributions[0] > skills.energyContributions[1]
          ? 'blue'
          : 'red';
    skills.energyContributions = [0, 0];

    const fighter = game.fighters[fighterIndex(beneficiary)];
    const effect: 'heal' | 'speed_buff' = fighter.hp < rules.maxHealth * 0.75 ? 'heal' : 'speed_buff';
    skills.lastSharedTrigger = { faction: beneficiary, effect, frame: skills.frame };

    pushImmediateEffect(skills, {
      kind: effect,
      faction: beneficiary,
      amount: effect === 'heal' ? LIKE_HEAL_AMOUNT : SPEED_BUFF_DURATION_FRAMES,
    });
    emitEvents.push({ kind: 'shared_trigger', faction: beneficiary, effect });
  }

  if (skills.sharedEnergy >= skills.sharedEnergyMax) {
    skills.sharedEnergy = skills.sharedEnergy % skills.sharedEnergyMax;
  }
}

function nudgeBeamClash(
  skills: SkillEngineState,
  faction: LiveFaction,
  magnitude: number,
  emitEvents: SkillEmitEvent[],
): void {
  const active = skills.activeCinematic;
  if (!active || active.kind !== 'beam_clash') return;

  const signed = faction === 'blue' ? magnitude : -magnitude;
  active.clashBalance = clampClashBalance(active.clashBalance + signed);
  if (faction === 'blue') {
    active.clashBluePower += magnitude;
  } else {
    active.clashRedPower += magnitude;
  }
  if (active.clashBalance !== 0) {
    active.faction = active.clashBalance > 0 ? 'blue' : 'red';
  }
  emitEvents.push({ kind: 'clash_push', faction, balance: active.clashBalance });
}

function createRevengeCombo(action: InteractionAction): ActiveCinematicSkill {
  return {
    kind: 'revenge_combo',
    faction: action.faction,
    username: truncateDisplayName(action.username),
    avatarUrl: action.avatarUrl,
    skillTitle: 'LIÊN HOÀN 7 ĐÒN',
    phase: 'active',
    phaseFrame: 0,
    totalPhaseFrames: SMALL_COMBO_HITS * SMALL_COMBO_STEP_FRAMES,
    damageApplied: false,
    hitsDelivered: 0,
    clashBalance: 0,
    clashBluePower: 0,
    clashRedPower: 0,
  };
}

function createSingleUltimate(
  action: InteractionAction,
  variant: LargeGiftVariant,
): ActiveCinematicSkill {
  return {
    kind: variant,
    faction: action.faction,
    username: truncateDisplayName(action.username),
    avatarUrl: action.avatarUrl,
    skillTitle: variant === 'meteor' ? 'THIÊN THẠCH HỦY DIỆT' : 'TIA NĂNG LƯỢNG',
    phase: 'cut_in',
    phaseFrame: 0,
    totalPhaseFrames: CUT_IN_DURATION_FRAMES,
    damageApplied: false,
    hitsDelivered: 0,
    clashBalance: 0,
    clashBluePower: 0,
    clashRedPower: 0,
  };
}

function createBeamClash(
  blueParty: { username: string; avatarUrl?: string },
  redParty: { username: string; avatarUrl?: string },
): ActiveCinematicSkill {
  return {
    kind: 'beam_clash',
    faction: 'blue',
    username: truncateDisplayName(blueParty.username),
    avatarUrl: blueParty.avatarUrl,
    opposingUsername: truncateDisplayName(redParty.username),
    opposingAvatarUrl: redParty.avatarUrl,
    skillTitle: 'ĐỌ CHƯỞNG!',
    phase: 'cut_in',
    phaseFrame: 0,
    totalPhaseFrames: CUT_IN_DURATION_FRAMES,
    damageApplied: false,
    hitsDelivered: 0,
    clashBalance: 0,
    clashBluePower: 0,
    clashRedPower: 0,
  };
}

function enqueueSkillAction(
  skills: SkillEngineState,
  action: InteractionAction,
  emitEvents: SkillEmitEvent[],
): void {
  if (skills.queue.length >= MAX_SKILL_QUEUE) return;
  skills.queue.push(action);
  emitEvents.push({
    kind: 'queued',
    actionKind: action.kind,
    queueLength: skills.queue.length,
  });
}

function startActionCinematic(
  skills: SkillEngineState,
  action: InteractionAction,
  emitEvents: SkillEmitEvent[],
): void {
  if (action.kind === 'small_skill' && action.smallVariant === 'revenge_combo') {
    skills.activeCinematic = createRevengeCombo(action);
    emitEvents.push({
      kind: 'cinematic_start',
      skill: 'revenge_combo',
      faction: action.faction,
    });
    return;
  }

  if (action.kind === 'ultimate_skill') {
    const variant: LargeGiftVariant = action.largeVariant ?? 'energy_beam';
    skills.activeCinematic = createSingleUltimate(action, variant);
    skills.pendingSfx.push({ type: 'beam_charge' });
    emitEvents.push({
      kind: 'cinematic_start',
      skill: variant,
      faction: action.faction,
    });
  }
}

export function dispatchInteraction(
  skills: SkillEngineState,
  action: InteractionAction,
  game: GameState,
): SkillEmitEvent[] {
  const emitEvents: SkillEmitEvent[] = [];

  if (action.kind === 'faction_boost') {
    nudgeBeamClash(skills, action.faction, 0.08, emitEvents);
    addSharedEnergy(skills, action, game, action.energyDelta ?? 4, emitEvents);
    return emitEvents;
  }

  if (action.kind === 'like_charge') {
    const clampedCount = Math.max(1, Math.min(50, Math.round(action.likeCount ?? 1)));
    nudgeBeamClash(skills, action.faction, 0.05 * Math.min(5, clampedCount), emitEvents);
    const delta = action.energyDelta ?? LIKE_ENERGY_PER_HEART * clampedCount;
    addSharedEnergy(skills, action, game, delta, emitEvents);
    return emitEvents;
  }

  if (action.kind === 'small_skill') {
    nudgeBeamClash(skills, action.faction, 0.16, emitEvents);
    const variant = action.smallVariant ?? 'revenge_combo';

    if (variant === 'heal') {
      pushImmediateEffect(skills, {
        kind: 'heal',
        faction: action.faction,
        amount: SMALL_HEAL_AMOUNT,
      });
      return emitEvents;
    }

    if (variant === 'lightning') {
      pushImmediateEffect(skills, {
        kind: 'lightning',
        faction: action.faction,
        amount: SMALL_LIGHTNING_DAMAGE,
      });
      return emitEvents;
    }

    if (skills.activeCinematic === null) {
      startActionCinematic(skills, { ...action, smallVariant: 'revenge_combo' }, emitEvents);
    } else {
      enqueueSkillAction(skills, { ...action, smallVariant: 'revenge_combo' }, emitEvents);
    }
    return emitEvents;
  }

  if (action.kind === 'super_form') {
    nudgeBeamClash(skills, action.faction, 0.25, emitEvents);
    const idx = fighterIndex(action.faction);
    const gifterName = truncateDisplayName(action.username);
    skills.superForms[idx] = {
      active: true,
      remainingFrames: SUPER_FORM_DURATION_FRAMES,
      totalFrames: SUPER_FORM_DURATION_FRAMES,
      gifterName,
      damageMultiplier: SUPER_FORM_DAMAGE_MULTIPLIER,
      speedMultiplier: SUPER_FORM_SPEED_MULTIPLIER,
    };
    skills.pendingSfx.push({ type: 'transform' });
    emitEvents.push({
      kind: 'super_form_start',
      faction: action.faction,
      gifterName,
    });
    return emitEvents;
  }

  if (action.kind === 'ultimate_skill') {
    const pending = skills.pendingLargeGift;
    if (
      pending !== null &&
      pending.faction !== action.faction &&
      skills.frame <= pending.expiresAtFrame
    ) {
      skills.pendingLargeGift = null;
      skills.queue = skills.queue.filter(
        queued => !(queued.kind === 'ultimate_skill' && queued.faction === pending.faction),
      );

      const blueParty = pending.faction === 'blue' ? pending : action;
      const redParty = pending.faction === 'red' ? pending : action;
      const clash = createBeamClash(blueParty, redParty);

      skills.activeCinematic = clash;
      skills.pendingSfx.push({ type: 'beam_charge' });
      emitEvents.push({
        kind: 'beam_clash_start',
        blueUser: clash.username,
        redUser: clash.opposingUsername ?? 'Khán giả',
      });
      emitEvents.push({
        kind: 'cinematic_start',
        skill: 'beam_clash',
        faction: clash.faction,
      });
      return emitEvents;
    }

    const variant: LargeGiftVariant = action.largeVariant ?? 'energy_beam';
    skills.pendingLargeGift = {
      faction: action.faction,
      username: action.username,
      avatarUrl: action.avatarUrl,
      variant,
      expiresAtFrame: skills.frame + BEAM_CLASH_WINDOW_FRAMES,
    };

    if (skills.activeCinematic === null) {
      startActionCinematic(skills, { ...action, largeVariant: variant }, emitEvents);
    } else {
      enqueueSkillAction(skills, { ...action, largeVariant: variant }, emitEvents);
    }
    return emitEvents;
  }

  return emitEvents;
}

function applyDamageToFighter(
  game: GameState,
  defenderId: 0 | 1,
  rawDamage: number,
  triggerHitstun: boolean,
): boolean {
  if (game.round.phase !== 'fighting' || game.training.enabled) return false;
  const defender = game.fighters[defenderId];
  if (defender.hp <= 0) return false;

  const damage = Math.max(0, Math.round(rawDamage));
  defender.hp = Math.max(0, defender.hp - damage);

  if (defender.hp === 0) {
    transition(defender, 'KO');
    defender.moveId = null;
    defender.vx = 0;
    defender.landingRecovery = 0;
    defender.input.pending = null;
    return true;
  }

  if (triggerHitstun && defender.state !== 'KO' && defender.state !== 'Knockdown' && defender.y === 0) {
    transition(defender, 'Hitstun', 14);
    defender.moveId = null;
    defender.vx = 0;
    defender.landingRecovery = 0;
  }
  return false;
}

function finalizeSkillRoundIfKO(game: GameState, anyKO: boolean): void {
  if (!anyKO || game.round.phase !== 'fighting' || game.training.enabled) return;
  const timerBefore = game.round.timer;
  resolveRound(game);
  game.round.timer = timerBefore;
}

function applySkillDamage(
  game: GameState,
  _attackerId: 0 | 1,
  defenderId: 0 | 1,
  rawDamage: number,
  triggerHitstun: boolean,
): boolean {
  const ko = applyDamageToFighter(game, defenderId, rawDamage, triggerHitstun);
  finalizeSkillRoundIfKO(game, ko);
  return ko;
}

function positionFightersForBeamClash(game: GameState): void {
  const blue = game.fighters[0];
  const red = game.fighters[1];
  const minBlueX = 200 * rules.unit;
  const maxBlueX = 420 * rules.unit;
  const minRedX = 540 * rules.unit;
  const maxRedX = 760 * rules.unit;

  blue.x = Math.max(minBlueX, Math.min(maxBlueX, blue.x));
  red.x = Math.max(minRedX, Math.min(maxRedX, red.x));
  blue.y = 0;
  red.y = 0;
  blue.vx = 0;
  blue.vy = 0;
  red.vx = 0;
  red.vy = 0;
  blue.facing = 1;
  red.facing = -1;
  blue.moveId = null;
  red.moveId = null;
  if (blue.state !== 'KO') transition(blue, 'Idle');
  if (red.state !== 'KO') transition(red, 'Idle');
}

function stepSpeedAcceleration(skills: SkillEngineState, game: GameState): void {
  if (game.hitstop !== 0 || isCombatFrozenBySkill(skills)) return;

  for (const id of [0, 1] as const) {
    const f = game.fighters[id];
    const speedMul = skills.speedBuffs[id].active ? skills.speedBuffs[id].multiplier : 1;
    const superMul = skills.superForms[id].active ? skills.superForms[id].speedMultiplier : 1;
    const effectiveSpeed = Math.max(speedMul, superMul);
    if (effectiveSpeed <= 1) continue;

    skills.speedAccumulators[id] += effectiveSpeed - 1;
    while (skills.speedAccumulators[id] >= 1) {
      skills.speedAccumulators[id] -= 1;

      if (f.state === 'Walk' || f.state === 'CrouchWalk' || f.state === 'Airborne') {
        f.x += f.vx;
        clampToStage(f);
        resolvePushboxes(game.fighters);
      } else if (f.state === 'Attack' && f.moveId) {
        const move = MOVES[f.moveId];
        if (
          move &&
          f.moveFrame + 1 < move.duration &&
          move.frames[f.moveFrame].hitboxes.length === 0 &&
          move.frames[f.moveFrame + 1].hitboxes.length === 0
        ) {
          f.moveFrame += 1;
          f.landingRecovery = Math.min(move.recovery, move.duration - f.moveFrame);
        }
      }
    }
  }
}

function stepBuffTimers(skills: SkillEngineState): void {
  for (const id of [0, 1] as const) {
    const speedBuff = skills.speedBuffs[id];
    if (speedBuff.active) {
      speedBuff.remainingFrames = Math.max(0, speedBuff.remainingFrames - 1);
      if (speedBuff.remainingFrames === 0) {
        speedBuff.active = false;
        speedBuff.multiplier = 1;
      }
    }

    const superForm = skills.superForms[id];
    if (superForm.active) {
      superForm.remainingFrames = Math.max(0, superForm.remainingFrames - 1);
      if (superForm.remainingFrames === 0) {
        superForm.active = false;
        superForm.gifterName = '';
        superForm.damageMultiplier = 1;
        superForm.speedMultiplier = 1;
      }
    }
  }
}

export function stepSkillEngine(
  skills: SkillEngineState,
  game: GameState,
  previous: GameState,
): SkillStepResult {
  const result: SkillStepResult = {
    vfxTriggers: skills.pendingVfx.splice(0),
    sfxTriggers: skills.pendingSfx.splice(0),
    cameraShakes: skills.pendingShakes.splice(0),
    emitEvents: [],
  };

  skills.frame += 1;
  if (skills.pendingLargeGift && skills.frame > skills.pendingLargeGift.expiresAtFrame) {
    skills.pendingLargeGift = null;
  }

  if (game.round.phase !== 'fighting') {
    skills.immediateEffects.length = 0;
    return result;
  }

  // 1. Apply Super Form bonus damage to normal simulation combat hits
  if (previous.round.phase === 'fighting') {
    let anySuperKO = false;
    for (const defenderId of [0, 1] as const) {
      const attackerId = (1 - defenderId) as 0 | 1;
      const hpDrop = previous.fighters[defenderId].hp - game.fighters[defenderId].hp;
      if (hpDrop > 0 && skills.superForms[attackerId].active) {
        const bonusDamage = Math.round(hpDrop * (skills.superForms[attackerId].damageMultiplier - 1));
        if (bonusDamage > 0) {
          if (applyDamageToFighter(game, defenderId, bonusDamage, false)) {
            anySuperKO = true;
          }
        }
      }
    }
    if (anySuperKO) {
      finalizeSkillRoundIfKO(game, true);
      result.sfxTriggers.push({ type: 'ko' });
    }
  }

  // 2. Process immediate skill effects (heal, lightning, speed_buff)
  const effects = skills.immediateEffects.splice(0);
  for (const effect of effects) {
    if (game.round.phase !== 'fighting') break;

    if (effect.kind === 'heal') {
      const target = game.fighters[fighterIndex(effect.faction)];
      if (target.hp > 0) {
        target.hp = Math.min(rules.maxHealth, target.hp + effect.amount);
        result.vfxTriggers.push({
          type: 'heal',
          x: target.x / rules.unit,
          y: STAGE_VIEW.ground + target.y / rules.unit - 40,
          faction: effect.faction,
        });
        result.sfxTriggers.push({ type: 'heal' });
      }
    } else if (effect.kind === 'lightning') {
      const attackerId = fighterIndex(effect.faction);
      const defenderId = (1 - attackerId) as 0 | 1;
      const defender = game.fighters[defenderId];
      const ko = applySkillDamage(game, attackerId, defenderId, effect.amount, true);
      result.vfxTriggers.push({
        type: 'lightning',
        x: defender.x / rules.unit,
        groundY: STAGE_VIEW.ground,
        faction: effect.faction,
      });
      result.sfxTriggers.push({ type: 'lightning' });
      result.cameraShakes.push({ intensity: 9, frames: 8 });
      if (ko) {
        result.sfxTriggers.push({ type: 'ko' });
      }
    } else if (effect.kind === 'speed_buff') {
      const idx = fighterIndex(effect.faction);
      skills.speedBuffs[idx] = {
        active: true,
        remainingFrames: effect.amount,
        multiplier: SPEED_BUFF_MULTIPLIER,
      };
    }
  }

  // 3. Advance active cinematic skill
  const cinematic = skills.activeCinematic;
  if (cinematic && game.round.phase === 'fighting') {
    if (cinematic.kind === 'revenge_combo') {
      if (
        cinematic.phaseFrame % SMALL_COMBO_STEP_FRAMES === 0 &&
        cinematic.hitsDelivered < SMALL_COMBO_HITS
      ) {
        const attackerId = fighterIndex(cinematic.faction);
        const defenderId = (1 - attackerId) as 0 | 1;
        const defender = game.fighters[defenderId];
        const stepIndex = cinematic.hitsDelivered;
        cinematic.hitsDelivered += 1;

        const ko = applySkillDamage(
          game,
          attackerId,
          defenderId,
          SMALL_COMBO_DAMAGE_PER_HIT,
          true,
        );
        result.vfxTriggers.push({
          type: 'hit_spark',
          x: defender.x / rules.unit,
          y: STAGE_VIEW.ground + defender.y / rules.unit - 55,
          faction: cinematic.faction,
          count: 8,
          heavy: stepIndex === SMALL_COMBO_HITS - 1,
        });
        result.sfxTriggers.push({ type: 'combo_hit', stepIndex });
        result.cameraShakes.push({ intensity: 5, frames: 4 });
        if (ko) {
          result.sfxTriggers.push({ type: 'ko' });
        }
      }
      cinematic.phaseFrame += 1;
      if (cinematic.phaseFrame >= cinematic.totalPhaseFrames) {
        skills.activeCinematic = null;
      }
    } else if (cinematic.kind === 'energy_beam' || cinematic.kind === 'meteor') {
      if (cinematic.phase === 'cut_in') {
        cinematic.phaseFrame += 1;
        if (cinematic.phaseFrame >= CUT_IN_DURATION_FRAMES) {
          cinematic.phase = 'impact_frame';
          cinematic.phaseFrame = 0;
          cinematic.totalPhaseFrames = IMPACT_FRAME_DURATION_FRAMES;
        }
      } else if (cinematic.phase === 'impact_frame') {
        cinematic.phaseFrame += 1;
        if (cinematic.phaseFrame >= IMPACT_FRAME_DURATION_FRAMES) {
          cinematic.phase = 'active';
          cinematic.phaseFrame = 0;
          cinematic.totalPhaseFrames = ULTIMATE_ACTIVE_FRAMES;
          result.sfxTriggers.push({
            type: cinematic.kind === 'meteor' ? 'meteor' : 'beam_blast',
          });
        }
      } else if (cinematic.phase === 'active') {
        if (!cinematic.damageApplied && cinematic.phaseFrame === ULTIMATE_DAMAGE_FRAME) {
          cinematic.damageApplied = true;
          const attackerId = fighterIndex(cinematic.faction);
          const defenderId = (1 - attackerId) as 0 | 1;
          const defender = game.fighters[defenderId];
          const dmg =
            cinematic.kind === 'meteor' ? ULTIMATE_METEOR_DAMAGE : ULTIMATE_BEAM_DAMAGE;

          const ko = applySkillDamage(game, attackerId, defenderId, dmg, true);
          result.cameraShakes.push({ intensity: 15, frames: 14 });
          result.vfxTriggers.push({
            type: 'shockwave',
            x: defender.x / rules.unit,
            y: STAGE_VIEW.ground - 45,
            faction: cinematic.faction,
            maxRadius: 160,
          });
          result.sfxTriggers.push({ type: 'hit', heavy: true });
          if (ko) {
            result.sfxTriggers.push({ type: 'ko' });
          }
        }
        cinematic.phaseFrame += 1;
        if (cinematic.phaseFrame >= ULTIMATE_ACTIVE_FRAMES) {
          skills.activeCinematic = null;
        }
      }
    } else if (cinematic.kind === 'beam_clash') {
      if (cinematic.phase === 'cut_in') {
        cinematic.phaseFrame += 1;
        if (cinematic.phaseFrame >= CUT_IN_DURATION_FRAMES) {
          cinematic.phase = 'impact_frame';
          cinematic.phaseFrame = 0;
          cinematic.totalPhaseFrames = IMPACT_FRAME_DURATION_FRAMES;
        }
      } else if (cinematic.phase === 'impact_frame') {
        cinematic.phaseFrame += 1;
        if (cinematic.phaseFrame >= IMPACT_FRAME_DURATION_FRAMES) {
          cinematic.phase = 'active';
          cinematic.phaseFrame = 0;
          cinematic.totalPhaseFrames = BEAM_CLASH_DURATION_FRAMES;
          positionFightersForBeamClash(game);
          result.sfxTriggers.push({ type: 'beam_clash' });
        }
      } else if (cinematic.phase === 'active') {
        positionFightersForBeamClash(game);
        cinematic.phaseFrame += 1;
        if (
          Math.abs(cinematic.clashBalance) >= 1 ||
          cinematic.phaseFrame >= BEAM_CLASH_DURATION_FRAMES
        ) {
          cinematic.phase = 'resolve';
          cinematic.phaseFrame = 0;
          cinematic.totalPhaseFrames = BEAM_CLASH_RESOLVE_FRAMES;
        }
      } else if (cinematic.phase === 'resolve') {
        if (!cinematic.damageApplied) {
          cinematic.damageApplied = true;
          const midX = (game.fighters[0].x + game.fighters[1].x) / (2 * rules.unit);

          if (cinematic.clashBalance > 0) {
            const ko = applySkillDamage(game, 0, 1, BEAM_CLASH_WIN_DAMAGE, true);
            result.vfxTriggers.push({
              type: 'shockwave',
              x: game.fighters[1].x / rules.unit,
              y: STAGE_VIEW.ground - 50,
              faction: 'blue',
              maxRadius: 190,
            });
            result.sfxTriggers.push({ type: 'hit', heavy: true });
            if (ko) result.sfxTriggers.push({ type: 'ko' });
          } else if (cinematic.clashBalance < 0) {
            const ko = applySkillDamage(game, 1, 0, BEAM_CLASH_WIN_DAMAGE, true);
            result.vfxTriggers.push({
              type: 'shockwave',
              x: game.fighters[0].x / rules.unit,
              y: STAGE_VIEW.ground - 50,
              faction: 'red',
              maxRadius: 190,
            });
            result.sfxTriggers.push({ type: 'hit', heavy: true });
            if (ko) result.sfxTriggers.push({ type: 'ko' });
          } else {
            const ko0 = applyDamageToFighter(game, 0, BEAM_CLASH_DRAW_DAMAGE, true);
            const ko1 = applyDamageToFighter(game, 1, BEAM_CLASH_DRAW_DAMAGE, true);
            finalizeSkillRoundIfKO(game, ko0 || ko1);
            result.vfxTriggers.push({
              type: 'shockwave',
              x: midX,
              y: STAGE_VIEW.ground - 50,
              faction: 'blue',
              maxRadius: 170,
            });
            result.sfxTriggers.push({ type: 'hit', heavy: true });
            if (ko0 || ko1) result.sfxTriggers.push({ type: 'ko' });
          }

          result.cameraShakes.push({ intensity: 18, frames: 18 });
        }

        cinematic.phaseFrame += 1;
        if (cinematic.phaseFrame >= BEAM_CLASH_RESOLVE_FRAMES) {
          skills.activeCinematic = null;
        }
      }
    }
  }

  // 4. Dequeue next cinematic skill when slot is free and fight is active
  if (skills.activeCinematic === null && game.round.phase === 'fighting' && skills.queue.length > 0) {
    const nextAction = skills.queue.shift()!;
    startActionCinematic(skills, nextAction, result.emitEvents);
    result.sfxTriggers.push(...skills.pendingSfx.splice(0));
  }

  // 5. Single-fighter speed buff acceleration & buff countdowns
  if (game.round.phase === 'fighting') {
    stepSpeedAcceleration(skills, game);
    stepBuffTimers(skills);
  }

  return result;
}
