import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { getStoredMatchStatistics } from '../src/repositories/matchStatsRepository.js';
import { SEED_TEAMS } from '../prisma/seed-data.js';
import { matchEventBus } from '../src/simulator/matchEvents.js';
import { simulateSingleDelivery } from '../src/simulator/matchSimulatorService.js';

const hasDatabaseUrl =
  typeof process.env.DATABASE_URL === 'string' && process.env.DATABASE_URL.trim().length > 0;

describe.skipIf(!hasDatabaseUrl)('Phase 4 simulator, lifecycle, concurrency & replay tests', () => {
  const app = createApp();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const matchId = `phase4-sim-${suffix}`;
  const homeTeam = SEED_TEAMS[0]!;
  const awayTeam = SEED_TEAMS[1]!;

  beforeAll(async () => {
    await prisma.match.create({
      data: {
        id: matchId,
        title: 'Phase 4 Isolated 1-Over Match',
        format: 'T1',
        totalOvers: 1,
        homeTeamId: homeTeam.id,
        awayTeamId: awayTeam.id,
        isAlwaysLive: true,
      },
    });
    const cycle = await prisma.matchCycle.create({
      data: { matchId, cycleNumber: 1 },
    });
    await prisma.innings.createMany({
      data: [
        {
          matchId,
          cycleId: cycle.id,
          inningsNumber: 1,
          battingTeamId: homeTeam.id,
          bowlingTeamId: awayTeam.id,
          strikerId: homeTeam.players[0]!.id,
          nonStrikerId: homeTeam.players[1]!.id,
          currentBowlerId: awayTeam.players[10]!.id,
        },
        {
          matchId,
          cycleId: cycle.id,
          inningsNumber: 2,
          battingTeamId: awayTeam.id,
          bowlingTeamId: homeTeam.id,
          strikerId: awayTeam.players[0]!.id,
          nonStrikerId: awayTeam.players[1]!.id,
          currentBowlerId: homeTeam.players[10]!.id,
        },
      ],
    });
  });

  afterAll(async () => {
    await prisma.match.deleteMany({ where: { id: matchId } });
  });

  it('validates replay query params, 404s unknown match, and lists matches', async () => {
    const matchesRes = await request(app).get('/api/matches');
    expect(matchesRes.status).toBe(200);
    expect(Array.isArray(matchesRes.body.matches)).toBe(true);
    expect(matchesRes.body.matches.some((m: { id: string }) => m.id === 'demo')).toBe(true);

    const invalidSince = await request(app).get(`/api/matches/${matchId}/balls?since=-5`);
    expect(invalidSince.status).toBe(400);
    expect(invalidSince.body.error.code).toBe('INVALID_SINCE_PARAM');

    const badStringSince = await request(app).get(`/api/matches/${matchId}/balls?since=abc`);
    expect(badStringSince.status).toBe(400);

    const unknownMatch = await request(app).get('/api/matches/missing-match-xyz/balls?since=0');
    expect(unknownMatch.status).toBe(404);
  });

  it('emits lifecycle events, loops cycles cleanly, keeps seq strictly monotonic, and supports replay', async () => {
    const emitted: {
      overStarted: number[];
      balls: number[];
      overCompleted: number[];
      inningsCompleted: number[];
      matchCompleted: number[];
    } = {
      overStarted: [],
      balls: [],
      overCompleted: [],
      inningsCompleted: [],
      matchCompleted: [],
    };

    const onOverStart = (e: { matchId: string; seq: number }) => {
      if (e.matchId === matchId) emitted.overStarted.push(e.seq);
    };
    const onBall = (e: { matchId: string; seq: number }) => {
      if (e.matchId === matchId) emitted.balls.push(e.seq);
    };
    const onOverEnd = (e: { matchId: string; seq: number }) => {
      if (e.matchId === matchId) emitted.overCompleted.push(e.seq);
    };
    const onInningsEnd = (e: { matchId: string; seq: number }) => {
      if (e.matchId === matchId) emitted.inningsCompleted.push(e.seq);
    };
    const onMatchEnd = (e: { matchId: string; seq: number }) => {
      if (e.matchId === matchId) emitted.matchCompleted.push(e.seq);
    };

    matchEventBus.onEvent('over_started', onOverStart);
    matchEventBus.onEvent('ball', onBall);
    matchEventBus.onEvent('over_completed', onOverEnd);
    matchEventBus.onEvent('innings_completed', onInningsEnd);
    matchEventBus.onEvent('match_completed', onMatchEnd);

    try {
      // First delivery of innings 1 is a WIDE -> must mark over started without advancing legalBalls.
      const b1 = await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'WIDE' } });
      expect(b1.ball.seq).toBe(1);
      expect(b1.ball.type).toBe('ball');
      expect(b1.events.overStarted?.overNumber).toBe(1);
      expect(b1.scoreboard.legalBalls).toBe(0);
      expect(b1.scoreboard.runs).toBe(1);

      // Complete remaining 6 legal balls of innings 1 (4, 6, 1, 0, 2, 0 => 14 total).
      for (const deliveryType of ['FOUR', 'SIX', 'SINGLE', 'DOT', 'DOUBLE', 'DOT'] as const) {
        await simulateSingleDelivery(matchId, { outcome: { deliveryType } });
      }

      const afterInnings1 = await prisma.match.findUnique({ where: { id: matchId } });
      expect(afterInnings1?.currentInningsNumber).toBe(2);
      expect(afterInnings1?.lastSeq).toBe(7);

      // Chase down 15 in 3 legal deliveries (6, 6, 4 => 16/0, target 15 achieved!).
      await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'SIX' } });
      await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'SIX' } });
      const winBall = await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'FOUR' } });

      expect(winBall.ball.seq).toBe(10);
      expect(winBall.events.matchCompleted?.cycleNumber).toBe(1);
      expect(winBall.events.matchCompleted?.nextCycleNumber).toBe(2);
      expect(winBall.events.matchCompleted?.resultSummary).toContain('won by 10 wickets');

      // Deliver first ball of cycle 2 -> sequence MUST continue at 11 (never reset!).
      const cycle2Ball = await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'SINGLE' } });
      expect(cycle2Ball.ball.seq).toBe(11);
      expect(cycle2Ball.ball.cycle).toBe(2);
      expect(cycle2Ball.ball.innings).toBe(1);

      // Allow setImmediate event dispatch to flush.
      await new Promise((resolve) => setTimeout(resolve, 25));

      expect(emitted.balls).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      expect(emitted.overStarted).toContain(1);
      expect(emitted.overCompleted).toContain(7);
      expect(emitted.inningsCompleted).toEqual([7, 10]);
      expect(emitted.matchCompleted).toEqual([10]);

      // Verify REST replay endpoint ordering, completeness, and since filter.
      const allRes = await request(app).get(`/api/matches/${matchId}/balls`);
      expect(allRes.status).toBe(200);
      expect(allRes.body.balls).toHaveLength(11);
      expect(allRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
      ]);
      expect(allRes.body.balls.every((b: { type: string }) => b.type === 'ball')).toBe(true);

      const sinceRes = await request(app).get(`/api/matches/${matchId}/balls?since=7`);
      expect(sinceRes.status).toBe(200);
      expect(sinceRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([8, 9, 10, 11]);

      // Verify concurrent simulations serialize safely with zero duplicate seq numbers.
      const concurrentResults = await Promise.all([
        simulateSingleDelivery(matchId, { outcome: { deliveryType: 'DOT' } }),
        simulateSingleDelivery(matchId, { outcome: { deliveryType: 'SINGLE' } }),
        simulateSingleDelivery(matchId, { outcome: { deliveryType: 'DOUBLE' } }),
        simulateSingleDelivery(matchId, { outcome: { deliveryType: 'FOUR' } }),
      ]);

      const concurrentSeqs = concurrentResults.map((r) => r.ball.seq).sort((a, b) => a - b);
      expect(concurrentSeqs).toEqual([12, 13, 14, 15]);

      const stats = await getStoredMatchStatistics(prisma, matchId);
      expect(stats).not.toBeNull();
      expect(stats!.totalDeliveries).toBe(15);
    } finally {
      matchEventBus.offEvent('over_started', onOverStart);
      matchEventBus.offEvent('ball', onBall);
      matchEventBus.offEvent('over_completed', onOverEnd);
      matchEventBus.offEvent('innings_completed', onInningsEnd);
      matchEventBus.offEvent('match_completed', onMatchEnd);
    }
  });
});
