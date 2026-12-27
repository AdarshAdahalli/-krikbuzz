import { WebSocket } from 'ws';

const API_BASE = process.env.LOAD_API_URL ?? 'http://localhost:5000/api';
const WS_BASE = process.env.LOAD_WS_URL ?? 'ws://localhost:5000/ws';
const MATCH_ID = process.env.LOAD_MATCH_ID ?? 'demo';
const TOTAL_CLIENTS = Number(process.env.LOAD_CLIENTS ?? 50);
const DURATION_MS = Number(process.env.LOAD_DURATION_MS ?? 62_000);
const RECONNECT_COUNT = Number(process.env.LOAD_RECONNECT_CLIENTS ?? 10);

interface WireBall {
  type: string;
  seq: number;
  committedAtMs?: number;
  isReplay?: boolean;
  timestamp?: string;
}

interface ClientTracker {
  id: number;
  ws: WebSocket;
  synced: boolean;
  lastSeq: number;
  liveSeqs: number[];
  liveLatenciesMs: number[];
  replaySeqs: number[];
  duplicates: number;
  outOfOrder: number;
  unexpectedDisconnects: number;
  intentionalDisconnect: boolean;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)] ?? null;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json() as Promise<T>;
}

function connectClient(
  id: number,
  sinceSeq: number,
  recordAsReconnect: boolean,
): Promise<ClientTracker> {
  return new Promise((resolve, reject) => {
    const tracker: ClientTracker = {
      id,
      ws: new WebSocket(`${WS_BASE}?matchId=${encodeURIComponent(MATCH_ID)}&since=${sinceSeq}`),
      synced: false,
      lastSeq: sinceSeq,
      liveSeqs: [],
      liveLatenciesMs: [],
      replaySeqs: [],
      duplicates: 0,
      outOfOrder: 0,
      unexpectedDisconnects: 0,
      intentionalDisconnect: false,
    };

    const seen = new Set<number>();
    let resolved = false;
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        reject(new Error(`Client ${id} timed out waiting for sync_complete`));
      }
    }, 20_000);

    tracker.ws.on('message', (data) => {
      const receivedAtMs = Date.now();
      let msg: WireBall;
      try {
        msg = JSON.parse(data.toString()) as WireBall;
      } catch {
        return;
      }

      if (msg.type === 'ball' && typeof msg.seq === 'number') {
        if (seen.has(msg.seq)) {
          tracker.duplicates += 1;
          return;
        }
        if (msg.seq < tracker.lastSeq) {
          tracker.outOfOrder += 1;
        }
        seen.add(msg.seq);
        tracker.lastSeq = Math.max(tracker.lastSeq, msg.seq);

        if (!tracker.synced || msg.isReplay) {
          tracker.replaySeqs.push(msg.seq);
        } else {
          tracker.liveSeqs.push(msg.seq);
          if (typeof msg.committedAtMs === 'number') {
            tracker.liveLatenciesMs.push(Math.max(0, receivedAtMs - msg.committedAtMs));
          }
        }
        return;
      }

      if (msg.type === 'sync_complete') {
        tracker.synced = true;
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          resolve(tracker);
        }
      }
    });

    tracker.ws.on('close', () => {
      if (!tracker.intentionalDisconnect && !recordAsReconnect && tracker.synced) {
        tracker.unexpectedDisconnects += 1;
      }
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        reject(new Error(`Client ${id} closed before sync_complete`));
      }
    });

    tracker.ws.on('error', (err) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        reject(err);
      }
    });
  });
}

function closeClient(client: ClientTracker): Promise<void> {
  client.intentionalDisconnect = true;
  return new Promise((resolve) => {
    if (client.ws.readyState === WebSocket.CLOSED) {
      resolve();
      return;
    }
    client.ws.once('close', () => resolve());
    client.ws.close(1000, 'Load test complete');
  });
}

