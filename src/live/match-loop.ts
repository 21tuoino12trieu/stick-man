import type { GameState } from '../simulation/types';

export type LiveFaction = 'blue' | 'red';

export interface FighterRoundStats {
  damageDealt: number;
  hitsLanded: number;
  maxCombo: number;
  roundsWon: number;
}

export interface LiveMatchState {
  phase: 'fighting' | 'summary';
  matchNumber: number;
  roundNumber: number;
  factionScores: [number, number];
  summaryWinner: 0 | 1 | 'draw' | null;
  summaryRoundWins: [number, number];
  summaryCountdownFrames: number;
  summaryDurationFrames: number;
  stats: [FighterRoundStats, FighterRoundStats];
}

export const LIVE_SUMMARY_SECONDS = 5;
export const LIVE_SUMMARY_FRAMES = 300;

function createEmptyFighterStats(): FighterRoundStats {
  return {
    damageDealt: 0,
    hitsLanded: 0,
    maxCombo: 0,
    roundsWon: 0,
  };
}

export function createLiveMatchState(): LiveMatchState {
  return {
    phase: 'fighting',
    matchNumber: 1,
    roundNumber: 1,
    factionScores: [0, 0],
    summaryWinner: null,
    summaryRoundWins: [0, 0],
    summaryCountdownFrames: 0,
    summaryDurationFrames: LIVE_SUMMARY_FRAMES,
    stats: [createEmptyFighterStats(), createEmptyFighterStats()],
  };
}

export function stepLiveMatchState(
  state: LiveMatchState,
  game: GameState,
  previous: GameState,
): { resetRequested: boolean; matchCompleted: boolean } {
  if (state.phase === 'summary') {
    state.summaryCountdownFrames = Math.max(0, state.summaryCountdownFrames - 1);
    if (state.summaryCountdownFrames <= 0) {
      state.phase = 'fighting';
      state.matchNumber += 1;
      state.roundNumber = 1;
      state.summaryWinner = null;
      state.summaryRoundWins = [0, 0];
      state.summaryCountdownFrames = 0;
      state.stats = [createEmptyFighterStats(), createEmptyFighterStats()];
      return { resetRequested: true, matchCompleted: false };
    }
    return { resetRequested: false, matchCompleted: false };
  }

  if (previous.round.phase === 'fighting') {
    for (const defenderId of [0, 1] as const) {
      const attackerId = (1 - defenderId) as 0 | 1;
      const hpDelta = previous.fighters[defenderId].hp - game.fighters[defenderId].hp;
      if (hpDelta > 0) {
        state.stats[attackerId].damageDealt += hpDelta;
        state.stats[attackerId].hitsLanded += 1;
        state.stats[attackerId].maxCombo = Math.max(
          state.stats[attackerId].maxCombo,
          game.fighters[attackerId].comboCount,
        );
      }
    }
  }

  state.roundNumber = game.round.number;
  state.stats[0].roundsWon = game.round.wins[0];
  state.stats[1].roundsWon = game.round.wins[1];

  if (previous.round.phase !== 'matchOver' && game.round.phase === 'matchOver') {
    const winner = game.round.winner === 0 || game.round.winner === 1 ? game.round.winner : 'draw';
    if (winner === 0 || winner === 1) {
      state.factionScores[winner] += 1;
    }
    state.summaryWinner = winner;
    state.summaryRoundWins = [game.round.wins[0], game.round.wins[1]];
    state.phase = 'summary';
    state.summaryCountdownFrames = state.summaryDurationFrames;
    return { resetRequested: false, matchCompleted: true };
  }

  return { resetRequested: false, matchCompleted: false };
}
