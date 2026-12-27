import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  matchEventBus,
  type BallCommittedEvent,
  type InningsCompletedEvent,
  type MatchCompletedEvent,
  type OverCompletedEvent,
  type OverStartedEvent,
} from '../simulator/matchEvents.js';
import {
  getMatchBallsSince,
  getMatchScoreboardSnapshot,
  type SerializedBall,
} from '../simulator/matchSimulatorService.js';
import {
  getMatchLeaderboard,
  settleCompletedInningsLeftovers,
  settleOverPredictions,
} from '../services/predictionService.js';
import { redisBus, type DistributedMatchEnvelope } from '../services/redisBus.js';
import { DEFAULT_TOTAL_OVERS } from '../simulator/cricketEngine.js';
import { logger } from '../utils/logger.js';

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const SINCE_PATTERN = /^\d+$/;
const REPLAY_BATCH_SIZE = 200;
const MAX_REPLAY_BUFFER_SIZE = 500;
const MAX_BUFFERED_BYTES = 1_048_576; // 1 MB backpressure limit
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;

interface BufferedBallMessage {
  seq: number;
  payload: string;
  event: BallCommittedEvent;
}

interface TrackedClient {
  ws: WebSocket;
  matchId: string;
  mode: 'replaying' | 'live' | 'closed';
  isAlive: boolean;
  lastSentSeq: number;
  replayBuffer: BufferedBallMessage[];
}

export interface WsHubOptions {
  heartbeatIntervalMs?: number;
  maxReplayBufferSize?: number;
  maxBufferedBytes?: number;
}

export interface WsHubStats {
  totalConnections: number;
  rooms: Record<string, number>;
}

function sendJson(ws: WebSocket, payload: unknown): boolean {
  if (ws.readyState !== WebSocket.OPEN) {
    return false;
  }
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function closeWithError(ws: WebSocket, code: number, errorCode: string, message: string, extra?: Record<string, unknown>): void {
  sendJson(ws, {
    type: 'error',
    code: errorCode,
    message,
    ...(extra ?? {}),
  });
  try {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close(code, errorCode);
    }
  } catch {
    ws.terminate();
  }
}

function buildBallWireMessage(
  ball: Record<string, unknown>,
  seq: number,
  options: {
    scoreboard?: Record<string, unknown>;
    committedAtMs?: number;
    isReplay: boolean;
  },
): string {
  return JSON.stringify({
    ...ball,
    type: 'ball',
    seq,
    ...(options.scoreboard ? { scoreboard: options.scoreboard } : {}),
    ...(options.committedAtMs !== undefined ? { committedAtMs: options.committedAtMs } : {}),
    isReplay: options.isReplay,
  });
}

