import { describe, expect, it } from 'vitest';
import rules from '../../src/data/rules.json';
import { MOVES } from '../../src/data/schema';
import { buttonBit, neutralInput, type RawInput } from '../../src/input/types';
import { createGame, snapshot, step } from '../../src/simulation/state';
import {
  LIVE_SUMMARY_FRAMES,
  LIVE_SUMMARY_SECONDS,
  createLiveMatchState,
  stepLiveMatchState,
  type LiveFaction,
} from '../../src/live/match-loop';
import matchLoopSource from '../../src/live/match-loop.ts?raw';

function closeGame(distance = 48) {
  const game = createGame();
  game.fighters[0].x = 400 * rules.unit;
  game.fighters[1].x = (400 + distance) * rules.unit;
  return game;
}

function advanceWithLoop(
  matchState: ReturnType<typeof createLiveMatchState>,
  game: ReturnType<typeof createGame>,
  inputs: [RawInput, RawInput] = [neutralInput(), neutralInput()],
) {
  const prev = snapshot(game);
  step(game, inputs);
  return stepLiveMatchState(matchState, game, prev);
}

describe('LiveMatchState contracts & initial state', () => {
  it('matches initial state and 5-second summary constants', () => {
    const blue: LiveFaction = 'blue';
    const red: LiveFaction = 'red';
    expect([blue, red]).toEqual(['blue', 'red']);
    expect(LIVE_SUMMARY_SECONDS).toBe(5);
    expect(LIVE_SUMMARY_FRAMES).toBe(300);

    const state = createLiveMatchState();
    expect(state).toEqual({
      phase: 'fighting',
      matchNumber: 1,
      roundNumber: 1,
      factionScores: [0, 0],
      summaryWinner: null,
      summaryRoundWins: [0, 0],
      summaryCountdownFrames: 0,
      summaryDurationFrames: 300,
      stats: [
        { damageDealt: 0, hitsLanded: 0, maxCombo: 0, roundsWon: 0 },
        { damageDealt: 0, hitsLanded: 0, maxCombo: 0, roundsWon: 0 },
      ],
    });
  });
});

describe('LiveMatchState combat stat tracking', () => {
  it('tracks damageDealt, hitsLanded, and maxCombo without hitstop double-counting', () => {
    const game = closeGame();
    const matchState = createLiveMatchState();

    advanceWithLoop(matchState, game, [{ ...neutralInput(), buttons: buttonBit('LP') }, neutralInput()]);
    for (let i = 1; i < MOVES.standing_lp.startup; i++) {
      advanceWithLoop(matchState, game);
      expect(matchState.stats[0].hitsLanded).toBe(0);
    }

    // Contact frame
    advanceWithLoop(matchState, game);
    expect(matchState.stats[0]).toEqual({
      damageDealt: 30,
      hitsLanded: 1,
      maxCombo: 1,
      roundsWon: 0,
    });

    // Hitstop freeze frames should NOT double-count
    for (let i = 0; i < MOVES.standing_lp.hitstop + 5; i++) {
      advanceWithLoop(matchState, game);
    }
    expect(matchState.stats[0].hitsLanded).toBe(1);
    expect(matchState.stats[0].damageDealt).toBe(30);
    expect(matchState.stats[0].maxCombo).toBe(1);
  });

  it('tracks multi-hit combos cleanly', () => {
    const game = closeGame(60);
    const matchState = createLiveMatchState();

    const holdFwdMkHk: RawInput = {
      ...neutralInput(),
      right: true,
      buttons: buttonBit('MK') | buttonBit('HK'),
    };
    advanceWithLoop(matchState, game, [holdFwdMkHk, neutralInput()]);
    expect(game.fighters[0].moveId).toBe('tornado_spin_combo');

    for (let i = 0; i < MOVES.tornado_spin_combo.duration + 25; i++) {
      advanceWithLoop(matchState, game);
    }

    expect(matchState.stats[0].hitsLanded).toBe(2);
    expect(matchState.stats[0].damageDealt).toBeGreaterThanOrEqual(160);
    expect(matchState.stats[0].maxCombo).toBe(2);
  });

  it('captures both fighters on a simultaneous trade despite single lastContact', () => {
    const game = closeGame();
    const matchState = createLiveMatchState();

    advanceWithLoop(matchState, game, [
      { ...neutralInput(), buttons: buttonBit('LP') },
      { ...neutralInput(), buttons: buttonBit('LP') },
    ]);
    for (let i = 0; i < MOVES.standing_lp.startup; i++) {
      advanceWithLoop(matchState, game);
    }

    expect(game.lastContact?.attacker).toBe(1);
    expect(matchState.stats[0]).toEqual({
      damageDealt: 30,
      hitsLanded: 1,
      maxCombo: 1,
      roundsWon: 0,
    });
    expect(matchState.stats[1]).toEqual({
      damageDealt: 30,
      hitsLanded: 1,
      maxCombo: 1,
      roundsWon: 0,
    });
  });

  it('records 0 damage and 0 hitsLanded on blocked attacks', () => {
    const game = closeGame();
    const matchState = createLiveMatchState();
    const holdBack: RawInput = { ...neutralInput(), right: true };

    advanceWithLoop(matchState, game, [{ ...neutralInput(), buttons: buttonBit('HK') }, holdBack]);
    for (let i = 0; i < MOVES.standing_hk.duration; i++) {
      advanceWithLoop(matchState, game, [neutralInput(), holdBack]);
    }

    expect(game.fighters[1].hp).toBe(1000);
    expect(matchState.stats[0].hitsLanded).toBe(0);
    expect(matchState.stats[0].damageDealt).toBe(0);
    expect(matchState.stats[0].maxCombo).toBe(0);
  });
});

