import type { CpuProfile } from '../ai/profiles';
import rules from '../data/rules.json';
import { STAGE_VIEW } from '../render/stages';
import type { GameState } from '../simulation/types';
import type { InteractionAction } from './interactions';
import type { LiveFaction } from './match-loop';
import { isCombatFrozenBySkill, type SkillEngineState } from './skills';

/**
 * Hyper-aggressive AI profile tuned exclusively for TikTok LIVE 24/7 spectacle:
 * zero post-attack hesitation, high aggression, frequent combos & punishes,
 * low passive blocking so fighters constantly clash instead of turtling.
 */
export const LIVE_HYPE_AI_PROFILE: CpuProfile = {
  label: 'LiveHype',
  reactionFrames: 8,
  decisionFrames: 2,
  attackPauseFrames: 0,
  blockChance: 0.16,
  correctBlockChance: 0.65,
  punishChance: 0.85,
  antiAirChance: 0.72,
  executionError: 0.04,
  aggression: 0.94,
  holdChance: 0.24,
  comboChance: 1,
  adaptation: 0.35,
};

export interface FlashDashEvent {
  fighterId: 0 | 1;
  faction: LiveFaction;
  fromX: number;
  toX: number;
  y: number;
  facing: -1 | 1;
}

export interface LiveHypeState {
  farFrames: number;
  dashCooldown: number;
  autoClimaxCooldown: number;
  climaxTriggeredThisRound: [boolean, boolean];
  autoClashTriggeredThisRound: boolean;
  koSlowMoFrames: number;
  koImpactFrames: number;
  rngState: number;
}

const FLASH_DASH_MIN_GAP_UNITS = 250 * rules.unit;
const FLASH_DASH_TRIGGER_FRAMES = 16;
const FLASH_DASH_COOLDOWN_FRAMES = 54;
const FLASH_DASH_TARGET_GAP_UNITS = 84 * rules.unit;
const AUTO_CLIMAX_INITIAL_COOLDOWN = 420; // 7s before first autonomous anime burst
const AUTO_CLIMAX_REPEAT_COOLDOWN = 480; // 8s between autonomous bursts

export function createLiveHypeState(seed = 0x51a7c3d1): LiveHypeState {
  return {
    farFrames: 0,
    dashCooldown: 30,
    autoClimaxCooldown: AUTO_CLIMAX_INITIAL_COOLDOWN,
    climaxTriggeredThisRound: [false, false],
    autoClashTriggeredThisRound: false,
    koSlowMoFrames: 0,
    koImpactFrames: 0,
    rngState: (seed >>> 0) || 0x51a7c3d1,
  };
}

export function resetRoundHypeState(state: LiveHypeState): void {
  state.farFrames = 0;
  state.dashCooldown = 24;
  state.autoClimaxCooldown = AUTO_CLIMAX_INITIAL_COOLDOWN;
  state.climaxTriggeredThisRound[0] = false;
  state.climaxTriggeredThisRound[1] = false;
  state.autoClashTriggeredThisRound = false;
  state.koSlowMoFrames = 0;
  state.koImpactFrames = 0;
}

function nextRand(state: LiveHypeState): number {
  let x = state.rngState >>> 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.rngState = (x >>> 0) || 1;
  return state.rngState / 0xffffffff;
}

export function triggerKoDrama(state: LiveHypeState): void {
  state.koImpactFrames = 3;
  state.koSlowMoFrames = 34; // ~0.56s dramatic KO slow-mo
}

/**
 * Returns true if the core simulation should step on this tick, or false to
 * create dramatic anime slow-motion during KO.
 */
export function shouldStepSimulationForDrama(state: LiveHypeState): boolean {
  if (state.koImpactFrames > 0) {
    state.koImpactFrames--;
    return false;
  }
  if (state.koSlowMoFrames > 0) {
    state.koSlowMoFrames--;
    // Step 1 out of every 3 frames during KO slow-motion
    return state.koSlowMoFrames % 3 === 0;
  }
  return true;
}

/**
 * Executes anime Flash-Step (Shunpo) when fighters linger too far apart,
 * keeping combat intense and centered inside the 9:16 frame.
 */
