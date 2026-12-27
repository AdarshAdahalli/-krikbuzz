import { describe, expect, it } from 'vitest';
import { computeOverEligibility } from '../src/services/predictionService.js';
import {
  getPredictionBucketForRuns,
  scorePredictionBucket,
} from '../src/utils/predictionScoring.js';
import type { PredictionBucket } from '@krikbuzz/shared';

describe('Phase 6 prediction scoring matrix and eligibility rules', () => {
  it('maps exact boundary values 0, 5, 6, 10, 11 correctly', () => {
    expect(getPredictionBucketForRuns(0)).toBe('0-5');
    expect(getPredictionBucketForRuns(5)).toBe('0-5');
    expect(getPredictionBucketForRuns(6)).toBe('6-10');
    expect(getPredictionBucketForRuns(10)).toBe('6-10');
    expect(getPredictionBucketForRuns(11)).toBe('11+');
  });

  it('matches all nine prediction scoring combinations', () => {
    const matrix: Array<[PredictionBucket, PredictionBucket, number]> = [
      // actual 0-5
      ['0-5', '0-5', 10],
      ['6-10', '0-5', 3],
      ['11+', '0-5', 0],
      // actual 6-10
      ['0-5', '6-10', 3],
      ['6-10', '6-10', 10],
      ['11+', '6-10', 3],
      // actual 11+
      ['0-5', '11+', 0],
      ['6-10', '11+', 3],
      ['11+', '11+', 10],
    ];

    for (const [predicted, actual, expected] of matrix) {
      expect(scorePredictionBucket(predicted, actual)).toBe(expected);
    }
  });

  it('computes 1-based over eligibility and locks correctly on first delivery', () => {
    // Before ball 1 of over 1
    expect(
      computeOverEligibility({
        legalBalls: 0,
        totalOvers: 20,
        ballsInCurrentOver: 0,
        inningsCompleted: false,
      }),
    ).toEqual({ eligibleOver: 1, lockedOver: null });

    // Wide/no-ball bowled as first delivery of over 1 (legalBalls still 0, ballsInCurrentOver = 1)
    expect(
      computeOverEligibility({
        legalBalls: 0,
        totalOvers: 20,
        ballsInCurrentOver: 1,
        inningsCompleted: false,
      }),
    ).toEqual({ eligibleOver: 2, lockedOver: 1 });

    // Current playing over 5 -> available prediction is over 6
    expect(
      computeOverEligibility({
        legalBalls: 26,
        totalOvers: 20,
        ballsInCurrentOver: 2,
        inningsCompleted: false,
      }),
    ).toEqual({ eligibleOver: 6, lockedOver: 5 });

    // Between over 5 and over 6 (0 balls bowled in over 6) -> over 6 still open
    expect(
      computeOverEligibility({
        legalBalls: 30,
        totalOvers: 20,
        ballsInCurrentOver: 0,
        inningsCompleted: false,
      }),
    ).toEqual({ eligibleOver: 6, lockedOver: 5 });

    // Playing final over 20 -> locked, no next over
    expect(
      computeOverEligibility({
        legalBalls: 115,
        totalOvers: 20,
        ballsInCurrentOver: 1,
        inningsCompleted: false,
      }),
    ).toEqual({ eligibleOver: null, lockedOver: 20 });

    // Completed innings -> closed
    expect(
      computeOverEligibility({
        legalBalls: 120,
        totalOvers: 20,
        ballsInCurrentOver: 0,
        inningsCompleted: true,
      }),
    ).toEqual({ eligibleOver: null, lockedOver: null });
  });
});
