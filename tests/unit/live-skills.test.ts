import { describe, expect, it } from 'vitest';
import rules from '../../src/data/rules.json';
import { MOVES } from '../../src/data/schema';
import { buttonBit, neutralInput, type RawInput } from '../../src/input/types';
import {
  classifyGiftTier,
  createInteractionStore,
  getMvpStatusText,
  ingestTikTokEvent,
  parseCommentFaction,
  resolveFaction,
  selectLargeGiftVariant,
  selectSmallGiftVariant,
  truncateDisplayName,
} from '../../src/live/interactions';
import {
  BEAM_CLASH_DRAW_DAMAGE,
  BEAM_CLASH_DURATION_FRAMES,
  BEAM_CLASH_RESOLVE_FRAMES,
  BEAM_CLASH_WIN_DAMAGE,
  BEAM_CLASH_WINDOW_FRAMES,
  CUT_IN_DURATION_FRAMES,
  IMPACT_FRAME_DURATION_FRAMES,
  LIKE_HEAL_AMOUNT,
  MAX_SKILL_QUEUE,
  SHARED_ENERGY_MAX,
  SMALL_COMBO_DAMAGE_PER_HIT,
  SMALL_COMBO_HITS,
  SMALL_COMBO_STEP_FRAMES,
  SMALL_HEAL_AMOUNT,
  SMALL_LIGHTNING_DAMAGE,
  SPEED_BUFF_DURATION_FRAMES,
  SPEED_BUFF_MULTIPLIER,
  SUPER_FORM_DAMAGE_MULTIPLIER,
  SUPER_FORM_DURATION_FRAMES,
  SUPER_FORM_SPEED_MULTIPLIER,
  ULTIMATE_ACTIVE_FRAMES,
  ULTIMATE_BEAM_DAMAGE,
  ULTIMATE_DAMAGE_FRAME,
  ULTIMATE_METEOR_DAMAGE,
  createSkillEngineState,
  dispatchInteraction,
  isCombatFrozenBySkill,
  resetMatchSkills,
  resetRoundSkills,
  stepSkillEngine,
} from '../../src/live/skills';
import { createGame, snapshot, step } from '../../src/simulation/state';
import type { GameState } from '../../src/simulation/types';

function stepBoth(
  skills: ReturnType<typeof createSkillEngineState>,
  game: GameState,
  inputs: [RawInput, RawInput] = [neutralInput(), neutralInput()],
) {
  const prev = snapshot(game);
  step(game, inputs);
  return stepSkillEngine(skills, game, prev);
}

