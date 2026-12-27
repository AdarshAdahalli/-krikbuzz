import webpush from 'web-push';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { matchEventBus, type BallCommittedEvent } from '../simulator/matchEvents.js';
import { logger } from '../utils/logger.js';

export const pushSubscriptionSchema = z.object({
  matchId: z.string().trim().min(1).max(64).default('demo'),
  subscription: z.object({
    endpoint: z
      .string()
      .trim()
      .url()
      .refine((value) => {
        try {
          const parsed = new URL(value);
          if (parsed.protocol === 'https:') {
            return true;
          }
          if (
            parsed.protocol === 'http:' &&
            (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
          ) {
            return true;
          }
          return false;
        } catch {
          return false;
        }
      }, 'Push endpoint must use https (or localhost for local development)'),
    keys: z.object({
      p256dh: z.string().trim().min(16).max(256),
      auth: z.string().trim().min(8).max(128),
    }),
  }),
});

export interface WicketPushPayload {
  title: string;
  body: string;
  url: string;
  matchId: string;
  seq: number;
  tag: string;
}

export interface PushSendAdapter {
  sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
  ): Promise<unknown>;
}

let sendAdapterOverride: PushSendAdapter | null = null;
let vapidConfigured = false;

export function setPushSendAdapterOverride(adapter: PushSendAdapter | null): void {
  sendAdapterOverride = adapter;
}

export function isPushConfigured(): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY.trim() && env.VAPID_PRIVATE_KEY.trim());
}

export function getPublicVapidKey(): string | null {
  const key = env.VAPID_PUBLIC_KEY.trim();
  return key.length > 0 ? key : null;
}

function ensureVapidConfigured(): boolean {
  if (vapidConfigured) {
    return true;
  }
  if (!isPushConfigured()) {
    return false;
  }
  webpush.setVapidDetails(
    env.VAPID_SUBJECT.trim() || 'mailto:admin@krikbuzz-live.local',
    env.VAPID_PUBLIC_KEY.trim(),
    env.VAPID_PRIVATE_KEY.trim(),
  );
  vapidConfigured = true;
  return true;
}

export async function savePushSubscription(params: {
  matchId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userId?: string | null;
}): Promise<{ id: string; matchId: string; enabled: boolean }> {
  const row = await prisma.pushSubscription.upsert({
    where: { endpoint: params.endpoint },
    create: {
      matchId: params.matchId,
      endpoint: params.endpoint,
      p256dh: params.p256dh,
      auth: params.auth,
      userId: params.userId ?? null,
      enabled: true,
    },
    update: {
      matchId: params.matchId,
      p256dh: params.p256dh,
      auth: params.auth,
      userId: params.userId ?? null,
      enabled: true,
    },
    select: {
      id: true,
      matchId: true,
      enabled: true,
    },
  });
  return row;
}

export async function removePushSubscription(endpoint: string): Promise<boolean> {
  const result = await prisma.pushSubscription.deleteMany({
    where: { endpoint },
  });
  return result.count > 0;
}

export async function getPushSubscriptionStatus(endpoint: string): Promise<boolean> {
  const row = await prisma.pushSubscription.findUnique({
    where: { endpoint },
    select: { enabled: true },
  });
  return Boolean(row?.enabled);
}

export function buildWicketNotificationPayload(event: BallCommittedEvent): WicketPushPayload {
  const ball = event.ball;
  const scoreboard = event.scoreboard;
  const battingTeam = (scoreboard.battingTeam as { name?: string } | undefined)?.name ?? 'Batting team';
  const score = typeof ball.scoreAfterBall === 'string' ? ball.scoreAfterBall : '';
  const overs = typeof ball.oversAfterBall === 'string' ? ball.oversAfterBall : '';
  const dismissedPlayerId = typeof ball.dismissedPlayerId === 'string' ? ball.dismissedPlayerId : '';
  const strikerId = typeof ball.strikerId === 'string' ? ball.strikerId : '';
  const dismissedName =
    dismissedPlayerId && dismissedPlayerId !== strikerId
      ? String(ball.nonStrikerName ?? 'Batter')
      : String(ball.strikerName ?? 'Batter');

  return {
    title: `WICKET! ${battingTeam} ${score} (${overs} ov)`,
    body: `${dismissedName} is out.`,
    url: `/match/${event.matchId}`,
    matchId: event.matchId,
    seq: event.seq,
    tag: `wicket-${event.matchId}-${event.seq}`,
  };
}

export async function dispatchWicketNotifications(event: BallCommittedEvent): Promise<{
  claimed: boolean;
  sentCount: number;
  removedCount: number;
}> {
  if (!event.ball.isWicket) {
    return { claimed: false, sentCount: 0, removedCount: 0 };
  }

  if (!sendAdapterOverride && !ensureVapidConfigured()) {
    return { claimed: false, sentCount: 0, removedCount: 0 };
  }

  // Cross-instance idempotency guard: only the first instance to claim (matchId, ballSeq) sends notifications.
  try {
    await prisma.pushDeliveryLog.create({
      data: {
        matchId: event.matchId,
        ballSeq: event.seq,
        sentCount: 0,
      },
    });
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'P2002') {
      return { claimed: false, sentCount: 0, removedCount: 0 };
    }
    throw err;
  }

  const subscribers = await prisma.pushSubscription.findMany({
    where: { matchId: event.matchId, enabled: true },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });

  if (subscribers.length === 0) {
    return { claimed: true, sentCount: 0, removedCount: 0 };
  }

  const payloadJson = JSON.stringify(buildWicketNotificationPayload(event));
  const adapter: PushSendAdapter = sendAdapterOverride ?? {
    sendNotification: (sub, payload) => webpush.sendNotification(sub, payload),
  };

  let sentCount = 0;
  const expiredIds: string[] = [];

  await Promise.all(
    subscribers.map(async (sub) => {
      try {
        await adapter.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payloadJson,
        );
        sentCount += 1;
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.push(sub.id);
        } else {
          logger.warn(
            { err: String(err), endpointHost: safeHost(sub.endpoint) },
            'Web push delivery failed',
          );
        }
      }
    }),
  );

  if (expiredIds.length > 0) {
    await prisma.pushSubscription.deleteMany({
      where: { id: { in: expiredIds } },
    });
  }

  await prisma.pushDeliveryLog.update({
    where: {
      matchId_ballSeq: {
        matchId: event.matchId,
        ballSeq: event.seq,
      },
    },
    data: { sentCount },
  });

  logger.info(
    { matchId: event.matchId, seq: event.seq, sentCount, removedCount: expiredIds.length },
    'Wicket push notifications processed',
  );

  return { claimed: true, sentCount, removedCount: expiredIds.length };
}

function safeHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return 'unknown';
  }
}

export class PushNotificationService {
  private isStarted = false;

  private readonly handleBallBound = (event: BallCommittedEvent) => {
    if (!event.ball.isWicket) {
      return;
    }
    void dispatchWicketNotifications(event).catch((err: unknown) => {
      logger.warn({ err: String(err), seq: event.seq }, 'Wicket push dispatch error');
    });
  };

  public start(): void {
    if (this.isStarted) {
      return;
    }
    this.isStarted = true;
    matchEventBus.onEvent('ball', this.handleBallBound);
    logger.info(
      { configured: isPushConfigured() },
      'Web push wicket notification listener started',
    );
  }

  public stop(): void {
    if (!this.isStarted) {
      return;
    }
    this.isStarted = false;
    matchEventBus.offEvent('ball', this.handleBallBound);
  }
}

export const pushNotificationService = new PushNotificationService();