describe('LiveMatchState Best-of-3 transitions, faction scores, and summary countdown', () => {
  it('handles Round 1 -> Round 2 progression and ignores DOUBLE KO / DRAW without ending match', () => {
    const game = closeGame();
    const matchState = createLiveMatchState();

    // DOUBLE KO does not award a round win or enter summary
    game.fighters[0].hp = 30;
    game.fighters[1].hp = 30;
    advanceWithLoop(matchState, game, [
      { ...neutralInput(), buttons: buttonBit('LP') },
      { ...neutralInput(), buttons: buttonBit('LP') },
    ]);
    for (let i = 0; i < MOVES.standing_lp.startup; i++) {
      const res = advanceWithLoop(matchState, game);
      expect(res.matchCompleted).toBe(false);
    }
    expect(game.round.reason).toBe('DOUBLE KO');
    expect(matchState.phase).toBe('fighting');
    expect(matchState.factionScores).toEqual([0, 0]);

    for (let i = 0; i < MOVES.standing_lp.hitstop + rules.roundTransition; i++) {
      advanceWithLoop(matchState, game);
    }
    expect(game.round.phase).toBe('fighting');
    expect(matchState.roundNumber).toBe(1);

    // Tied timeout DRAW repeats round without ending match
    game.round.timer = 1;
    const drawRes = advanceWithLoop(matchState, game);
    expect(drawRes.matchCompleted).toBe(false);
    expect(game.round.reason).toBe('DRAW');
    expect(matchState.phase).toBe('fighting');

    for (let i = 0; i < rules.roundTransition; i++) {
      advanceWithLoop(matchState, game);
    }
    expect(game.round.phase).toBe('fighting');

    // P1 (Blue/Xanh) wins Round 1 via real KO blow
    game.fighters[0].x = 400 * rules.unit;
    game.fighters[1].x = 448 * rules.unit;
    game.fighters[1].hp = 30;
    advanceWithLoop(matchState, game, [{ ...neutralInput(), buttons: buttonBit('LP') }, neutralInput()]);
    for (let i = 0; i < MOVES.standing_lp.startup; i++) {
      advanceWithLoop(matchState, game);
    }
    expect(game.round.phase).toBe('roundOver');
    expect(matchState.stats[0].roundsWon).toBe(1);
    expect(matchState.factionScores).toEqual([0, 0]);
    expect(matchState.phase).toBe('fighting');

    const damageBeforeTransition = matchState.stats[0].damageDealt;
    for (let i = 0; i < MOVES.standing_lp.hitstop + rules.roundTransition; i++) {
      advanceWithLoop(matchState, game);
    }
    expect(matchState.roundNumber).toBe(2);
    expect(matchState.stats[0].damageDealt).toBe(damageBeforeTransition);
  });

  it('awards +1 exactly once on matchOver for Blue and Red, runs 300-frame countdown, and resets cleanly', () => {
    const game = createGame();
    const matchState = createLiveMatchState();

    // Match 1: Blue (fighter 0) wins 2 rounds
    game.fighters[1].hp = 0;
    step(game); // round 1 roundOver -> transition
    const prevR1 = snapshot(game);
    prevR1.round.phase = 'fighting';
    prevR1.fighters[1].hp = 1000;
    stepLiveMatchState(matchState, game, prevR1);
    for (let i = 0; i < rules.roundTransition; i++) {
      advanceWithLoop(matchState, game);
    }

    // Round 2 win -> matchOver
    game.fighters[1].hp = 0;
    const m1End = advanceWithLoop(matchState, game);
    expect(m1End).toEqual({ resetRequested: false, matchCompleted: true });
    expect(matchState.phase).toBe('summary');
    expect(matchState.summaryWinner).toBe(0);
    expect(matchState.summaryRoundWins).toEqual([2, 0]);
    expect(matchState.factionScores).toEqual([1, 0]);
    expect(matchState.summaryCountdownFrames).toBe(300);

    // 299 summary steps: countdown reaches 1, never double-awards score
    for (let i = 0; i < 299; i++) {
      const res = advanceWithLoop(matchState, game);
      expect(res).toEqual({ resetRequested: false, matchCompleted: false });
      expect(matchState.phase).toBe('summary');
      expect(matchState.factionScores).toEqual([1, 0]);
    }
    expect(matchState.summaryCountdownFrames).toBe(1);

    // 300th summary step: emits resetRequested and resets match stats while preserving factionScores
    const m1Reset = advanceWithLoop(matchState, game);
    expect(m1Reset).toEqual({ resetRequested: true, matchCompleted: false });
    expect(matchState.phase).toBe('fighting');
    expect(matchState.matchNumber).toBe(2);
    expect(matchState.roundNumber).toBe(1);
    expect(matchState.summaryWinner).toBeNull();
    expect(matchState.summaryRoundWins).toEqual([0, 0]);
    expect(matchState.summaryCountdownFrames).toBe(0);
    expect(matchState.factionScores).toEqual([1, 0]);
    expect(matchState.stats).toEqual([
      { damageDealt: 0, hitsLanded: 0, maxCombo: 0, roundsWon: 0 },
      { damageDealt: 0, hitsLanded: 0, maxCombo: 0, roundsWon: 0 },
    ]);

    // Deferred 1-frame reset (previous was matchOver, current reset to fighting)
    const prevBeforeReset = snapshot(game);
    step(game, [neutralInput(), neutralInput()], [{ type: 'reset' }]);
    const postResetStep = stepLiveMatchState(matchState, game, prevBeforeReset);
    expect(postResetStep).toEqual({ resetRequested: false, matchCompleted: false });
    expect(matchState.factionScores).toEqual([1, 0]);

    // Match 2: Red (fighter 1) wins 2 rounds -> factionScores becomes [1, 1]
    game.fighters[0].hp = 0;
    advanceWithLoop(matchState, game);
    for (let i = 0; i < rules.roundTransition; i++) {
      advanceWithLoop(matchState, game);
    }
    game.fighters[0].hp = 0;
    const m2End = advanceWithLoop(matchState, game);
    expect(m2End).toEqual({ resetRequested: false, matchCompleted: true });
    expect(matchState.summaryWinner).toBe(1);
    expect(matchState.summaryRoundWins).toEqual([0, 2]);
    expect(matchState.factionScores).toEqual([1, 1]);
  });

  it('handles synthetic matchOver with winner === null as draw without changing factionScores', () => {
    const matchState = createLiveMatchState();
    const prev = createGame();
    const game = snapshot(prev);
    game.round.phase = 'matchOver';
    game.round.winner = null;
    game.round.wins = [1, 1];

    const res = stepLiveMatchState(matchState, game, prev);
    expect(res).toEqual({ resetRequested: false, matchCompleted: true });
    expect(matchState.phase).toBe('summary');
    expect(matchState.summaryWinner).toBe('draw');
    expect(matchState.summaryRoundWins).toEqual([1, 1]);
    expect(matchState.factionScores).toEqual([0, 0]);
  });

  it('keeps match-loop.ts strictly in-memory without browser or storage globals', () => {
    expect(matchLoopSource).not.toMatch(/\blocalStorage\b|\bsessionStorage\b|\bwindow\b|\bdocument\b/);
  });
});
