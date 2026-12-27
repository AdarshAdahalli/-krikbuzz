import 'dotenv/config';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { UserRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { SEED_TEAMS } from '../prisma/seed-data.js';
import { signAccessToken } from '../src/utils/jwt.js';

const hasDatabaseUrl =
  typeof process.env.DATABASE_URL === 'string' && process.env.DATABASE_URL.trim().length > 0;

describe.skipIf(!hasDatabaseUrl)('Phase 3 Authentication & RBAC integration tests', () => {
  const app = createApp();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const fanEmail = `Auth.Fan.${suffix}@Example.COM`;
  const normalizedFanEmail = fanEmail.toLowerCase();
  const adminEmail = `auth-admin-${suffix}@example.com`;
  const escalationEmail = `auth-esc-${suffix}@example.com`;
  const testMatchId = `auth-sim-test-${suffix}`;
  const password = 'ExamplePassword123!';
  const createdUserIds: string[] = [];
  const createdMatchIds: string[] = [];

  let fanToken = '';
  let fanUserId = '';
  let adminToken = '';

  afterAll(async () => {
    if (createdMatchIds.length > 0) {
      await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it('registers a new user, normalizes email, defaults role to FAN, and omits passwordHash', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: fanEmail,
      password,
      name: 'Cricket Fan',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      name: 'Cricket Fan',
      email: normalizedFanEmail,
      role: 'FAN',
    });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.password).toBeUndefined();

    fanToken = res.body.token;
    fanUserId = res.body.user.id;
    createdUserIds.push(fanUserId);

    const dbUser = await prisma.user.findUnique({ where: { id: fanUserId } });
    expect(dbUser).not.toBeNull();
    expect(dbUser?.email).toBe(normalizedFanEmail);
    expect(dbUser?.role).toBe(UserRole.FAN);
    expect(dbUser?.passwordHash).not.toBe(password);
    expect(dbUser?.passwordHash.startsWith('$2')).toBe(true);
  });

  it('rejects duplicate email registration (case-insensitive)', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: normalizedFanEmail,
      password,
      name: 'Duplicate Fan',
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('ignores client-supplied ADMIN role during public signup', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: escalationEmail,
      password,
      name: 'Escalation Attempt',
      role: 'ADMIN',
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('FAN');
    createdUserIds.push(res.body.user.id);

    const dbUser = await prisma.user.findUnique({ where: { id: res.body.user.id } });
    expect(dbUser?.role).toBe(UserRole.FAN);
  });

  it('rejects invalid email and weak password on signup', async () => {
    const badEmail = await request(app).post('/api/auth/signup').send({
      email: 'not-an-email',
      password,
      name: 'Bad Email',
    });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.error.code).toBe('VALIDATION_ERROR');

    const weakPassword = await request(app).post('/api/auth/signup').send({
      email: `weak-${suffix}@example.com`,
      password: 'short',
      name: 'Weak Password',
    });
    expect(weakPassword.status).toBe(400);
    expect(weakPassword.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('logs in with valid credentials and returns token and public user', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: fanEmail,
      password,
    });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      id: fanUserId,
      name: 'Cricket Fan',
      email: normalizedFanEmail,
      role: 'FAN',
    });
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it('returns identical generic 401 error for wrong password and unknown email', async () => {
    const wrongPass = await request(app).post('/api/auth/login').send({
      email: normalizedFanEmail,
      password: 'IncorrectPassword999!',
    });
    const unknownEmail = await request(app).post('/api/auth/login').send({
      email: `nobody-${suffix}@example.com`,
      password,
    });

    expect(wrongPass.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPass.body.error.message).toBe(unknownEmail.body.error.message);
  });

  it('enforces authentication and RBAC on POST /api/matches/demo/simulate', async () => {
    const missingToken = await request(app).post('/api/matches/demo/simulate');
    expect(missingToken.status).toBe(401);

    const invalidToken = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', 'Bearer invalid.jwt.token');
    expect(invalidToken.status).toBe(401);

    const expiredToken = signAccessToken(fanUserId, 'FAN', '-1s');
    const expiredRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe('TOKEN_EXPIRED');

    const fanRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanRes.status).toBe(403);
    expect(fanRes.body.error.code).toBe('FORBIDDEN');

    // Create an isolated account and promote directly in DB to verify ADMIN passes RBAC.
    const adminSignup = await request(app).post('/api/auth/signup').send({
      email: adminEmail,
      password,
      name: 'Test Admin',
    });
    expect(adminSignup.status).toBe(201);
    createdUserIds.push(adminSignup.body.user.id);

    await prisma.user.update({
      where: { id: adminSignup.body.user.id },
      data: { role: UserRole.ADMIN },
    });

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: adminEmail,
      password,
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('ADMIN');
    adminToken = adminLogin.body.token;

    const unknownRes = await request(app)
      .post('/api/matches/does-not-exist-match/simulate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unknownRes.status).toBe(404);
    expect(unknownRes.body.error.code).toBe('MATCH_NOT_FOUND');

    // Use an isolated test match so we never mutate live demo match history.
    const homeTeam = SEED_TEAMS[0]!;
    const awayTeam = SEED_TEAMS[1]!;
    await prisma.match.create({
      data: {
        id: testMatchId,
        title: 'Auth RBAC Simulate Test Match',
        homeTeamId: homeTeam.id,
        awayTeamId: awayTeam.id,
        format: 'T20',
        totalOvers: 20,
      },
    });
    createdMatchIds.push(testMatchId);
    const cycle = await prisma.matchCycle.create({
      data: { matchId: testMatchId, cycleNumber: 1 },
    });
    await prisma.innings.createMany({
      data: [
        {
          matchId: testMatchId,
          cycleId: cycle.id,
          inningsNumber: 1,
          battingTeamId: homeTeam.id,
          bowlingTeamId: awayTeam.id,
          strikerId: homeTeam.players[0]!.id,
          nonStrikerId: homeTeam.players[1]!.id,
          currentBowlerId: awayTeam.players[10]!.id,
        },
        {
          matchId: testMatchId,
          cycleId: cycle.id,
          inningsNumber: 2,
          battingTeamId: awayTeam.id,
          bowlingTeamId: homeTeam.id,
          strikerId: awayTeam.players[0]!.id,
          nonStrikerId: awayTeam.players[1]!.id,
          currentBowlerId: homeTeam.players[10]!.id,
        },
      ],
    });

    const adminRes = await request(app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.ball.type).toBe('ball');
    expect(adminRes.body.ball.seq).toBe(1);
    expect(adminRes.body.scoreboard.matchId).toBe(testMatchId);
  });
});
