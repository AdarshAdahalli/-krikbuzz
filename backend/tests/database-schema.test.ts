import { describe, expect, it } from 'vitest';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { SEED_DEMO_MATCH, SEED_TEAMS } from '../prisma/seed-data.js';
import {
  getPredictionBucketForRuns,
  scorePredictionBucket,
} from '../src/utils/predictionScoring.js';

describe('Phase 2 seed data and prediction scoring rules', () => {
  it('defines exactly 2 original teams with 11 unique players each (22 total)', () => {
    expect(SEED_TEAMS).toHaveLength(2);
    const allPlayers = SEED_TEAMS.flatMap((team) => team.players);
    expect(allPlayers).toHaveLength(22);

    const uniqueIds = new Set(allPlayers.map((p) => p.id));
    expect(uniqueIds.size).toBe(22);

    for (const team of SEED_TEAMS) {
      expect(team.players).toHaveLength(11);
      const jerseys = new Set(team.players.map((p) => p.jerseyNumber));
      const orders = new Set(team.players.map((p) => p.battingOrder));
      expect(jerseys.size).toBe(11);
      expect(orders.size).toBe(11);
    }
  });

  it('uses exact permanent demo match ID "demo"', () => {
    expect(SEED_DEMO_MATCH.id).toBe('demo');
    expect(SEED_DEMO_MATCH.id).toBe(DEMO_MATCH_ID);
  });

  it('maps over run totals into the exact allowed buckets', () => {
    expect(getPredictionBucketForRuns(0)).toBe('0-5');
    expect(getPredictionBucketForRuns(5)).toBe('0-5');
    expect(getPredictionBucketForRuns(6)).toBe('6-10');
    expect(getPredictionBucketForRuns(10)).toBe('6-10');
    expect(getPredictionBucketForRuns(11)).toBe('11+');
    expect(getPredictionBucketForRuns(24)).toBe('11+');
  });

  it('scores predictions with 10 (exact), 3 (adjacent), and 0 (miss)', () => {
    expect(scorePredictionBucket('0-5', '0-5')).toBe(10);
    expect(scorePredictionBucket('6-10', '6-10')).toBe(10);
    expect(scorePredictionBucket('11+', '11+')).toBe(10);

    expect(scorePredictionBucket('0-5', '6-10')).toBe(3);
    expect(scorePredictionBucket('6-10', '0-5')).toBe(3);
    expect(scorePredictionBucket('6-10', '11+')).toBe(3);
    expect(scorePredictionBucket('11+', '6-10')).toBe(3);

    expect(scorePredictionBucket('0-5', '11+')).toBe(0);
    expect(scorePredictionBucket('11+', '0-5')).toBe(0);
  });
});
