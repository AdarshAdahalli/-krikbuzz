import jwt, { type SignOptions } from 'jsonwebtoken';
import type { UserRole } from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { AppError } from './appError.js';

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  iat?: number;
  exp?: number;
}

function getJwtSecret(): string {
  const secret = env.JWT_SECRET.trim();
  if (!secret) {
    throw new AppError(500, 'AUTH_CONFIG_ERROR', 'JWT secret is not configured on the server');
  }
  return secret;
}

export function signAccessToken(
  userId: string,
  role: UserRole,
  expiresInOverride?: SignOptions['expiresIn'],
): string {
  const options: SignOptions = {
    expiresIn: expiresInOverride ?? (env.JWT_EXPIRES_IN as SignOptions['expiresIn']),
  };
  return jwt.sign({ sub: userId, role }, getJwtSecret(), options);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.sub !== 'string' ||
      decoded.sub.length === 0 ||
      (decoded.role !== 'FAN' && decoded.role !== 'ADMIN')
    ) {
      throw new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid');
    }
    return {
      sub: decoded.sub,
      role: decoded.role,
      iat: typeof decoded.iat === 'number' ? decoded.iat : undefined,
      exp: typeof decoded.exp === 'number' ? decoded.exp : undefined,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Authentication token has expired');
    }
    throw new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid');
  }
}
