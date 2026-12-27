import 'dotenv/config';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { setModerationProviderOverride } from '../src/ai/chatModeration.js';
import { prisma } from '../src/config/prisma.js';
import { SEED_TEAMS } from '../prisma/seed-data.js';
import { chatRateLimiter } from '../src/services/chatRateLimiter.js';
import { redisBus } from '../src/services/redisBus.js';
import { MatchWebSocketHub } from '../src/websocket/wsHub.js';

const hasDatabaseUrl =
  typeof process.env.DATABASE_URL === 'string' && process.env.DATABASE_URL.trim().length > 0;

describe.skipIf(!hasDatabaseUrl)('Phase 7 Fan Chat, rate limiting, Ollama moderation & WS tests', () => {
  const app = createApp();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const matchA = `p7-chat-a-${suffix}`;
  const matchB = `p7-chat-b-${suffix}`;
  const homeTeam = SEED_TEAMS[0]!;
  const awayTeam = SEED_TEAMS[1]!;
  const createdUserIds: string[] = [];
  const password = 'ExamplePassword123!';

  let tokenA = '';
  let tokenB = '';
  let userAId = '';

  let server: http.Server;
  let hub: MatchWebSocketHub;
  let port = 0;

  beforeAll(async () => {
    chatRateLimiter.reset();
    await redisBus.start();
    // Use a deterministic moderation stub in this parallel suite so shared local Ollama CPU
    // contention with the live background commentary queue never causes flaky 503 timeouts.
    setModerationProviderOverride({
      name: 'mock-ollama',
      model: 'deterministic-test',
      generateStructuredJson: async () => ({ allowed: true, reason: 'safe' }) as never,
      generateText: async () => 'safe',
    });
    for (const id of [matchA, matchB]) {
      await prisma.match.create({
        data: {
          id,
          title: `Chat Test Match ${id}`,
          homeTeamId: homeTeam.id,
          awayTeamId: awayTeam.id,
        },
      });
      const cycle = await prisma.matchCycle.create({ data: { matchId: id, cycleNumber: 1 } });
      await prisma.innings.createMany({
        data: [
          {
            matchId: id,
            cycleId: cycle.id,
            inningsNumber: 1,
            battingTeamId: homeTeam.id,
            bowlingTeamId: awayTeam.id,
          },
          {
            matchId: id,
            cycleId: cycle.id,
            inningsNumber: 2,
            battingTeamId: awayTeam.id,
            bowlingTeamId: homeTeam.id,
          },
        ],
      });
    }

    const resA = await request(app).post('/api/auth/signup').send({
      email: `p7-a-${suffix}@example.com`,
      password,
      name: 'Chat Fan A',
    });
    const resB = await request(app).post('/api/auth/signup').send({
      email: `p7-b-${suffix}@example.com`,
      password,
      name: 'Chat Fan B',
    });
    tokenA = resA.body.token;
    userAId = resA.body.user.id;
    tokenB = resB.body.token;
    createdUserIds.push(resA.body.user.id, resB.body.user.id);

    server = http.createServer(app);
    hub = new MatchWebSocketHub({ heartbeatIntervalMs: 10_000 });
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
  });

  afterAll(async () => {
    setModerationProviderOverride(null);
    await hub.close();
    await redisBus.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.match.deleteMany({ where: { id: { in: [matchA, matchB] } } });
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it('validates input, enforces auth, rejects abusive messages (422), enforces 5/10s rate limit (429), and paginates history', async () => {
    // 1. Unauthenticated rejected
    const unauth = await request(app).post(`/api/matches/${matchA}/chat`).send({ text: 'Hello!' });
    expect(unauth.status).toBe(401);

    // 2. Empty, whitespace, >500 chars, unknown match
    const empty = await request(app)
      .post(`/api/matches/${matchA}/chat`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ text: '' });
    expect(empty.status).toBe(400);

    const wsOnly = await request(app)
      .post(`/api/matches/${matchA}/chat`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ text: '     ' });
    expect(wsOnly.status).toBe(400);

    const tooLong = await request(app)
      .post(`/api/matches/${matchA}/chat`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ text: 'a'.repeat(501) });
    expect(tooLong.status).toBe(400);

    const missingMatch = await request(app)
      .post('/api/matches/unknown-chat-match/chat')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ text: 'Great match!' });
    expect(missingMatch.status).toBe(404);

    // 3. Abusive message rejected with 422 and NOT stored in DB
    const abusive = await request(app)
      .post(`/api/matches/${matchA}/chat`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ text: 'You are a fucking idiot loser!' });
    expect(abusive.status).toBe(422);
    expect(abusive.body.error.code).toBe('MESSAGE_REJECTED');

    const countAfterAbuse = await prisma.chatMessage.count({ where: { matchId: matchA } });
    expect(countAfterAbuse).toBe(0);

    // 4. Send 6 valid messages concurrently for User A so all 6 hit the same 10s rolling window!
    //    Strictly 5 pass the rate limiter and the 6th MUST return HTTP 429 with Retry-After.
    chatRateLimiter.reset();
    const safeTexts = [
      'What a brilliant six!',
      'Kya batting hai!',
      'Great match so far.',
      'Come on Comets!',
      'That was poor bowling.',
      'Amazing cricket today!',
    ];

    const burstResponses = await Promise.all(
      safeTexts.map((text) =>
        request(app)
          .post(`/api/matches/${matchA}/chat`)
          .set('Authorization', `Bearer ${tokenA}`)
          .send({ text, userId: 'spoofed-id' }),
      ),
    );

    const rateLimited = burstResponses.filter((r) => r.status === 429);
    const createdByA = burstResponses.filter((r) => r.status === 201);
    expect(rateLimited).toHaveLength(1);
    expect(rateLimited[0]!.headers['retry-after']).toBeDefined();
    expect(createdByA).toHaveLength(5);

    for (const res of createdByA) {
      expect(res.body.message.userId).toBe(userAId);
      expect(res.body.message.name).toBe('Chat Fan A');
      expect(res.body.message.email).toBeUndefined();
    }

    // User B is unaffected by User A's rate limit.
    const userBMsg = await request(app)
      .post(`/api/matches/${matchA}/chat`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ text: 'Exciting game!' });
    expect(userBMsg.status).toBe(201);

    // 6. History API: public read, chronological order, cursor pagination, match isolation
    const page1 = await request(app).get(`/api/matches/${matchA}/chat?limit=3`);
    expect(page1.status).toBe(200);
    expect(page1.body.messages).toHaveLength(3);
    expect(page1.body.hasMore).toBe(true);
    expect(page1.body.nextCursor).toBe(page1.body.messages[0].id);

    const page2 = await request(app).get(
      `/api/matches/${matchA}/chat?limit=10&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.messages).toHaveLength(3);
    expect(page2.body.hasMore).toBe(false);

    const allIds = [...page2.body.messages, ...page1.body.messages].map((m: { id: string }) => m.id);
    expect(new Set(allIds).size).toBe(6);

    const matchBHistory = await request(app).get(`/api/matches/${matchB}/chat`);
    expect(matchBHistory.status).toBe(200);
    expect(matchBHistory.body.messages).toEqual([]);

    // 7. WebSocket client connects to matchA & verifies live broadcast doesn't leak to matchB
    const wsA = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchA}&since=0`);
    const wsB = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchB}&since=0`);
    const receivedA: Array<{ type: string; message?: { text: string } }> = [];
    const receivedB: Array<{ type: string; message?: { text: string } }> = [];

    wsA.on('message', (raw) => {
      receivedA.push(JSON.parse(raw.toString()) as { type: string; message?: { text: string } });
    });
    wsB.on('message', (raw) => {
      receivedB.push(JSON.parse(raw.toString()) as { type: string; message?: { text: string } });
    });

    const waitForCondition = (check: () => boolean, label: string, timeoutMs = 8000) =>
      new Promise<void>((resolve, reject) => {
        const started = Date.now();
        const interval = setInterval(() => {
          if (check()) {
            clearInterval(interval);
            resolve();
          } else if (Date.now() - started > timeoutMs) {
            clearInterval(interval);
            reject(new Error(`Timed out waiting for ${label}`));
          }
        }, 25);
      });

    await waitForCondition(
      () =>
        receivedA.some((m) => m.type === 'sync_complete') &&
        receivedB.some((m) => m.type === 'sync_complete'),
      'sync_complete',
    );

    // Trigger a live broadcast via the same hub and verify room isolation.
    hub.broadcastMatchEvent(matchA, {
      type: 'chat_message',
      message: {
        id: 'ws-iso-test',
        matchId: matchA,
        userId: userAId,
        name: 'Chat Fan A',
        text: 'Room isolation verified!',
        createdAt: new Date().toISOString(),
      },
    });
    await waitForCondition(
      () => receivedA.some((m) => m.type === 'chat_message'),
      'chat_message on wsA',
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 100));

    expect(receivedA.some((m) => m.type === 'chat_message')).toBe(true);
    expect(receivedB.some((m) => m.type === 'chat_message')).toBe(false);

    // Close cleanly
    wsA.close();
    wsB.close();
  }, 60_000);
});
