import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { SEED_TEAMS } from '../prisma/seed-data.js';
import { simulateSingleDelivery } from '../src/simulator/matchSimulatorService.js';
import {
  getFanPredictionHistory,
  getMatchLeaderboard,
  getUserPredictionState,
  settleCompletedInningsLeftovers,
  settleOverPredictions,
  submitPrediction,
} from '../src/services/predictionService.js';
import { getPredictionBucketForRuns, scorePredictionBucket } from '../src/utils/predictionScoring.js';

const hasDatabaseUrl =
  typeof process.env.DATABASE_URL === 'string' && process.env.DATABASE_URL.trim().length > 0;

describe.skipIf(!hasDatabaseUrl)('Over selection modes & clickable leaderboard history', () => {
  const app = createApp();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const matchId = `pred-feat-${suffix}`;
  const homeTeam = SEED_TEAMS[0]!;
  const awayTeam = SEED_TEAMS[1]!;
  const createdUserIds: string[] = [];
  let userAId = '';
  let userBId = '';

  beforeAll(async () => {
    await prisma.match.create({
      data: {
        id: matchId,
        title: `Prediction Features Test ${suffix}`,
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
      email: `pfeat-a-${suffix}@example.com`,
      password: 'ExamplePassword123!',
      name: 'Feature Fan A',
    });
    const signupB = await request(app).post('/api/auth/signup').send({
      email: `pfeat-b-${suffix}@example.com`,
      password: 'ExamplePassword123!',
      name: 'Feature Fan B',
    });
    userAId = signupA.body.user.id;
    userBId = signupB.body.user.id;
    createdUserIds.push(userAId, userBId);
  });

  afterAll(async () => {
    await prisma.match.deleteMany({ where: { id: matchId } });
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it('enforces strict next-over mode when allowFutureOvers is false', async () => {
    const state = await getUserPredictionState(userAId, matchId, { allowFutureOvers: false });
    expect(state.allowFutureOvers).toBe(false);
    expect(state.eligibleOver).toBe(1);

    await expect(
      submitPrediction(
        userAId,
        matchId,
        { innings: 1, over: 2, bucket: '6-10' },
        { allowFutureOvers: false },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'OVER_NOT_OPEN' });

    const saved = await submitPrediction(
      userAId,
      matchId,
      { innings: 1, over: 1, bucket: '6-10' },
      { allowFutureOvers: false },
    );
    expect(saved.prediction.over).toBe(1);
    expect(saved.prediction.bucket).toBe('6-10');
  });

  it('supports future overs, enforces locks/duplicates, voids unplayed overs, and reconciles history privacy & totals', async () => {
    const futureState = await getUserPredictionState(userAId, matchId, { allowFutureOvers: true });
    expect(futureState.allowFutureOvers).toBe(true);

    // Fan A predicts multiple future overs: 2, 3, 5 (note over 5 will be unplayed / voided!).
    await submitPrediction(
      userAId,
      matchId,
      { innings: 1, over: 2, bucket: '0-5' },
      { allowFutureOvers: true },
    );
    await submitPrediction(
      userAId,
      matchId,
      { innings: 1, over: 3, bucket: '11+' },
      { allowFutureOvers: true },
    );
    await submitPrediction(
      userAId,
      matchId,
      { innings: 1, over: 5, bucket: '6-10' },
      { allowFutureOvers: true },
    );

    // Duplicate future prediction rejected transactionally.
    await expect(
      submitPrediction(
        userAId,
        matchId,
        { innings: 1, over: 3, bucket: '0-5' },
        { allowFutureOvers: true },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'DUPLICATE_PREDICTION' });

    // Before settlement, Fan A's history MUST hide ALL pending predictions (even to public API!).
    const pendingHistoryRes = await request(app).get(
      `/api/matches/${matchId}/leaderboard/${userAId}/history`,
    );
    expect(pendingHistoryRes.status).toBe(200);
    expect(pendingHistoryRes.body.history).toEqual([]);
    expect(pendingHistoryRes.body.totalPoints).toBe(0);
    expect(pendingHistoryRes.body.email).toBeUndefined();
    expect(pendingHistoryRes.body.passwordHash).toBeUndefined();

    // Simulate Over 1 with a WIDE + 6 legal singles = 7 runs (bucket 6-10 -> Fan A gets +10!).
    const wideBall = await simulateSingleDelivery(matchId, {
      outcome: { deliveryType: 'WIDE', runsOffBat: 0, extraRuns: 1 },
    });
    expect(wideBall.scoreboard.predictionWindow?.eligibleOver).toBe(2);

    // Active wide-locked over 1 rejected even in future-over mode!
    await expect(
      submitPrediction(
        userBId,
        matchId,
        { innings: 1, over: 1, bucket: '6-10' },
        { allowFutureOvers: true },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'PREDICTION_LOCKED' });

    let ov1Runs = wideBall.ball.totalRuns;
    for (let i = 0; i < 6; i += 1) {
      const b = await simulateSingleDelivery(matchId, {
        outcome: { deliveryType: 'SINGLE', runsOffBat: 1, extraRuns: 0 },
      });
      ov1Runs += b.ball.totalRuns;
    }
    expect(ov1Runs).toBe(7);
    await settleOverPredictions({ matchId, cycleNumber: 1, inningsNumber: 1, overNumber: 1 });

    // Completed over 1 rejected.
    await expect(
      submitPrediction(
        userBId,
        matchId,
        { innings: 1, over: 1, bucket: '0-5' },
        { allowFutureOvers: true },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'PREDICTION_LOCKED' });

    // Simulate Over 2: 6 singles = 6 runs (bucket 6-10 -> Fan A predicted 0-5 -> ADJACENT +3).
    let ov2Runs = 0;
    for (let i = 0; i < 6; i += 1) {
      const b = await simulateSingleDelivery(matchId, {
        outcome: { deliveryType: 'SINGLE', runsOffBat: 1, extraRuns: 0 },
      });
      ov2Runs += b.ball.totalRuns;
    }
    expect(ov2Runs).toBe(6);
    await settleOverPredictions({ matchId, cycleNumber: 1, inningsNumber: 1, overNumber: 2 });

    // Simulate Over 3: 6 dots = 0 runs (bucket 0-5 -> Fan A predicted 11+ -> INCORRECT 0).
    for (let i = 0; i < 6; i += 1) {
      await simulateSingleDelivery(matchId, {
        outcome: { deliveryType: 'DOT', runsOffBat: 0, extraRuns: 0 },
      });
    }
    await settleOverPredictions({ matchId, cycleNumber: 1, inningsNumber: 1, overNumber: 3 });

    // Pending Over 5 must STILL NOT appear in history before innings completes!
    const midHistory = await getFanPredictionHistory(matchId, userAId);
    expect(midHistory.history.map((h) => h.over)).toEqual([1, 2, 3]);
    expect(midHistory.totalPoints).toBe(13);

    // End innings 1 early (simulate all-out via wickets? Or mark innings completed + void leftovers).
    const innings1 = await prisma.innings.findFirstOrThrow({
      where: { matchId, inningsNumber: 1 },
    });
    await prisma.innings.update({
      where: { id: innings1.id },
      data: { isCompleted: true },
    });
    const leftover = await settleCompletedInningsLeftovers({
      matchId,
      cycleNumber: 1,
      inningsNumber: 1,
    });
    expect(leftover.settledCount).toBe(1);

    // Verify full history endpoint via HTTP: sorted, includes extras, voided row, matches leaderboard exactly.
    const [lb, historyRes] = await Promise.all([
      getMatchLeaderboard(matchId),
      request(app).get(`/api/matches/${matchId}/leaderboard/${userAId}/history`),
    ]);

    expect(historyRes.status).toBe(200);
    const body = historyRes.body;
    expect(body.userId).toBe(userAId);
    expect(body.name).toBe('Feature Fan A');
    expect(body.rank).toBe(1);
    expect(body.totalSettled).toBe(4);
    expect(body.correctPredictions).toBe(1);
    expect(body.adjacentPredictions).toBe(1);
    expect(body.incorrectPredictions).toBe(1);
    expect(body.voidedPredictions).toBe(1);
    expect(body.email).toBeUndefined();

    // Verify strict reconciliation with leaderboard points.
    const expectedSum =
      scorePredictionBucket('6-10', getPredictionBucketForRuns(ov1Runs)) +
      scorePredictionBucket('0-5', getPredictionBucketForRuns(ov2Runs)) +
      scorePredictionBucket('11+', getPredictionBucketForRuns(0));
    expect(body.totalPoints).toBe(expectedSum);
    expect(body.totalPoints).toBe(lb.entries[0]?.points);

    expect(body.history).toMatchObject([
      {
        innings: 1,
        over: 1,
        predictedBucket: '6-10',
        actualRuns: 7, // includes the wide extra!
        actualBucket: '6-10',
        points: 10,
        result: 'CORRECT',
      },
      {
        innings: 1,
        over: 2,
        predictedBucket: '0-5',
        actualRuns: 6,
        actualBucket: '6-10',
        points: 3,
        result: 'ADJACENT',
      },
      {
        innings: 1,
        over: 3,
        predictedBucket: '11+',
        actualRuns: 0,
        actualBucket: '0-5',
        points: 0,
        result: 'INCORRECT',
      },
      {
        innings: 1,
        over: 5,
        predictedBucket: '6-10',
        actualRuns: null,
        actualBucket: null,
        points: 0,
        result: 'VOIDED',
      },
    ]);

    // 404 checks.
    const badMatch = await request(app).get(
      `/api/matches/does-not-exist-xyz/leaderboard/${userAId}/history`,
    );
    expect(badMatch.status).toBe(404);

    const badUser = await request(app).get(
      `/api/matches/${matchId}/leaderboard/non-existent-user/history`,
    );
    expect(badUser.status).toBe(404);
  }, 60_000);
});
