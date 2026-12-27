import type { DismissalType, ExtraType, PlayerRole } from '@prisma/client';

export const BALLS_PER_OVER = 6;
export const DEFAULT_TOTAL_OVERS = 20;
export const MAX_WICKETS = 10;
export const MAX_OVERS_PER_BOWLER = 4;

export type DeliveryType =
  | 'DOT'
  | 'SINGLE'
  | 'DOUBLE'
  | 'TRIPLE'
  | 'FOUR'
  | 'SIX'
  | 'WICKET'
  | 'WIDE'
  | 'NO_BALL';

export interface EnginePlayer {
  id: string;
  name: string;
  role: PlayerRole;
  battingOrder: number;
}

export interface EngineInningsState {
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  fours: number;
  sixes: number;
  target: number | null;
  isFreeHit: boolean;
  nextBatterIndex: number;
  strikerId: string;
  nonStrikerId: string;
  currentBowlerId: string;
  lastBowlerId: string | null;
  currentOverBallCount: number;
  currentOverRuns: number;
  currentOverWickets: number;
}

export interface DeliveryOutcomeInput {
  deliveryType: DeliveryType;
  runsOffBat?: number;
  extraRuns?: number;
  dismissalType?: DismissalType;
  dismissNonStriker?: boolean;
}

export interface DeliveryComputation {
  deliveryType: DeliveryType;
  extraType: ExtraType;
  isLegalDelivery: boolean;
  runsOffBat: number;
  extraRuns: number;
  totalRuns: number;
  isBoundaryFour: boolean;
  isBoundarySix: boolean;
  isWicket: boolean;
  dismissalType: DismissalType | null;
  dismissedPlayerId: string | null;
  wasFreeHit: boolean;
  nextIsFreeHit: boolean;
  overNumber: number;
  ballInOver: number;
  legalBallInOver: number | null;
  isFirstBallOfOver: boolean;
  overCompleted: boolean;
  totalRunsInOver: number;
  wicketsInOver: number;
  inningsCompleted: boolean;
  inningsCompletionReason:
    | 'TARGET_ACHIEVED'
    | 'OVERS_COMPLETED'
    | 'ALL_OUT'
    | null;
  nextState: EngineInningsState;
  scoreAfterBall: string;
  oversAfterBall: string;
  runRateAfterBall: number;
  requiredRunRateAfterBall: number | null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / BALLS_PER_OVER);
  const ballsInCurrentOver = safeBalls % BALLS_PER_OVER;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return round2((runs * BALLS_PER_OVER) / legalBalls);
}

export function calculateRequiredRunRate(
  target: number | null,
  runs: number,
  legalBalls: number,
  totalOvers: number,
): number | null {
  if (target === null) {
    return null;
  }
  const runsNeeded = target - runs;
  if (runsNeeded <= 0) {
    return 0;
  }
  const ballsRemaining = Math.max(0, totalOvers * BALLS_PER_OVER - legalBalls);
  if (ballsRemaining === 0) {
    return null;
  }
  return round2((runsNeeded * BALLS_PER_OVER) / ballsRemaining);
}

export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) {
    return 0;
  }
  return round2((runs * 100) / ballsFaced);
}

export function calculateEconomy(runsConceded: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return round2((runsConceded * BALLS_PER_OVER) / legalBalls);
}

const DISMISSAL_WEIGHTS: readonly { type: DismissalType; weight: number }[] = [
  { type: 'CAUGHT', weight: 0.5 },
  { type: 'BOWLED', weight: 0.22 },
  { type: 'LBW', weight: 0.14 },
  { type: 'RUN_OUT', weight: 0.08 },
  { type: 'STUMPED', weight: 0.05 },
  { type: 'HIT_WICKET', weight: 0.01 },
];

function pickDismissalType(rng: () => number): DismissalType {
  const r = rng();
  let acc = 0;
  for (const item of DISMISSAL_WEIGHTS) {
    acc += item.weight;
    if (r < acc) {
      return item.type;
    }
  }
  return 'CAUGHT';
}