describe('TikTok LIVE interaction parsing, faction memory, and store safety', () => {
  it('parses Red and Blue faction comments accurately and rejects unrelated strings', () => {
    for (const red of ['1', '  1  ', 'đỏ', 'ĐỎ', 'do', 'RED', 'phe 1', 'phe đỏ', 'phe do', 'team 1', 'team red', 'Vote phe đỏ!']) {
      expect(parseCommentFaction(red)).toBe('red');
    }
    for (const blue of ['2', '  2 ', 'xanh', 'XANH', 'blue', 'phe 2', 'phe xanh', 'team 2', 'team blue', 'Chọn phe xanh nhé']) {
      expect(parseCommentFaction(blue)).toBe('blue');
    }
    for (const invalid of ['', '   ', '100', '21', '12', 'hello', 'abc', 'phe 1 hay phe 2', 'team 3']) {
      expect(parseCommentFaction(invalid)).toBeNull();
    }
  });

  it('remembers viewer faction, switches on comment, assigns deterministic FNV-1a fallback, and enforces LRU cap', () => {
    const store = createInteractionStore(3);

    // Deterministic fallback for unaligned user
    const f1 = resolveFaction(store, 'viewer-alpha');
    const f1Repeat = resolveFaction(store, 'viewer-alpha');
    expect(f1Repeat).toBe(f1);
    expect(['blue', 'red']).toContain(f1);

    // Comment sets and switches faction
    const cBlue = ingestTikTokEvent(store, {
      type: 'comment',
      userId: 'u1',
      username: 'An',
      text: '2',
    });
    expect(cBlue?.faction).toBe('blue');
    expect(store.factions.get('u1')).toBe('blue');

    const cRed = ingestTikTokEvent(store, {
      type: 'comment',
      userId: 'u1',
      username: 'An',
      text: 'phe đỏ',
    });
    expect(cRed?.faction).toBe('red');
    expect(store.factions.get('u1')).toBe('red');

    // factionHint overrides action faction without clobbering existing comment faction
    const hintAction = ingestTikTokEvent(store, {
      type: 'like',
      userId: 'u1',
      username: 'An',
      count: 3,
      factionHint: 'blue',
    });
    expect(hintAction?.faction).toBe('blue');
    expect(store.factions.get('u1')).toBe('red');

    // LRU eviction at maxTrackedUsers = 3
    resolveFaction(store, 'u2', 'blue');
    resolveFaction(store, 'u3', 'red');
    // Touch u1 so viewer-alpha (oldest) is evicted next
    resolveFaction(store, 'u1');
    resolveFaction(store, 'u4', 'blue');
    expect(store.factions.size).toBe(3);
    expect(store.factions.has('viewer-alpha')).toBe(false);
    expect(store.factions.has('u1')).toBe(true);
  });

  it('safely ignores invalid/non-positive events and clamps like count and gift repeatCount', () => {
    const store = createInteractionStore();

    expect(
      ingestTikTokEvent(store, { type: 'comment', userId: '', username: 'NoId', text: '1' }),
    ).toBeNull();
    expect(
      ingestTikTokEvent(store, { type: 'like', userId: 'u1', username: 'A', count: 0 }),
    ).toBeNull();
    expect(
      ingestTikTokEvent(store, { type: 'like', userId: 'u1', username: 'A', count: -5 }),
    ).toBeNull();
    expect(
      ingestTikTokEvent(store, { type: 'like', userId: 'u1', username: 'A', count: Number.NaN }),
    ).toBeNull();
    expect(
      ingestTikTokEvent(store, {
        type: 'gift',
        userId: 'u1',
        username: 'A',
        giftId: 'g1',
        giftName: 'Rose',
        coins: 0,
      }),
    ).toBeNull();
    expect(
      ingestTikTokEvent(store, {
        type: 'gift',
        userId: 'u1',
        username: 'A',
        giftId: 'g1',
        giftName: 'Rose',
        coins: Number.POSITIVE_INFINITY,
      }),
    ).toBeNull();
    expect(store.mvp).toBeNull();

    // Clamps Like count [1, 50]
    const bigLike = ingestTikTokEvent(store, {
      type: 'like',
      userId: 'u1',
      username: 'A',
      count: 999,
      factionHint: 'blue',
    });
    expect(bigLike).toMatchObject({ kind: 'like_charge', likeCount: 50, energyDelta: 100 });
    expect(store.scores.get('u1')?.points).toBe(100);

    // Clamps Gift repeatCount [1, 100]
    ingestTikTokEvent(store, {
      type: 'gift',
      userId: 'u2',
      username: 'B',
      giftId: 'rose',
      giftName: 'Rose',
      coins: 5,
      repeatCount: 250,
      factionHint: 'red',
    });
    expect(store.scores.get('u2')?.points).toBe(500);
  });

  it('classifies gift tiers, rotates variants, truncates display names, and formats MVP text', () => {
    expect(classifyGiftTier(1)).toBe('small');
    expect(classifyGiftTier(10)).toBe('small');
    expect(classifyGiftTier(29)).toBe('small');
    expect(classifyGiftTier(30)).toBe('medium');
    expect(classifyGiftTier(100)).toBe('medium');
    expect(classifyGiftTier(199)).toBe('medium');
    expect(classifyGiftTier(200)).toBe('large');
    expect(classifyGiftTier(1000)).toBe('large');

    expect(selectSmallGiftVariant('Hoa hồng', 'rose')).toBe('revenge_combo');
    expect(selectSmallGiftVariant('Tia sét', 'zap')).toBe('lightning');
    expect(selectSmallGiftVariant('Hồi máu tim', 'heart')).toBe('heal');
    expect(selectSmallGiftVariant('Quà nhỏ', 'misc', undefined, 'revenge_combo')).toBe('lightning');
    expect(selectSmallGiftVariant('Quà nhỏ', 'misc', undefined, 'lightning')).toBe('heal');
    expect(selectSmallGiftVariant('Quà nhỏ', 'misc', undefined, 'heal')).toBe('revenge_combo');

    expect(selectLargeGiftVariant('Thiên thạch', 'm1')).toBe('meteor');
    expect(selectLargeGiftVariant('Kamehameha Beam', 'b1')).toBe('energy_beam');
    expect(selectLargeGiftVariant('Siêu quà', 'x', undefined, 'energy_beam')).toBe('meteor');
    expect(selectLargeGiftVariant('Siêu quà', 'x', undefined, 'meteor')).toBe('energy_beam');

    expect(truncateDisplayName('   ')).toBe('Khán giả');
    const longName = truncateDisplayName('TenNguoiDungRatDaiTrenTikTokLive');
    expect(longName.length).toBe(18);
    expect(longName.endsWith('…')).toBe(true);

    const store = createInteractionStore();
    expect(getMvpStatusText(store)).toBe('Chờ MVP khán giả...');

    ingestTikTokEvent(store, {
      type: 'gift',
      userId: 'mvp1',
      username: 'TenNguoiDungRatDaiTrenTikTokLive',
      giftId: 'g',
      giftName: 'Hoa hồng',
      coins: 50,
      factionHint: 'red',
    });
    expect(getMvpStatusText(store)).toBe(`${longName} (ĐỎ · 50đ)`);
  });
});

