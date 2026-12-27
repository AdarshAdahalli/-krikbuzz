import { describe, expect, it, vi } from 'vitest';
import { SEED_TEAMS } from '../prisma/seed-data.js';
import {
  applyDelivery,
  calculateEconomy,
  calculateRequiredRunRate,
  calculateRunRate,
  calculateStrikeRate,
  determineMatchResult,
  formatOvers,
  selectNextBowler,
  type EngineInningsState,
  type EnginePlayer,
} from '../src/simulator/cricketEngine.js';
import { MatchSimulator } from '../src/simulator/matchSimulatorService.js';

const battingPlayers: EnginePlayer[] = SEED_TEAMS[0]!.players.map((p) => ({
  id: p.id,
  name: p.name,
  role: p.role,
  battingOrder: p.battingOrder,
}));

const bowlingPlayers: EnginePlayer[] = SEED_TEAMS[1]!.players.map((p) => ({
  id: p.id,
  name: p.name,
  role: p.role,
  battingOrder: p.battingOrder,
}));

function makeState(overrides: Partial<EngineInningsState> = {}): EngineInningsState {
  return {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    fours: 0,
    sixes: 0,
    target: null,
    isFreeHit: false,
    nextBatterIndex: 2,
    strikerId: battingPlayers[0]!.id,
    nonStrikerId: battingPlayers[1]!.id,
    currentBowlerId: bowlingPlayers[10]!.id,
    lastBowlerId: null,
    currentOverBallCount: 0,
    currentOverRuns: 0,
    currentOverWickets: 0,
    ...overrides,
  };
}

