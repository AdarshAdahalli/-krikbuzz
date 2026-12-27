import { beforeEach, describe, expect, it } from 'vitest';
import { buildMatchWebSocketUrl, computeReconnectDelayMs } from '../hooks/useMatchWebSocket';
import { useMatchStore } from '../store/useMatchStore';
import type { LiveBall } from '../types/match';

function makeBall(seq: number, overrides: Partial<LiveBall> = {}): LiveBall {
  return {
    type: 'ball',
    seq,
    id: `ball-${seq}`,
    matchId: 'demo',
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: seq,
    legalBallInOver: seq,
    isLegalDelivery: true,
    deliveryType: 'SINGLE',
    strikerId: 'p1',
    strikerName: 'Batter One',
    nonStrikerId: 'p2',
    nonStrikerName: 'Batter Two',
    bowlerId: 'b1',
    bowlerName: 'Bowler One',
    runsOffBat: 1,
    extraRuns: 0,
    extraType: 'NONE',
    totalRuns: 1,
    isBoundaryFour: false,
    isBoundarySix: false,
    isFreeHit: false,
    isWicket: false,
    dismissalType: null,
    dismissedPlayerId: null,
    runsAfterBall: seq,
    wicketsAfterBall: 0,
    legalBallsAfterBall: seq,
    scoreAfterBall: `${seq}/0`,
    oversAfterBall: `0.${seq}`,
    timestamp: new Date().toISOString(),
    ...overrides,
  };
}

describe('Frontend WebSocket store & reconnect helpers', () => {
  beforeEach(() => {
    useMatchStore.getState().resetMatch('demo');
  });

  it('applies sequential balls, suppresses duplicates, and detects gaps', () => {
    expect(useMatchStore.getState().applyBallEvent(makeBall(1))).toBe('applied');
    expect(useMatchStore.getState().lastSeq).toBe(1);
    expect(useMatchStore.getState().balls).toHaveLength(1);

    // Duplicate ignored
    expect(useMatchStore.getState().applyBallEvent(makeBall(1))).toBe('duplicate');
    expect(useMatchStore.getState().balls).toHaveLength(1);

    // Next ball applied
    expect(useMatchStore.getState().applyBallEvent(makeBall(2))).toBe('applied');
    expect(useMatchStore.getState().lastSeq).toBe(2);

    // Gap detected (jumps from 2 -> 5)
    expect(useMatchStore.getState().applyBallEvent(makeBall(5))).toBe('gap');
    expect(useMatchStore.getState().lastSeq).toBe(2);
    expect(useMatchStore.getState().balls).toHaveLength(2);
  });

  it('builds reconnect WebSocket URL with since parameter', () => {
    expect(buildMatchWebSocketUrl('ws://localhost:5000/ws', 'demo', 42)).toBe(
      'ws://localhost:5000/ws?matchId=demo&since=42',
    );
  });

  it('computes exponential backoff with jitter capped at 30s', () => {
    expect(computeReconnectDelayMs(0, () => 0.5)).toBe(500);
    expect(computeReconnectDelayMs(1, () => 0.5)).toBe(1000);
    expect(computeReconnectDelayMs(2, () => 0.5)).toBe(2000);
    expect(computeReconnectDelayMs(20, () => 0.5)).toBe(30_000);
    const low = computeReconnectDelayMs(0, () => 0);
    const high = computeReconnectDelayMs(0, () => 1);
    expect(low).toBeLessThan(high);
  });
});