describe('SkillEngineState: Shared energy, Like triggers, and dispatchInteraction purity', () => {
  it('charges shared energy on comments/likes, breaks ties by action.faction, wraps overflow, and never mutates HP in dispatchInteraction', () => {
    const game = createGame();
    const skills = createSkillEngineState();

    // Comment boost adds 4
    const boostEvents = dispatchInteraction(
      skills,
      { kind: 'faction_boost', faction: 'blue', userId: 'u1', username: 'U1', energyDelta: 4 },
      game,
    );
    expect(boostEvents).toEqual([]);
    expect(skills.sharedEnergy).toBe(4);
    expect(skills.energyContributions).toEqual([4, 0]);

    // Bring Blue & Red to equal 50/50 -> tie goes to Red (action.faction) with HP >= 75% => speed_buff
    skills.sharedEnergy = 50;
    skills.energyContributions = [50, 0];
    const tieEvents = dispatchInteraction(
      skills,
      { kind: 'like_charge', faction: 'red', userId: 'u2', username: 'U2', likeCount: 25, energyDelta: 50 },
      game,
    );
    expect(tieEvents).toEqual([{ kind: 'shared_trigger', faction: 'red', effect: 'speed_buff' }]);
    expect(skills.sharedEnergy).toBe(0);
    expect(skills.energyContributions).toEqual([0, 0]);
    expect(skills.speedBuffs[1].active).toBe(false); // Not applied until stepSkillEngine!

    stepBoth(skills, game);
    expect(skills.speedBuffs[1].active).toBe(true);
    expect(skills.speedBuffs[1].multiplier).toBe(SPEED_BUFF_MULTIPLIER);
    expect(skills.speedBuffs[1].remainingFrames).toBe(SPEED_BUFF_DURATION_FRAMES - 1);

    // Overflow wrap-around + heal trigger when HP < 75% (750)
    game.fighters[0].hp = 500;
    skills.sharedEnergy = 90;
    skills.energyContributions = [90, 0];
    const wrapEvents = dispatchInteraction(
      skills,
      { kind: 'like_charge', faction: 'blue', userId: 'u3', username: 'U3', likeCount: 15, energyDelta: 30 },
      game,
    );
    expect(wrapEvents).toEqual([{ kind: 'shared_trigger', faction: 'blue', effect: 'heal' }]);
    expect(skills.sharedEnergy).toBe(SHARED_ENERGY_MAX - 80); // 20
    expect(game.fighters[0].hp).toBe(500); // Zero direct HP mutation in dispatchInteraction!

    const res = stepBoth(skills, game);
    expect(game.fighters[0].hp).toBe(500 + LIKE_HEAL_AMOUNT);
    expect(res.vfxTriggers.some(v => v.type === 'heal' && v.faction === 'blue')).toBe(true);
    expect(res.sfxTriggers).toContainEqual({ type: 'heal' });
  });
});