const BASE_OUTCOME_WEIGHTS: readonly { type: DeliveryType; weight: number }[] = [
  { type: 'DOT', weight: 0.3 },
  { type: 'SINGLE', weight: 0.28 },
  { type: 'DOUBLE', weight: 0.1 },
  { type: 'TRIPLE', weight: 0.015 },
  { type: 'FOUR', weight: 0.115 },
  { type: 'SIX', weight: 0.055 },
  { type: 'WICKET', weight: 0.055 },
  { type: 'WIDE', weight: 0.05 },
  { type: 'NO_BALL', weight: 0.03 },
];

export function pickDeliveryOutcome(
  rng: () => number,
  isFreeHit: boolean,
): DeliveryOutcomeInput {
  const r = rng();
  let acc = 0;
  let picked: DeliveryType = 'DOT';

  for (const item of BASE_OUTCOME_WEIGHTS) {
    acc += item.weight;
    if (r < acc) {
      picked = item.type;
      break;
    }
  }

  if (picked === 'WIDE') {
    return { deliveryType: 'WIDE', runsOffBat: 0, extraRuns: 1 };
  }

  if (picked === 'NO_BALL') {
    const nbRoll = rng();
    let runsOffBat = 0;
    if (nbRoll >= 0.85) {
      runsOffBat = 6;
    } else if (nbRoll >= 0.65) {
      runsOffBat = 4;
    } else if (nbRoll >= 0.45) {
      runsOffBat = 1;
    }
    return { deliveryType: 'NO_BALL', runsOffBat, extraRuns: 1 };
  }

  if (picked === 'WICKET') {
    if (isFreeHit) {
      // On a free hit only RUN_OUT is a valid dismissal; otherwise treat as a scoring/dot ball.
      if (rng() < 0.08) {
        return {
          deliveryType: 'WICKET',
          runsOffBat: 0,
          extraRuns: 0,
          dismissalType: 'RUN_OUT',
          dismissNonStriker: rng() < 0.35,
        };
      }
      return { deliveryType: 'DOT', runsOffBat: 0, extraRuns: 0 };
    }
    const dismissalType = pickDismissalType(rng);
    return {
      deliveryType: 'WICKET',
      runsOffBat: 0,
      extraRuns: 0,
      dismissalType,
      dismissNonStriker: dismissalType === 'RUN_OUT' && rng() < 0.35,
    };
  }

  switch (picked) {
    case 'SINGLE':
      return { deliveryType: 'SINGLE', runsOffBat: 1, extraRuns: 0 };
    case 'DOUBLE':
      return { deliveryType: 'DOUBLE', runsOffBat: 2, extraRuns: 0 };
    case 'TRIPLE':
      return { deliveryType: 'TRIPLE', runsOffBat: 3, extraRuns: 0 };
    case 'FOUR':
      return { deliveryType: 'FOUR', runsOffBat: 4, extraRuns: 0 };
    case 'SIX':
      return { deliveryType: 'SIX', runsOffBat: 6, extraRuns: 0 };
    case 'DOT':
    default:
      return { deliveryType: 'DOT', runsOffBat: 0, extraRuns: 0 };
  }
}

