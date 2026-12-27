import WebSocket from 'ws';
import { prisma } from '../src/config/prisma.js';

interface Args {
  url1: string;
  url2: string;
  clientsPerInstance: number;
  durationSec: number;
  matchId: string;
}

function parseArgs(): Args {
  const get = (flag: string, envKey: string, fallback: string) => {
    const idx = process.argv.indexOf(flag);
    if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1]!;
    if (process.env[envKey]) return process.env[envKey]!;
    return fallback;
  };
  return {
    url1: get('--url1', 'LOAD_WS_URL1', 'ws://127.0.0.1:5000/ws'),
    url2: get('--url2', 'LOAD_WS_URL2', 'ws://127.0.0.1:5001/ws'),
    clientsPerInstance: Number.parseInt(get('--clients-per-instance', 'LOAD_CLIENTS_PER_INSTANCE', '25'), 10),
    durationSec: Number.parseInt(get('--duration-sec', 'LOAD_DURATION_SEC', '300'), 10),
    matchId: get('--match-id', 'LOAD_MATCH_ID', 'demo'),
  };
}

interface ClientTracker {
  id: string;
  instance: 1 | 2;
  ws: WebSocket;
  synced: boolean;
  lastSeq: number;
  liveBalls: Map<number, number>; // seq -> receivedAtMs
  latencies: Array<{ seq: number; latMs: number }>;
  duplicates: number;
  outOfOrder: number;
  unexpectedDisconnects: number;
  closedIntentionally: boolean;
}