export function stepFlashDash(
  hype: LiveHypeState,
  game: GameState,
  skills: SkillEngineState,
): FlashDashEvent | null {
  if (hype.dashCooldown > 0) {
    hype.dashCooldown--;
  }
  if (game.round.phase !== 'fighting' || game.hitstop > 0 || isCombatFrozenBySkill(skills)) {
    hype.farFrames = 0;
    return null;
  }

  const f0 = game.fighters[0];
  const f1 = game.fighters[1];
  const gap = Math.abs(f1.x - f0.x);

  if (gap < FLASH_DASH_MIN_GAP_UNITS) {
    hype.farFrames = 0;
    return null;
  }

  hype.farFrames++;
  if (hype.farFrames < FLASH_DASH_TRIGGER_FRAMES || hype.dashCooldown > 0) {
    return null;
  }

  const eligible: (0 | 1)[] = [];
  if (f0.state === 'Idle' || f0.state === 'Walk') eligible.push(0);
  if (f1.state === 'Idle' || f1.state === 'Walk') eligible.push(1);
  if (eligible.length === 0) {
    return null;
  }

  const dasherId: 0 | 1 =
    eligible.length === 2 ? (nextRand(hype) < 0.5 ? 0 : 1) : eligible[0];
  const dasher = game.fighters[dasherId];
  const target = game.fighters[1 - dasherId];
  const dir: -1 | 1 = dasher.x < target.x ? 1 : -1;

  const fromX = dasher.x / rules.unit;
  const rawNewX = target.x - dir * FLASH_DASH_TARGET_GAP_UNITS;
  const minX = 48 * rules.unit;
  const maxX = rules.stageWidth - 48 * rules.unit;
  dasher.x = Math.max(minX, Math.min(maxX, Math.round(rawNewX)));
  dasher.facing = dir;

  hype.farFrames = 0;
  hype.dashCooldown = FLASH_DASH_COOLDOWN_FRAMES;

  return {
    fighterId: dasherId,
    faction: dasherId === 0 ? 'blue' : 'red',
    fromX,
    toX: dasher.x / rules.unit,
    y: STAGE_VIEW.ground + dasher.y / rules.unit,
    facing: dir,
  };
}

/**
 * Generates autonomous anime hype events (Lightning, 7-Hit Revenge Combo,
 * Awakened Aura when HP <= 40%, or dramatic Beam Clash when both are low HP)
 * so 24/7 streams stay explosive even with 0 viewers.
 */
export function stepAutoClimax(
  hype: LiveHypeState,
  game: GameState,
  skills: SkillEngineState,
  enabled: boolean,
): InteractionAction[] {
  if (!enabled) return [];
  if (game.round.phase !== 'fighting' || isCombatFrozenBySkill(skills) || skills.activeCinematic) {
    return [];
  }

  if (hype.autoClimaxCooldown > 0) {
    hype.autoClimaxCooldown--;
    return [];
  }

  const f0 = game.fighters[0];
  const f1 = game.fighters[1];
  const hp0Ratio = f0.hp / rules.maxHealth;
  const hp1Ratio = f1.hp / rules.maxHealth;

  // Both low HP -> Auto Beam Clash finale!
  if (
    hp0Ratio <= 0.36 &&
    hp1Ratio <= 0.36 &&
    hp0Ratio > 0.08 &&
    hp1Ratio > 0.08 &&
    !hype.autoClashTriggeredThisRound
  ) {
    hype.autoClashTriggeredThisRound = true;
    hype.autoClimaxCooldown = AUTO_CLIMAX_REPEAT_COOLDOWN + 180;
    return [
      {
        kind: 'ultimate_skill',
        faction: 'blue',
        userId: 'auto-blue',
        username: 'CHIẾN BINH XANH',
        coins: 300,
        largeVariant: 'energy_beam',
      },
      {
        kind: 'ultimate_skill',
        faction: 'red',
        userId: 'auto-red',
        username: 'CHIẾN BINH ĐỎ',
        coins: 300,
        largeVariant: 'energy_beam',
      },
    ];
  }

  // Underdog Awakening (Super Form Aura when HP <= 45%)
  for (const id of [0, 1] as const) {
    const ratio = id === 0 ? hp0Ratio : hp1Ratio;
    if (ratio <= 0.45 && ratio > 0.1 && !hype.climaxTriggeredThisRound[id] && !skills.superForms[id].active) {
      hype.climaxTriggeredThisRound[id] = true;
      hype.autoClimaxCooldown = AUTO_CLIMAX_REPEAT_COOLDOWN;
      const faction: LiveFaction = id === 0 ? 'blue' : 'red';
      return [
        {
          kind: 'super_form',
          faction,
          userId: `auto-awaken-${faction}`,
          username: faction === 'blue' ? 'BÙNG NỔ XANH' : 'BÙNG NỔ ĐỎ',
          coins: 50,
        },
      ];
    }
  }

  // Periodic hype strike (Lightning or 7-hit Revenge Combo)
  const roll = nextRand(hype);
  const attackerId: 0 | 1 = nextRand(hype) < 0.5 ? 0 : 1;
  const faction: LiveFaction = attackerId === 0 ? 'blue' : 'red';
  hype.autoClimaxCooldown = AUTO_CLIMAX_REPEAT_COOLDOWN;

  if (roll < 0.55) {
    return [
      {
        kind: 'small_skill',
        faction,
        userId: `auto-skill-${faction}`,
        username: faction === 'blue' ? 'SÉT XANH' : 'SÉT ĐỎ',
        coins: 5,
        smallVariant: 'lightning',
      },
    ];
  }

  return [
    {
      kind: 'small_skill',
      faction,
      userId: `auto-combo-${faction}`,
      username: faction === 'blue' ? 'LIÊN HOÀN XANH' : 'LIÊN HOÀN ĐỎ',
      coins: 5,
      smallVariant: 'revenge_combo',
    },
  ];
}
