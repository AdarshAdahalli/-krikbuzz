import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { SEED_TEAMS } from '../prisma/seed-data.js';
import { simulateSingleDelivery } from '../src/simulator/matchSimulatorService.js';
import { settleOverPredictions } from '../src/services/predictionService.js';
import { getPredictionBucketForRuns, scorePredictionBucket } from '../src/utils/predictionScoring.js';

const hasDatabaseUrl =
  typeof process.env.DATABASE_URL === 'string' && process.env.DATABASE_URL.trim().length > 0;

describe.skipIf(!hasDatabaseUrl)('Prediction synchronization across 5 consecutive overs', () => {
  const app = createApp();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const matchId = `pred-sync-${suffix}`;
  const homeTeam = SEED_TEAMS[0]!;
  const awayTeam = SEED_TEAMS[1]!;
  const createdUserIds: string[] = [];
  let tokenA = '';
  let tokenB = '';
  let userAId = '';
  let userBId = '';

  beforeAll(async () => {
    await prisma.match.create({
      data: {
        id: matchId,
        title: `Prediction Sync Test ${suffix}`,
        homeTeamId: homeTeam.id,
        awayTeamId: awayTeam.id,
        totalOvers: 6,
      },
    });
    const cycle = await prisma.matchCycle.create({ data: { matchId, cycleNumber: 1 } });
    await prisma.innings.createMany({
      data: [
        {
          matchId,
          cycleId: cycle.id,
          inningsNumber: 1,
          battingTeamId: homeTeam.id,
          bowlingTeamId: awayTeam.id,
        },
        {
          matchId,
          cycleId: cycle.id,
          inningsNumber: 2,
          battingTeamId: awayTeam.id,
          bowlingTeamId: homeTeam.id,
        },
      ],
    });

    const signupA = await request(app).post('/api/auth/signup').send({
      email: `psync-a-${suffix}@example.com`,
      password: 'ExamplePassword123!',
      name: 'Sync Fan A',
    });
    const signupB = await request(app).post('/api/auth/signup').send({
      email: `psync-b-${suffix}@example.com`,
      password: 'ExamplePassword123!',
      name: 'Sync Fan B',
    });
    tokenA = signupA.body.token;
    userAId = signupA.body.user.id;
    tokenB = signupB.body.token;
    userBId = signupB.body.user.id;
    createdUserIds.push(userAId, userBId);
  });

  afterAll(async () => {
    await prisma.match.deleteMany({ where: { id: matchId } });
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it('keeps eligibility authoritative across 5 consecutive overs with 2 users, wide lock, 409 details, duplicates, settlement, and leaderboard', async () => {
    let expectedTotalA = 0;
    let expectedTotalB = 0;

    for (let over = 1; over <= 5; over += 1) {
      // 1. Check authoritative eligibility endpoint BEFORE over starts.
      const stateBefore = await request(app)
        .get(`/api/matches/${matchId}/predictions/me`)
        .set('Authorization', `Bearer ${tokenA}`);
      expect(stateBefore.status).toBe(200);
      expect(stateBefore.body.eligibleOver).toBe(over);
      expect(typeof stateBefore.body.lastSeq).toBe('number');
      expect(stateBefore.body.totalOvers).toBe(6);

      // 2. Both users submit before lock (201).
      const bucketA = over % 2 === 1 ? '6-10' : '0-5';
      const bucketB = '11+';
      const subA = await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ innings: 1, over, bucket: bucketA });
      expect(subA.status).toBe(201);

      const subB = await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ innings: 1, over, bucket: bucketB });
      expect(subB.status).toBe(201);

      // 3. Duplicate submission must return 409 DUPLICATE_PREDICTION.
      const dupA = await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ innings: 1, over, bucket: '11+' });
      expect(dupA.status).toBe(409);
      expect(dupA.body.error.code).toBe('DUPLICATE_PREDICTION');

      // 4. First delivery locks `over` immediately (use WIDE on over 3 to verify extras lock!).
      const firstOutcome =
        over === 3
          ? { deliveryType: 'WIDE' as const, runsOffBat: 0, extraRuns: 1 }
          : { deliveryType: 'SINGLE' as const, runsOffBat: 1, extraRuns: 0 };
      const firstSim = await simulateSingleDelivery(matchId, { outcome: firstOutcome });
      expect(firstSim.scoreboard.predictionWindow?.eligibleOver).toBe(over + 1);
      expect(firstSim.scoreboard.predictionWindow?.lockedOver).toBe(over);

      // 5. Late submission for `over` returns 409 PREDICTION_LOCKED WITH authoritative details!
      const late = await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ innings: 1, over, bucket: '0-5' });
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe('PREDICTION_LOCKED');
      expect(late.body.error.details.eligibleOver).toBe(over + 1);
      expect(late.body.error.details.lockedOver).toBe(over);
      expect(late.body.error.details.lastSeq).toBe(firstSim.ball.seq);

      // 6. Complete remaining legal balls of `over`.
      const remaining = over === 3 ? 6 : 5;
      let overRuns = firstSim.ball.totalRuns;
      for (let b = 0; b < remaining; b += 1) {
        const sim = await simulateSingleDelivery(matchId, {
          outcome:
            b === 0 && over === 2
              ? { deliveryType: 'DOUBLE', runsOffBat: 2, extraRuns: 0 }
              : { deliveryType: 'SINGLE', runsOffBat: 1, extraRuns: 0 },
        });
        overRuns += sim.ball.totalRuns;
      }

      // 7. Settle and verify exact 10/3/0 scoring.
      const settled = await settleOverPredictions({
        matchId,
        cycleNumber: 1,
        inningsNumber: 1,
        overNumber: over,
      });
      expect(settled.settledCount).toBe(2);
      expect(settled.actualRuns).toBe(overRuns);
      const winBucket = getPredictionBucketForRuns(overRuns);
      expectedTotalA += scorePredictionBucket(bucketA, winBucket);
      expectedTotalB += scorePredictionBucket(bucketB, winBucket);
    }

    // 8. Verify final leaderboard matches exact summed points across all 5 overs.
    const lb = await request(app).get(`/api/matches/${matchId}/leaderboard`);
    expect(lb.status).toBe(200);
    const entryA = lb.body.entries.find((e: { userId: string }) => e.userId === userAId);
    const entryB = lb.body.entries.find((e: { userId: string }) => e.userId === userBId);
    expect(entryA.points).toBe(expectedTotalA);
    expect(entryB.points).toBe(expectedTotalB);
    expect(entryA.predictionsCount).toBe(5);
    expect(entryB.predictionsCount).toBe(5);
  }, 60_000);
});
