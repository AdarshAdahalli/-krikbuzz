import type { PrismaClient } from '@prisma/client';

export interface StoredLeaderboardRow {
  userId: string;
  name: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
}

export interface PlayerBattingStat {
  playerId: string;
  playerName: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
}

export interface PlayerBowlingStat {
  playerId: string;
  playerName: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface OverAggregateStat {
  inningsNumber: number;
  overNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
}

export interface ActiveCycleMatchSnapshot {
  matchId: string;
  title: string;
  status: string;
  totalOvers: number;
  cycleNumber: number;
  currentInningsNumber: number;
  homeTeam: { id: string; name: string };
  awayTeam: { id: string; name: string };
  players: Array<{ id: string; name: string; teamId: string; role: string }>;
  innings: Array<{
    id: string;
    inningsNumber: number;
    battingTeamId: string;
    bowlingTeamId: string;
    runs: number;
    wickets: number;
    legalBalls: number;
    extras: number;
    wides: number;
    noBalls: number;
    fours: number;
    sixes: number;
    target: number | null;
    isCompleted: boolean;
    strikerId: string | null;
    nonStrikerId: string | null;
    currentBowlerId: string | null;
  }>;
  balls: Array<{
    seq: number;
    inningsNumber: number;
    overNumber: number;
    ballInOver: number;
    isLegalDelivery: boolean;
    deliveryType: string;
    strikerId: string;
    strikerName: string;
    nonStrikerId: string;
    bowlerId: string;
    bowlerName: string;
    runsOffBat: number;
    extraRuns: number;
    extraType: string;
    totalRuns: number;
    isBoundaryFour: boolean;
    isBoundarySix: boolean;
    isWicket: boolean;
    dismissalType: string | null;
    dismissedPlayerId: string | null;
    scoreAfterBall: string;
    oversAfterBall: string;
  }>;
  batting: PlayerBattingStat[];
  bowling: PlayerBowlingStat[];
  oversSummary: OverAggregateStat[];
}

export async function getMatchLeaderboardFromPoints(
  client: PrismaClient,
  matchId: string,
): Promise<StoredLeaderboardRow[]> {
  const grouped = await client.prediction.groupBy({
    by: ['userId'],
    where: { matchId, isSettled: true },
    _sum: { points: true },
    _count: { _all: true },
  });

  if (grouped.length === 0) {
    return [];
  }

  const userIds = grouped.map((row) => row.userId);
  const [users, exactCounts] = await Promise.all([
    client.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true },
    }),
    client.prediction.groupBy({
      by: ['userId'],
      where: { matchId, isSettled: true, points: 10 },
      _count: { _all: true },
    }),
  ]);

  const userNameMap = new Map(users.map((u) => [u.id, u.name]));
  const exactMap = new Map(exactCounts.map((e) => [e.userId, e._count._all]));

  return grouped
    .map((row) => ({
      userId: row.userId,
      name: userNameMap.get(row.userId) ?? 'Unknown Fan',
      points: row._sum.points ?? 0,
      predictionsCount: row._count._all,
      exactHits: exactMap.get(row.userId) ?? 0,
    }))
    .sort((a, b) => b.points - a.points || b.exactHits - a.exactHits || a.name.localeCompare(b.name));
}

export async function getStoredMatchStatistics(client: PrismaClient, matchId: string) {
  const match = await client.match.findUnique({
    where: { id: matchId },
    include: {
      homeTeam: true,
      awayTeam: true,
      innings: {
        orderBy: [{ cycleId: 'asc' }, { inningsNumber: 'asc' }],
      },
      balls: {
        include: {
          striker: { select: { id: true, name: true } },
          bowler: { select: { id: true, name: true } },
        },
        orderBy: { seq: 'asc' },
      },
    },
  });

  if (!match) {
    return null;
  }

  const battingMap = new Map<string, PlayerBattingStat>();
  const bowlingMap = new Map<string, PlayerBowlingStat>();

  for (const ball of match.balls) {
    const batter = battingMap.get(ball.strikerId) ?? {
      playerId: ball.strikerId,
      playerName: ball.striker.name,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
    };
    batter.runs += ball.runsOffBat;
    if (ball.extraType !== 'WIDE') batter.ballsFaced += 1;
    if (ball.isBoundaryFour) batter.fours += 1;
    if (ball.isBoundarySix) batter.sixes += 1;
    battingMap.set(ball.strikerId, batter);

    const bowler = bowlingMap.get(ball.bowlerId) ?? {
      playerId: ball.bowlerId,
      playerName: ball.bowler.name,
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
    };
    if (ball.isLegalDelivery) bowler.legalBalls += 1;
    if (ball.extraType !== 'BYE' && ball.extraType !== 'LEG_BYE') {
      bowler.runsConceded += ball.totalRuns;
    }
    if (ball.isWicket && ball.dismissalType !== 'RUN_OUT') bowler.wickets += 1;
    if (ball.extraType === 'WIDE') bowler.wides += 1;
    if (ball.extraType === 'NO_BALL') bowler.noBalls += 1;
    bowlingMap.set(ball.bowlerId, bowler);
  }

  return {
    matchId: match.id,
    title: match.title,
    status: match.status,
    currentCycleNumber: match.currentCycleNumber,
    currentInningsNumber: match.currentInningsNumber,
    totalDeliveries: match.balls.length,
    homeTeam: match.homeTeam.name,
    awayTeam: match.awayTeam.name,
    batting: [...battingMap.values()],
    bowling: [...bowlingMap.values()],
  };
}

