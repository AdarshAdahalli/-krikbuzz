import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const getActiveCycleAskSnapshotMock = vi.fn();

vi.mock('../src/repositories/matchStatsRepository.js', () => ({
  getActiveCycleAskSnapshot: (...args: unknown[]) => getActiveCycleAskSnapshotMock(...args),
}));

import { getMatchScorecardHandler } from '../src/controllers/scorecardController.js';

function createMockRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as Response & { statusCode: number; body: Record<string, unknown> };
}

describe('GET /api/matches/:id/scorecard', () => {
  beforeEach(() => {
    getActiveCycleAskSnapshotMock.mockReset();
  });

  it('computes accurate full-innings batting, bowling, extras, and partnership including non-striker run out', async () => {
    getActiveCycleAskSnapshotMock.mockResolvedValue({
      matchId: 'demo',
      title: 'Coastal Comets vs Deccan Strikers',
      status: 'LIVE',
      totalOvers: 20,
      cycleNumber: 3,
      currentInningsNumber: 1,
      homeTeam: { id: 't1', name: 'Coastal Comets' },
      awayTeam: { id: 't2', name: 'Deccan Strikers' },
      players: [
        { id: 'p1', name: 'Aarav Nair', teamId: 't1', role: 'BATTER' },
        { id: 'p2', name: 'Rohan Kulkarni', teamId: 't1', role: 'BATTER' },
        { id: 'p3', name: 'Vikram Menon', teamId: 't1', role: 'BATTER' },
        { id: 'b1', name: 'Deepak Chahar', teamId: 't2', role: 'BOWLER' },
      ],
      innings: [
        {
          id: 'inn1',
          inningsNumber: 1,
          battingTeamId: 't1',
          bowlingTeamId: 't2',
          runs: 11,
          wickets: 1,
          legalBalls: 3,
          extras: 1,
          wides: 1,
          noBalls: 0,
          fours: 1,
          sixes: 1,
          target: null,
          isCompleted: false,
          strikerId: 'p1',
          nonStrikerId: 'p3',
          currentBowlerId: 'b1',
        },
      ],
      balls: [
        {
          seq: 1,
          inningsNumber: 1,
          overNumber: 1,
          ballInOver: 1,
          isLegalDelivery: true,
          deliveryType: 'FOUR',
          strikerId: 'p1',
          strikerName: 'Aarav Nair',
          nonStrikerId: 'p2',
          bowlerId: 'b1',
          bowlerName: 'Deepak Chahar',
          runsOffBat: 4,
          extraRuns: 0,
          extraType: 'NONE',
          totalRuns: 4,
          isBoundaryFour: true,
          isBoundarySix: false,
          isWicket: false,
          dismissalType: null,
          dismissedPlayerId: null,
          scoreAfterBall: '4/0',
          oversAfterBall: '0.1',
        },
        {
          seq: 2,
          inningsNumber: 1,
          overNumber: 1,
          ballInOver: 2,
          isLegalDelivery: false,
          deliveryType: 'WIDE',
          strikerId: 'p1',
          strikerName: 'Aarav Nair',
          nonStrikerId: 'p2',
          bowlerId: 'b1',
          bowlerName: 'Deepak Chahar',
          runsOffBat: 0,
          extraRuns: 1,
          extraType: 'WIDE',
          totalRuns: 1,
          isBoundaryFour: false,
          isBoundarySix: false,
          isWicket: false,
          dismissalType: null,
          dismissedPlayerId: null,
          scoreAfterBall: '5/0',
          oversAfterBall: '0.1',
        },
        {
          seq: 3,
          inningsNumber: 1,
          overNumber: 1,
          ballInOver: 3,
          isLegalDelivery: true,
          deliveryType: 'WICKET',
          strikerId: 'p1',
          strikerName: 'Aarav Nair',
          nonStrikerId: 'p2',
          bowlerId: 'b1',
          bowlerName: 'Deepak Chahar',
          runsOffBat: 0,
          extraRuns: 0,
          extraType: 'NONE',
          totalRuns: 0,
          isBoundaryFour: false,
          isBoundarySix: false,
          isWicket: true,
          dismissalType: 'RUN_OUT',
          dismissedPlayerId: 'p2',
          scoreAfterBall: '5/1',
          oversAfterBall: '0.2',
        },
        {
          seq: 4,
          inningsNumber: 1,
          overNumber: 1,
          ballInOver: 4,
          isLegalDelivery: true,
          deliveryType: 'SIX',
          strikerId: 'p1',
          strikerName: 'Aarav Nair',
          nonStrikerId: 'p3',
          bowlerId: 'b1',
          bowlerName: 'Deepak Chahar',
          runsOffBat: 6,
          extraRuns: 0,
          extraType: 'NONE',
          totalRuns: 6,
          isBoundaryFour: false,
          isBoundarySix: true,
          isWicket: false,
          dismissalType: null,
          dismissedPlayerId: null,
          scoreAfterBall: '11/1',
          oversAfterBall: '0.3',
        },
      ],
      batting: [],
      bowling: [],
      oversSummary: [],
    });

    const req = { params: { id: 'demo' } } as unknown as Request;
    const res = createMockRes();
    const next = vi.fn() as NextFunction;

    await getMatchScorecardHandler(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);

    const innings = (res.body.innings as Array<Record<string, unknown>>)[0]!;
    expect(innings.runs).toBe(11);
    expect(innings.extras).toBe(1);
    expect(innings.currentPartnership).toEqual({ runs: 6, balls: 1 });

    const batting = innings.batting as Array<Record<string, unknown>>;
    const aarav = batting.find((b) => b.playerId === 'p1')!;
    const rohan = batting.find((b) => b.playerId === 'p2')!;
    const vikram = batting.find((b) => b.playerId === 'p3')!;
    expect(aarav.runs).toBe(10);
    expect(aarav.balls).toBe(3); // wide excluded
    expect(aarav.isOut).toBe(false);
    expect(aarav.isOnStrike).toBe(true);
    expect(rohan.isOut).toBe(true); // non-striker run out credited accurately
    expect(rohan.dismissal).toBe('run out');
    expect(vikram.isNotOutActive).toBe(true);

    const bowling = innings.bowling as Array<Record<string, unknown>>;
    expect(bowling[0]!.wickets).toBe(0); // run out not credited to bowler
    expect(bowling[0]!.runsConceded).toBe(11);
    expect(bowling[0]!.wides).toBe(1);
    expect(bowling[0]!.overs).toBe('0.3');
  });
});