describe('Single-fighter speed buff acceleration', () => {
  it('accelerates buffed fighter movement without double-ticking game.frame/round.timer and never skips active hitbox frames', () => {
    const game = createGame();
    const skills = createSkillEngineState();
    skills.speedBuffs[0] = {
      active: true,
      remainingFrames: 120,
      multiplier: SPEED_BUFF_MULTIPLIER, // 1.25x -> +1 extra step every 4 frames
    };

    const startTimer = game.round.timer;
    const startX0 = game.fighters[0].x;
    const startX1 = game.fighters[1].x;

    // Walk forward for both fighters for 8 frames
    const walkRight: RawInput = { ...neutralInput(), right: true };
    const walkLeft: RawInput = { ...neutralInput(), left: true };
    for (let i = 0; i < 8; i++) {
      stepBoth(skills, game, [walkRight, walkLeft]);
    }

    expect(game.frame).toBe(8);
    expect(game.round.timer).toBe(startTimer - 8);
    const dist0 = game.fighters[0].x - startX0;
    const dist1 = startX1 - game.fighters[1].x;
    expect(dist0).toBeGreaterThan(dist1);

    // Verify active hitbox frames are NEVER skipped during Attack
    const atkGame = createGame();
    const atkSkills = createSkillEngineState();
    atkSkills.speedBuffs[0] = {
      active: true,
      remainingFrames: 120,
      multiplier: 2.0, // aggressive +1 per frame to stress-test active frame protection
    };
    atkGame.fighters[0].x = 400 * rules.unit;
    atkGame.fighters[1].x = 448 * rules.unit;

    const move = MOVES.standing_hp;
    const visitedFrames: number[] = [];
    stepBoth(atkSkills, atkGame, [{ ...neutralInput(), buttons: buttonBit('HP') }, neutralInput()]);
    if (atkGame.fighters[0].state === 'Attack') {
      visitedFrames.push(atkGame.fighters[0].moveFrame);
    }

    for (let i = 0; i < move.duration + 2; i++) {
      stepBoth(atkSkills, atkGame);
      if (atkGame.fighters[0].state === 'Attack') {
        visitedFrames.push(atkGame.fighters[0].moveFrame);
      }
    }

    for (let f = move.startup; f < move.startup + move.active; f++) {
      expect(visitedFrames).toContain(f);
    }
  });
});