async function run(): Promise<void> {
  const matchesRes = await fetchJson<{
    matches: Array<{ id: string; lastSeq: number }>;
  }>(`${API_BASE}/matches`);
  const targetMatch = matchesRes.matches.find((m) => m.id === MATCH_ID);
  if (!targetMatch) {
    throw new Error(`Match "${MATCH_ID}" not found on ${API_BASE}/matches`);
  }

  const startSeq = targetMatch.lastSeq;
  console.log(`Connecting ${TOTAL_CLIENTS} concurrent clients at seq=${startSeq}...`);

  const clients = await Promise.all(
    Array.from({ length: TOTAL_CLIENTS }, (_, i) => connectClient(i + 1, startSeq, false)),
  );
  const afterSyncRes = await fetchJson<{ matches: Array<{ id: string; lastSeq: number }> }>(
    `${API_BASE}/matches`,
  );
  const liveWindowStartSeq =
    afterSyncRes.matches.find((m) => m.id === MATCH_ID)?.lastSeq ?? startSeq;
  console.log(
    `All ${clients.length} clients connected & synced. Live window starts after seq=${liveWindowStartSeq}. Observing for ${DURATION_MS / 1000}s...`,
  );

  await new Promise((resolve) => setTimeout(resolve, DURATION_MS));

  // Snapshot persisted DB deliveries generated during the live window.
  const endRes = await fetchJson<{ matches: Array<{ id: string; lastSeq: number }> }>(
    `${API_BASE}/matches`,
  );
  const windowEndSeq =
    endRes.matches.find((m) => m.id === MATCH_ID)?.lastSeq ?? liveWindowStartSeq;

  // Brief settle window so balls committed just before windowEndSeq finish arriving on all sockets.
  await new Promise((resolve) => setTimeout(resolve, 600));

  const dbRes = await fetchJson<{ balls: WireBall[] }>(
    `${API_BASE}/matches/${MATCH_ID}/balls?since=${liveWindowStartSeq}`,
  );
  const dbBalls = dbRes.balls.filter((b) => b.seq > liveWindowStartSeq && b.seq <= windowEndSeq);
  const dbSeqs = dbBalls.map((b) => b.seq);

  // Measure simulator delivery intervals from DB timestamps strictly inside the window.
  const intervals: number[] = [];
  for (let i = 1; i < dbBalls.length; i += 1) {
    const prev = Date.parse(dbBalls[i - 1]!.timestamp ?? '');
    const curr = Date.parse(dbBalls[i]!.timestamp ?? '');
    if (Number.isFinite(prev) && Number.isFinite(curr)) {
      intervals.push(curr - prev);
    }
  }

  // Strictly identical sequence range (liveWindowStartSeq, windowEndSeq] for expected AND actual.
  const expectedLiveSeqs = dbSeqs;
  const allLatencies: number[] = [];
  let missingMessages = 0;
  let duplicateMessages = 0;
  let outOfOrderMessages = 0;
  let unexpectedDisconnects = 0;
  let totalActualMessages = 0;
  let preWindowMessages = 0;
  let postWindowMessages = 0;
  let unexpectedInWindowMessages = 0;
  const expectedSeqSet = new Set(expectedLiveSeqs);

  for (const c of clients) {
    const inWindowSet = new Set<number>();
    for (const seq of c.liveSeqs) {
      if (seq <= liveWindowStartSeq) {
        preWindowMessages += 1;
      } else if (seq > windowEndSeq) {
        postWindowMessages += 1;
      } else {
        inWindowSet.add(seq);
        if (!expectedSeqSet.has(seq)) {
          unexpectedInWindowMessages += 1;
        }
      }
    }
    for (const seq of expectedLiveSeqs) {
      if (!inWindowSet.has(seq)) {
        missingMessages += 1;
      }
    }
    totalActualMessages += inWindowSet.size;
    duplicateMessages += c.duplicates;
    outOfOrderMessages += c.outOfOrder;
    unexpectedDisconnects += c.unexpectedDisconnects;
    allLatencies.push(...c.liveLatenciesMs);
  }

  allLatencies.sort((a, b) => a - b);
  const avgLatencyMs =
    allLatencies.length > 0
      ? Math.round((allLatencies.reduce((a, b) => a + b, 0) / allLatencies.length) * 100) / 100
      : null;
  const over1000Ms = allLatencies.filter((l) => l > 1000).length;
  const maxIntervalMs = intervals.length > 0 ? Math.max(...intervals) : null;
  const avgIntervalMs =
    intervals.length > 0 ? Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length) : null;
  const intervalsOver3000Ms = intervals.filter((iv) => iv > 3000).length;

  const mainLoadReport = {
    totalConnectedClients: clients.length,
    windowRange: `${liveWindowStartSeq + 1}..${windowEndSeq}`,
    totalDbBallsInWindow: dbSeqs.length,
    totalUniqueLiveBalls: expectedLiveSeqs.length,
    expectedMessages: clients.length * expectedLiveSeqs.length,
    actualReceivedMessages: totalActualMessages,
    preWindowMessages,
    postWindowMessages,
    unexpectedInWindowMessages,
    avgLatencyMs,
    p95LatencyMs: percentile(allLatencies, 95),
    p99LatencyMs: percentile(allLatencies, 99),
    maxLatencyMs: allLatencies.length > 0 ? allLatencies[allLatencies.length - 1] : null,
    messagesExceeding1000Ms: over1000Ms,
    missingMessages,
    duplicateMessages,
    outOfOrderMessages,
    unexpectedDisconnects,
    avgSimulatorIntervalMs: avgIntervalMs,
    maxSimulatorIntervalMs: maxIntervalMs,
    intervalsExceeding3000Ms: intervalsOver3000Ms,
  };

  console.log('\n=== 50-CLIENT LIVE LOAD TEST ===');
  console.log(JSON.stringify(mainLoadReport, null, 2));

  // === Reconnection Load Test ===
  const toDisconnect = clients.slice(0, RECONNECT_COUNT);
  const staying = clients.slice(RECONNECT_COUNT);
  const stayingStartCounts = new Map(staying.map((c) => [c.id, c.liveSeqs.length]));
  const disconnectedLastSeqs = new Map<number, number>();

  for (const c of toDisconnect) {
    disconnectedLastSeqs.set(c.id, c.lastSeq);
    await closeClient(c);
  }

  const maxDisconnectedSeq = Math.max(...disconnectedLastSeqs.values());
  console.log(
    `\nDisconnected ${toDisconnect.length} clients (last seq <= ${maxDisconnectedSeq}). Waiting for at least 5 new balls...`,
  );

  let currentSeq = maxDisconnectedSeq;
  while (currentSeq < maxDisconnectedSeq + 5) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const check = await fetchJson<{ matches: Array<{ id: string; lastSeq: number }> }>(`${API_BASE}/matches`);
    currentSeq = check.matches.find((m) => m.id === MATCH_ID)?.lastSeq ?? currentSeq;
  }

  console.log(`Match reached seq=${currentSeq}. Reconnecting ${RECONNECT_COUNT} clients...`);
  const reconnected = await Promise.all(
    toDisconnect.map((old) =>
      connectClient(old.id, disconnectedLastSeqs.get(old.id) ?? 0, true),
    ),
  );

  // Wait for 1 more live ball after reconnection to confirm replay completed before live delivery
  const waitSeq = currentSeq + 1;
  await new Promise((resolve) => setTimeout(resolve, 4000));

  let reconnectFailures = 0;
  let totalReplayedBalls = 0;
  for (const rc of reconnected) {
    const startFrom = disconnectedLastSeqs.get(rc.id) ?? 0;
    const expectedReplayCount = currentSeq - startFrom;
    totalReplayedBalls += rc.replaySeqs.length;

    const replaySet = new Set(rc.replaySeqs);
    let clientOk = rc.duplicates === 0 && rc.outOfOrder === 0;
    for (let s = startFrom + 1; s <= currentSeq; s += 1) {
      if (!replaySet.has(s) && !rc.liveSeqs.includes(s)) {
        clientOk = false;
      }
    }
    if (rc.lastSeq < waitSeq && rc.replaySeqs.length < expectedReplayCount) {
      clientOk = false;
    }
    if (!clientOk) {
      reconnectFailures += 1;
    }
  }

  let unaffectedFailures = 0;
  for (const sc of staying) {
    const gained = sc.liveSeqs.length - (stayingStartCounts.get(sc.id) ?? 0);
    if (gained < 5 || sc.duplicates > 0 || sc.outOfOrder > 0 || sc.unexpectedDisconnects > 0) {
      unaffectedFailures += 1;
    }
  }

  const reconnectReport = {
    reconnectedClients: reconnected.length,
    remainingConnectedClients: staying.length,
    totalReplayedBalls,
    reconnectFailures,
    unaffectedFailures,
  };

  console.log('\n=== RECONNECTION LOAD TEST ===');
  console.log(JSON.stringify(reconnectReport, null, 2));

  await Promise.all([...staying.map(closeClient), ...reconnected.map(closeClient)]);

  const failed =
    mainLoadReport.expectedMessages !== mainLoadReport.actualReceivedMessages ||
    unexpectedInWindowMessages > 0 ||
    missingMessages > 0 ||
    duplicateMessages > 0 ||
    outOfOrderMessages > 0 ||
    over1000Ms > 0 ||
    unexpectedDisconnects > 0 ||
    reconnectFailures > 0 ||
    unaffectedFailures > 0;

  if (failed) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error('WebSocket load test failed:', err);
  process.exit(1);
});
