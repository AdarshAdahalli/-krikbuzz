import { describe, expect, it } from 'vitest';
import {
  PREDICTION_BUCKETS,
  createPredictionRequestSchema,
  predictionBucketSchema,
} from '@krikbuzz/shared';

describe('Shared prediction bucket contract consumed by backend', () => {
  it('exposes exact allowed buckets', () => {
    expect(PREDICTION_BUCKETS).toEqual(['0-5', '6-10', '11+']);
  });

  it('accepts valid prediction buckets and rejects invalid ones', () => {
    for (const bucket of PREDICTION_BUCKETS) {
      expect(predictionBucketSchema.safeParse(bucket).success).toBe(true);
    }
    expect(predictionBucketSchema.safeParse('1-5').success).toBe(false);
    expect(
      createPredictionRequestSchema.safeParse({ innings: 1, over: 2, bucket: '6-10' }).success,
    ).toBe(true);
  });
});
