import 'dotenv/config';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { normalizeEmail } from '../services/authService.js';

const emailSchema = z.string().trim().toLowerCase().email();

async function main(): Promise<void> {
  const rawEmail = process.argv[2];
  if (!rawEmail) {
    console.error('Usage: npm run auth:promote-admin -- <user-email>');
    process.exit(1);
  }

  const parsed = emailSchema.safeParse(rawEmail);
  if (!parsed.success) {
    console.error('Invalid email address provided.');
    process.exit(1);
  }

  const email = normalizeEmail(parsed.data);

  try {
    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, role: true },
    });

    if (!existing) {
      console.error(`No user found with email: ${email}`);
      process.exit(1);
    }

    if (existing.role === UserRole.ADMIN) {
      console.log(`User ${existing.email} already has role ADMIN.`);
      return;
    }

    const updated = await prisma.user.update({
      where: { id: existing.id },
      data: { role: UserRole.ADMIN },
      select: { id: true, email: true, role: true },
    });

    console.log(`Promoted ${updated.email} (id=${updated.id}) to role ${updated.role}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error('Failed to promote user:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
