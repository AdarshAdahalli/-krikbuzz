import { PredictionBucket as PrismaPredictionBucket, MatchStatus } from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { CreatePredictionRequest, PredictionBucket } from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { BALLS_PER_OVER } from '../simulator/cricketEngine.js';
import { AppError } from '../utils/appError.js';
import { logger } from '../utils/logger.js';
import {
  getPredictionBucketForRuns,
  scorePredictionBucket,
} from '../utils/predictionScoring.js';

export function toPrismaBucket(bucket: PredictionBucket): PrismaPredictionBucket {
  switch (bucket) {
    case '0-5':
      return PrismaPredictionBucket.BUCKET_0_5;
    case '6-10':
      return PrismaPredictionBucket.BUCKET_6_10;
    case '11+':
      return PrismaPredictionBucket.BUCKET_11_PLUS;
  }
}

export function fromPrismaBucket(bucket: PrismaPredictionBucket): PredictionBucket {
  switch (bucket) {
    case PrismaPredictionBucket.BUCKET_0_5:
      return '0-5';
    case PrismaPredictionBucket.BUCKET_6_10:
      return '6-10';
    case PrismaPredictionBucket.BUCKET_11_PLUS:
      return '11+';
  }
}

export interface SerializedPrediction {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  isSettled: boolean;
  settledAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntryDTO {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
  adjacentHits: number;
}

export type PredictionHistoryResult = 'CORRECT' | 'ADJACENT' | 'INCORRECT' | 'VOIDED';

export interface FanPredictionHistoryItemDTO {
  id: string;
  innings: number;
  over: number;
  predictedBucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number;
  result: PredictionHistoryResult;
  settledAt: string | null;
}

export interface FanPredictionHistoryDTO {
  matchId: string;
  cycle: number;
  userId: string;
  name: string;
  rank: number | null;
  totalPoints: number;
  totalSettled: number;
  correctPredictions: number;
  adjacentPredictions: number;
  incorrectPredictions: number;
  voidedPredictions: number;
  history: FanPredictionHistoryItemDTO[];
}

export interface PredictionEligibility {
  cycleId: string;
  cycleNumber: number;
  inningsNumber: number;
  totalOvers: number;
  eligibleOver: number | null;
  lockedOver: number | null;
}

function serializePrediction(
  record: {
    id: string;
    matchId: string;
    inningsNumber: number;
    overNumber: number;
    bucket: PrismaPredictionBucket;
    actualRuns: number | null;
    actualBucket: PrismaPredictionBucket | null;
    points: number | null;
    isSettled: boolean;
    settledAt: Date | null;
    createdAt: Date;
  },
  cycleNumber: number,
): SerializedPrediction {
  return {
    id: record.id,
    matchId: record.matchId,
    cycle: cycleNumber,
    innings: record.inningsNumber,
    over: record.overNumber,
    bucket: fromPrismaBucket(record.bucket),
    actualRuns: record.actualRuns,
    actualBucket: record.actualBucket ? fromPrismaBucket(record.actualBucket) : null,
    points: record.points,
    isSettled: record.isSettled,
    settledAt: record.settledAt ? record.settledAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
  };
}

/**
 * Over numbering mapping (1-based, matching `cricketEngine.ts`):
 * - `currentOver = Math.floor(legalBalls / 6) + 1`.
 * - Before the first delivery of `currentOver` (0 balls recorded for that over, including wides/no-balls),
 *   `currentOver` is OPEN for prediction (`eligibleOver = currentOver`, `lockedOver = null`).
 * - Once the first delivery of `currentOver` is recorded (`ballsInCurrentOver > 0`),
 *   `currentOver` is LOCKED (`lockedOver = currentOver`) and `currentOver + 1` becomes eligible
 *   (or `null` if `currentOver === totalOvers`).
 */
export function computeOverEligibility(params: {
  legalBalls: number;
  totalOvers: number;
  ballsInCurrentOver: number;
  inningsCompleted: boolean;
}): { eligibleOver: number | null; lockedOver: number | null } {
  if (params.inningsCompleted) {
    return { eligibleOver: null, lockedOver: null };
  }
  const currentOver = Math.floor(params.legalBalls / BALLS_PER_OVER) + 1;
  if (currentOver > params.totalOvers) {
    return { eligibleOver: null, lockedOver: params.totalOvers };
  }
  if (params.ballsInCurrentOver === 0) {
    return { eligibleOver: currentOver, lockedOver: currentOver > 1 ? currentOver - 1 : null };
  }
  return {
    eligibleOver: currentOver < params.totalOvers ? currentOver + 1 : null,
    lockedOver: currentOver,
  };
}

export async function submitPrediction(
  userId: string,
  matchId: string,
  input: CreatePredictionRequest,
  options?: { allowFutureOvers?: boolean },
): Promise<{ prediction: SerializedPrediction }> {
  const allowFutureOvers = options?.allowFutureOvers ?? env.ALLOW_FUTURE_OVER_PREDICTIONS;

  return prisma.$transaction(
    async (tx) => {
      // Acquire the exact same match row lock as the simulator so over-start locking
      // and prediction submission are strictly serialized.
      const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
      `;
      if (lockedRows.length === 0) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
      }

      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: {
          cycles: {
            orderBy: { cycleNumber: 'desc' },
            take: 1,
            include: {
              innings: { orderBy: { inningsNumber: 'asc' } },
            },
          },
        },
      });
      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
      }

      const activeCycle = match.cycles.find((c) => c.cycleNumber === match.currentCycleNumber);
      if (!activeCycle || activeCycle.status === MatchStatus.COMPLETED) {
        throw new AppError(
          409,
          'CYCLE_COMPLETED',
          'Predictions are closed because the match cycle is completed',
        );
      }

      if (input.over < 1 || input.over > match.totalOvers) {
        throw new AppError(
          400,
          'INVALID_OVER',
          `Over must be between 1 and ${match.totalOvers}`,
        );
      }

      if (input.innings !== match.currentInningsNumber) {
        throw new AppError(
          409,
          'INNINGS_NOT_ACTIVE',
          input.innings < match.currentInningsNumber
            ? `Innings ${input.innings} has already completed`
            : `Predictions are only open for the active innings (${match.currentInningsNumber})`,
        );
      }

      const activeInnings = activeCycle.innings.find(
        (i) => i.inningsNumber === match.currentInningsNumber,
      );
      if (!activeInnings || activeInnings.isCompleted) {
        throw new AppError(
          409,
          'INNINGS_COMPLETED',
          `Innings ${input.innings} has already completed`,
        );
      }

      const currentOver = Math.floor(activeInnings.legalBalls / BALLS_PER_OVER) + 1;
      const ballsInCurrentOver = await tx.ball.count({
        where: {
          inningsId: activeInnings.id,
          overNumber: currentOver,
        },
      });

      const { eligibleOver, lockedOver } = computeOverEligibility({
        legalBalls: activeInnings.legalBalls,
        totalOvers: match.totalOvers,
        ballsInCurrentOver,
        inningsCompleted: activeInnings.isCompleted,
      });

      const authoritativeWindow = {
        cycle: activeCycle.cycleNumber,
        innings: match.currentInningsNumber,
        eligibleOver,
        lockedOver,
        totalOvers: match.totalOvers,
        lastSeq: match.lastSeq,
        allowFutureOvers,
      };

      if (eligibleOver === null) {
        throw new AppError(
          409,
          'PREDICTION_LOCKED',
          'Predictions are locked for the remainder of this innings',
          authoritativeWindow,
        );
      }

      if (input.over < eligibleOver) {
        throw new AppError(
          409,
          'PREDICTION_LOCKED',
          `Predictions for innings ${input.innings} over ${input.over} are locked`,
          authoritativeWindow,
        );
      }

      if (!allowFutureOvers && input.over > eligibleOver) {
        throw new AppError(
          409,
          'OVER_NOT_OPEN',
          `Only over ${eligibleOver} is currently open for predictions in innings ${input.innings}`,
          authoritativeWindow,
        );
      }

      const existing = await tx.prediction.findUnique({
        where: {
          userId_cycleId_inningsNumber_overNumber: {
            userId,
            cycleId: activeCycle.id,
            inningsNumber: input.innings,
            overNumber: input.over,
          },
        },
        select: { id: true },
      });

      if (existing) {
        throw new AppError(
          409,
          'DUPLICATE_PREDICTION',
          `You have already submitted a prediction for innings ${input.innings} over ${input.over}`,
        );
      }

      try {
        const created = await tx.prediction.create({
          data: {
            userId,
            matchId: match.id,
            cycleId: activeCycle.id,
            inningsNumber: input.innings,
            overNumber: input.over,
            bucket: toPrismaBucket(input.bucket),
            isSettled: false,
          },
        });

        return { prediction: serializePrediction(created, activeCycle.cycleNumber) };
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new AppError(
            409,
            'DUPLICATE_PREDICTION',
            `You have already submitted a prediction for innings ${input.innings} over ${input.over}`,
          );
        }
        throw err;
      }
    },
    {
      maxWait: 10_000,
      timeout: 15_000,
    },
  );
}

export async function getUserPredictionState(
  userId: string,
  matchId: string,
  options?: { allowFutureOvers?: boolean },
) {
  const allowFutureOvers = options?.allowFutureOvers ?? env.ALLOW_FUTURE_OVER_PREDICTIONS;

  return prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        cycles: {
          orderBy: { cycleNumber: 'desc' },
          take: 1,
          include: {
            innings: { orderBy: { inningsNumber: 'asc' } },
          },
        },
      },
    });

    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
    }

    const activeCycle = match.cycles.find((c) => c.cycleNumber === match.currentCycleNumber);
    if (!activeCycle) {
      return {
        matchId,
        cycle: match.currentCycleNumber,
        innings: match.currentInningsNumber,
        eligibleOver: null,
        lockedOver: null,
        totalOvers: match.totalOvers,
        currentOver: 1,
        ballsInCurrentOver: 0,
        lastSeq: match.lastSeq,
        allowFutureOvers,
        predictions: [] as SerializedPrediction[],
      };
    }

    const activeInnings = activeCycle.innings.find(
      (i) => i.inningsNumber === match.currentInningsNumber,
    );
    const currentOver = activeInnings
      ? Math.floor(activeInnings.legalBalls / BALLS_PER_OVER) + 1
      : 1;

    const [ballsInCurrentOver, predictions] = await Promise.all([
      activeInnings
        ? tx.ball.count({
            where: { inningsId: activeInnings.id, overNumber: currentOver },
          })
        : Promise.resolve(0),
      tx.prediction.findMany({
        where: {
          userId,
          matchId,
          cycleId: activeCycle.id,
        },
        orderBy: [{ inningsNumber: 'asc' }, { overNumber: 'asc' }],
      }),
    ]);

    const { eligibleOver, lockedOver } = activeInnings
      ? computeOverEligibility({
          legalBalls: activeInnings.legalBalls,
          totalOvers: match.totalOvers,
          ballsInCurrentOver,
          inningsCompleted: activeInnings.isCompleted,
        })
      : { eligibleOver: null, lockedOver: null };

    return {
      matchId,
      cycle: activeCycle.cycleNumber,
      innings: match.currentInningsNumber,
      eligibleOver,
      lockedOver,
      totalOvers: match.totalOvers,
      currentOver,
      ballsInCurrentOver,
      lastSeq: match.lastSeq,
      allowFutureOvers,
      predictions: predictions.map((p) => serializePrediction(p, activeCycle.cycleNumber)),
    };
  });
}

export async function getMatchLeaderboard(
  matchId: string,
  cycleNumber?: number,
): Promise<{ matchId: string; cycle: number; entries: LeaderboardEntryDTO[] }> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, currentCycleNumber: true },
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
  }

  const targetCycleNumber = cycleNumber ?? match.currentCycleNumber;
  const cycle = await prisma.matchCycle.findUnique({
    where: {
      matchId_cycleNumber: {
        matchId,
        cycleNumber: targetCycleNumber,
      },
    },
    select: { id: true, cycleNumber: true },
  });

  if (!cycle) {
    return { matchId, cycle: targetCycleNumber, entries: [] };
  }

  const settled = await prisma.prediction.findMany({
    where: {
      matchId,
      cycleId: cycle.id,
      isSettled: true,
      actualBucket: { not: null },
    },
    select: {
      userId: true,
      points: true,
      user: {
        select: { id: true, name: true },
      },
    },
  });

  if (settled.length === 0) {
    return { matchId, cycle: cycle.cycleNumber, entries: [] };
  }

  const aggregate = new Map<
    string,
    {
      userId: string;
      name: string;
      points: number;
      predictionsCount: number;
      exactHits: number;
      adjacentHits: number;
    }
  >();

  for (const row of settled) {
    const entry = aggregate.get(row.userId) ?? {
      userId: row.userId,
      name: row.user.name,
      points: 0,
      predictionsCount: 0,
      exactHits: 0,
      adjacentHits: 0,
    };
    const pts = row.points ?? 0;
    entry.points += pts;
    entry.predictionsCount += 1;
    if (pts === 10) {
      entry.exactHits += 1;
    } else if (pts === 3) {
      entry.adjacentHits += 1;
    }
    aggregate.set(row.userId, entry);
  }

  // Deterministic ranking: 1) highest points, 2) highest exact hits, 3) userId ascending.
  const sorted = [...aggregate.values()].sort(
    (a, b) =>
      b.points - a.points ||
      b.exactHits - a.exactHits ||
      a.userId.localeCompare(b.userId),
  );

  const entries: LeaderboardEntryDTO[] = sorted.map((entry, idx) => ({
    rank: idx + 1,
    ...entry,
  }));

  return {
    matchId,
    cycle: cycle.cycleNumber,
    entries,
  };
}

/**
 * Returns strictly settled prediction history for a fan in the active (or specified) match cycle.
 * Never exposes pending (`isSettled: false`) predictions, email addresses, or credentials.
 */
export async function getFanPredictionHistory(
  matchId: string,
  userId: string,
  cycleNumber?: number,
): Promise<FanPredictionHistoryDTO> {
  const [match, user] = await Promise.all([
    prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, currentCycleNumber: true },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true },
    }),
  ]);

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
  }
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Fan not found');
  }

  const targetCycleNumber = cycleNumber ?? match.currentCycleNumber;
  const cycle = await prisma.matchCycle.findUnique({
    where: {
      matchId_cycleNumber: {
        matchId,
        cycleNumber: targetCycleNumber,
      },
    },
    select: { id: true, cycleNumber: true },
  });

  if (!cycle) {
    return {
      matchId,
      cycle: targetCycleNumber,
      userId: user.id,
      name: user.name,
      rank: null,
      totalPoints: 0,
      totalSettled: 0,
      correctPredictions: 0,
      adjacentPredictions: 0,
      incorrectPredictions: 0,
      voidedPredictions: 0,
      history: [],
    };
  }

  const [leaderboard, rows] = await Promise.all([
    getMatchLeaderboard(matchId, cycle.cycleNumber),
    prisma.prediction.findMany({
      where: {
        matchId,
        userId,
        cycleId: cycle.id,
        isSettled: true,
      },
      orderBy: [{ inningsNumber: 'asc' }, { overNumber: 'asc' }],
      select: {
        id: true,
        inningsNumber: true,
        overNumber: true,
        bucket: true,
        actualRuns: true,
        actualBucket: true,
        points: true,
        settledAt: true,
      },
    }),
  ]);

  const entry = leaderboard.entries.find((item) => item.userId === userId) ?? null;

  let totalPoints = 0;
  let correctPredictions = 0;
  let adjacentPredictions = 0;
  let incorrectPredictions = 0;
  let voidedPredictions = 0;

  const history: FanPredictionHistoryItemDTO[] = rows.map((row) => {
    const isVoided = row.actualBucket === null;
    const pts = isVoided ? 0 : (row.points ?? 0);
    let result: PredictionHistoryResult;
    if (isVoided) {
      result = 'VOIDED';
      voidedPredictions += 1;
    } else if (pts === 10) {
      result = 'CORRECT';
      correctPredictions += 1;
    } else if (pts === 3) {
      result = 'ADJACENT';
      adjacentPredictions += 1;
    } else {
      result = 'INCORRECT';
      incorrectPredictions += 1;
    }
    totalPoints += pts;

    return {
      id: row.id,
      innings: row.inningsNumber,
      over: row.overNumber,
      predictedBucket: fromPrismaBucket(row.bucket),
      actualRuns: isVoided ? null : row.actualRuns,
      actualBucket: row.actualBucket ? fromPrismaBucket(row.actualBucket) : null,
      points: pts,
      result,
      settledAt: row.settledAt ? row.settledAt.toISOString() : null,
    };
  });

  return {
    matchId,
    cycle: cycle.cycleNumber,
    userId: user.id,
    name: user.name,
    rank: entry?.rank ?? null,
    totalPoints,
    totalSettled: history.length,
    correctPredictions,
    adjacentPredictions,
    incorrectPredictions,
    voidedPredictions,
    history,
  };
}

export interface SettlementResult {
  settledCount: number;
  actualRuns: number;
  winningBucket: PredictionBucket;
}

/**
 * Idempotently settles all unsettled predictions for a specific over in a cycle.
 * Uses `actualRuns` summed strictly from persisted `Ball` rows (including ALL extras).
 * Atomic conditional updates (`isSettled: false`) guarantee exactly-once scoring.
 */
export async function settleOverPredictions(params: {
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  overNumber: number;
}): Promise<SettlementResult> {
  const { matchId, cycleNumber, inningsNumber, overNumber } = params;

  return prisma.$transaction(async (tx) => {
    const cycle = await tx.matchCycle.findUnique({
      where: {
        matchId_cycleNumber: { matchId, cycleNumber },
      },
      include: {
        innings: {
          where: { inningsNumber },
          take: 1,
        },
      },
    });

    const innings = cycle?.innings[0];
    if (!cycle || !innings) {
      return { settledCount: 0, actualRuns: 0, winningBucket: '0-5' as PredictionBucket };
    }

    const overAgg = await tx.ball.aggregate({
      where: {
        inningsId: innings.id,
        overNumber,
      },
      _sum: { totalRuns: true },
      _count: { _all: true },
    });

    const actualRuns = overAgg._sum.totalRuns ?? 0;
    const ballCount = overAgg._count._all;
    const winningBucket = getPredictionBucketForRuns(actualRuns);
    const prismaWinningBucket = toPrismaBucket(winningBucket);

    const unsettled = await tx.prediction.findMany({
      where: {
        matchId,
        cycleId: cycle.id,
        inningsNumber,
        overNumber,
        isSettled: false,
      },
    });

    let settledCount = 0;
    const now = new Date();

    for (const pred of unsettled) {
      if (ballCount === 0) {
        // Void unplayed over without awarding points.
        const updated = await tx.prediction.updateMany({
          where: { id: pred.id, isSettled: false },
          data: {
            actualRuns: null,
            actualBucket: null,
            points: 0,
            isSettled: true,
            settledAt: now,
          },
        });
        settledCount += updated.count;
      } else {
        const points = scorePredictionBucket(fromPrismaBucket(pred.bucket), winningBucket);
        const updated = await tx.prediction.updateMany({
          where: { id: pred.id, isSettled: false },
          data: {
            actualRuns,
            actualBucket: prismaWinningBucket,
            points,
            isSettled: true,
            settledAt: now,
          },
        });
        settledCount += updated.count;
      }
    }

    return { settledCount, actualRuns, winningBucket };
  });
}

/**
 * Settles any incomplete final over using actual recorded runs and voids any unplayed overs
 * remaining in the completed innings (0 points, `actualBucket: null`).
 */
export async function settleCompletedInningsLeftovers(params: {
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
}): Promise<{ settledCount: number }> {
  const { matchId, cycleNumber, inningsNumber } = params;

  const cycle = await prisma.matchCycle.findUnique({
    where: {
      matchId_cycleNumber: { matchId, cycleNumber },
    },
    include: {
      innings: { where: { inningsNumber }, take: 1 },
    },
  });
  const innings = cycle?.innings[0];
  if (!cycle || !innings) {
    return { settledCount: 0 };
  }

  const unsettled = await prisma.prediction.findMany({
    where: {
      matchId,
      cycleId: cycle.id,
      inningsNumber,
      isSettled: false,
    },
    select: { overNumber: true },
    distinct: ['overNumber'],
  });

  let totalSettled = 0;
  for (const row of unsettled) {
    const res = await settleOverPredictions({
      matchId,
      cycleNumber,
      inningsNumber,
      overNumber: row.overNumber,
    });
    totalSettled += res.settledCount;
  }
  return { settledCount: totalSettled };
}

/**
 * Recovers any unsettled predictions for overs or innings that already completed
 * before a server restart.
 */
export async function recoverPendingPredictionSettlements(matchId?: string): Promise<number> {
  const pending = await prisma.prediction.findMany({
    where: {
      isSettled: false,
      ...(matchId ? { matchId } : {}),
    },
    select: {
      matchId: true,
      cycleId: true,
      inningsNumber: true,
      overNumber: true,
    },
  });

  if (pending.length === 0) {
    return 0;
  }

  const cycleIds = [...new Set(pending.map((p) => p.cycleId))];
  const cycles = await prisma.matchCycle.findMany({
    where: { id: { in: cycleIds } },
    include: { innings: true },
  });
  const cycleMap = new Map(cycles.map((c) => [c.id, c]));

  const toSettle = new Map<
    string,
    { matchId: string; cycleNumber: number; inningsNumber: number; overNumber: number }
  >();

  for (const pred of pending) {
    const cycle = cycleMap.get(pred.cycleId);
    if (!cycle) continue;
    const innings = cycle.innings.find((i) => i.inningsNumber === pred.inningsNumber);
    if (!innings) continue;

    const completedOvers = Math.floor(innings.legalBalls / BALLS_PER_OVER);
    const overIsDone = innings.isCompleted || pred.overNumber <= completedOvers;

    if (overIsDone) {
      const key = `${pred.matchId}:${cycle.cycleNumber}:${pred.inningsNumber}:${pred.overNumber}`;
      toSettle.set(key, {
        matchId: pred.matchId,
        cycleNumber: cycle.cycleNumber,
        inningsNumber: pred.inningsNumber,
        overNumber: pred.overNumber,
      });
    }
  }

  let settledTotal = 0;
  for (const job of toSettle.values()) {
    const res = await settleOverPredictions(job);
    settledTotal += res.settledCount;
  }

  if (settledTotal > 0) {
    logger.info({ settledTotal }, 'Recovered pending prediction settlements after restart');
  }
  return settledTotal;
}
