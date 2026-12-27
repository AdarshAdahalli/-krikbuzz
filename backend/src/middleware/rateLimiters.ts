import rateLimit from 'express-rate-limit';
import type { APIError } from '@krikbuzz/shared';
import { env } from '../config/env.js';

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.NODE_ENV === 'test',
  handler(_req, res) {
    const body: APIError = {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many authentication attempts. Please try again later.',
      },
    };
    res.status(429).json(body);
  },
});
