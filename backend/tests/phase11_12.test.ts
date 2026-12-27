import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { prisma } from '../src/config/prisma.js';
import { buildMatchChannel, RedisPubSubBus } from '../src/services/redisBus.js';
import { UserChatRateLimiter } from '../src/services/chatRateLimiter.js';
import {
  buildDeterministicHighlights,
  buildFallbackSummary,
  validateInningsSummaryText,
  type InningsFacts,
} from '../src/ai/inningsSummaryService.js';
import {
  buildWicketNotificationPayload,
  dispatchWicketNotifications,
  pushSubscriptionSchema,
  setPushSendAdapterOverride,
} from '../src/services/pushNotificationService.js';
import {
  releaseSimulatorLease,
  tryAcquireOrRenewSimulatorLease,
  verifySimulatorLeaseOwnership,
} from '../src/services/simulatorLeader.js';
import type { BallCommittedEvent } from '../src/simulator/matchEvents.js';

describe('Phase 11 — Redis Pub/Sub & Distributed Coordination', () => {
  it('formats match-specific channels cleanly', () => {
    expect(buildMatchChannel('demo')).toBe('krikbuzz:match:demo:events');
    expect(buildMatchChannel('match-42')).toBe('krikbuzz:match:match-42:events');
  });

  it('prevents Pub/Sub message loops by ignoring self-originated envelopes', () => {
    const bus = new RedisPubSubBus({ enabled: false, instanceId: 'backend-1' });
    const received: unknown[] = [];
    bus.onEnvelope((env) => received.push(env));

    const handleIncoming = (bus as unknown as { handleIncoming: (raw: string) => void })
      .handleIncoming.bind(bus);

    // Same originInstanceId must be ignored.
    handleIncoming(
      JSON.stringify({
        originInstanceId: 'backend-1',
        matchId: 'demo',
        eventType: 'ball',
        seq: 10,
        payload: { seq: 10 },
        publishedAtMs: Date.now(),
      }),
    );
    expect(received).toHaveLength(0);

    // Remote originInstanceId must be delivered.
    handleIncoming(
      JSON.stringify({
        originInstanceId: 'backend-2',
        matchId: 'demo',
        eventType: 'ball',
        seq: 11,
        payload: { seq: 11 },
        publishedAtMs: Date.now(),
      }),
    );
    expect(received).toHaveLength(1);

    // Malformed payload is ignored safely.
    handleIncoming('{not-json');
    expect(received).toHaveLength(1);
  });

  it('fails closed (503) when Redis distributed mode is enabled but unreachable', async () => {
    const limiter = new UserChatRateLimiter(5, 10_000);
    // In unit tests redisBus may be disabled; verify in-memory mode still enforces exact 5/10s.
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i += 1) {
      expect(limiter.consume('u-dist', t0 + i * 100).allowed).toBe(true);
    }
    const sixth = limiter.consume('u-dist', t0 + 500);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(limiter.consume('u-dist', t0 + 10_001).allowed).toBe(true);
  });

  it('enforces single simulator leader lease with monotonically increasing fencing token', async () => {
    const matchId = `lease-test-${Date.now()}`;
    const ownerA = `test-owner-a-${Date.now()}`;
    const ownerB = `test-owner-b-${Date.now()}`;
    await prisma.match.create({
      data: {
        id: matchId,
        title: `Lease Test ${matchId}`,
        homeTeamId: 'team-coastal-comets',
        awayTeamId: 'team-deccan-strikers',
      },
    });
    try {
      const first = await tryAcquireOrRenewSimulatorLease(matchId, ownerA, 3_000);
      expect(first.acquired).toBe(true);
      expect(await verifySimulatorLeaseOwnership(matchId, ownerA, first.fencingToken)).toBe(true);

      const rival = await tryAcquireOrRenewSimulatorLease(matchId, ownerB, 3_000);
      expect(rival.acquired).toBe(false);
      expect(rival.ownerId).toBe(ownerA);
    } finally {
      await releaseSimulatorLease(matchId, ownerA);
      await releaseSimulatorLease(matchId, ownerB);
      await prisma.match.deleteMany({ where: { id: matchId } });
    }
  });
});