async function waitForSync(clients: ClientTracker[], timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (clients.every((c) => c.synced)) {
      return;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const pending = clients.filter((c) => !c.synced).map((c) => c.id);
  throw new Error(`Timed out waiting for sync_complete on clients: ${pending.slice(0, 10).join(', ')}`);
}

async function main() {
  const args = parseArgs();
  const match = await prisma.match.findUnique({
    where: { id: args.matchId },
    select: { lastSeq: true },
  });
  if (!match) {
    throw new Error(`Match "${args.matchId}" not found`);
  }
  const startSince = Math.max(0, match.lastSeq - 2);
  console.log(
    JSON.stringify({
      phase: 'connecting',
      url1: args.url1,
      url2: args.url2,
      clientsPerInstance: args.clientsPerInstance,
      durationSec: args.durationSec,
      startSince,
    }),
  );

  const clients: ClientTracker[] = [];
  const slowEvents: Array<{ client: string; inst: number; seq: number; latMs: number }> = [];

  for (let i = 0; i < args.clientsPerInstance * 2; i += 1) {
    const instance: 1 | 2 = i < args.clientsPerInstance ? 1 : 2;
    const baseUrl = instance === 1 ? args.url1 : args.url2;
    const ws = new WebSocket(`${baseUrl}?matchId=${encodeURIComponent(args.matchId)}&since=${startSince}`);
    const tracker: ClientTracker = {
      id: `inst${instance}-c${i + 1}`,
      instance,
      ws,
      synced: false,
      lastSeq: startSince,
      liveBalls: new Map(),
      latencies: [],
      duplicates: 0,
      outOfOrder: 0,
      unexpectedDisconnects: 0,
      closedIntentionally: false,
    };

    ws.on('message', (raw) => {
      const receivedAt = Date.now();
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      if (parsed.type === 'sync_complete') {
        tracker.synced = true;
        return;
      }
      if (parsed.type === 'ball' && typeof parsed.seq === 'number') {
        const seq = parsed.seq;
        if (parsed.isReplay) {
          tracker.lastSeq = Math.max(tracker.lastSeq, seq);
          return;
        }
        if (tracker.liveBalls.has(seq)) {
          tracker.duplicates += 1;
          return;
        }
        if (tracker.lastSeq > 0 && seq < tracker.lastSeq) {
          tracker.outOfOrder += 1;
        }
        tracker.lastSeq = Math.max(tracker.lastSeq, seq);
        tracker.liveBalls.set(seq, receivedAt);
        if (typeof parsed.committedAtMs === 'number') {
          const latMs = Math.max(0, receivedAt - parsed.committedAtMs);
          tracker.latencies.push({ seq, latMs });
          if (latMs > 1000 && slowEvents.length < 25) {
            slowEvents.push({ client: tracker.id, inst: tracker.instance, seq, latMs });
          }
        }
      }
    });

    ws.on('close', () => {
      if (!tracker.closedIntentionally) {
        tracker.unexpectedDisconnects += 1;
      }
    });

    clients.push(tracker);
  }

  await waitForSync(clients);
  const windowStartMatch = await prisma.match.findUnique({
    where: { id: args.matchId },
    select: { lastSeq: true },
  });
  const liveWindowStartSeq = windowStartMatch!.lastSeq;
  console.log(
    JSON.stringify({
      phase: 'measurement_started',
      connectedClients: clients.length,
      liveWindowStartSeq,
      durationSec: args.durationSec,
    }),
  );

  await new Promise((r) => setTimeout(r, args.durationSec * 1000));

  const windowEndMatch = await prisma.match.findUnique({
    where: { id: args.matchId },
    select: { lastSeq: true },
  });
  const windowEndSeq = windowEndMatch!.lastSeq;

  // Brief grace period to let in-flight Redis Pub/Sub deliveries for windowEndSeq finish arriving.
  await new Promise((r) => setTimeout(r, 1_000));

  for (const c of clients) {
    c.closedIntentionally = true;
    try {
      c.ws.close(1000, 'Load test complete');
    } catch {
      c.ws.terminate();
    }
  }

  const persisted = await prisma.ball.findMany({
    where: {
      matchId: args.matchId,
      seq: { gt: liveWindowStartSeq, lte: windowEndSeq },
    },
    orderBy: { seq: 'asc' },
    select: { seq: true, createdAt: true },
  });

  const expectedSeqs = persisted.map((b) => b.seq);
  const expectedSet = new Set(expectedSeqs);
  const uniqueBalls = expectedSeqs.length;

  let maxIntervalMs = 0;
  let intervalsOver3000 = 0;
  for (let i = 1; i < persisted.length; i += 1) {
    const dt = persisted[i]!.createdAt.getTime() - persisted[i - 1]!.createdAt.getTime();
    if (dt > maxIntervalMs) maxIntervalMs = dt;
    if (dt > 3000) intervalsOver3000 += 1;
  }

  let totalReceivedInWindow = 0;
  let preWindowMessages = 0;
  let postWindowMessages = 0;
  let totalMissing = 0;
  let totalDuplicates = 0;
  let totalOutOfOrder = 0;
  let totalDisconnects = 0;
  let inst1Lat: number[] = [];
  let inst2Lat: number[] = [];
  let allLat: number[] = [];
  let over1000ms = 0;
  const inWindowSlowEvents: Array<{ client: string; inst: number; seq: number; latMs: number }> = [];

  for (const c of clients) {
    totalDuplicates += c.duplicates;
    totalOutOfOrder += c.outOfOrder;
    totalDisconnects += c.unexpectedDisconnects;
    for (const seq of c.liveBalls.keys()) {
      if (seq <= liveWindowStartSeq) preWindowMessages += 1;
      else if (seq > windowEndSeq) postWindowMessages += 1;
    }
    for (const seq of expectedSet) {
      const rec = c.liveBalls.get(seq);
      if (rec !== undefined) {
        totalReceivedInWindow += 1;
      } else {
        totalMissing += 1;
      }
    }
    const windowLats = c.latencies.filter((entry) => expectedSet.has(entry.seq)).map((e) => e.latMs);
    for (const entry of c.latencies) {
      if (expectedSet.has(entry.seq) && entry.latMs > 1000 && inWindowSlowEvents.length < 25) {
        inWindowSlowEvents.push({ client: c.id, inst: c.instance, seq: entry.seq, latMs: entry.latMs });
      }
    }
    allLat = allLat.concat(windowLats);
    if (c.instance === 1) inst1Lat = inst1Lat.concat(windowLats);
    else inst2Lat = inst2Lat.concat(windowLats);
  }

  const stats = (arr: number[]) => {
    if (arr.length === 0) return { avg: 0, p95: 0, p99: 0, max: 0 };
    const sorted = [...arr].sort((a, b) => a - b);
    const avg = sorted.reduce((s, v) => s + v, 0) / sorted.length;
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!;
    const p99 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]!;
    const max = sorted[sorted.length - 1]!;
    return { avg: Number(avg.toFixed(2)), p95, p99, max };
  };

  for (const v of allLat) {
    if (v > 1000) over1000ms += 1;
  }

  const expectedMessages = clients.length * uniqueBalls;
  const passed =
    clients.length === args.clientsPerInstance * 2 &&
    totalReceivedInWindow === expectedMessages &&
    totalMissing === 0 &&
    totalDuplicates === 0 &&
    totalOutOfOrder === 0 &&
    over1000ms === 0 &&
    totalDisconnects === 0 &&
    intervalsOver3000 === 0;

  // Optional cross-instance reconnect test: disconnect 10 clients (5 from inst1, 5 from inst2),
  // wait for >= 10 new balls, then reconnect each client to the ALTERNATE backend instance.
  const crossReconnectClients = clients.slice(0, 5).concat(clients.slice(args.clientsPerInstance, args.clientsPerInstance + 5));
  const reconnectSpecs = crossReconnectClients.map((c) => ({
    fromInst: c.instance,
    toInst: c.instance === 1 ? 2 : 1,
    toUrl: c.instance === 1 ? args.url2 : args.url1,
    sinceSeq: c.lastSeq,
  }));
  const reconnectStartMatch = await prisma.match.findUnique({
    where: { id: args.matchId },
    select: { lastSeq: true },
  });
  const reconnectTargetSeq = (reconnectStartMatch?.lastSeq ?? windowEndSeq) + 10;
  let waitedMs = 0;
  while (waitedMs < 45_000) {
    const m = await prisma.match.findUnique({ where: { id: args.matchId }, select: { lastSeq: true } });
    if ((m?.lastSeq ?? 0) >= reconnectTargetSeq) break;
    await new Promise((r) => setTimeout(r, 1_500));
    waitedMs += 1_500;
  }
  const reconnectEndMatch = await prisma.match.findUnique({
    where: { id: args.matchId },
    select: { lastSeq: true },
  });
  const reconnectResults = await Promise.all(
    reconnectSpecs.map(async (spec, idx) => {
      const replayed: number[] = [];
      const liveAfter: number[] = [];
      let synced = false;
      const ws = new WebSocket(`${spec.toUrl}?matchId=${encodeURIComponent(args.matchId)}&since=${spec.sinceSeq}`);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Cross-reconnect client ${idx} timed out`)), 20_000);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as { type?: string; seq?: number; isReplay?: boolean };
          if (msg.type === 'ball' && typeof msg.seq === 'number') {
            if (!synced || msg.isReplay) replayed.push(msg.seq);
            else liveAfter.push(msg.seq);
          } else if (msg.type === 'sync_complete') {
            synced = true;
            clearTimeout(timer);
            resolve();
          }
        });
        ws.on('error', reject);
      });
      await new Promise((r) => setTimeout(r, 3_000));
      ws.close(1000, 'reconnect test done');
      const expectedMin = (reconnectEndMatch?.lastSeq ?? reconnectTargetSeq) - spec.sinceSeq;
      const strictlyAsc = replayed.every((s, i) => i === 0 || s > replayed[i - 1]!);
      return {
        fromInst: spec.fromInst,
        toInst: spec.toInst,
        sinceSeq: spec.sinceSeq,
        replayedCount: replayed.length,
        expectedMin,
        strictlyAsc,
        liveAfterCount: liveAfter.length,
        replayBeforeLive: liveAfter.length === 0 || replayed.length === 0 || replayed[replayed.length - 1]! < liveAfter[0]!,
        ok: replayed.length >= expectedMin && strictlyAsc,
      };
    }),
  );
  const crossReconnectPassed = reconnectResults.every((r) => r.ok && r.replayBeforeLive);

  console.log(
    JSON.stringify(
      {
        passed: passed && crossReconnectPassed,
        connectedClients: clients.length,
        instance1Clients: args.clientsPerInstance,
        instance2Clients: args.clientsPerInstance,
        liveWindowRange: [liveWindowStartSeq + 1, windowEndSeq],
        uniqueLiveBalls: uniqueBalls,
        expectedMessages,
        actualMessagesInWindow: totalReceivedInWindow,
        preWindowMessages,
        postWindowMessages,
        missingMessages: totalMissing,
        duplicateMessages: totalDuplicates,
        outOfOrderMessages: totalOutOfOrder,
        unexpectedDisconnects: totalDisconnects,
        messagesOver1000ms: over1000ms,
        inWindowSlowEventSamples: inWindowSlowEvents,
        preWindowSlowEventSamples: slowEvents.filter((e) => !expectedSet.has(e.seq)).slice(0, 5),
        overallLatencyMs: stats(allLat),
        instance1LatencyMs: stats(inst1Lat),
        instance2LatencyMs: stats(inst2Lat),
        maxSimulatorIntervalMs: maxIntervalMs,
        intervalsOver3000ms: intervalsOver3000,
        crossInstanceReconnect: {
          passed: crossReconnectPassed,
          clientsTested: reconnectResults.length,
          allOk: reconnectResults.filter((r) => r.ok).length,
          allReplayBeforeLive: reconnectResults.filter((r) => r.replayBeforeLive).length,
          samples: reconnectResults.slice(0, 4),
        },
      },
      null,
      2,
    ),
  );

  await prisma.$disconnect();
  if (!passed || !crossReconnectPassed) {
    process.exit(1);
  }
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
