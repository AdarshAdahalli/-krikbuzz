import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PredictionBucket, Prisma, PrismaClient, UserRole } from '@prisma/client';
import { runSeed } from '../prisma/seed.js';
import { SEED_DEMO_MATCH, SEED_TEAMS } from '../prisma/seed-data.js';

const hasDatabaseUrl =
  typeof process.env.DATABASE_URL === 'string' && process.env.DATABASE_URL.trim().length > 0;

describe.skipIf(!hasDatabaseUrl)('Phase 2 PostgreSQL & Prisma integration tests', () => {
  const prisma = new PrismaClient();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const testEmail = `phase2-test-${suffix}@example.com`;
  const testMatchId = `phase2-test-match-${suffix}`;
  const createdUserIds: string[] = [];
  const createdMatchIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
    await runSeed(prisma);
  });

  afterAll(async () => {
    if (createdMatchIds.length > 0) {
      await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it('connects to PostgreSQL', async () => {
    const result = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1 AS ok`;
    expect(result[0]?.ok).toBe(1);
  });

  it('ensures permanent demo match exists with cycles, 2 innings per cycle, and valid match/innings relationships', async () => {
    const demoMatch = await prisma.match.findUnique({
      where: { id: SEED_DEMO_MATCH.id },
      include: {
        homeTeam: true,
        awayTeam: true,
        cycles: {
          orderBy: { cycleNumber: 'asc' },
          include: {
            innings: { orderBy: { inningsNumber: 'asc' } },
          },
        },
      },
    });

    expect(demoMatch).not.toBeNull();
    expect(demoMatch?.id).toBe('demo');
    expect(demoMatch?.homeTeam.id).toBe(SEED_TEAMS[0]!.id);
    expect(demoMatch?.awayTeam.id).toBe(SEED_TEAMS[1]!.id);
    expect(demoMatch?.cycles.length).toBeGreaterThanOrEqual(1);

    const cycle1 = demoMatch!.cycles[0]!;
    expect(cycle1.innings).toHaveLength(2);
    expect(cycle1.innings[0]!.battingTeamId).toBe(SEED_TEAMS[0]!.id);
    expect(cycle1.innings[1]!.battingTeamId).toBe(SEED_TEAMS[1]!.id);
    expect(cycle1.innings[0]!.runs).toBeGreaterThanOrEqual(0);
    expect(cycle1.innings[0]!.wickets).toBeGreaterThanOrEqual(0);
    expect(cycle1.innings[0]!.wickets).toBeLessThanOrEqual(10);
    expect(cycle1.innings[1]!.runs).toBeGreaterThanOrEqual(0);
    expect(cycle1.innings[1]!.wickets).toBeGreaterThanOrEqual(0);
    expect(cycle1.innings[1]!.wickets).toBeLessThanOrEqual(10);
  });

  it('seeds exactly 22 players across the 2 demo teams and is idempotent on repeat runs', async () => {
    const teamIds = SEED_TEAMS.map((t) => t.id);
    const beforeCount = await prisma.player.count({ where: { teamId: { in: teamIds } } });
    const beforeCycles = await prisma.matchCycle.count({ where: { matchId: SEED_DEMO_MATCH.id } });
    const beforeInnings = await prisma.innings.count({ where: { matchId: SEED_DEMO_MATCH.id } });

    await runSeed(prisma);

    const afterCount = await prisma.player.count({ where: { teamId: { in: teamIds } } });
    const afterCycles = await prisma.matchCycle.count({ where: { matchId: SEED_DEMO_MATCH.id } });
    const afterInnings = await prisma.innings.count({ where: { matchId: SEED_DEMO_MATCH.id } });

    expect(beforeCount).toBe(22);
    expect(afterCount).toBe(22);
    expect(afterCycles).toBe(beforeCycles);
    expect(afterInnings).toBe(beforeInnings);
  });

  it('enforces unique email constraint and defaults user role to FAN', async () => {
    const user = await prisma.user.create({
      data: {
        name: 'Phase 2 Test Fan',
        email: testEmail,
        passwordHash: 'test-hash-not-real',
      },
    });
    createdUserIds.push(user.id);
    expect(user.role).toBe(UserRole.FAN);

    let duplicateError: unknown;
    try {
      await prisma.user.create({
        data: {
          name: 'Duplicate Fan',
          email: testEmail,
          passwordHash: 'test-hash-2',
        },
      });
    } catch (err) {
      duplicateError = err;
    }

    expect(duplicateError).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((duplicateError as Prisma.PrismaClientKnownRequestError).code).toBe('P2002');
  });

  it('enforces unique (matchId, seq) on Ball and unique prediction per user/cycle/innings/over', async () => {
    const homeTeam = SEED_TEAMS[0]!;
    const awayTeam = SEED_TEAMS[1]!;

    const testMatch = await prisma.match.create({
      data: {
        id: testMatchId,
        title: 'Isolated Phase 2 Test Match',
        homeTeamId: homeTeam.id,
        awayTeamId: awayTeam.id,
      },
    });
    createdMatchIds.push(testMatch.id);

    const testCycle = await prisma.matchCycle.create({
      data: {
        matchId: testMatch.id,
        cycleNumber: 1,
      },
    });

    const testInnings = await prisma.innings.create({
      data: {
        matchId: testMatch.id,
        cycleId: testCycle.id,
        inningsNumber: 1,
        battingTeamId: homeTeam.id,
        bowlingTeamId: awayTeam.id,
      },
    });

    await prisma.ball.create({
      data: {
        matchId: testMatch.id,
        cycleId: testCycle.id,
        inningsId: testInnings.id,
        seq: 1,
        inningsNumber: 1,
        overNumber: 1,
        ballInOver: 1,
        legalBallInOver: 1,
        strikerId: homeTeam.players[0]!.id,
        nonStrikerId: homeTeam.players[1]!.id,
        bowlerId: awayTeam.players[10]!.id,
        runsOffBat: 1,
        totalRuns: 1,
        scoreAfterBall: '1/0',
        oversAfterBall: '0.1',
      },
    });

    let dupBallError: unknown;
    try {
      await prisma.ball.create({
        data: {
          matchId: testMatch.id,
          cycleId: testCycle.id,
          inningsId: testInnings.id,
          seq: 1,
          inningsNumber: 1,
          overNumber: 1,
          ballInOver: 2,
          legalBallInOver: 2,
          strikerId: homeTeam.players[1]!.id,
          nonStrikerId: homeTeam.players[0]!.id,
          bowlerId: awayTeam.players[10]!.id,
          runsOffBat: 0,
          totalRuns: 0,
          scoreAfterBall: '1/0',
          oversAfterBall: '0.2',
        },
      });
    } catch (err) {
      dupBallError = err;
    }

    expect(dupBallError).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((dupBallError as Prisma.PrismaClientKnownRequestError).code).toBe('P2002');

    const user = await prisma.user.create({
      data: {
        name: 'Prediction Test Fan',
        email: `phase2-pred-${suffix}@example.com`,
        passwordHash: 'test-hash-not-real',
      },
    });
    createdUserIds.push(user.id);

    await prisma.prediction.create({
      data: {
        userId: user.id,
        matchId: testMatch.id,
        cycleId: testCycle.id,
        inningsNumber: 1,
        overNumber: 2,
        bucket: PredictionBucket.BUCKET_6_10,
      },
    });

    let dupPredError: unknown;
    try {
      await prisma.prediction.create({
        data: {
          userId: user.id,
          matchId: testMatch.id,
          cycleId: testCycle.id,
          inningsNumber: 1,
          overNumber: 2,
          bucket: PredictionBucket.BUCKET_0_5,
        },
      });
    } catch (err) {
      dupPredError = err;
    }

    expect(dupPredError).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((dupPredError as Prisma.PrismaClientKnownRequestError).code).toBe('P2002');
  });
});
