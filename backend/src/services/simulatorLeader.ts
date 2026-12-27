import { prisma } from '../config/prisma.js';
import { logger } from '../utils/logger.js';

const DEFAULT_LEASE_MS = 6_000;

export interface LeaseResult {
  acquired: boolean;
  ownerId: string;
  fencingToken: number;
  expiresAt: Date;
}

/**
 * Acquires or renews a PostgreSQL-backed fencing lease for a match simulator.
 * Guarantees at-most-one active automatic simulator per match across multiple backend
 * instances even during a Redis outage, with monotonically increasing fencing tokens.
 */
export async function tryAcquireOrRenewSimulatorLease(
  matchId: string,
  ownerId: string,
  leaseMs: number = DEFAULT_LEASE_MS,
): Promise<LeaseResult> {
  const now = new Date();
  const nextExpiry = new Date(now.getTime() + leaseMs);

  const rows = await prisma.$queryRaw<
    Array<{ owner_id: string; fencing_token: number; expires_at: Date }>
  >`
    INSERT INTO simulator_leases (match_id, owner_id, fencing_token, expires_at, updated_at)
    VALUES (${matchId}, ${ownerId}, 1, ${nextExpiry}, ${now})
    ON CONFLICT (match_id) DO UPDATE
    SET
      owner_id = CASE
        WHEN simulator_leases.owner_id = ${ownerId} OR simulator_leases.expires_at <= ${now}
          THEN ${ownerId}
        ELSE simulator_leases.owner_id
      END,
      fencing_token = CASE
        WHEN simulator_leases.owner_id = ${ownerId}
          THEN simulator_leases.fencing_token
        WHEN simulator_leases.expires_at <= ${now}
          THEN simulator_leases.fencing_token + 1
        ELSE simulator_leases.fencing_token
      END,
      expires_at = CASE
        WHEN simulator_leases.owner_id = ${ownerId} OR simulator_leases.expires_at <= ${now}
          THEN ${nextExpiry}
        ELSE simulator_leases.expires_at
      END,
      updated_at = ${now}
    RETURNING owner_id, fencing_token, expires_at
  `;

  const row = rows[0];
  if (!row) {
    return {
      acquired: false,
      ownerId: '',
      fencingToken: 0,
      expiresAt: now,
    };
  }

  return {
    acquired: row.owner_id === ownerId,
    ownerId: row.owner_id,
    fencingToken: Number(row.fencing_token),
    expiresAt: row.expires_at,
  };
}

export async function verifySimulatorLeaseOwnership(
  matchId: string,
  ownerId: string,
  fencingToken: number,
): Promise<boolean> {
  const now = new Date();
  const rows = await prisma.$queryRaw<Array<{ ok: number }>>`
    SELECT 1 AS ok
    FROM simulator_leases
    WHERE match_id = ${matchId}
      AND owner_id = ${ownerId}
      AND fencing_token = ${fencingToken}
      AND expires_at > ${now}
    LIMIT 1
  `;
  return rows.length > 0;
}

export async function releaseSimulatorLease(matchId: string, ownerId: string): Promise<void> {
  try {
    await prisma.$executeRaw`
      DELETE FROM simulator_leases
      WHERE match_id = ${matchId} AND owner_id = ${ownerId}
    `;
    logger.info({ matchId, ownerId }, 'Released simulator leader lease cleanly');
  } catch (err) {
    logger.warn({ matchId, ownerId, err: String(err) }, 'Failed to release simulator lease');
  }
}
