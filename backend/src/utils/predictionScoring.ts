import { PREDICTION_POINTS, type PredictionBucket } from '@krikbuzz/shared';

const BUCKET_ORDER: readonly PredictionBucket[] = ['0-5', '6-10', '11+'] as const;

export function getPredictionBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) {
    return '0-5';
  }
  if (runs <= 10) {
    return '6-10';
  }
  return '11+';
}

export function scorePredictionBucket(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): number {
  const predictedIdx = BUCKET_ORDER.indexOf(predicted);
  const actualIdx = BUCKET_ORDER.indexOf(actual);
  const distance = Math.abs(predictedIdx - actualIdx);

  if (distance === 0) {
    return PREDICTION_POINTS.EXACT;
  }
  if (distance === 1) {
    return PREDICTION_POINTS.ADJACENT;
  }
  return PREDICTION_POINTS.MISS;
}