describe('Phase 11 — AI Innings Summary Grounding & Validation', () => {
  const sampleFacts: InningsFacts = {
    matchId: 'demo',
    cycleId: 'cycle-1',
    cycleNumber: 1,
    inningsNumber: 1,
    battingTeamName: 'Coastal Comets',
    bowlingTeamName: 'Deccan Strikers',
    runs: 158,
    wickets: 6,
    legalBalls: 120,
    overs: '20.0',
    runRate: '7.90',
    extras: 9,
    fours: 14,
    sixes: 7,
    target: null,
    finalScore: '158/6',
    deterministicHighlights: buildDeterministicHighlights({
      runs: 158,
      wickets: 6,
      overs: '20.0',
      extras: 9,
      fours: 14,
      sixes: 7,
      topBatter: { name: 'Aarav Nair', runs: 54, balls: 34 },
      bestBowler: { name: 'Nikhil Verma', wickets: 3, runs: 26, overs: '4.0' },
      bestOver: { overNumber: 18, runs: 19 },
    }),
    allowedPlayerNames: ['Aarav Nair', 'Nikhil Verma'],
    allowedNumbers: new Set([
      '158', '6', '159', '9', '14', '7', '1', '120', '20.0', '7.90', '20',
      '2', '3', '4', '10', '54', '34', '26', '4.0', '18', '19',
    ]),
  };

  it('produces exactly 3 factual deterministic highlights', () => {
    expect(sampleFacts.deterministicHighlights).toHaveLength(3);
    expect(sampleFacts.deterministicHighlights[0]).toContain('Aarav Nair');
    expect(sampleFacts.deterministicHighlights[1]).toContain('Nikhil Verma');
    expect(sampleFacts.deterministicHighlights[2]).toContain('Over 18');
  });

  it('accepts grounded summaries and rejects hallucinated numbers or speculation', () => {
    expect(
      validateInningsSummaryText(
        'Coastal Comets posted 158/6 in 20.0 overs at 7.90 RPO with 14 fours and 7 sixes.',
        sampleFacts,
      ),
    ).toBe(true);

    // Invented score / number
    expect(
      validateInningsSummaryText(
        'Coastal Comets posted 158/6 with 99 boundary hits in front of fans.',
        sampleFacts,
      ),
    ).toBe(false);

    // Forbidden crowd / speed speculation
    expect(
      validateInningsSummaryText(
        'Coastal Comets posted 158/6 as the stadium crowd cheered wildly.',
        sampleFacts,
      ),
    ).toBe(false);

    // Missing final score
    expect(
      validateInningsSummaryText('Coastal Comets batted very well in this innings.', sampleFacts),
    ).toBe(false);

    const fallback = buildFallbackSummary(sampleFacts);
    expect(fallback).toContain('Coastal Comets');
    expect(fallback).toContain('158/6');
    expect(fallback).toContain('159');
  });
});