describe('Cricket scoring engine (deterministic rules)', () => {
  it('formats overs using integer legal balls only', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(17)).toBe('2.5');
    expect(formatOvers(18)).toBe('3.0');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('calculates run rate, required run rate, strike rate, and economy safely', () => {
    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(36, 18)).toBe(12);
    expect(calculateRunRate(45, 30)).toBe(9);

    expect(calculateRequiredRunRate(null, 50, 30, 20)).toBeNull();
    expect(calculateRequiredRunRate(100, 100, 60, 20)).toBe(0);
    expect(calculateRequiredRunRate(101, 71, 90, 20)).toBe(6);
    expect(calculateRequiredRunRate(101, 90, 120, 20)).toBeNull();

    expect(calculateStrikeRate(0, 0)).toBe(0);
    expect(calculateStrikeRate(30, 20)).toBe(150);
    expect(calculateEconomy(0, 0)).toBe(0);
    expect(calculateEconomy(24, 18)).toBe(8);
  });

  it('handles dot, single, double, four, and six with correct strike rotation', () => {
    const emptyBowlerBalls = new Map<string, number>();

    const dot = applyDelivery(makeState(), battingPlayers, bowlingPlayers, emptyBowlerBalls, {
      deliveryType: 'DOT',
    });
    expect(dot.totalRuns).toBe(0);
    expect(dot.nextState.legalBalls).toBe(1);
    expect(dot.nextState.strikerId).toBe(battingPlayers[0]!.id);
    expect(dot.isFirstBallOfOver).toBe(true);

    const single = applyDelivery(
      dot.nextState,
      battingPlayers,
      bowlingPlayers,
      emptyBowlerBalls,
      { deliveryType: 'SINGLE' },
    );
    expect(single.totalRuns).toBe(1);
    expect(single.nextState.strikerId).toBe(battingPlayers[1]!.id);
    expect(single.nextState.nonStrikerId).toBe(battingPlayers[0]!.id);
    expect(single.isFirstBallOfOver).toBe(false);

    const dbl = applyDelivery(
      single.nextState,
      battingPlayers,
      bowlingPlayers,
      emptyBowlerBalls,
      { deliveryType: 'DOUBLE' },
    );
    expect(dbl.totalRuns).toBe(2);
    expect(dbl.nextState.strikerId).toBe(battingPlayers[1]!.id);

    const four = applyDelivery(
      dbl.nextState,
      battingPlayers,
      bowlingPlayers,
      emptyBowlerBalls,
      { deliveryType: 'FOUR' },
    );
    expect(four.isBoundaryFour).toBe(true);
    expect(four.nextState.fours).toBe(1);
    expect(four.nextState.runs).toBe(7);

    const six = applyDelivery(
      four.nextState,
      battingPlayers,
      bowlingPlayers,
      emptyBowlerBalls,
      { deliveryType: 'SIX' },
    );
    expect(six.isBoundarySix).toBe(true);
    expect(six.nextState.sixes).toBe(1);
    expect(six.nextState.runs).toBe(13);
  });

  it('handles wides, no-balls, and free hit dismissal rules', () => {
    const emptyBowlerBalls = new Map<string, number>();

    const wide = applyDelivery(makeState(), battingPlayers, bowlingPlayers, emptyBowlerBalls, {
      deliveryType: 'WIDE',
    });
    expect(wide.isLegalDelivery).toBe(false);
    expect(wide.extraType).toBe('WIDE');
    expect(wide.nextState.legalBalls).toBe(0);
    expect(wide.nextState.wides).toBe(1);
    expect(wide.nextState.extras).toBe(1);
    expect(wide.nextState.runs).toBe(1);
    expect(wide.isFirstBallOfOver).toBe(true);

    const noBall = applyDelivery(
      wide.nextState,
      battingPlayers,
      bowlingPlayers,
      emptyBowlerBalls,
      { deliveryType: 'NO_BALL', runsOffBat: 4, extraRuns: 1 },
    );
    expect(noBall.isLegalDelivery).toBe(false);
    expect(noBall.extraType).toBe('NO_BALL');
    expect(noBall.nextState.legalBalls).toBe(0);
    expect(noBall.nextState.noBalls).toBe(1);
    expect(noBall.nextState.fours).toBe(1);
    expect(noBall.nextState.runs).toBe(6);
    expect(noBall.nextIsFreeHit).toBe(true);
    expect(noBall.isFirstBallOfOver).toBe(false);

    // Wide during free hit preserves free hit.
    const wideOnFreeHit = applyDelivery(
      noBall.nextState,
      battingPlayers,
      bowlingPlayers,
      emptyBowlerBalls,
      { deliveryType: 'WIDE' },
    );
    expect(wideOnFreeHit.wasFreeHit).toBe(true);
    expect(wideOnFreeHit.nextIsFreeHit).toBe(true);

    // Caught dismissal on free hit is disallowed.
    const blockedWicket = applyDelivery(
      wideOnFreeHit.nextState,
      battingPlayers,
      bowlingPlayers,
      emptyBowlerBalls,
      { deliveryType: 'WICKET', dismissalType: 'CAUGHT' },
    );
    expect(blockedWicket.isWicket).toBe(false);
    expect(blockedWicket.nextState.wickets).toBe(0);
    expect(blockedWicket.nextIsFreeHit).toBe(false);

    // Run out on free hit IS allowed.
    const runOutFreeHit = applyDelivery(
      noBall.nextState,
      battingPlayers,
      bowlingPlayers,
      emptyBowlerBalls,
      { deliveryType: 'WICKET', dismissalType: 'RUN_OUT' },
    );
    expect(runOutFreeHit.isWicket).toBe(true);
    expect(runOutFreeHit.dismissalType).toBe('RUN_OUT');
    expect(runOutFreeHit.nextState.wickets).toBe(1);
    expect(runOutFreeHit.nextState.strikerId).toBe(battingPlayers[2]!.id);
  });

  it('completes over, rotates strike (and cancels on odd run on ball 6), and switches bowler', () => {
    const bowlerBalls = new Map<string, number>([[bowlingPlayers[10]!.id, 5]]);
    const state = makeState({
      legalBalls: 5,
      currentOverBallCount: 5,
      currentOverRuns: 6,
      strikerId: battingPlayers[0]!.id,
      nonStrikerId: battingPlayers[1]!.id,
      currentBowlerId: bowlingPlayers[10]!.id,
    });

    // Single on ball 6: swaps once for odd run + swaps again for end of over => striker keeps strike!
    const ball6 = applyDelivery(
      state,
      battingPlayers,
      bowlingPlayers,
      bowlerBalls,
      { deliveryType: 'SINGLE' },
      20,
      () => 0,
    );
    expect(ball6.overCompleted).toBe(true);
    expect(ball6.totalRunsInOver).toBe(7);
    expect(ball6.nextState.legalBalls).toBe(6);
    expect(ball6.nextState.strikerId).toBe(battingPlayers[0]!.id);
    expect(ball6.nextState.currentBowlerId).not.toBe(bowlingPlayers[10]!.id);
    expect(ball6.nextState.lastBowlerId).toBe(bowlingPlayers[10]!.id);
  });

  it('prevents consecutive overs and respects the 4-over bowler limit', () => {
    const bowlerBalls = new Map<string, number>([
      [bowlingPlayers[7]!.id, 24],
      [bowlingPlayers[8]!.id, 24],
      [bowlingPlayers[9]!.id, 24],
      [bowlingPlayers[10]!.id, 18],
    ]);

    const next = selectNextBowler(bowlingPlayers, bowlerBalls, bowlingPlayers[10]!.id, 4, () => 0);
    expect(next.id).not.toBe(bowlingPlayers[10]!.id);
    expect(bowlerBalls.get(next.id) ?? 0).toBeLessThan(24);
  });

  it('detects all-out, overs completed, target achieved, failed chase, and tie', () => {
    const allOut = applyDelivery(
      makeState({ wickets: 9, legalBalls: 20 }),
      battingPlayers,
      bowlingPlayers,
      new Map(),
      { deliveryType: 'WICKET', dismissalType: 'BOWLED' },
    );
    expect(allOut.inningsCompleted).toBe(true);
    expect(allOut.inningsCompletionReason).toBe('ALL_OUT');

    const oversDone = applyDelivery(
      makeState({ legalBalls: 119, currentOverBallCount: 5 }),
      battingPlayers,
      bowlingPlayers,
      new Map(),
      { deliveryType: 'DOT' },
      20,
    );
    expect(oversDone.inningsCompleted).toBe(true);
    expect(oversDone.inningsCompletionReason).toBe('OVERS_COMPLETED');

    const chased = applyDelivery(
      makeState({ runs: 148, target: 151, legalBalls: 110 }),
      battingPlayers,
      bowlingPlayers,
      new Map(),
      { deliveryType: 'FOUR' },
      20,
    );
    expect(chased.inningsCompleted).toBe(true);
    expect(chased.inningsCompletionReason).toBe('TARGET_ACHIEVED');

    expect(
      determineMatchResult({
        firstInningsBattingTeamId: 't1',
        firstInningsBattingTeamName: 'Coastal Comets',
        firstInningsRuns: 150,
        secondInningsBattingTeamId: 't2',
        secondInningsBattingTeamName: 'Deccan Strikers',
        secondInningsRuns: 151,
        secondInningsWickets: 4,
      }),
    ).toEqual({
      winnerTeamId: 't2',
      resultSummary: 'Deccan Strikers won by 6 wickets',
    });

    expect(
      determineMatchResult({
        firstInningsBattingTeamId: 't1',
        firstInningsBattingTeamName: 'Coastal Comets',
        firstInningsRuns: 150,
        secondInningsBattingTeamId: 't2',
        secondInningsBattingTeamName: 'Deccan Strikers',
        secondInningsRuns: 138,
        secondInningsWickets: 10,
      }),
    ).toEqual({
      winnerTeamId: 't1',
      resultSummary: 'Coastal Comets won by 12 runs',
    });

    expect(
      determineMatchResult({
        firstInningsBattingTeamId: 't1',
        firstInningsBattingTeamName: 'Coastal Comets',
        firstInningsRuns: 150,
        secondInningsBattingTeamId: 't2',
        secondInningsBattingTeamName: 'Deccan Strikers',
        secondInningsRuns: 150,
        secondInningsWickets: 8,
      }),
    ).toEqual({
      winnerTeamId: null,
      resultSummary: 'Match tied',
    });
  });

  it('prevents duplicate MatchSimulator start calls and stops cleanly with fake timers', async () => {
    vi.useFakeTimers();
    try {
      const sim = new MatchSimulator('fake-match-id', 2500);
      sim.start();
      sim.start();
      expect(sim.getStatus().isRunning).toBe(true);
      await sim.stop();
      expect(sim.getStatus().isRunning).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
