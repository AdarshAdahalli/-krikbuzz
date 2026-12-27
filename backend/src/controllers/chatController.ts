import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { chatMessageRequestSchema } from '@krikbuzz/shared';
import { getChatHistory, postChatMessage } from '../services/chatService.js';
import { AppError } from '../utils/appError.js';

const limitSchema = z
  .string()
  .regex(/^\d+$/, 'Query parameter "limit" must be a positive integer')
  .transform((v) => Number.parseInt(v, 10))
  .refine((n) => n >= 1 && n <= 100, {
    message: 'Query parameter "limit" must be between 1 and 100',
  });

function getMatchId(req: Request): string {
  const rawId = req.params.id;
  const matchId = typeof rawId === 'string' ? rawId.trim() : '';
  if (!matchId) {
    throw new AppError(400, 'INVALID_MATCH_ID', 'Match ID is required');
  }
  return matchId;
}

export async function postChatHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
    }

    const matchId = getMatchId(req);
    const parsed = chatMessageRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Invalid chat message payload',
        parsed.error.flatten().fieldErrors,
      );
    }

    const result = await postChatMessage({
      matchId,
      userId: req.user.id,
      userName: req.user.name,
      text: parsed.data.text,
    });

    res.status(201).json(result);
  } catch (err) {
    if (
      err instanceof AppError &&
      err.statusCode === 429 &&
      typeof err.details === 'object' &&
      err.details !== null &&
      'retryAfterSeconds' in err.details &&
      typeof (err.details as { retryAfterSeconds?: unknown }).retryAfterSeconds === 'number'
    ) {
      const retryAfter = (err.details as { retryAfterSeconds: number }).retryAfterSeconds;
      res.setHeader('Retry-After', String(retryAfter));
    }
    next(err);
  }
}

export async function getChatHistoryHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = getMatchId(req);
    let limit = 50;
    if (req.query.limit !== undefined) {
      if (typeof req.query.limit !== 'string') {
        throw new AppError(400, 'INVALID_LIMIT', 'Query parameter "limit" must be a single integer');
      }
      const parsedLimit = limitSchema.safeParse(req.query.limit);
      if (!parsedLimit.success) {
        throw new AppError(
          400,
          'INVALID_LIMIT',
          parsedLimit.error.issues[0]?.message ?? 'Invalid "limit" query parameter',
        );
      }
      limit = parsedLimit.data;
    }

    const cursor =
      typeof req.query.cursor === 'string' && req.query.cursor.trim().length > 0
        ? req.query.cursor.trim()
        : undefined;

    const page = await getChatHistory({ matchId, limit, cursor });
    res.status(200).json(page);
  } catch (err) {
    next(err);
  }
}