describe('Small gifts: 7-hit Combo, Lightning Strike, and Heal', () => {
  it('executes 7-hit Revenge Combo directly in active phase without Cut-in/Impact Frame', () => {
    const game = createGame();
    const skills = createSkillEngineState();

    const events = dispatchInteraction(
      skills,
      {
        kind: 'small_skill',
        faction: 'blue',
        userId: 'u1',
        username: 'ComboFan',
        smallVariant: 'revenge_combo',
      },
      game,
    );
    expect(events).toEqual([{ kind: 'cinematic_start', skill: 'revenge_combo', faction: 'blue' }]);
    expect(skills.activeCinematic?.phase).toBe('active');
    expect(isCombatFrozenBySkill(skills)).toBe(false);

    let sparks = 0;
    const comboSteps: number[] = [];
    for (let i = 0; i < SMALL_COMBO_HITS * SMALL_COMBO_STEP_FRAMES; i++) {
      const res = stepBoth(skills, game);
      sparks += res.vfxTriggers.filter(v => v.type === 'hit_spark').length;
      for (const s of res.sfxTriggers) {
        if (s.type === 'combo_hit') comboSteps.push(s.stepIndex);
      }
    }

    expect(skills.activeCinematic).toBeNull();
    expect(sparks).toBe(7);
    expect(comboSteps).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(game.fighters[1].hp).toBe(rules.maxHealth - SMALL_COMBO_HITS * SMALL_COMBO_DAMAGE_PER_HIT);
  });

  it('executes Lightning Strike with hitstun, lethal KO resolution, and Heal clamped at 1000', () => {
    const game = createGame();
    const skills = createSkillEngineState();

    // Non-lethal lightning applies 110 damage + Hitstun
    dispatchInteraction(
      skills,
      { kind: 'small_skill', faction: 'blue', userId: 'u1', username: 'U1', smallVariant: 'lightning' },
      game,
    );
    expect(game.fighters[1].hp).toBe(1000); // not mutated in dispatch
    const res1 = stepBoth(skills, game);
    expect(game.fighters[1].hp).toBe(1000 - SMALL_LIGHTNING_DAMAGE);
    expect(game.fighters[1].state).toBe('Hitstun');
    expect(res1.vfxTriggers.some(v => v.type === 'lightning')).toBe(true);
    expect(res1.sfxTriggers).toContainEqual({ type: 'lightning' });

    // Heal clamps at maxHealth 1000
    game.fighters[0].hp = 940;
    dispatchInteraction(
      skills,
      { kind: 'small_skill', faction: 'blue', userId: 'u1', username: 'U1', smallVariant: 'heal' },
      game,
    );
    const resHeal = stepBoth(skills, game);
    expect(game.fighters[0].hp).toBe(Math.min(rules.maxHealth, 940 + SMALL_HEAL_AMOUNT));
    expect(resHeal.vfxTriggers.some(v => v.type === 'heal')).toBe(true);
    expect(resHeal.sfxTriggers).toContainEqual({ type: 'heal' });

    // Lethal lightning immediately resolves round while preserving round.timer
    game.fighters[1].hp = 80;
    const timerBefore = game.round.timer - 1; // 1 tick from step()
    dispatchInteraction(
      skills,
      { kind: 'small_skill', faction: 'blue', userId: 'u1', username: 'U1', smallVariant: 'lightning' },
      game,
    );
    const resKo = stepBoth(skills, game);
    expect(game.fighters[1].hp).toBe(0);
    expect(game.fighters[1].state).toBe('KO');
    expect(game.round.phase).toBe('roundOver');
    expect(game.round.winner).toBe(0);
    expect(game.round.timer).toBe(timerBefore);
    expect(resKo.sfxTriggers).toContainEqual({ type: 'ko' });

    // Heals during roundOver must be ignored / never resurrect KO'd fighter
    dispatchInteraction(
      skills,
      { kind: 'small_skill', faction: 'red', userId: 'u2', username: 'U2', smallVariant: 'heal' },
      game,
    );
    stepBoth(skills, game);
    expect(game.fighters[1].hp).toBe(0);
  });
});

describe('Medium gifts: 15s Super Form, bonus damage, and round/match lifecycle', () => {
  it('activates independent 900-frame Super Forms, boosts hit damage, refreshes on repeat, and persists across rounds only', () => {
    const game = createGame();
    const skills = createSkillEngineState();

    const ev = dispatchInteraction(
      skills,
      { kind: 'super_form', faction: 'blue', userId: 'vip1', username: 'SieuCapGifterVipProMax', coins: 50 },
      game,
    );
    expect(ev).toEqual([
      {
        kind: 'super_form_start',
        faction: 'blue',
        gifterName: truncateDisplayName('SieuCapGifterVipProMax'),
      },
    ]);
    expect(skills.superForms[0].active).toBe(true);
    expect(skills.superForms[0].remainingFrames).toBe(SUPER_FORM_DURATION_FRAMES);
    expect(skills.superForms[0].damageMultiplier).toBe(SUPER_FORM_DAMAGE_MULTIPLIER);
    expect(skills.superForms[0].speedMultiplier).toBe(SUPER_FORM_SPEED_MULTIPLIER);
    expect(skills.superForms[1].active).toBe(false);

    // Step 10 frames -> remainingFrames decrements
    for (let i = 0; i < 10; i++) stepBoth(skills, game);
    expect(skills.superForms[0].remainingFrames).toBe(SUPER_FORM_DURATION_FRAMES - 10);

    // Repeat gift refreshes back to 900
    dispatchInteraction(
      skills,
      { kind: 'super_form', faction: 'blue', userId: 'vip2', username: 'NewGifter', coins: 99 },
      game,
    );
    expect(skills.superForms[0].remainingFrames).toBe(SUPER_FORM_DURATION_FRAMES);
    expect(skills.superForms[0].gifterName).toBe('NewGifter');

    // Bonus damage on normal hit: standing_lp deals 30 base + round(30 * 0.35) = 11 -> 41 total
    game.fighters[0].x = 400 * rules.unit;
    game.fighters[1].x = 448 * rules.unit;
    stepBoth(skills, game, [{ ...neutralInput(), buttons: buttonBit('LP') }, neutralInput()]);
    for (let i = 1; i < MOVES.standing_lp.startup; i++) {
      stepBoth(skills, game);
    }
    expect(game.fighters[1].hp).toBe(1000 - (30 + Math.round(30 * 0.35)));

    // Preserved by resetRoundSkills, cleared by resetMatchSkills
    resetRoundSkills(skills);
    expect(skills.superForms[0].active).toBe(true);
    resetMatchSkills(skills);
    expect(skills.superForms[0].active).toBe(false);
    expect(skills.superForms[0].remainingFrames).toBe(0);
  });
});

