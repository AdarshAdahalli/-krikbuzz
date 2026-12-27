import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { SEED_TEAMS } from '../prisma/seed-data.js';
import {
  getMatchLeaderboard,
  recoverPendingPredictionSettlements,
  settleCompletedInningsLeftovers,
  settleOverPredictions,
} from '../src/services/predictionService.js';
import { simulateSingleDelivery } from '../src/simulator/matchSimulatorService.js';

const hasDatabaseUrl =
  typeof process.env.DATABASE_URL === 'string' && process.env.DATABASE_URL.trim().length > 0;

describe.skipIf(!hasDatabaseUrl)('Phase 6 predictions, locking, settlement & leaderboard tests', () => {
  const app = createApp();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const matchId = `phase6-pred-${suffix}`;
  const homeTeam = SEED_TEAMS[0]!;
  const awayTeam = SEED_TEAMS[1]!;
  const createdUserIds: string[] = [];

  const password = 'ExamplePassword123!';
  let tokenA = '';
  let tokenB = '';
  let tokenC = '';
  let userAId = '';
  let userBId = '';
  let userCId = '';

  beforeAll(async () => {
    await prisma.match.create({
      data: {
        id: matchId,
        title: 'Phase 6 Isolated 2-Over Match',
        format: 'T2',
        totalOvers: 2,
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

    const signupFan = async (tag: string, name: string) => {
      const res = await request(app).post('/api/auth/signup').send({
        email: `p6-${tag}-${suffix}@example.com`,
        password,
        name,
      });
      createdUserIds.push(res.body.user.id);
      return { token: res.body.token as string, id: res.body.user.id as string };
    };

    const a = await signupFan('a', 'Fan Alpha');
    const b = await signupFan('b', 'Fan Beta');
    const c = await signupFan('c', 'Fan Gamma');
    tokenA = a.token;
    userAId = a.id;
    tokenB = b.token;
    userBId = b.id;
    tokenC = c.token;
    userCId = c.id;
  });

  afterAll(async () => {
    await prisma.match.deleteMany({ where: { id: matchId } });
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it('enforces auth, validates payloads, prevents duplicates & concurrent duplicates, and locks on wide/no-ball', async () => {
    // Unauthenticated rejected with 401
    const unauth = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(unauth.status).toBe(401);

    // Invalid bucket / over / unknown match
    const badBucket = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 1, bucket: '1-5' });
    expect(badBucket.status).toBe(400);

    const badOver = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 99, bucket: '6-10' });
    expect(badOver.status).toBe(400);

    const missingMatch = await request(app)
      .post('/api/matches/does-not-exist-p6/predictions')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(missingMatch.status).toBe(404);

    // Arbitrary future over rejected (over 2 when over 1 hasn't even started)
    const futureOver = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(futureOver.status).toBe(409);

    // Simultaneous duplicate submissions from Fan A -> strictly 1 succeeds (201), 2 fail (409).
    const concurrent = await Promise.all([
      request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ innings: 1, over: 1, bucket: '6-10', userId: userBId, points: 999 }),
      request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ innings: 1, over: 1, bucket: '0-5' }),
      request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ innings: 1, over: 1, bucket: '11+' }),
    ]);
    const statuses = concurrent.map((r) => r.status).sort((x, y) => x - y);
    expect(statuses).toEqual([201, 409, 409]);

    const winning = concurrent.find((r) => r.status === 201)!;
    expect(winning.body.prediction.points).toBeNull();

    // Verify stored user is Fan A (never spoofed userBId)
    const stored = await prisma.prediction.findUnique({ where: { id: winning.body.prediction.id } });
    expect(stored?.userId).toBe(userAId);

    // First delivery is a WIDE -> MUST lock over 1 immediately!
    await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'WIDE' } });

    const lockedAfterWide = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(lockedAfterWide.status).toBe(409);
    expect(lockedAfterWide.body.error.code).toBe('PREDICTION_LOCKED');

    // Over 2 IS now open for all 3 fans!
    const pA = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 2, bucket: '11+' });
    const pB = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    const pC = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${tokenC}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect([pA.status, pB.status, pC.status]).toEqual([201, 201, 201]);

    // Finish over 1 (6 legal dots -> over 1 total is 1 run including the wide -> bucket '0-5').
    for (let i = 0; i < 6; i += 1) {
      await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'DOT' } });
    }

    // Settle over 1 twice -> verify exact-once settlement and extras counted!
    const s1 = await settleOverPredictions({
      matchId,
      cycleNumber: 1,
      inningsNumber: 1,
      overNumber: 1,
    });
    expect(s1.actualRuns).toBe(1);
    expect(s1.winningBucket).toBe('0-5');
    expect(s1.settledCount).toBe(1);

    const s1Again = await settleOverPredictions({
      matchId,
      cycleNumber: 1,
      inningsNumber: 1,
      overNumber: 1,
    });
    expect(s1Again.settledCount).toBe(0);

    // First delivery of over 2 is a NO-BALL with 4 bat runs (+5 total!) -> locks over 2!
    await simulateSingleDelivery(matchId, {
      outcome: { deliveryType: 'NO_BALL', runsOffBat: 4, extraRuns: 1 },
    });

    // Past over 1 rejected
    const pastOver = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${tokenC}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(pastOver.status).toBe(409);

    // Finish over 2 with 6 legal runs (6 + 5 from NB = 11 => bucket '11+' -> A:10, B:3, C:0!).
    await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'SIX' } });
    for (let i = 0; i < 5; i += 1) {
      await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'DOT' } });
    }

    // Use restart settlement recovery to verify it finds & settles pending over 2!
    const recovered = await recoverPendingPredictionSettlements(matchId);
    expect(recovered).toBe(3);

    // Leaderboard check: no private fields (email/passwordHash), exact ordering!
    const lbRes = await request(app).get(`/api/matches/${matchId}/leaderboard`);
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.cycle).toBe(1);
    const entries = lbRes.body.entries as Array<{
      rank: number;
      userId: string;
      name: string;
      points: number;
      exactHits: number;
      adjacentHits: number;
      email?: string;
    }>;
    expect(entries).toHaveLength(3);
    expect(entries[0]!.userId).toBe(userAId);
    expect(entries[0]!.rank).toBe(1);
    expect(entries[0]!.exactHits).toBeGreaterThanOrEqual(1);
    expect(entries[1]!.userId).toBe(userBId);
    expect(entries[1]!.points).toBe(3);
    expect(entries[2]!.userId).toBe(userCId);
    expect(entries[2]!.points).toBe(0);
    for (const e of entries) {
      expect(e.email).toBeUndefined();
    }

    // Innings 2: Fan A predicts over 1, then batting team gets all-out / finishes early; unplayed over 2 voided.
    const inn2Pred = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 2, over: 1, bucket: '6-10' });
    expect(inn2Pred.status).toBe(201);

    // Chase down 13 in 3 deliveries (incomplete final over 1 of innings 2 => 18 runs => '11+' => 3 pts adjacent).
    await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'SIX' } });
    await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'SIX' } });
    await simulateSingleDelivery(matchId, { outcome: { deliveryType: 'SIX' } });

    await settleCompletedInningsLeftovers({
      matchId,
      cycleNumber: 1,
      inningsNumber: 2,
    });

    // Cycle 1 preserved in DB; fresh Cycle 2 leaderboard is empty!
    const cycle1Lb = await getMatchLeaderboard(matchId, 1);
    expect(cycle1Lb.entries.find((e) => e.userId === userAId)?.points).toBe(
      entries[0]!.points + 3,
    );

    const cycle2Lb = await getMatchLeaderboard(matchId, 2);
    expect(cycle2Lb.entries).toEqual([]);
  }, 60_000);
});
