import 'dotenv/config';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { SEED_TEAMS } from '../prisma/seed-data.js';
import { simulateSingleDelivery } from '../src/simulator/matchSimulatorService.js';
import { MatchWebSocketHub } from '../src/websocket/wsHub.js';

const hasDatabaseUrl =
  typeof process.env.DATABASE_URL === 'string' && process.env.DATABASE_URL.trim().length > 0;

interface WsMsg {
  type: string;
  seq?: number;
  code?: string;
  message?: string;
  isReplay?: boolean;
  lastSeq?: number;
  matchId?: string;
}

async function createTestMatch(id: string, totalOvers = 1) {
  const homeTeam = SEED_TEAMS[0]!;
  const awayTeam = SEED_TEAMS[1]!;
  await prisma.match.create({
    data: {
      id,
      title: `WS Test Match ${id}`,
      format: 'T1',
      totalOvers,
      homeTeamId: homeTeam.id,
      awayTeamId: awayTeam.id,
      isAlwaysLive: true,
    },
  });
  const cycle = await prisma.matchCycle.create({
    data: { matchId: id, cycleNumber: 1 },
  });
  await prisma.innings.createMany({
    data: [
      {
        matchId: id,
        cycleId: cycle.id,
        inningsNumber: 1,
        battingTeamId: homeTeam.id,
        bowlingTeamId: awayTeam.id,
        strikerId: homeTeam.players[0]!.id,
        nonStrikerId: homeTeam.players[1]!.id,
        currentBowlerId: awayTeam.players[10]!.id,
      },
      {
        matchId: id,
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
}

function openClient(url: string) {
  const ws = new WebSocket(url);
  const messages: WsMsg[] = [];
  const waiters: Array<() => void> = [];

  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString()) as WsMsg;
    messages.push(msg);
    for (const w of waiters.splice(0)) w();
  });

  const waitFor = (predicate: (msgs: WsMsg[]) => boolean, timeoutMs = 8000) =>
    new Promise<void>((resolve, reject) => {
      if (predicate(messages)) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for WS condition. Received: ${JSON.stringify(messages)}`));
      }, timeoutMs);
      const check = () => {
        if (predicate(messages)) {
          clearTimeout(timer);
          resolve();
        } else {
          waiters.push(check);
        }
      };
      waiters.push(check);
    });

  const waitClose = (timeoutMs = 5000) =>
    new Promise<{ code: number; reason: string }>((resolve, reject) => {
      if (ws.readyState === WebSocket.CLOSED) {
        resolve({ code: 1000, reason: '' });
        return;
      }
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS close')), timeoutMs);
      ws.once('close', (code, reason) => {
        clearTimeout(timer);
        resolve({ code, reason: reason.toString() });
      });
    });

  const close = () =>
    new Promise<void>((resolve) => {
      if (ws.readyState === WebSocket.CLOSED) {
        resolve();
        return;
      }
      ws.once('close', () => resolve());
      ws.close();
    });

  return { ws, messages, waitFor, waitClose, close };
}

describe.skipIf(!hasDatabaseUrl)('Phase 5 WebSocket hub, replay & isolation tests', () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const matchA = `ws-test-a-${suffix}`;
  const matchB = `ws-test-b-${suffix}`;

  let server: http.Server;
  let hub: MatchWebSocketHub;
  let port = 0;

  beforeAll(async () => {
    await createTestMatch(matchA, 1);
    await createTestMatch(matchB, 1);

    server = http.createServer(createApp());
    hub = new MatchWebSocketHub({ heartbeatIntervalMs: 10_000 });
    hub.attach(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.match.deleteMany({ where: { id: { in: [matchA, matchB] } } });
  });

  it('rejects invalid matchId, invalid since, unknown match, and since ahead of sequence', async () => {
    const badMatch = openClient(`ws://127.0.0.1:${port}/ws?matchId=bad!id`);
    const badMatchClose = await badMatch.waitClose();
    expect(badMatchClose.code).toBe(4000);
    expect(badMatch.messages[0]?.code).toBe('INVALID_MATCH_ID');

    const badSince = openClient(`ws://127.0.0.1:${port}/ws?matchId=${matchA}&since=-3`);
    const badSinceClose = await badSince.waitClose();
    expect(badSinceClose.code).toBe(4000);
    expect(badSince.messages[0]?.code).toBe('INVALID_SINCE_PARAM');

    const missingMatch = openClient(`ws://127.0.0.1:${port}/ws?matchId=does-not-exist-ws`);
    const missingClose = await missingMatch.waitClose();
    expect(missingClose.code).toBe(4004);
    expect(missingMatch.messages[0]?.code).toBe('MATCH_NOT_FOUND');

    const ahead = openClient(`ws://127.0.0.1:${port}/ws?matchId=${matchA}&since=999`);
    const aheadClose = await ahead.waitClose();
    expect(aheadClose.code).toBe(4009);
    expect(ahead.messages[0]?.code).toBe('SINCE_AHEAD_OF_MATCH');
  });

  it('broadcasts live balls to multiple clients with strict order, zero leaks, and handles malformed messages', async () => {
    const c1 = openClient(`ws://127.0.0.1:${port}/ws?matchId=${matchA}&since=0`);
    const c2 = openClient(`ws://127.0.0.1:${port}/ws?matchId=${matchA}&since=0`);
    const cOther = openClient(`ws://127.0.0.1:${port}/ws?matchId=${matchB}&since=0`);

    await Promise.all([
      c1.waitFor((m) => m.some((x) => x.type === 'sync_complete')),
      c2.waitFor((m) => m.some((x) => x.type === 'sync_complete')),
      cOther.waitFor((m) => m.some((x) => x.type === 'sync_complete')),
    ]);

    // Send malformed client message -> must return safe error without disconnecting.
    c1.ws.send('not-valid-json{{{');
    await c1.waitFor((m) => m.some((x) => x.type === 'error' && x.code === 'UNSUPPORTED_MESSAGE'));

    // Generate 3 balls on matchA and 1 ball on matchB.
    await simulateSingleDelivery(matchA, { outcome: { deliveryType: 'FOUR' } });
    await simulateSingleDelivery(matchA, { outcome: { deliveryType: 'SINGLE' } });
    await simulateSingleDelivery(matchA, { outcome: { deliveryType: 'SIX' } });
    await simulateSingleDelivery(matchB, { outcome: { deliveryType: 'DOT' } });

    await Promise.all([
      c1.waitFor((m) => m.filter((x) => x.type === 'ball').length === 3),
      c2.waitFor((m) => m.filter((x) => x.type === 'ball').length === 3),
      cOther.waitFor((m) => m.filter((x) => x.type === 'ball').length === 1),
    ]);

    expect(c1.messages.filter((x) => x.type === 'ball').map((b) => b.seq)).toEqual([1, 2, 3]);
    expect(c2.messages.filter((x) => x.type === 'ball').map((b) => b.seq)).toEqual([1, 2, 3]);
    expect(cOther.messages.filter((x) => x.type === 'ball').map((b) => b.matchId)).toEqual([matchB]);

    await Promise.all([c1.close(), c2.close(), cOther.close()]);
  });

  it('replays missed balls across innings and match cycles before live events with zero duplicates', async () => {
    // Match A currently has 3 balls (seq 1..3, 11/0 in 0.3). Finish innings 1 and chase in innings 2 to cross into cycle 2!
    await simulateSingleDelivery(matchA, { outcome: { deliveryType: 'DOT' } }); // seq 4 (0.4)
    await simulateSingleDelivery(matchA, { outcome: { deliveryType: 'DOT' } }); // seq 5 (0.5)
    await simulateSingleDelivery(matchA, { outcome: { deliveryType: 'DOT' } }); // seq 6 (1.0 - end innings 1, target 12)
    await simulateSingleDelivery(matchA, { outcome: { deliveryType: 'SIX' } }); // seq 7 (inn 2)
    await simulateSingleDelivery(matchA, { outcome: { deliveryType: 'SIX' } }); // seq 8 (target reached -> cycle 2!)
    await simulateSingleDelivery(matchA, { outcome: { deliveryType: 'SINGLE' } }); // seq 9 (cycle 2 inn 1!)

    // Reconnect from since=2 -> MUST replay 3, 4, 5, 6, 7, 8, 9 in order, THEN sync_complete, THEN live 10!
    const reconnecting = openClient(`ws://127.0.0.1:${port}/ws?matchId=${matchA}&since=2`);
    await reconnecting.waitFor((m) => m.some((x) => x.type === 'sync_complete'));

    const syncIdx = reconnecting.messages.findIndex((x) => x.type === 'sync_complete');
    const replayedBeforeSync = reconnecting.messages
      .slice(0, syncIdx)
      .filter((x) => x.type === 'ball')
      .map((x) => x.seq);
    expect(replayedBeforeSync).toEqual([3, 4, 5, 6, 7, 8, 9]);

    // Trigger live delivery seq 10
    await simulateSingleDelivery(matchA, { outcome: { deliveryType: 'FOUR' } });
    await reconnecting.waitFor((m) => m.some((x) => x.type === 'ball' && x.seq === 10));

    const allSeqs = reconnecting.messages.filter((x) => x.type === 'ball').map((x) => x.seq);
    expect(allSeqs).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);

    await reconnecting.close();
  });

  it('cleans up dead sockets when heartbeat fails', async () => {
    const shortServer = http.createServer(createApp());
    const shortHub = new MatchWebSocketHub({ heartbeatIntervalMs: 120 });
    shortHub.attach(shortServer);

    await new Promise<void>((resolve) => shortServer.listen(0, '127.0.0.1', resolve));
    const addr = shortServer.address();
    const shortPort = typeof addr === 'object' && addr ? addr.port : 0;

    // Disable automatic pong replies using raw socket options.
    const rawWs = new WebSocket(`ws://127.0.0.1:${shortPort}/ws?matchId=${matchB}&since=0`, {
      autoPong: false,
    });
    await new Promise<void>((resolve) => rawWs.once('open', () => resolve()));
    await new Promise<void>((resolve) => setTimeout(resolve, 450));

    expect(shortHub.getStats().totalConnections).toBe(0);

    await shortHub.close();
    await new Promise<void>((resolve) => shortServer.close(() => resolve()));
  });
});
