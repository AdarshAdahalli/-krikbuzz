import { Prisma, UserRole } from '@prisma/client';
import type { AuthResponse, LoginRequest, SignupRequest, User } from '@krikbuzz/shared';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/appError.js';
import { signAccessToken } from '../utils/jwt.js';
import { hashPassword, verifyPassword } from '../utils/password.js';

interface DbPublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: Date;
}

// Precomputed valid bcrypt hash used to equalize timing when a login email does not exist.
const DUMMY_PASSWORD_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8uW0L6W0mN2N7hM1h7M6N1K9G2hG9W';

export function toPublicUser(record: DbPublicUser): User {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    role: record.role,
    createdAt: record.createdAt.toISOString(),
  };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function signupUser(input: SignupRequest): Promise<AuthResponse> {
  const email = normalizeEmail(input.email);
  const name = input.name.trim();

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existing) {
    throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
  }

  const passwordHash = await hashPassword(input.password);

  try {
    // Public registration MUST always assign FAN role regardless of request payload.
    const created = await prisma.user.create({
      data: {
        name,
        email,
        passwordHash,
        role: UserRole.FAN,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
      },
    });

    const user = toPublicUser(created);
    const token = signAccessToken(user.id, user.role);
    return { token, user };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
    }
    throw err;
  }
}

export async function loginUser(input: LoginRequest): Promise<AuthResponse> {
  const email = normalizeEmail(input.email);

  const account = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      passwordHash: true,
      createdAt: true,
    },
  });

  if (!account) {
    // Avoid timing leaks or revealing whether the email exists.
    await verifyPassword(input.password, DUMMY_PASSWORD_HASH);
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const isMatch = await verifyPassword(input.password, account.passwordHash);
  if (!isMatch) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const user = toPublicUser(account);
  const token = signAccessToken(user.id, user.role);
  return { token, user };
}