export function selectNextBowler(
  bowlingTeamPlayers: readonly EnginePlayer[],
  bowlerLegalBalls: ReadonlyMap<string, number>,
  lastBowlerId: string | null,
  maxOversPerBowler: number = MAX_OVERS_PER_BOWLER,
  rng: () => number = Math.random,
): EnginePlayer {
  const maxBallsPerBowler = maxOversPerBowler * BALLS_PER_OVER;

  const eligible = bowlingTeamPlayers.filter((player) => {
    if (lastBowlerId && player.id === lastBowlerId) {
      return false;
    }
    return (bowlerLegalBalls.get(player.id) ?? 0) < maxBallsPerBowler;
  });

  if (eligible.length === 0) {
    // Defensive fallback only if pool is exhausted (should not happen with >= 5 bowlers).
    const underCap = bowlingTeamPlayers.filter(
      (player) => (bowlerLegalBalls.get(player.id) ?? 0) < maxBallsPerBowler,
    );
    if (underCap.length > 0) {
      return underCap[0]!;
    }
    return bowlingTeamPlayers[0]!;
  }

  const specialists = eligible.filter((p) => p.role === 'BOWLER');
  const allRounders = eligible.filter((p) => p.role === 'ALL_ROUNDER');
  const pool =
    specialists.length > 0 ? specialists : allRounders.length > 0 ? allRounders : eligible;

  // Prefer bowlers with fewer completed overs so workload rotates naturally.
  const minBalls = Math.min(...pool.map((p) => bowlerLegalBalls.get(p.id) ?? 0));
  const leastBowled = pool.filter((p) => (bowlerLegalBalls.get(p.id) ?? 0) === minBalls);
  const idx = Math.floor(rng() * leastBowled.length) % leastBowled.length;
  return leastBowled[idx]!;
}