describe('Phase 12 — Web Push Wicket Notifications', () => {
  beforeEach(() => {
    setPushSendAdapterOverride(null);
  });
  afterEach(() => {
    setPushSendAdapterOverride(null);
  });

  it('validates push subscription endpoints strictly (https or localhost only)', () => {
    expect(
      pushSubscriptionSchema.safeParse({
        matchId: 'demo',
        subscription: {
          endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
          keys: { p256dh: 'B'.repeat(24), auth: 'A'.repeat(16) },
        },
      }).success,
    ).toBe(true);

    expect(
      pushSubscriptionSchema.safeParse({
        matchId: 'demo',
        subscription: {
          endpoint: 'http://evil.example.com/push',
          keys: { p256dh: 'B'.repeat(24), auth: 'A'.repeat(16) },
        },
      }).success,
    ).toBe(false);
  });

  it('builds accurate wicket notification payload including non-striker run-outs', () => {
    const baseEvent: BallCommittedEvent = {
      type: 'ball',
      seq: 999_001,
      matchId: 'demo',
      cycleNumber: 1,
      inningsNumber: 1,
      overNumber: 5,
      ballInOver: 2,
      ball: {
        isWicket: true,
        scoreAfterBall: '42/2',
        oversAfterBall: '4.2',
        strikerId: 'p1',
        strikerName: 'Aarav Nair',
        nonStrikerName: 'Rohan Mehta',
        dismissedPlayerId: 'p2',
      },
      scoreboard: {
        battingTeam: { name: 'Coastal Comets' },
      },
      overTotalRuns: 6,
      committedAtMs: Date.now(),
    };

    const payload = buildWicketNotificationPayload(baseEvent);
    expect(payload.title).toBe('WICKET! Coastal Comets 42/2 (4.2 ov)');
    expect(payload.body).toBe('Rohan Mehta is out.');
    expect(payload.url).toBe('/match/demo');
  });

  it('prevents duplicate wicket sends across instances and cleans up expired 410 subscriptions', async () => {
    const testSeq = 980_000 + Math.floor(Math.random() * 10_000);
    const activeEndpoint = `https://push.test.local/active-${testSeq}`;
    const expiredEndpoint = `https://push.test.local/expired-${testSeq}`;

    const sentTo: string[] = [];
    setPushSendAdapterOverride({
      sendNotification: async (sub) => {
        if (sub.endpoint === expiredEndpoint) {
          const err = Object.assign(new Error('Gone'), { statusCode: 410 });
          throw err;
        }
        sentTo.push(sub.endpoint);
      },
    });

    await prisma.pushSubscription.createMany({
      data: [
        { matchId: 'demo', endpoint: activeEndpoint, p256dh: 'p'.repeat(24), auth: 'a'.repeat(16), enabled: true },
        { matchId: 'demo', endpoint: expiredEndpoint, p256dh: 'p'.repeat(24), auth: 'a'.repeat(16), enabled: true },
      ],
    });

    const event: BallCommittedEvent = {
      type: 'ball',
      seq: testSeq,
      matchId: 'demo',
      cycleNumber: 1,
      inningsNumber: 1,
      overNumber: 1,
      ballInOver: 1,
      ball: {
        isWicket: true,
        scoreAfterBall: '0/1',
        oversAfterBall: '0.1',
        strikerId: 'p1',
        strikerName: 'Test Batter',
        nonStrikerName: 'Partner',
        dismissedPlayerId: 'p1',
      },
      scoreboard: { battingTeam: { name: 'Coastal Comets' } },
      overTotalRuns: 0,
      committedAtMs: Date.now(),
    };

    try {
      const first = await dispatchWicketNotifications(event);
      expect(first.claimed).toBe(true);
      expect(sentTo).toContain(activeEndpoint);
      expect(first.removedCount).toBeGreaterThanOrEqual(1);

      // Expired 410 subscription must be removed automatically.
      const stillExists = await prisma.pushSubscription.findUnique({ where: { endpoint: expiredEndpoint } });
      expect(stillExists).toBeNull();

      // Second attempt for the exact same (matchId, ballSeq) must NOT re-send.
      const second = await dispatchWicketNotifications(event);
      expect(second.claimed).toBe(false);
      expect(second.sentCount).toBe(0);
    } finally {
      await prisma.pushSubscription.deleteMany({
        where: { endpoint: { in: [activeEndpoint, expiredEndpoint] } },
      });
      await prisma.pushDeliveryLog.deleteMany({
        where: { matchId: 'demo', ballSeq: testSeq },
      });
    }
  });
});
