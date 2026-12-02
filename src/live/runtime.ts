import './live.css';
import { CpuPlayer } from '../ai';
import rules from '../data/rules.json';
import { neutralInput, type RawInput } from '../input/types';
import { FixedLoop } from '../platform/loop';
import { readPalette } from '../platform/theme';
import { HitFeedback } from '../render/feedback';
import { createGame, snapshot, step } from '../simulation/state';
import { createDynamicCamera, stepDynamicCamera } from './camera';
import {
  formatCountdownText,
  formatMatchLabel,
  formatRoundLabel,
  formatSummaryWinner,
  liveMarkup,
  resolveLiveOptions,
} from './markup';
import { createLiveMatchState, stepLiveMatchState } from './match-loop';
import { renderLive } from './render';

export async function startLiveMode(): Promise<void> {
  const options = resolveLiveOptions(window.location.search);
  document.documentElement.dataset.theme = options.theme;
  document.documentElement.lang = 'vi';
  document.title = 'Stickman Fighter — TikTok LIVE';
  const pageColor = getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', pageColor);
  const palette = readPalette();

  const appContainer = document.querySelector<HTMLDivElement>('#app')!;
  appContainer.innerHTML = liveMarkup;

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
    [...query('[data-live-pips="0"]').children] as HTMLElement[],
    [...query('[data-live-pips="1"]').children] as HTMLElement[],
  ];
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
  const matchSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0] || 1;
  const resetCpus = (): void => {
    cpus[0].reset(matchSeed());
    cpus[1].reset(matchSeed());
  };
  resetCpus();

  const feedback = new HitFeedback();
  feedback.reset(game);
  let camera = createDynamicCamera();
  const matchState = createLiveMatchState();
  const loop = new FixedLoop(rules.hz, { pauseOnSuspend: false });

  function runFrame(): void {
    previous = snapshot(game);
    const inputs: [RawInput, RawInput] =
      matchState.phase === 'fighting' && game.round.phase === 'fighting'
        ? [cpus[0].next(game), cpus[1].next(game)]
        : [neutralInput(), neutralInput()];

    step(game, inputs);
    feedback.update(game, previous);

    if (previous.round.phase !== 'fighting' && game.round.phase === 'fighting') {
      previous = snapshot(game);
      feedback.reset(game);
    }

    const outcome = stepLiveMatchState(matchState, game, previous);
    if (outcome.resetRequested) {
      step(game, [neutralInput(), neutralInput()], [{ type: 'reset' }]);
      resetCpus();
      feedback.reset(game);
      camera = createDynamicCamera();
      previous = snapshot(game);
    }

    stepDynamicCamera(camera, game, previous, 1);
  }

  const cachedText = new Map<string, string>();
  const cachedDataset = new Map<string, string>();
  const cachedPipState: [boolean[], boolean[]] = [
    Array.from({ length: rules.winsRequired }, () => false),
    Array.from({ length: rules.winsRequired }, () => false),
  ];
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

  function updateHud(): void {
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

      const stats = matchState.stats[id];
      setText(`stat-${id}-dmg`, statEls[id][0], String(stats.damageDealt));
      setText(`stat-${id}-hits`, statEls[id][1], String(stats.hitsLanded));
      setText(`stat-${id}-combo`, statEls[id][2], String(stats.maxCombo));
    }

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
    setData('scoreBlue', String(matchState.factionScores[0]));
    setData('scoreRed', String(matchState.factionScores[1]));
    setData('countdown', String(countdownSeconds));
    setData('camX', camera.x.toFixed(2));
    setData('camY', camera.y.toFixed(2));
    setData('camZoom', camera.zoom.toFixed(4));
    setData('camShake', Math.hypot(camera.shakeOffsetX, camera.shakeOffsetY).toFixed(2));
  }

  function frame(time: number): void {
    const alpha = loop.advance(time, runFrame);
    renderLive(
      canvas,
      game,
      previous,
      alpha,
      palette,
      camera,
      feedback.levels,
      feedback.koFrames,
      options.stage,
    );
    updateHud();
    requestAnimationFrame(frame);
  }

  renderLive(
    canvas,
    game,
    previous,
    1,
    palette,
    camera,
    feedback.levels,
    feedback.koFrames,
    options.stage,
  );
  updateHud();
  requestAnimationFrame(frame);
}
