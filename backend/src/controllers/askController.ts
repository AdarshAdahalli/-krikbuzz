import type { NextFunction, Request, Response } from 'express';
import { matchQuestionRequestSchema, type MatchQuestionResponse } from '@krikbuzz/shared';
import { answerMatchQuestion } from '../ai/askTheMatch.js';
import { AppError } from '../utils/appError.js';

export async function askMatchHandler(
  req: Request,
  res: Response<MatchQuestionResponse>,
  next: NextFunction,
): Promise<void> {
  try {
    const rawId = req.params.id;
    const matchId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!matchId) {
      throw new AppError(400, 'INVALID_MATCH_ID', 'Match ID is required');
    }

    const parsed = matchQuestionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Invalid question payload',
        parsed.error.flatten().fieldErrors,
      );
    }

    const result = await answerMatchQuestion(matchId, parsed.data.question);
    res.status(200).json({ answer: result.answer });
  } catch (err) {
    next(err);
  }
}