export function applyDelivery(
  state: EngineInningsState,
  battingTeamPlayers: readonly EnginePlayer[],
  bowlingTeamPlayers: readonly EnginePlayer[],
  bowlerLegalBalls: ReadonlyMap<string, number>,
  outcome: DeliveryOutcomeInput,
  totalOvers: number = DEFAULT_TOTAL_OVERS,
  rng: () => number = Math.random,
): DeliveryComputation {
  const maxLegalBalls = totalOvers * BALLS_PER_OVER;
  const overNumber = Math.floor(state.legalBalls / BALLS_PER_OVER) + 1;
  const isFirstBallOfOver = state.currentOverBallCount === 0;
  const ballInOver = state.currentOverBallCount + 1;
  const wasFreeHit = state.isFreeHit;

  let extraType: ExtraType = 'NONE';
  let isLegalDelivery = true;
  let runsOffBat = outcome.runsOffBat ?? 0;
  let extraRuns = outcome.extraRuns ?? 0;
  let isWicket = false;
  let dismissalType: DismissalType | null = null;
  let dismissedPlayerId: string | null = null;
  let nextIsFreeHit = false;

  if (outcome.deliveryType === 'WIDE') {
    extraType = 'WIDE';
    isLegalDelivery = false;
    runsOffBat = 0;
    extraRuns = Math.max(1, outcome.extraRuns ?? 1);
    nextIsFreeHit = wasFreeHit;
  } else if (outcome.deliveryType === 'NO_BALL') {
    extraType = 'NO_BALL';
    isLegalDelivery = false;
    runsOffBat = outcome.runsOffBat ?? 0;
    extraRuns = Math.max(1, outcome.extraRuns ?? 1);
    nextIsFreeHit = true;

    // On a no-ball, ONLY RUN_OUT is a permitted dismissal.
    if (outcome.dismissalType === 'RUN_OUT') {
      isWicket = true;
      dismissalType = 'RUN_OUT';
      dismissedPlayerId = outcome.dismissNonStriker ? state.nonStrikerId : state.strikerId;
    }
  } else if (outcome.deliveryType === 'WICKET') {
    isLegalDelivery = true;
    const requestedDismissal: DismissalType = outcome.dismissalType ?? 'CAUGHT';
    if (wasFreeHit && requestedDismissal !== 'RUN_OUT') {
      // Non-run-out dismissals are disallowed on a free hit.
      isWicket = false;
      dismissalType = null;
      dismissedPlayerId = null;
    } else {
      isWicket = true;
      dismissalType = requestedDismissal;
      dismissedPlayerId = outcome.dismissNonStriker ? state.nonStrikerId : state.strikerId;
    }
    nextIsFreeHit = false;
  } else {
    isLegalDelivery = true;
    nextIsFreeHit = false;
    if (outcome.deliveryType === 'SINGLE' && outcome.runsOffBat === undefined) {
      runsOffBat = 1;
    } else if (outcome.deliveryType === 'DOUBLE' && outcome.runsOffBat === undefined) {
      runsOffBat = 2;
    } else if (outcome.deliveryType === 'TRIPLE' && outcome.runsOffBat === undefined) {
      runsOffBat = 3;
    } else if (outcome.deliveryType === 'FOUR' && outcome.runsOffBat === undefined) {
      runsOffBat = 4;
    } else if (outcome.deliveryType === 'SIX' && outcome.runsOffBat === undefined) {
      runsOffBat = 6;
    }
  }

  const totalRuns = runsOffBat + extraRuns;
  const isBoundaryFour = extraType !== 'WIDE' && runsOffBat === 4;
  const isBoundarySix = extraType !== 'WIDE' && runsOffBat === 6;

  const newRuns = state.runs + totalRuns;
  const newWickets = state.wickets + (isWicket ? 1 : 0);
  const newLegalBalls = state.legalBalls + (isLegalDelivery ? 1 : 0);
  const legalBallInOver = isLegalDelivery ? (state.legalBalls % BALLS_PER_OVER) + 1 : null;

  const newExtras = state.extras + extraRuns;
  const newWides = state.wides + (extraType === 'WIDE' ? extraRuns : 0);
  const newNoBalls = state.noBalls + (extraType === 'NO_BALL' ? extraRuns : 0);
  const newFours = state.fours + (isBoundaryFour ? 1 : 0);
  const newSixes = state.sixes + (isBoundarySix ? 1 : 0);

  const totalRunsInOver = state.currentOverRuns + totalRuns;
  const wicketsInOver = state.currentOverWickets + (isWicket ? 1 : 0);

  // Rotate strike for odd completed runs off the bat (wide penalty doesn't rotate strike).
  let nextStrikerId = state.strikerId;
  let nextNonStrikerId = state.nonStrikerId;
  if (runsOffBat % 2 === 1) {
    nextStrikerId = state.nonStrikerId;
    nextNonStrikerId = state.strikerId;
  }

  let nextBatterIndex = state.nextBatterIndex;
  if (isWicket && newWickets < MAX_WICKETS) {
    const orderedBatters = [...battingTeamPlayers].sort((a, b) => a.battingOrder - b.battingOrder);
    const incomingBatter = orderedBatters[nextBatterIndex];
    if (incomingBatter) {
      if (dismissedPlayerId === nextStrikerId) {
        nextStrikerId = incomingBatter.id;
      } else if (dismissedPlayerId === nextNonStrikerId) {
        nextNonStrikerId = incomingBatter.id;
      } else {
        // Fallback safety if batter crossed on run-out
        nextStrikerId = incomingBatter.id;
      }
      nextBatterIndex += 1;
    }
  }

  let inningsCompletionReason: DeliveryComputation['inningsCompletionReason'] = null;
  if (state.target !== null && newRuns >= state.target) {
    inningsCompletionReason = 'TARGET_ACHIEVED';
  } else if (newWickets >= MAX_WICKETS) {
    inningsCompletionReason = 'ALL_OUT';
  } else if (newLegalBalls >= maxLegalBalls) {
    inningsCompletionReason = 'OVERS_COMPLETED';
  }

  const inningsCompleted = inningsCompletionReason !== null;
  const overCompleted = isLegalDelivery && newLegalBalls % BALLS_PER_OVER === 0;

  let nextBowlerId = state.currentBowlerId;
  let nextLastBowlerId = state.lastBowlerId;
  let nextOverBallCount = ballInOver;
  let nextOverRuns = totalRunsInOver;
  let nextOverWickets = wicketsInOver;

  if (overCompleted) {
    // Rotate strike at the end of every completed over (unless innings is already over).
    if (!inningsCompleted) {
      const temp = nextStrikerId;
      nextStrikerId = nextNonStrikerId;
      nextNonStrikerId = temp;

      const updatedBowlerBalls = new Map(bowlerLegalBalls);
      updatedBowlerBalls.set(
        state.currentBowlerId,
        (updatedBowlerBalls.get(state.currentBowlerId) ?? 0) + 1,
      );

      nextLastBowlerId = state.currentBowlerId;
      const pickedBowler = selectNextBowler(
        bowlingTeamPlayers,
        updatedBowlerBalls,
        nextLastBowlerId,
        MAX_OVERS_PER_BOWLER,
        rng,
      );
      nextBowlerId = pickedBowler.id;
    }

    nextOverBallCount = 0;
    nextOverRuns = 0;
    nextOverWickets = 0;
  }

  const normalizedDeliveryType: DeliveryType =
    outcome.deliveryType === 'WICKET' && !isWicket ? 'DOT' : outcome.deliveryType;

  return {
    deliveryType: normalizedDeliveryType,
    extraType,
    isLegalDelivery,
    runsOffBat,
    extraRuns,
    totalRuns,
    isBoundaryFour,
    isBoundarySix,
    isWicket,
    dismissalType,
    dismissedPlayerId,
    wasFreeHit,
    nextIsFreeHit,
    overNumber,
    ballInOver,
    legalBallInOver,
    isFirstBallOfOver,
    overCompleted,
    totalRunsInOver,
    wicketsInOver,
    inningsCompleted,
    inningsCompletionReason,
    scoreAfterBall: `${newRuns}/${newWickets}`,
    oversAfterBall: formatOvers(newLegalBalls),
    runRateAfterBall: calculateRunRate(newRuns, newLegalBalls),
    requiredRunRateAfterBall: calculateRequiredRunRate(
      state.target,
      newRuns,
      newLegalBalls,
      totalOvers,
    ),
    nextState: {
      runs: newRuns,
      wickets: newWickets,
      legalBalls: newLegalBalls,
      extras: newExtras,
      wides: newWides,
      noBalls: newNoBalls,
      byes: state.byes,
      legByes: state.legByes,
      fours: newFours,
      sixes: newSixes,
      target: state.target,
      isFreeHit: nextIsFreeHit,
      nextBatterIndex,
      strikerId: nextStrikerId,
      nonStrikerId: nextNonStrikerId,
      currentBowlerId: nextBowlerId,
      lastBowlerId: nextLastBowlerId,
      currentOverBallCount: nextOverBallCount,
      currentOverRuns: nextOverRuns,
      currentOverWickets: nextOverWickets,
    },
  };
}

