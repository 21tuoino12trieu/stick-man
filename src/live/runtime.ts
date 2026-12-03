import './live.css';
import { CpuPlayer } from '../ai';
import rules from '../data/rules.json';
import { neutralInput, type RawInput } from '../input/types';
import { FixedLoop } from '../platform/loop';
import { readPalette } from '../platform/theme';
import { HitFeedback } from '../render/feedback';
import { STAGE_IDS, STAGE_VIEW, isStageId, type StageId } from '../render/stages';
import { createGame, snapshot, step } from '../simulation/state';
import { connectLiveBridge, resolveBridgeUrl } from './bridge';
import { createDynamicCamera, stepDynamicCamera, triggerCameraShake } from './camera';
import {
  createInteractionStore,
  getMvpStatusText,
  ingestTikTokEvent,
  type InteractionAction,
  type TikTokLiveEvent,
} from './interactions';
import {
  buildLiveMarkup,
  formatCountdownText,
  formatMatchLabel,
  formatRoundLabel,
  formatSummaryWinner,
  isTestMode,
  resolveLiveOptions,
} from './markup';
import { createLiveMatchState, stepLiveMatchState, type LiveFaction } from './match-loop';
import { renderLive } from './render';
import { LiveSfxEngine } from './sfx';
import {
  createSkillEngineState,
  dispatchInteraction,
  isCombatFrozenBySkill,
  resetMatchSkills,
  resetRoundSkills,
  stepSkillEngine,
  type ActiveCinematicSkill,
} from './skills';
import {
  LIVE_HYPE_AI_PROFILE,
  createLiveHypeState,
  resetRoundHypeState,
  shouldStepSimulationForDrama,
  stepAutoClimax,
  stepFlashDash,
  triggerKoDrama,
} from './hype';
import { LiveCombatJuice } from './juice';
import { LiveVfxEngine, type VfxCinematicView, type VfxFighterSnapshot } from './vfx';

const MAX_PENDING_INTERACTIONS = 64;

function buildVfxCinematicView(active: ActiveCinematicSkill | null): VfxCinematicView | null {
  if (!active) return null;
  const total = Math.max(1, active.totalPhaseFrames);
  return {
    kind: active.kind,
    phase: active.phase,
    progress: Math.max(0, Math.min(1, active.phaseFrame / total)),
    faction: active.faction,
    username: active.username,
    avatarUrl: active.avatarUrl,
    opposingUsername: active.opposingUsername,
    opposingAvatarUrl: active.opposingAvatarUrl,
    skillTitle: active.skillTitle,
    clashBalance: active.clashBalance,
  };
}