/**
 * Fetches a single consistent snapshot of the ACTIVE match cycle from PostgreSQL
 * for grounded Ask the Match question answering.
 */
export async function getActiveCycleAskSnapshot(
  client: PrismaClient,
  matchId: string,
  cycleNumberOverride?: number,
): Promise<ActiveCycleMatchSnapshot | null> {
  return client.$transaction(async (tx) => {
    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        homeTeam: { select: { id: true, name: true } },
        awayTeam: { select: { id: true, name: true } },
      },
    });
    if (!match) {
      return null;
    }

    const targetCycleNumber = cycleNumberOverride ?? match.currentCycleNumber;
    const cycle = await tx.matchCycle.findUnique({
      where: {
        matchId_cycleNumber: { matchId: match.id, cycleNumber: targetCycleNumber },
      },
      include: {
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    });
    if (!cycle) {
      return null;
    }

    const [players, rawBalls] = await Promise.all([
      tx.player.findMany({
        where: { teamId: { in: [match.homeTeamId, match.awayTeamId] } },
        select: { id: true, name: true, teamId: true, role: true },
      }),
      tx.ball.findMany({
        where: { matchId: match.id, cycleId: cycle.id },
        orderBy: { seq: 'asc' },
        include: {
          striker: { select: { name: true } },
          bowler: { select: { name: true } },
        },
      }),
    ]);

    const battingMap = new Map<string, PlayerBattingStat>();
    const bowlingMap = new Map<string, PlayerBowlingStat>();
    const oversMap = new Map<string, OverAggregateStat>();

    const balls = rawBalls.map((ball) => {
      const batter = battingMap.get(ball.strikerId) ?? {
        playerId: ball.strikerId,
        playerName: ball.striker.name,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
      };
      batter.runs += ball.runsOffBat;
      if (ball.extraType !== 'WIDE') batter.ballsFaced += 1;
      if (ball.isBoundaryFour) batter.fours += 1;
      if (ball.isBoundarySix) batter.sixes += 1;
      battingMap.set(ball.strikerId, batter);

      const bowler = bowlingMap.get(ball.bowlerId) ?? {
        playerId: ball.bowlerId,
        playerName: ball.bowler.name,
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
      };
      if (ball.isLegalDelivery) bowler.legalBalls += 1;
      if (ball.extraType !== 'BYE' && ball.extraType !== 'LEG_BYE') {
        bowler.runsConceded += ball.totalRuns;
      }
      if (ball.isWicket && ball.dismissalType !== 'RUN_OUT') bowler.wickets += 1;
      if (ball.extraType === 'WIDE') bowler.wides += 1;
      if (ball.extraType === 'NO_BALL') bowler.noBalls += 1;
      bowlingMap.set(ball.bowlerId, bowler);

      const overKey = `${ball.inningsNumber}:${ball.overNumber}`;
      const overAgg = oversMap.get(overKey) ?? {
        inningsNumber: ball.inningsNumber,
        overNumber: ball.overNumber,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
      };
      overAgg.runs += ball.totalRuns;
      if (ball.isWicket) overAgg.wickets += 1;
      if (ball.isLegalDelivery) overAgg.legalBalls += 1;
      oversMap.set(overKey, overAgg);

      return {
        seq: ball.seq,
        inningsNumber: ball.inningsNumber,
        overNumber: ball.overNumber,
        ballInOver: ball.ballInOver,
        isLegalDelivery: ball.isLegalDelivery,
        deliveryType: ball.deliveryType,
        strikerId: ball.strikerId,
        strikerName: ball.striker.name,
        nonStrikerId: ball.nonStrikerId,
        bowlerId: ball.bowlerId,
        bowlerName: ball.bowler.name,
        runsOffBat: ball.runsOffBat,
        extraRuns: ball.extraRuns,
        extraType: ball.extraType,
        totalRuns: ball.totalRuns,
        isBoundaryFour: ball.isBoundaryFour,
        isBoundarySix: ball.isBoundarySix,
        isWicket: ball.isWicket,
        dismissalType: ball.dismissalType,
        dismissedPlayerId: ball.dismissedPlayerId,
        scoreAfterBall: ball.scoreAfterBall,
        oversAfterBall: ball.oversAfterBall,
      };
    });

    return {
      matchId: match.id,
      title: match.title,
      status: match.status,
      totalOvers: match.totalOvers,
      cycleNumber: cycle.cycleNumber,
      currentInningsNumber: match.currentInningsNumber,
      homeTeam: match.homeTeam,
      awayTeam: match.awayTeam,
      players,
      innings: cycle.innings.map((i) => ({
        id: i.id,
        inningsNumber: i.inningsNumber,
        battingTeamId: i.battingTeamId,
        bowlingTeamId: i.bowlingTeamId,
        runs: i.runs,
        wickets: i.wickets,
        legalBalls: i.legalBalls,
        extras: i.extras,
        wides: i.wides,
        noBalls: i.noBalls,
        fours: i.fours,
        sixes: i.sixes,
        target: i.target,
        isCompleted: i.isCompleted,
        strikerId: i.strikerId,
        nonStrikerId: i.nonStrikerId,
        currentBowlerId: i.currentBowlerId,
      })),
      balls,
      batting: [...battingMap.values()],
      bowling: [...bowlingMap.values()],
      oversSummary: [...oversMap.values()],
    };
  });
}
