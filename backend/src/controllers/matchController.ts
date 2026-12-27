import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { getMatchInningsSummaries } from '../ai/inningsSummaryService.js';
import {
  getMatchBallsSince,
  listMatchesWithScoreboard,
  simulateSingleDelivery,
} from '../simulator/matchSimulatorService.js';
import { AppError } from '../utils/appError.js';

const sinceQuerySchema = z
  .string()
  .regex(/^\d+$/, 'Query parameter "since" must be a non-negative integer')
  .transform((value) => Number.parseInt(value, 10))
  .refine((num) => Number.isSafeInteger(num) && num >= 0, {
    message: 'Query parameter "since" must be a valid non-negative integer',
  });

export async function getMatchesHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const matches = await listMatchesWithScoreboard();
    res.status(200).json({ matches });
  } catch (err) {
    next(err);
  }
}

export async function getMatchBallsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawId = req.params.id;
    const matchId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!matchId) {
      throw new AppError(400, 'INVALID_MATCH_ID', 'Match ID is required');
    }

    const rawSince = req.query.since;
    let sinceSeq = 0;

    if (rawSince !== undefined) {
      if (typeof rawSince !== 'string') {
        throw new AppError(
          400,
          'INVALID_SINCE_PARAM',
          'Query parameter "since" must be a single non-negative integer',
        );
      }
      const parsed = sinceQuerySchema.safeParse(rawSince);
      if (!parsed.success) {
        throw new AppError(
          400,
          'INVALID_SINCE_PARAM',
          parsed.error.issues[0]?.message ?? 'Invalid "since" query parameter',
        );
      }
      sinceSeq = parsed.data;
    }

    const balls = await getMatchBallsSince(matchId, sinceSeq);
    res.status(200).json({ balls });
  } catch (err) {
    next(err);
  }
}

export async function simulateMatchHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawId = req.params.id;
    const matchId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!matchId) {
      throw new AppError(400, 'INVALID_MATCH_ID', 'Match ID is required');
    }

    const result = await simulateSingleDelivery(matchId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getMatchSummariesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawId = req.params.id;
    const matchId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!matchId) {
      throw new AppError(400, 'INVALID_MATCH_ID', 'Match ID is required');
    }
    const rawCycle = req.query.cycle;
    let cycleNumber: number | undefined;
    if (typeof rawCycle === 'string' && /^\d+$/.test(rawCycle.trim())) {
      cycleNumber = Number.parseInt(rawCycle.trim(), 10);
    }
    const summaries = await getMatchInningsSummaries(matchId, cycleNumber);
    res.status(200).json({ matchId, summaries });
  } catch (err) {
    next(err);
  }
}
