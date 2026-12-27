import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import {
  getPublicVapidKey,
  getPushSubscriptionStatus,
  pushSubscriptionSchema,
  removePushSubscription,
  savePushSubscription,
} from '../services/pushNotificationService.js';
import { AppError } from '../utils/appError.js';

const endpointSchema = z.object({
  endpoint: z.string().trim().url(),
});

export function getVapidPublicKeyHandler(_req: Request, res: Response): void {
  const publicKey = getPublicVapidKey();
  res.status(200).json({
    enabled: publicKey !== null,
    publicKey,
  });
}

export async function subscribePushHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = pushSubscriptionSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'INVALID_PUSH_SUBSCRIPTION',
        parsed.error.issues[0]?.message ?? 'Invalid push subscription payload',
      );
    }

    const saved = await savePushSubscription({
      matchId: parsed.data.matchId,
      endpoint: parsed.data.subscription.endpoint,
      p256dh: parsed.data.subscription.keys.p256dh,
      auth: parsed.data.subscription.keys.auth,
      userId: req.user?.id ?? null,
    });

    res.status(201).json({
      subscribed: true,
      id: saved.id,
      matchId: saved.matchId,
      enabled: saved.enabled,
    });
  } catch (err) {
    next(err);
  }
}

export async function unsubscribePushHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = endpointSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_ENDPOINT', 'A valid push endpoint URL is required');
    }
    const removed = await removePushSubscription(parsed.data.endpoint);
    res.status(200).json({
      unsubscribed: true,
      removed,
    });
  } catch (err) {
    next(err);
  }
}

export async function getPushStatusHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawEndpoint = typeof req.query.endpoint === 'string' ? req.query.endpoint.trim() : '';
    const publicKey = getPublicVapidKey();
    if (!rawEndpoint) {
      res.status(200).json({ configured: publicKey !== null, subscribed: false });
      return;
    }
    const subscribed = await getPushSubscriptionStatus(rawEndpoint);
    res.status(200).json({ configured: publicKey !== null, subscribed });
  } catch (err) {
    next(err);
  }
}
