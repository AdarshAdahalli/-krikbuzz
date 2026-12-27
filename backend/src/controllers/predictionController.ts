import type { NextFunction, Request, Response } from 'express';
import { createPredictionRequestSchema } from '@krikbuzz/shared';
import {
  getFanPredictionHistory,
  getMatchLeaderboard,
  getUserPredictionState,
  submitPrediction,
} from '../services/predictionService.js';
import { AppError } from '../utils/appError.js';

function getMatchIdParam(req: Request): string {
  const rawId = req.params.id;
  const matchId = typeof rawId === 'string' ? rawId.trim() : '';
  if (!matchId) {
    throw new AppError(400, 'INVALID_MATCH_ID', 'Match ID is required');
  }
  return matchId;
}

export async function createPredictionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
    }

    const matchId = getMatchIdParam(req);
    const parsed = createPredictionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Invalid prediction payload',
        parsed.error.flatten().fieldErrors,
      );
    }

    const result = await submitPrediction(req.user.id, matchId, parsed.data);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getMyPredictionsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
    }
    const matchId = getMatchIdParam(req);
    const state = await getUserPredictionState(req.user.id, matchId);
    res.status(200).json(state);
  } catch (err) {
    next(err);
  }
}

export async function getLeaderboardHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = getMatchIdParam(req);
    const result = await getMatchLeaderboard(matchId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getFanPredictionHistoryHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matchId = getMatchIdParam(req);
    const rawUserId = req.params.userId;
    const userId = typeof rawUserId === 'string' ? rawUserId.trim() : '';
    if (!userId) {
      throw new AppError(400, 'INVALID_USER_ID', 'User ID is required');
    }

    const result = await getFanPredictionHistory(matchId, userId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