export interface MatchResultSummary {
  winnerTeamId: string | null;
  resultSummary: string;
}

export function determineMatchResult(params: {
  firstInningsBattingTeamId: string;
  firstInningsBattingTeamName: string;
  firstInningsRuns: number;
  secondInningsBattingTeamId: string;
  secondInningsBattingTeamName: string;
  secondInningsRuns: number;
  secondInningsWickets: number;
}): MatchResultSummary {
  const {
    firstInningsBattingTeamId,
    firstInningsBattingTeamName,
    firstInningsRuns,
    secondInningsBattingTeamId,
    secondInningsBattingTeamName,
    secondInningsRuns,
    secondInningsWickets,
  } = params;

  const target = firstInningsRuns + 1;

  if (secondInningsRuns >= target) {
    const wicketsRemaining = Math.max(0, MAX_WICKETS - secondInningsWickets);
    return {
      winnerTeamId: secondInningsBattingTeamId,
      resultSummary: `${secondInningsBattingTeamName} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`,
    };
  }

  if (secondInningsRuns === firstInningsRuns) {
    return {
      winnerTeamId: null,
      resultSummary: 'Match tied',
    };
  }

  const runMargin = firstInningsRuns - secondInningsRuns;
  return {
    winnerTeamId: firstInningsBattingTeamId,
    resultSummary: `${firstInningsBattingTeamName} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`,
  };
}
