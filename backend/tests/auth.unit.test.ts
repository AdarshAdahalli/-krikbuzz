import { describe, expect, it } from 'vitest';
import { normalizeEmail } from '../src/services/authService.js';
import { AppError } from '../src/utils/appError.js';
import { signAccessToken, verifyAccessToken } from '../src/utils/jwt.js';
import { hashPassword, verifyPassword } from '../src/utils/password.js';

describe('Auth utilities (password hashing, JWT, email normalization)', () => {
  it('normalizes email addresses by trimming and lowercasing', () => {
    expect(normalizeEmail('  Cricket.Fan@Example.COM  ')).toBe('cricket.fan@example.com');
  });

  it('hashes passwords securely with bcrypt and verifies correctly', async () => {
    const plain = 'ExamplePassword123!';
    const hash = await hashPassword(plain);

    expect(hash).not.toBe(plain);
    expect(hash.startsWith('$2')).toBe(true);
    expect(await verifyPassword(plain, hash)).toBe(true);
    expect(await verifyPassword('WrongPassword123!', hash)).toBe(false);
  });

  it('signs and verifies valid JWT access tokens', () => {
    const token = signAccessToken('user-123', 'FAN');
    const payload = verifyAccessToken(token);

    expect(payload.sub).toBe('user-123');
    expect(payload.role).toBe('FAN');
    expect(typeof payload.exp).toBe('number');
  });

  it('rejects malformed or tampered JWT tokens', () => {
    expect(() => verifyAccessToken('not-a-jwt')).toThrow(AppError);

    const token = signAccessToken('user-123', 'FAN');
    const tampered = `${token.slice(0, -1)}x`;
    expect(() => verifyAccessToken(tampered)).toThrow(AppError);
  });

  it('rejects expired JWT tokens with TOKEN_EXPIRED', () => {
    const expiredToken = signAccessToken('user-123', 'FAN', '-1s');
    let caught: unknown;
    try {
      verifyAccessToken(expiredToken);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).statusCode).toBe(401);
    expect((caught as AppError).code).toBe('TOKEN_EXPIRED');
  });
});