export async function startLiveMode(): Promise<void> {
  const options = resolveLiveOptions(window.location.search);
  const testMode = isTestMode(window.location.search);
  document.documentElement.dataset.theme = options.theme;
  document.documentElement.lang = 'vi';
  document.title = 'Stickman Fighter — TikTok LIVE';
  const pageColor = getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', pageColor);
  const palette = readPalette();

  const appContainer = document.querySelector<HTMLDivElement>('#app')!;
  appContainer.innerHTML = buildLiveMarkup(testMode);

  const liveRoot = document.getElementById('live-app') as HTMLDivElement;
  const canvas = document.getElementById('live-canvas') as HTMLCanvasElement;

  const query = <T extends HTMLElement = HTMLElement>(selector: string): T =>
    liveRoot.querySelector<T>(selector)!;

  const matchEl = query('[data-live-match]');
  const scoreBlueEl = query('[data-live-score-blue]');
  const scoreRedEl = query('[data-live-score-red]');
  const roundLabelEl = query('[data-live-round-label]');
  const timerEl = query('[data-live-timer]');
  const hpTextEls: [HTMLElement, HTMLElement] = [
    query('[data-live-hp-text="0"]'),
    query('[data-live-hp-text="1"]'),
  ];
  const hpBarEls: [HTMLElement, HTMLElement] = [
    query('[data-live-hp-bar="0"]'),
    query('[data-live-hp-bar="1"]'),
  ];
  const hpTracks: [HTMLElement, HTMLElement] = [
    hpBarEls[0].parentElement!,
    hpBarEls[1].parentElement!,
  ];
  const pipEls: [HTMLElement[], HTMLElement[]] = [
    [...liveRoot.querySelectorAll<HTMLElement>('[data-live-pips="0"] .live-pip')],
    [...liveRoot.querySelectorAll<HTMLElement>('[data-live-pips="1"] .live-pip')],
  ];
  const superBadgeEls: [HTMLElement, HTMLElement] = [
    query('[data-live-super="0"]'),
    query('[data-live-super="1"]'),
  ];
  const superNameEls: [HTMLElement, HTMLElement] = [
    query('[data-live-super-name="0"]'),
    query('[data-live-super-name="1"]'),
  ];
  const superTimeEls: [HTMLElement, HTMLElement] = [
    query('[data-live-super-time="0"]'),
    query('[data-live-super-time="1"]'),
  ];
  const energyTrackEl = query('[data-live-energy-track]');
  const energyFillEl = query('[data-live-energy-fill]');
  const energyTextEl = query('[data-live-energy-text]');
  const mvpStatusEl = query('[data-live-mvp-status]');
  const statEls: [[HTMLElement, HTMLElement, HTMLElement], [HTMLElement, HTMLElement, HTMLElement]] = [
    [
      query('[data-live-stat="0-damage"]'),
      query('[data-live-stat="0-hits"]'),
      query('[data-live-stat="0-combo"]'),
    ],
    [
      query('[data-live-stat="1-damage"]'),
      query('[data-live-stat="1-hits"]'),
      query('[data-live-stat="1-combo"]'),
    ],
  ];
  const summaryEl = query('[data-live-summary]');
  const summaryTitleEl = query('[data-live-summary-title]');
  const summaryRoundsEl = query('[data-live-summary-rounds]');
  const summarySessionEl = query('[data-live-summary-session]');
  const summaryCountdownEl = query('[data-live-summary-countdown]');

  let lastScale = '';
  function applyViewportScale(): void {
    const scale = Math.min(window.innerWidth / 1080, window.innerHeight / 1920);
    const next = Math.abs(scale - 1) < 1e-4 ? '' : `scale(${scale.toFixed(6)})`;
    if (next !== lastScale) {
      lastScale = next;
      liveRoot.style.transform = next;
    }
  }
  applyViewportScale();
  window.addEventListener('resize', applyViewportScale);

  const game = createGame();
  let previous = snapshot(game);
  const cpus: [CpuPlayer, CpuPlayer] = [new CpuPlayer('hard', 0), new CpuPlayer('hard', 1)];
  cpus[0].setProfile(LIVE_HYPE_AI_PROFILE);
  cpus[1].setProfile(LIVE_HYPE_AI_PROFILE);
  const matchSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0] || 1;
  const resetCpus = (): void => {
    cpus[0].reset(matchSeed());
    cpus[1].reset(matchSeed());
  };
  resetCpus();

  const feedback = new HitFeedback();
  feedback.reset(game);
  let currentStage: StageId = options.stage;
  let camera = createDynamicCamera();
  const matchState = createLiveMatchState();
  const interactionStore = createInteractionStore();
  const skills = createSkillEngineState();
  const hype = createLiveHypeState(matchSeed());
  const juice = new LiveCombatJuice();
  const vfx = new LiveVfxEngine();
  const sfx = new LiveSfxEngine();
  const pendingInteractions: InteractionAction[] = [];
  let autoClimaxEnabled = !testMode;
  let adminResetPending = false;
  const loop = new FixedLoop(rules.hz, { pauseOnSuspend: false });

  const bridgeUrl = resolveBridgeUrl(window.location.search, window.location);
  if (bridgeUrl) {
    connectLiveBridge(bridgeUrl, {
      onEvent: event => {
        sfx.unlock();
        enqueueTikTokEvent(event);
      },
      onCommand: command => {
        switch (command.type) {
          case 'set_stage':
            if (isStageId(command.stage)) {
              currentStage = command.stage;
            }
            break;
          case 'next_stage':
            currentStage = STAGE_IDS[(STAGE_IDS.indexOf(currentStage) + 1) % STAGE_IDS.length];
            break;
          case 'reset_match':
            adminResetPending = true;
            break;
          case 'toggle_mute':
            sfx.setMuted(!sfx.isMuted());
            break;
          case 'set_auto_climax':
            autoClimaxEnabled = Boolean(command.enabled);
            break;
        }
      },
    });
  }

  function enqueueInteraction(action: InteractionAction): void {
    if (pendingInteractions.length >= MAX_PENDING_INTERACTIONS) {
      pendingInteractions.shift();
    }
    pendingInteractions.push(action);
  }

  function enqueueTikTokEvent(event: TikTokLiveEvent): void {
    const action = ingestTikTokEvent(interactionStore, event);
    if (action) {
      enqueueInteraction(action);
    }
  }

  function buildVfxSnapshots(): [VfxFighterSnapshot, VfxFighterSnapshot] {
    const f0 = game.fighters[0];
    const f1 = game.fighters[1];
    return [
      {
        id: 0,
        worldX: f0.x / rules.unit,
        worldY: STAGE_VIEW.ground + f0.y / rules.unit,
        facing: f0.state === 'Attack' ? f0.attackFacing : f0.facing,
        color: palette.p1,
        superForm: skills.superForms[0].active,
        speedBuff: skills.speedBuffs[0].active,
      },
      {
        id: 1,
        worldX: f1.x / rules.unit,
        worldY: STAGE_VIEW.ground + f1.y / rules.unit,
        facing: f1.state === 'Attack' ? f1.attackFacing : f1.facing,
        color: palette.p2,
        superForm: skills.superForms[1].active,
        speedBuff: skills.speedBuffs[1].active,
      },
    ];
  }

  function factionColor(faction: LiveFaction): string {
    return faction === 'blue' ? palette.p1 : palette.p2;
  }

  if (testMode) {
    let simFaction: LiveFaction = 'blue';
    const factionButtons = liveRoot.querySelectorAll<HTMLButtonElement>('[data-sim-faction]');
    const updateFactionButtons = (): void => {
      for (const btn of factionButtons) {
        const active = btn.dataset.simFaction === simFaction;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    };

    for (const btn of factionButtons) {
      btn.addEventListener('click', () => {
        sfx.unlock();
        const target = btn.dataset.simFaction;
        if (target === 'blue' || target === 'red') {
          simFaction = target;
          updateFactionButtons();
        }
      });
    }

    const muteBtn = liveRoot.querySelector<HTMLButtonElement>('[data-sim-action="toggle-mute"]');
    const actionButtons = liveRoot.querySelectorAll<HTMLButtonElement>('[data-sim-action]');
    for (const btn of actionButtons) {
      btn.addEventListener('click', () => {
        sfx.unlock();
        const action = btn.dataset.simAction;
        const targetName = simFaction === 'blue' ? 'Khán giả Xanh' : 'Khán giả Đỏ';

        switch (action) {
          case 'comment-blue':
            enqueueTikTokEvent({
              type: 'comment',
              userId: 'sim-blue-fan',
              username: 'Fan Phe Xanh',
              text: '2',
            });
            break;
          case 'comment-red':
            enqueueTikTokEvent({
              type: 'comment',
              userId: 'sim-red-fan',
              username: 'Fan Phe Đỏ',
              text: '1',
            });
            break;
          case 'like-burst':
            enqueueTikTokEvent({
              type: 'like',
              userId: `sim-like-${simFaction}`,
              username: targetName,
              count: 13,
              factionHint: simFaction,
            });
            break;
          case 'like-full':
            enqueueTikTokEvent({
              type: 'like',
              userId: `sim-like-${simFaction}`,
              username: targetName,
              count: 50,
              factionHint: simFaction,
            });
            break;
          case 'small-combo':
            enqueueTikTokEvent({
              type: 'gift',
              userId: `sim-gift-${simFaction}`,
              username: targetName,
              giftId: 'rose',
              giftName: 'Hoa hồng',
              coins: 1,
              factionHint: simFaction,
              variantHint: 'revenge_combo',
            });
            break;
          case 'small-lightning':
            enqueueTikTokEvent({
              type: 'gift',
              userId: `sim-gift-${simFaction}`,
              username: targetName,
              giftId: 'lightning',
              giftName: 'Sét đánh',
              coins: 5,
              factionHint: simFaction,
              variantHint: 'lightning',
            });
            break;
          case 'small-heal':
            enqueueTikTokEvent({
              type: 'gift',
              userId: `sim-gift-${simFaction}`,
              username: targetName,
              giftId: 'heal',
              giftName: 'Hồi máu',
              coins: 5,
              factionHint: simFaction,
              variantHint: 'heal',
            });
            break;
          case 'medium-super':
            enqueueTikTokEvent({
              type: 'gift',
              userId: `sim-super-${simFaction}`,
              username: simFaction === 'blue' ? 'Siêu Sao Xanh' : 'Siêu Sao Đỏ',
              giftId: 'super_aura',
              giftName: 'Super Form Aura',
              coins: 50,
              factionHint: simFaction,
            });
            break;
          case 'large-beam':
            enqueueTikTokEvent({
              type: 'gift',
              userId: `sim-ult-${simFaction}`,
              username: simFaction === 'blue' ? 'Đại Gia Xanh' : 'Đại Gia Đỏ',
              giftId: 'energy_beam',
              giftName: 'Tia Năng Lượng',
              coins: 300,
              factionHint: simFaction,
              variantHint: 'energy_beam',
            });
            break;
          case 'large-meteor':
            enqueueTikTokEvent({
              type: 'gift',
              userId: `sim-ult-${simFaction}`,
              username: simFaction === 'blue' ? 'Đại Gia Xanh' : 'Đại Gia Đỏ',
              giftId: 'meteor',
              giftName: 'Thiên Thạch',
              coins: 500,
              factionHint: simFaction,
              variantHint: 'meteor',
            });
            break;
          case 'beam-clash':
            enqueueTikTokEvent({
              type: 'gift',
              userId: 'sim-clash-blue',
              username: 'Đại Gia Xanh',
              giftId: 'energy_beam',
              giftName: 'Tia Năng Lượng',
              coins: 300,
              factionHint: 'blue',
              variantHint: 'energy_beam',
            });
            enqueueTikTokEvent({
              type: 'gift',
              userId: 'sim-clash-red',
              username: 'Đại Gia Đỏ',
              giftId: 'energy_beam',
              giftName: 'Tia Năng Lượng',
              coins: 300,
              factionHint: 'red',
              variantHint: 'energy_beam',
            });
            break;
          case 'toggle-mute':
            sfx.setMuted(!sfx.isMuted());
            if (muteBtn) {
              const muted = sfx.isMuted();
              muteBtn.textContent = muted ? 'Âm thanh: Tắt' : 'Âm thanh: Bật';
              muteBtn.setAttribute('aria-pressed', String(muted));
            }
            break;
        }
      });
    }
  }

  function runFrame(): void {
    const stepSim = shouldStepSimulationForDrama(hype);
    if (stepSim) {
      previous = snapshot(game);

      const inputs: [RawInput, RawInput] =
        matchState.phase === 'fighting' &&
        game.round.phase === 'fighting' &&
        !isCombatFrozenBySkill(skills)
          ? [cpus[0].next(game), cpus[1].next(game)]
          : [neutralInput(), neutralInput()];

      step(game, inputs);
    }

    const dashEvent = stepSim ? stepFlashDash(hype, game, skills) : null;
    if (dashEvent) {
      const dashColor = factionColor(dashEvent.faction);
      juice.spawnFlashDash(dashEvent.fromX, dashEvent.toX, dashEvent.y, dashColor);
      vfx.emit({
        type: 'shockwave',
        x: dashEvent.toX,
        y: dashEvent.y - 54,
        color: dashColor,
        maxRadius: 48,
      });
      triggerCameraShake(camera, 4, 5);
      sfx.playHit(false);
    }

    const queued = pendingInteractions.splice(0);
    if (matchState.phase === 'fighting') {
      for (const action of queued) {
        dispatchInteraction(skills, action, game);
      }
      if (queued.length === 0 && stepSim) {
        const autoActions = stepAutoClimax(hype, game, skills, autoClimaxEnabled);
        for (const autoAction of autoActions) {
          dispatchInteraction(skills, autoAction, game);
        }
      }
    }

    const skillResult = stepSkillEngine(skills, game, previous);
    if (stepSim) {
      feedback.update(game, previous);
    }

    if (previous.round.phase !== 'fighting' && game.round.phase === 'fighting') {
      previous = snapshot(game);
      feedback.reset(game);
      resetRoundSkills(skills);
      resetRoundHypeState(hype);
    }

    const outcome = stepLiveMatchState(matchState, game, previous);
    if (outcome.resetRequested || adminResetPending) {
      const wasAdminReset = adminResetPending;
      adminResetPending = false;
      step(game, [neutralInput(), neutralInput()], [{ type: 'reset' }]);
      resetCpus();
      feedback.reset(game);
      if (!wasAdminReset) {
        currentStage = STAGE_IDS[(STAGE_IDS.indexOf(currentStage) + 1) % STAGE_IDS.length];
      }
      camera = createDynamicCamera();
      resetMatchSkills(skills);
      resetRoundHypeState(hype);
      juice.reset();
      vfx.reset();
      previous = snapshot(game);
    }

    for (const shake of skillResult.cameraShakes) {
      triggerCameraShake(camera, shake.intensity, shake.frames);
    }
    stepDynamicCamera(camera, game, previous, 1);

    for (const trigger of skillResult.vfxTriggers) {
      switch (trigger.type) {
        case 'hit_spark':
          vfx.emit({
            type: 'hit_spark',
            x: trigger.x,
            y: trigger.y,
            color: factionColor(trigger.faction),
            count: trigger.count,
            heavy: trigger.heavy,
          });
          break;
        case 'heal':
          vfx.emit({
            type: 'heal',
            x: trigger.x,
            y: trigger.y,
            color: palette.hurt,
          });
          break;
        case 'lightning':
          vfx.emit({
            type: 'lightning',
            x: trigger.x,
            groundY: trigger.groundY,
            color: palette.special,
          });
          break;
        case 'shockwave':
          vfx.emit({
            type: 'shockwave',
            x: trigger.x,
            y: trigger.y,
            color: factionColor(trigger.faction),
            maxRadius: trigger.maxRadius,
          });
          break;
      }
    }

    let emittedCombatKO = false;
    if (stepSim && previous.round.phase === 'fighting') {
      const contact = game.lastContact;
      if (contact && contact.frame !== previous.lastContact?.frame) {
        const attacker = game.fighters[contact.attacker];
        const defender = game.fighters[contact.defender];
        const hitX = defender.x / rules.unit;
        const hitY = STAGE_VIEW.ground + defender.y / rules.unit - 54;
        const attackerColor = factionColor(contact.attacker === 0 ? 'blue' : 'red');
        if (!contact.blocked) {
          const hpDrop = Math.max(0, previous.fighters[contact.defender].hp - defender.hp);
          const heavy = game.hitstop >= 11 || hpDrop >= 65;
          vfx.emit({
            type: 'hit_spark',
            x: hitX,
            y: hitY,
            color: attackerColor,
            count: heavy ? 18 : 10,
            heavy,
          });
          juice.spawnSlashArc(hitX, hitY, attacker.facing, attackerColor, heavy);
          if (hpDrop > 0) {
            juice.spawnDamagePopup(hitX, hitY - 22, hpDrop, attackerColor, heavy, defender.comboCount);
          }
          if (heavy) {
            vfx.emit({
              type: 'shockwave',
              x: hitX,
              y: hitY,
              color: attackerColor,
              maxRadius: 86,
            });
            triggerCameraShake(camera, 11, 8);
          }
          sfx.playHit(heavy);
        } else {
          vfx.emit({
            type: 'hit_spark',
            x: hitX,
            y: hitY,
            color: palette.push,
            count: 6,
            heavy: false,
          });
          juice.spawnLabelPopup(hitX, hitY - 18, 'ĐỠ!', palette.push, false);
          sfx.playHit(false);
        }
      }

      if (
        (previous.fighters[0].state !== 'KO' && game.fighters[0].state === 'KO') ||
        (previous.fighters[1].state !== 'KO' && game.fighters[1].state === 'KO')
      ) {
        emittedCombatKO = true;
        const koFighter = game.fighters[0].state === 'KO' ? game.fighters[0] : game.fighters[1];
        const koX = koFighter.x / rules.unit;
        const koY = STAGE_VIEW.ground + koFighter.y / rules.unit - 54;
        triggerKoDrama(hype);
        triggerCameraShake(camera, 18, 16);
        vfx.emit({
          type: 'shockwave',
          x: koX,
          y: koY,
          color: '#fef08a',
          maxRadius: 165,
        });
        juice.spawnLabelPopup(koX, koY - 36, 'K.O.!', '#fef08a', true);
      }
    }

    const maxCombo = Math.max(game.fighters[0].comboCount, game.fighters[1].comboCount);
    const anySuper = skills.superForms[0].active || skills.superForms[1].active;
    juice.step(anySuper, maxCombo, hype.koSlowMoFrames > 0 || hype.koImpactFrames > 0);
    vfx.step(buildVfxSnapshots(), buildVfxCinematicView(skills.activeCinematic), game.frame);

    let skillKoPlayed = false;
    for (const trigger of skillResult.sfxTriggers) {
      switch (trigger.type) {
        case 'hit':
          sfx.playHit(trigger.heavy);
          break;
        case 'combo_hit':
          sfx.playComboHit(trigger.stepIndex);
          break;
        case 'heal':
          sfx.playHeal();
          break;
        case 'lightning':
          sfx.playLightning();
          break;
        case 'transform':
          sfx.playTransform();
          break;
        case 'beam_charge':
          sfx.playBeamCharge();
          break;
        case 'beam_blast':
          sfx.playBeamBlast();
          break;
        case 'meteor':
          sfx.playMeteor();
          break;
        case 'beam_clash':
          sfx.playBeamClash();
          break;
        case 'ko':
          skillKoPlayed = true;
          sfx.playKO();
          break;
      }
    }
    if (emittedCombatKO && !skillKoPlayed) {
      sfx.playKO();
    }
  }

  const cachedText = new Map<string, string>();
  const cachedDataset = new Map<string, string>();
  const cachedPipState: [boolean[], boolean[]] = [
    Array.from({ length: rules.winsRequired }, () => false),
    Array.from({ length: rules.winsRequired }, () => false),
  ];
  const cachedSuperHidden: [boolean, boolean] = [true, true];
  let cachedSummaryHidden = true;

  const setText = (key: string, el: HTMLElement, value: string): void => {
    if (cachedText.get(key) !== value) {
      cachedText.set(key, value);
      el.textContent = value;
    }
  };

  const setData = (key: string, value: string): void => {
    if (cachedDataset.get(key) !== value) {
      cachedDataset.set(key, value);
      liveRoot.dataset[key] = value;
    }
  };

  function updateHud(frameWorkMs?: number): void {
    setText('match', matchEl, formatMatchLabel(matchState.matchNumber));
    setText('scoreBlue', scoreBlueEl, String(matchState.factionScores[0]));
    setText('scoreRed', scoreRedEl, String(matchState.factionScores[1]));
    setText('roundLabel', roundLabelEl, formatRoundLabel(matchState.roundNumber));
    setText('timer', timerEl, String(Math.ceil(game.round.timer / rules.hz)).padStart(2, '0'));

    for (const id of [0, 1] as const) {
      const fighter = game.fighters[id];
      const hpText = `${fighter.hp} / ${rules.maxHealth}`;
      const hpWidth = `${(fighter.hp / rules.maxHealth) * 100}%`;
      const hpValue = String(fighter.hp);

      setText(`hpText-${id}`, hpTextEls[id], hpText);
      if (cachedText.get(`hpWidth-${id}`) !== hpWidth) {
        cachedText.set(`hpWidth-${id}`, hpWidth);
        hpBarEls[id].style.width = hpWidth;
      }
      if (cachedText.get(`hpNow-${id}`) !== hpValue) {
        cachedText.set(`hpNow-${id}`, hpValue);
        hpTracks[id].setAttribute('aria-valuenow', hpValue);
      }

      const wins = game.round.wins[id];
      for (let i = 0; i < pipEls[id].length; i++) {
        const won = wins > i;
        if (cachedPipState[id][i] !== won) {
          cachedPipState[id][i] = won;
          pipEls[id][i].classList.toggle('won', won);
        }
      }

      const sf = skills.superForms[id];
      const superHidden = !sf.active;
      if (cachedSuperHidden[id] !== superHidden) {
        cachedSuperHidden[id] = superHidden;
        superBadgeEls[id].hidden = superHidden;
      }
      const superSecs = sf.active ? Math.max(1, Math.ceil(sf.remainingFrames / rules.hz)) : 0;
      if (sf.active) {
        setText(`superName-${id}`, superNameEls[id], sf.gifterName);
        setText(`superTime-${id}`, superTimeEls[id], `${superSecs}s`);
      }
      setData(id === 0 ? 'superBlue' : 'superRed', String(superSecs));

      const stats = matchState.stats[id];
      setText(`stat-${id}-dmg`, statEls[id][0], String(stats.damageDealt));
      setText(`stat-${id}-hits`, statEls[id][1], String(stats.hitsLanded));
      setText(`stat-${id}-combo`, statEls[id][2], String(stats.maxCombo));
    }

    const energyInt = Math.max(0, Math.min(99, Math.floor(skills.sharedEnergy)));
    const energyPct = Math.max(0, Math.min(100, Math.round(skills.sharedEnergy)));
    const energyWidth = `${energyPct}%`;
    const energyValue = String(energyPct);
    setText('energyText', energyTextEl, energyWidth);
    if (cachedText.get('energyWidth') !== energyWidth) {
      cachedText.set('energyWidth', energyWidth);
      energyFillEl.style.width = energyWidth;
    }
    if (cachedText.get('energyNow') !== energyValue) {
      cachedText.set('energyNow', energyValue);
      energyTrackEl.setAttribute('aria-valuenow', energyValue);
    }

    setText('mvpStatus', mvpStatusEl, getMvpStatusText(interactionStore));

    const isSummary = matchState.phase === 'summary';
    const summaryHidden = !isSummary;
    if (cachedSummaryHidden !== summaryHidden) {
      cachedSummaryHidden = summaryHidden;
      summaryEl.hidden = summaryHidden;
    }

    const countdownSeconds = isSummary
      ? Math.ceil(matchState.summaryCountdownFrames / rules.hz)
      : 0;

    if (isSummary) {
      setText('summaryTitle', summaryTitleEl, formatSummaryWinner(matchState.summaryWinner));
      setText(
        'summaryRounds',
        summaryRoundsEl,
        `Tỉ số hiệp: XANH ${matchState.summaryRoundWins[0]} - ${matchState.summaryRoundWins[1]} ĐỎ`,
      );
      setText(
        'summarySession',
        summarySessionEl,
        `Điểm phiên: XANH ${matchState.factionScores[0]} - ${matchState.factionScores[1]} ĐỎ`,
      );
      setText('summaryCountdown', summaryCountdownEl, formatCountdownText(countdownSeconds));
    }

    setData('ready', 'true');
    setData('frame', String(game.frame));
    setData('round', String(matchState.roundNumber));
    setData('phase', isSummary ? 'summary' : game.round.phase);
    setData('match', String(matchState.matchNumber));
    setData('stage', currentStage);
    setData('scoreBlue', String(matchState.factionScores[0]));
    setData('scoreRed', String(matchState.factionScores[1]));
    setData('countdown', String(countdownSeconds));
    setData('camX', camera.x.toFixed(2));
    setData('camY', camera.y.toFixed(2));
    setData('camZoom', camera.zoom.toFixed(4));
    setData('camShake', Math.hypot(camera.shakeOffsetX, camera.shakeOffsetY).toFixed(2));
    setData('sharedEnergy', String(energyInt));
    setData('activeSkill', skills.activeCinematic?.kind ?? '');
    setData('skillPhase', skills.activeCinematic?.phase ?? '');
    setData('clashBalance', (skills.activeCinematic?.clashBalance ?? 0).toFixed(2));
    setData('vfxParticles', String(vfx.getActiveParticleCount()));
    if (frameWorkMs !== undefined) {
      setData('frameMs', frameWorkMs.toFixed(2));
    }
  }

  function renderCurrentFrame(alpha: number): void {
    renderLive(
      canvas,
      game,
      previous,
      alpha,
      palette,
      camera,
      feedback.levels,
      feedback.koFrames,
      currentStage,
      {
        engine: vfx,
        juice,
        koImpactActive: hype.koImpactFrames > 0,
        superForms: [skills.superForms[0].active, skills.superForms[1].active],
        speedBuffs: [skills.speedBuffs[0].active, skills.speedBuffs[1].active],
        cinematic: buildVfxCinematicView(skills.activeCinematic),
      },
    );
  }

  function frame(time: number): void {
    const workStart = performance.now();
    const alpha = loop.advance(time, runFrame);
    renderCurrentFrame(alpha);
    updateHud();
    const frameWorkMs = performance.now() - workStart;
    setData('frameMs', frameWorkMs.toFixed(2));
    requestAnimationFrame(frame);
  }

  const bootStart = performance.now();
  renderCurrentFrame(1);
  updateHud(performance.now() - bootStart);
  requestAnimationFrame(frame);
}
