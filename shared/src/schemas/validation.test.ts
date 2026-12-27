import { describe, expect, it } from 'vitest';
import {
  createPredictionRequestSchema,
  predictionBucketSchema,
  wsBallEventSchema,
} from './index.js';

describe('shared prediction bucket validation', () => {
  it('accepts all valid prediction buckets', () => {
    expect(predictionBucketSchema.parse('0-5')).toBe('0-5');
    expect(predictionBucketSchema.parse('6-10')).toBe('6-10');
    expect(predictionBucketSchema.parse('11+')).toBe('11+');
  });

  it('rejects invalid prediction buckets', () => {
    expect(predictionBucketSchema.safeParse('0-4').success).toBe(false);
    expect(predictionBucketSchema.safeParse('12+').success).toBe(false);
    expect(predictionBucketSchema.safeParse('').success).toBe(false);
  });

  it('validates createPredictionRequestSchema payload', () => {
    const valid = createPredictionRequestSchema.safeParse({
      innings: 1,
      over: 2,
      bucket: '6-10',
    });
    expect(valid.success).toBe(true);

    const invalidOver = createPredictionRequestSchema.safeParse({
      innings: 1,
      over: 0,
      bucket: '6-10',
    });
    expect(invalidOver.success).toBe(false);

    const invalidInnings = createPredictionRequestSchema.safeParse({
      innings: 3,
      over: 1,
      bucket: '0-5',
    });
    expect(invalidInnings.success).toBe(false);
  });

  it('validates WebSocket ball event requires type "ball" and positive integer seq', () => {
    expect(wsBallEventSchema.safeParse({ type: 'ball', seq: 1 }).success).toBe(true);
    expect(wsBallEventSchema.safeParse({ type: 'ball', seq: 0 }).success).toBe(false);
    expect(wsBallEventSchema.safeParse({ type: 'other', seq: 1 }).success).toBe(false);
  });
});
