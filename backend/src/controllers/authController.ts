import type { NextFunction, Request, Response } from 'express';
import { loginRequestSchema, signupRequestSchema, type AuthResponse } from '@krikbuzz/shared';
import { loginUser, signupUser } from '../services/authService.js';
import { AppError } from '../utils/appError.js';

export async function signupHandler(
  req: Request,
  res: Response<AuthResponse>,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = signupRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Invalid signup payload',
        parsed.error.flatten().fieldErrors,
      );
    }

    const result = await signupUser(parsed.data);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function loginHandler(
  req: Request,
  res: Response<AuthResponse>,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = loginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Invalid login payload',
        parsed.error.flatten().fieldErrors,
      );
    }

    const result = await loginUser(parsed.data);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