export class MatchWebSocketHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<TrackedClient>>();
  private readonly heartbeatIntervalMs: number;
  private readonly maxReplayBufferSize: number;
  private readonly maxBufferedBytes: number;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private httpServer: http.Server | null = null;
  private isClosed = false;

  private readonly handleUpgradeBound = (
    req: http.IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) => {
    this.handleUpgrade(req, socket, head);
  };

  private readonly handleBallEventBound = (event: BallCommittedEvent) => {
    this.broadcastBall(event);
  };

  private readonly handleRedisEnvelopeBound = (envelope: DistributedMatchEnvelope) => {
    if (envelope.eventType === 'ball') {
      this.broadcastLocalBall(envelope.payload as unknown as BallCommittedEvent);
      return;
    }
    this.broadcastLocalMatchEvent(envelope.matchId, envelope.payload);
  };

  private readonly handleOverStartedBound = (event: OverStartedEvent) => {
    this.broadcastMatchEvent(event.matchId, {
      type: 'prediction_locked',
      matchId: event.matchId,
      cycle: event.cycleNumber,
      innings: event.inningsNumber,
      over: event.overNumber,
      lastSeq: event.seq,
    });
    if (event.overNumber < DEFAULT_TOTAL_OVERS) {
      this.broadcastMatchEvent(event.matchId, {
        type: 'prediction_open',
        matchId: event.matchId,
        cycle: event.cycleNumber,
        innings: event.inningsNumber,
        over: event.overNumber + 1,
        lastSeq: event.seq,
      });
    }
  };

  private readonly handleOverCompletedBound = (event: OverCompletedEvent) => {
    void this.settleAndBroadcastOver(event);
  };

  private readonly handleInningsCompletedBound = (event: InningsCompletedEvent) => {
    void this.settleAndBroadcastInnings(event);
  };

  private readonly handleMatchCompletedBound = (event: MatchCompletedEvent) => {
    if (event.nextCycleNumber !== null) {
      this.broadcastMatchEvent(event.matchId, {
        type: 'leaderboard_update',
        matchId: event.matchId,
        cycle: event.nextCycleNumber,
        entries: [],
      });
      this.broadcastMatchEvent(event.matchId, {
        type: 'prediction_open',
        matchId: event.matchId,
        cycle: event.nextCycleNumber,
        innings: 1,
        over: 1,
        lastSeq: event.seq,
      });
    }
  };

  constructor(options: WsHubOptions = {}) {
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.maxReplayBufferSize = options.maxReplayBufferSize ?? MAX_REPLAY_BUFFER_SIZE;
    this.maxBufferedBytes = options.maxBufferedBytes ?? MAX_BUFFERED_BYTES;
    this.wss = new WebSocketServer({ noServer: true });
  }

  public attach(server: http.Server): void {
    if (this.httpServer) {
      return;
    }
    this.httpServer = server;
    server.on('upgrade', this.handleUpgradeBound);
    matchEventBus.onEvent('ball', this.handleBallEventBound);
    matchEventBus.onEvent('over_started', this.handleOverStartedBound);
    matchEventBus.onEvent('over_completed', this.handleOverCompletedBound);
    matchEventBus.onEvent('innings_completed', this.handleInningsCompletedBound);
    matchEventBus.onEvent('match_completed', this.handleMatchCompletedBound);
    redisBus.onEnvelope(this.handleRedisEnvelopeBound);
    this.startHeartbeat();
    logger.info({ path: '/ws', heartbeatIntervalMs: this.heartbeatIntervalMs }, 'WebSocket hub attached');
  }

  public async close(): Promise<void> {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    redisBus.offEnvelope(this.handleRedisEnvelopeBound);
    matchEventBus.offEvent('ball', this.handleBallEventBound);
    matchEventBus.offEvent('over_started', this.handleOverStartedBound);
    matchEventBus.offEvent('over_completed', this.handleOverCompletedBound);
    matchEventBus.offEvent('innings_completed', this.handleInningsCompletedBound);
    matchEventBus.offEvent('match_completed', this.handleMatchCompletedBound);

    if (this.httpServer) {
      this.httpServer.off('upgrade', this.handleUpgradeBound);
      this.httpServer = null;
    }

    for (const room of this.rooms.values()) {
      for (const client of room) {
        client.mode = 'closed';
        client.replayBuffer = [];
        try {
          client.ws.close(1001, 'Server shutting down');
        } catch {
          client.ws.terminate();
        }
      }
    }
    this.rooms.clear();

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
    logger.info('WebSocket hub closed cleanly');
  }

  public getStats(): WsHubStats {
    const rooms: Record<string, number> = {};
    let totalConnections = 0;
    for (const [matchId, clients] of this.rooms.entries()) {
      rooms[matchId] = clients.size;
      totalConnections += clients.size;
    }
    return { totalConnections, rooms };
  }

  /**
   * Broadcasts non-ball match events (predictions, over results, leaderboard updates,
   * chat messages, commentary, innings summaries) to local clients AND fans out via
   * Redis Pub/Sub to sibling backend instances.
   */
  public broadcastMatchEvent(matchId: string, payload: Record<string, unknown>): void {
    this.broadcastLocalMatchEvent(matchId, payload);
    void redisBus.publishMatchEnvelope(matchId, 'match_event', payload);
  }

  /**
   * Broadcasts non-ball match events exclusively to locally connected clients.
   * Used by the Redis subscriber path so events never loop back to Pub/Sub.
   */
  public broadcastLocalMatchEvent(matchId: string, payload: Record<string, unknown>): void {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) {
      return;
    }
    const serialized = JSON.stringify(payload);
    for (const client of [...room]) {
      if (client.mode !== 'live' || client.ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (client.ws.bufferedAmount > this.maxBufferedBytes) {
        this.removeClient(client);
        closeWithError(
          client.ws,
          4008,
          'BACKPRESSURE_LIMIT',
          'Client is too slow; reconnect from last seq',
        );
        continue;
      }
      this.safeSendRaw(client, serialized);
    }
  }

  private async settleAndBroadcastOver(event: OverCompletedEvent): Promise<void> {
    try {
      const settled = await settleOverPredictions({
        matchId: event.matchId,
        cycleNumber: event.cycleNumber,
        inningsNumber: event.inningsNumber,
        overNumber: event.overNumber,
      });

      this.broadcastMatchEvent(event.matchId, {
        type: 'over_result',
        matchId: event.matchId,
        cycle: event.cycleNumber,
        innings: event.inningsNumber,
        over: event.overNumber,
        totalRuns: settled.actualRuns,
        winningBucket: settled.winningBucket,
      });

      if (settled.settledCount > 0) {
        const leaderboard = await getMatchLeaderboard(event.matchId, event.cycleNumber);
        this.broadcastMatchEvent(event.matchId, {
          type: 'leaderboard_update',
          matchId: event.matchId,
          cycle: leaderboard.cycle,
          entries: leaderboard.entries,
        });
      }
    } catch (err) {
      logger.error({ err, event }, 'Failed to settle over predictions');
    }
  }

  private async settleAndBroadcastInnings(event: InningsCompletedEvent): Promise<void> {
    try {
      const settled = await settleCompletedInningsLeftovers({
        matchId: event.matchId,
        cycleNumber: event.cycleNumber,
        inningsNumber: event.inningsNumber,
      });

      if (settled.settledCount > 0) {
        const leaderboard = await getMatchLeaderboard(event.matchId, event.cycleNumber);
        this.broadcastMatchEvent(event.matchId, {
          type: 'leaderboard_update',
          matchId: event.matchId,
          cycle: leaderboard.cycle,
          entries: leaderboard.entries,
        });
      }

      if (event.inningsNumber === 1) {
        this.broadcastMatchEvent(event.matchId, {
          type: 'prediction_open',
          matchId: event.matchId,
          cycle: event.cycleNumber,
          innings: 2,
          over: 1,
          lastSeq: event.seq,
        });
      }
    } catch (err) {
      logger.error({ err, event }, 'Failed to settle completed innings predictions');
    }
  }

  private handleUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const host = req.headers.host ?? 'localhost';
    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://${host}`);
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      void this.onConnection(ws, url);
    });
  }

  private async onConnection(ws: WebSocket, url: URL): Promise<void> {
    const matchId = (url.searchParams.get('matchId') ?? '').trim();
    const rawSince = url.searchParams.get('since');

    if (!matchId || !MATCH_ID_PATTERN.test(matchId)) {
      closeWithError(ws, 4000, 'INVALID_MATCH_ID', 'Query parameter "matchId" is missing or invalid');
      return;
    }

    let sinceSeq = 0;
    if (rawSince !== null) {
      const trimmed = rawSince.trim();
      if (!SINCE_PATTERN.test(trimmed)) {
        closeWithError(
          ws,
          4000,
          'INVALID_SINCE_PARAM',
          'Query parameter "since" must be a non-negative integer',
        );
        return;
      }
      const parsed = Number.parseInt(trimmed, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 0) {
        closeWithError(
          ws,
          4000,
          'INVALID_SINCE_PARAM',
          'Query parameter "since" must be a valid non-negative integer',
        );
        return;
      }
      sinceSeq = parsed;
    }

    // 1. Register client in `replaying` mode BEFORE querying persisted high-water mark
    //    so zero live balls emitted during replay can ever be missed.
    const client: TrackedClient = {
      ws,
      matchId,
      mode: 'replaying',
      isAlive: true,
      lastSentSeq: sinceSeq,
      replayBuffer: [],
    };

    this.addToRoom(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', () => {
      sendJson(ws, {
        type: 'error',
        code: 'UNSUPPORTED_MESSAGE',
        message: 'Client messages are not accepted on this stream',
      });
    });

    ws.on('error', () => {
      this.removeClient(client);
    });

    ws.on('close', () => {
      this.removeClient(client);
    });

    try {
      // 2. Capture persisted high-water mark and current scoreboard snapshot.
      const snapshot = await getMatchScoreboardSnapshot(matchId);
      if (client.mode === 'closed' || ws.readyState !== WebSocket.OPEN) {
        return;
      }

      if (!snapshot) {
        this.removeClient(client);
        closeWithError(ws, 4004, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
        return;
      }

      const highWaterSeq = snapshot.lastSeq;
      if (sinceSeq > highWaterSeq) {
        this.removeClient(client);
        closeWithError(
          ws,
          4009,
          'SINCE_AHEAD_OF_MATCH',
          `Requested sequence ${sinceSeq} is ahead of current match sequence ${highWaterSeq}`,
          { currentSeq: highWaterSeq },
        );
        return;
      }

      // Send initial scoreboard snapshot so new clients render immediately without waiting.
      if (snapshot.scoreboard) {
        sendJson(ws, {
          type: 'scoreboard',
          scoreboard: snapshot.scoreboard,
        });
      }

      // 3. Replay persisted deliveries in ordered batches: (sinceSeq, highWaterSeq].
      let cursor = sinceSeq;
      while (cursor < highWaterSeq) {
        if (this.isClientUnavailable(client)) {
          return;
        }
        const batchEnd = Math.min(highWaterSeq, cursor + REPLAY_BATCH_SIZE);
        const batch = await getMatchBallsSince(matchId, cursor, batchEnd);
        if (this.isClientUnavailable(client)) {
          return;
        }

        if (batch.length === 0) {
          break;
        }

        for (const ball of batch) {
          if (!this.sendReplayedBall(client, ball)) {
            return;
          }
        }
        cursor = batch[batch.length - 1]!.seq;
      }

      // 4. Drain buffered live deliveries atomically, filling any gap if detected.
      await this.drainBufferAndGoLive(client);
    } catch (err) {
      logger.error({ err, matchId, sinceSeq }, 'WebSocket replay failed');
      this.removeClient(client);
      closeWithError(ws, 1011, 'REPLAY_ERROR', 'Unable to replay missed deliveries; please reconnect');
    }
  }

  private sendReplayedBall(client: TrackedClient, ball: SerializedBall): boolean {
    if (ball.seq <= client.lastSentSeq) {
      return true;
    }
    if (client.ws.bufferedAmount > this.maxBufferedBytes) {
      this.removeClient(client);
      closeWithError(client.ws, 4008, 'BACKPRESSURE_LIMIT', 'Client is too slow; reconnect from last seq');
      return false;
    }
    const payload = buildBallWireMessage(ball as unknown as Record<string, unknown>, ball.seq, {
      isReplay: true,
    });
    if (!this.safeSendRaw(client, payload)) {
      return false;
    }
    client.lastSentSeq = ball.seq;
    return true;
  }

  private async drainBufferAndGoLive(client: TrackedClient): Promise<void> {
    while (client.mode === 'replaying' && client.ws.readyState === WebSocket.OPEN) {
      // Take current snapshot of buffered events.
      const pending = client.replayBuffer;
      client.replayBuffer = [];

      if (pending.length === 0) {
        // Atomic transition to live mode inside this synchronous turn (no await before switch).
        client.mode = 'live';
        sendJson(client.ws, {
          type: 'sync_complete',
          lastSeq: client.lastSentSeq,
        });
        return;
      }

      pending.sort((a, b) => a.seq - b.seq);

      for (const item of pending) {
        if (item.seq <= client.lastSentSeq) {
          // Exact deduplication against already-replayed DB balls.
          continue;
        }

        if (item.seq > client.lastSentSeq + 1) {
          // Gap detected between DB high-water and buffered live event -> recover from PostgreSQL.
          const missing = await getMatchBallsSince(
            client.matchId,
            client.lastSentSeq,
            item.seq - 1,
          );
          if (client.mode !== 'replaying' || client.ws.readyState !== WebSocket.OPEN) {
            return;
          }
          for (const ball of missing) {
            if (!this.sendReplayedBall(client, ball)) {
              return;
            }
          }
        }

        if (client.ws.bufferedAmount > this.maxBufferedBytes) {
          this.removeClient(client);
          closeWithError(
            client.ws,
            4008,
            'BACKPRESSURE_LIMIT',
            'Client is too slow; reconnect from last seq',
          );
          return;
        }

        if (!this.safeSendRaw(client, item.payload)) {
          return;
        }
        client.lastSentSeq = item.seq;
      }
      // Loop again to drain anything appended while awaiting gap recovery (or switch to live immediately).
    }
  }

  private broadcastBall(event: BallCommittedEvent): void {
    this.broadcastLocalBall(event);
    void redisBus.publishMatchEnvelope(
      event.matchId,
      'ball',
      event as unknown as Record<string, unknown>,
      { seq: event.seq, committedAtMs: event.committedAtMs },
    );
  }

  private broadcastLocalBall(event: BallCommittedEvent): void {
    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) {
      return;
    }

    // Serialize once per committed delivery for all healthy live clients (zero DB queries per fan).
    const serialized = buildBallWireMessage(event.ball, event.seq, {
      scoreboard: event.scoreboard,
      committedAtMs: event.committedAtMs,
      isReplay: false,
    });

    for (const client of [...room]) {
      if (client.mode === 'closed' || client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }

      if (client.mode === 'replaying') {
        if (client.replayBuffer.length >= this.maxReplayBufferSize) {
          this.removeClient(client);
          closeWithError(
            client.ws,
            4008,
            'BUFFER_OVERFLOW',
            'Replay buffer overflow; reconnect from last seq',
          );
          continue;
        }
        client.replayBuffer.push({
          seq: event.seq,
          payload: serialized,
          event,
        });
        continue;
      }

      if (event.seq <= client.lastSentSeq) {
        continue;
      }

      if (client.ws.bufferedAmount > this.maxBufferedBytes) {
        this.removeClient(client);
        closeWithError(
          client.ws,
          4008,
          'BACKPRESSURE_LIMIT',
          'Client is too slow; reconnect from last seq',
        );
        continue;
      }

      if (this.safeSendRaw(client, serialized)) {
        client.lastSentSeq = event.seq;
      }
    }
  }

  private safeSendRaw(client: TrackedClient, raw: string): boolean {
    if (client.ws.readyState !== WebSocket.OPEN) {
      this.removeClient(client);
      return false;
    }
    try {
      client.ws.send(raw);
      return true;
    } catch {
      this.removeClient(client);
      try {
        client.ws.terminate();
      } catch {
        // Ignore terminate error on dead socket.
      }
      return false;
    }
  }

  private addToRoom(client: TrackedClient): void {
    let room = this.rooms.get(client.matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(client.matchId, room);
    }
    room.add(client);
  }

  private isClientUnavailable(client: TrackedClient): boolean {
    return client.mode === 'closed' || client.ws.readyState !== WebSocket.OPEN;
  }

  private removeClient(client: TrackedClient): void {
    if (client.mode === 'closed') {
      return;
    }
    client.mode = 'closed';
    client.replayBuffer = [];
    const room = this.rooms.get(client.matchId);
    if (room) {
      room.delete(client);
      if (room.size === 0) {
        this.rooms.delete(client.matchId);
      }
    }
  }

  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      for (const room of [...this.rooms.values()]) {
        for (const client of [...room]) {
          if (!client.isAlive) {
            this.removeClient(client);
            try {
              client.ws.terminate();
            } catch {
              // Ignore dead socket terminate errors.
            }
            continue;
          }
          client.isAlive = false;
          try {
            if (client.ws.readyState === WebSocket.OPEN) {
              client.ws.ping();
            } else {
              this.removeClient(client);
            }
          } catch {
            this.removeClient(client);
          }
        }
      }
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref();
  }
}

export const matchWsHub = new MatchWebSocketHub();