describe('Large gifts: Cut-in, B&W Impact Frame, Energy Beam / Meteor, and Queuing', () => {
  it('progresses Cut-in -> Impact Frame -> Active, freezes combat during cut-in/impact, applies damage once, and dequeues overlapping ultimates', () => {
    const game = createGame();
    const skills = createSkillEngineState();

    dispatchInteraction(
      skills,
      {
        kind: 'ultimate_skill',
        faction: 'blue',
        userId: 'whale1',
        username: 'WhaleBlue',
        coins: 500,
        largeVariant: 'energy_beam',
      },
      game,
    );
    // Queue second ultimate from same faction (so it does NOT trigger Beam Clash)
    const qEv = dispatchInteraction(
      skills,
      {
        kind: 'ultimate_skill',
        faction: 'blue',
        userId: 'whale2',
        username: 'WhaleBlue2',
        coins: 500,
        largeVariant: 'meteor',
      },
      game,
    );
    expect(qEv).toEqual([{ kind: 'queued', actionKind: 'ultimate_skill', queueLength: 1 }]);

    // Cut-in phase (66 frames)
    expect(skills.activeCinematic?.phase).toBe('cut_in');
    expect(isCombatFrozenBySkill(skills)).toBe(true);
    let beamCharges = 0;
    let beamBlasts = 0;
    for (let i = 0; i < CUT_IN_DURATION_FRAMES; i++) {
      const r = stepBoth(skills, game);
      beamCharges += r.sfxTriggers.filter(s => s.type === 'beam_charge').length;
    }
    expect(beamCharges).toBe(1);

    // Impact frame phase (5 frames)
    expect(skills.activeCinematic?.phase).toBe('impact_frame');
    expect(isCombatFrozenBySkill(skills)).toBe(true);
    for (let i = 0; i < IMPACT_FRAME_DURATION_FRAMES; i++) {
      const r = stepBoth(skills, game);
      beamBlasts += r.sfxTriggers.filter(s => s.type === 'beam_blast').length;
    }
    expect(beamBlasts).toBe(1);

    // Active phase (48 frames), damage lands once at phaseFrame === 18
    expect(skills.activeCinematic?.phase).toBe('active');
    expect(isCombatFrozenBySkill(skills)).toBe(false);
    for (let i = 0; i < ULTIMATE_DAMAGE_FRAME; i++) {
      stepBoth(skills, game);
    }
    expect(game.fighters[1].hp).toBe(1000);
    const dmgStep = stepBoth(skills, game);
    expect(game.fighters[1].hp).toBe(1000 - ULTIMATE_BEAM_DAMAGE);
    expect(skills.activeCinematic?.damageApplied).toBe(true);
    expect(dmgStep.cameraShakes.length).toBeGreaterThan(0);
    expect(dmgStep.vfxTriggers.some(v => v.type === 'shockwave')).toBe(true);

    // Finish remaining active frames -> automatically dequeues Meteor
    for (let i = ULTIMATE_DAMAGE_FRAME + 1; i < ULTIMATE_ACTIVE_FRAMES; i++) {
      stepBoth(skills, game);
    }
    expect(skills.activeCinematic?.kind).toBe('meteor');
    expect(skills.activeCinematic?.phase).toBe('cut_in');
    expect(skills.queue.length).toBe(0);

    // Advance Meteor to completion and check total damage
    for (
      let i = 0;
      i < CUT_IN_DURATION_FRAMES + IMPACT_FRAME_DURATION_FRAMES + ULTIMATE_ACTIVE_FRAMES;
      i++
    ) {
      stepBoth(skills, game);
    }
    expect(skills.activeCinematic).toBeNull();
    expect(game.fighters[1].hp).toBe(1000 - ULTIMATE_BEAM_DAMAGE - ULTIMATE_METEOR_DAMAGE);

    // Queue cap check
    for (let i = 0; i < MAX_SKILL_QUEUE + 4; i++) {
      dispatchInteraction(
        skills,
        {
          kind: 'small_skill',
          faction: 'blue',
          userId: 'spam',
          username: 'Spam',
          smallVariant: 'revenge_combo',
        },
        game,
      );
    }
    expect(skills.queue.length).toBeLessThanOrEqual(MAX_SKILL_QUEUE);
  });
});

describe('Beam Clash (Đọ Chưởng): 3s window, queue purge, tug-of-war, and resolution', () => {
  it('initiates Beam Clash within 180 frames, purges queued first ultimate, responds to tug-of-war pushes, and damages loser', () => {
    const game = createGame();
    const skills = createSkillEngineState();

    // Blue triggers first ultimate while a revenge_combo is active (so Blue's ultimate sits in queue)
    dispatchInteraction(
      skills,
      { kind: 'small_skill', faction: 'blue', userId: 's1', username: 'S1', smallVariant: 'revenge_combo' },
      game,
    );
    dispatchInteraction(
      skills,
      { kind: 'ultimate_skill', faction: 'blue', userId: 'b1', username: 'BlueKing', coins: 300, largeVariant: 'energy_beam' },
      game,
    );
    expect(skills.queue.length).toBe(1);

    // Advance 60 frames (< 180 window)
    for (let i = 0; i < 60; i++) stepBoth(skills, game);

    // Red triggers opposing Large gift -> Beam Clash starts and purges Blue's queued ultimate!
    const clashEvents = dispatchInteraction(
      skills,
      { kind: 'ultimate_skill', faction: 'red', userId: 'r1', username: 'RedQueen', coins: 400, largeVariant: 'meteor' },
      game,
    );
    expect(clashEvents.some(e => e.kind === 'beam_clash_start')).toBe(true);
    expect(skills.queue.length).toBe(0);
    expect(skills.pendingLargeGift).toBeNull();
    expect(skills.activeCinematic?.kind).toBe('beam_clash');
    expect(skills.activeCinematic?.username).toBe('BlueKing');
    expect(skills.activeCinematic?.opposingUsername).toBe('RedQueen');
    expect(isCombatFrozenBySkill(skills)).toBe(true);

    // Advance cut_in + impact_frame into active
    for (let i = 0; i < CUT_IN_DURATION_FRAMES + IMPACT_FRAME_DURATION_FRAMES; i++) {
      stepBoth(skills, game);
    }
    expect(skills.activeCinematic?.phase).toBe('active');
    expect(game.fighters[0].x).toBeGreaterThanOrEqual(200 * rules.unit);
    expect(game.fighters[1].x).toBeLessThanOrEqual(760 * rules.unit);
    expect(game.fighters[0].facing).toBe(1);
    expect(game.fighters[1].facing).toBe(-1);

    // Tug-of-war pushes: Red pushes harder than Blue
    dispatchInteraction(
      skills,
      { kind: 'faction_boost', faction: 'blue', userId: 'c1', username: 'C1' },
      game,
    );
    expect(skills.activeCinematic?.clashBalance).toBeCloseTo(0.08, 5);

    const pushEv = dispatchInteraction(
      skills,
      { kind: 'super_form', faction: 'red', userId: 'r2', username: 'R2', coins: 50 },
      game,
    );
    expect(pushEv.some(e => e.kind === 'clash_push' && e.faction === 'red')).toBe(true);
    expect(skills.activeCinematic?.clashBalance).toBeCloseTo(-0.17, 5);

    // Push Red to -1.0 for early resolution
    for (let i = 0; i < 6; i++) {
      dispatchInteraction(
        skills,
        { kind: 'small_skill', faction: 'red', userId: 'r3', username: 'R3', smallVariant: 'heal' },
        game,
      );
    }
    expect(skills.activeCinematic?.clashBalance).toBe(-1);

    stepBoth(skills, game);
    expect(skills.activeCinematic?.phase).toBe('resolve');
    stepBoth(skills, game);
    expect(game.fighters[0].hp).toBe(1000 - BEAM_CLASH_WIN_DAMAGE);
    expect(game.fighters[1].hp).toBe(1000);

    for (let i = 0; i < BEAM_CLASH_RESOLVE_FRAMES; i++) stepBoth(skills, game);
    expect(skills.activeCinematic).toBeNull();
  });

  it('resolves a 0.00 balance Beam Clash tie by dealing draw damage to both fighters and handles double KO cleanly', () => {
    const game = createGame();
    const skills = createSkillEngineState();

    dispatchInteraction(
      skills,
      { kind: 'ultimate_skill', faction: 'blue', userId: 'b1', username: 'Blue', coins: 200 },
      game,
    );
    dispatchInteraction(
      skills,
      { kind: 'ultimate_skill', faction: 'red', userId: 'r1', username: 'Red', coins: 200 },
      game,
    );
    expect(skills.activeCinematic?.kind).toBe('beam_clash');

    // Run full cut-in + impact + 240 active frames with zero pushes
    const totalToResolve =
      CUT_IN_DURATION_FRAMES + IMPACT_FRAME_DURATION_FRAMES + BEAM_CLASH_DURATION_FRAMES;
    for (let i = 0; i < totalToResolve; i++) {
      stepBoth(skills, game);
    }
    expect(skills.activeCinematic?.phase).toBe('resolve');

    // Set both fighters to <= draw damage to verify simultaneous DOUBLE KO handling
    game.fighters[0].hp = 90;
    game.fighters[1].hp = 90;
    stepBoth(skills, game);
    expect(game.fighters[0].hp).toBe(0);
    expect(game.fighters[1].hp).toBe(0);
    expect(game.round.reason).toBe('DOUBLE KO');
    expect(game.round.phase).toBe('roundOver');

    // Separate check on non-lethal tie damage (100 each)
    const tieGame = createGame();
    const tieSkills = createSkillEngineState();
    dispatchInteraction(
      tieSkills,
      { kind: 'ultimate_skill', faction: 'blue', userId: 'b1', username: 'Blue', coins: 200 },
      tieGame,
    );
    dispatchInteraction(
      tieSkills,
      { kind: 'ultimate_skill', faction: 'red', userId: 'r1', username: 'Red', coins: 200 },
      tieGame,
    );
    for (let i = 0; i <= totalToResolve; i++) stepBoth(tieSkills, tieGame);
    expect(tieGame.fighters[0].hp).toBe(1000 - BEAM_CLASH_DRAW_DAMAGE);
    expect(tieGame.fighters[1].hp).toBe(1000 - BEAM_CLASH_DRAW_DAMAGE);
  });

  it('does not trigger Beam Clash if opposing Large gift arrives after the 180-frame window', () => {
    const game = createGame();
    const skills = createSkillEngineState();

    dispatchInteraction(
      skills,
      { kind: 'ultimate_skill', faction: 'blue', userId: 'b1', username: 'Blue', coins: 200 },
      game,
    );
    for (let i = 0; i <= BEAM_CLASH_WINDOW_FRAMES; i++) {
      stepBoth(skills, game);
    }
    expect(skills.pendingLargeGift).toBeNull();

    dispatchInteraction(
      skills,
      { kind: 'ultimate_skill', faction: 'red', userId: 'r1', username: 'Red', coins: 200 },
      game,
    );
    expect(skills.activeCinematic?.kind).toBe('energy_beam');
    expect(skills.activeCinematic?.faction).toBe('red');
  });
});
