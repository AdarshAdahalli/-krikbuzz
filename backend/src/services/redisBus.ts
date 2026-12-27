import { createClient, type RedisClientType } from 'redis';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export interface DistributedMatchEnvelope {
  originInstanceId: string;
  matchId: string;
  eventType: 'ball' | 'match_event';
  seq?: number;
  committedAtMs?: number;
  payload: Record<string, unknown>;
  publishedAtMs: number;
}

type EnvelopeHandler = (envelope: DistributedMatchEnvelope) => void;

const CHANNEL_PATTERN = 'krikbuzz:match:*:events';

export function buildMatchChannel(matchId: string): string {
  return `krikbuzz:match:${matchId}:events`;
}

export class RedisPubSubBus {
  public readonly instanceId: string;
  private readonly url: string;
  private readonly enabled: boolean;
  private publisher: RedisClientType | null = null;
  private subscriber: RedisClientType | null = null;
  private isReadyPub = false;
  private isReadySub = false;
  private isClosed = false;
  private readonly handlers = new Set<EnvelopeHandler>();

  constructor(
    options: {
      url?: string;
      enabled?: boolean;
      instanceId?: string;
    } = {},
  ) {
    this.url = (options.url ?? env.REDIS_URL).trim();
    this.enabled = (options.enabled ?? env.REDIS_ENABLED) && this.url.length > 0;
    this.instanceId = (options.instanceId ?? env.INSTANCE_ID).trim() || `backend-${process.pid}`;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public isConnected(): boolean {
    return this.enabled && this.isReadyPub && this.isReadySub;
  }

  public getPublisher(): RedisClientType | null {
    return this.enabled && this.isReadyPub ? this.publisher : null;
  }

  public onEnvelope(handler: EnvelopeHandler): void {
    this.handlers.add(handler);
  }

  public offEnvelope(handler: EnvelopeHandler): void {
    this.handlers.delete(handler);
  }

  public async start(): Promise<boolean> {
    if (!this.enabled) {
      logger.info({ instanceId: this.instanceId }, 'Redis Pub/Sub disabled (single-instance mode)');
      return false;
    }
    if (this.publisher || this.subscriber) {
      return this.isConnected();
    }

    this.isClosed = false;
    const pub = createClient({
      url: this.url,
      socket: {
        connectTimeout: 2_500,
        reconnectStrategy: (retries) => Math.min(5_000, 250 * Math.pow(1.5, Math.min(retries, 10))),
      },
    }) as RedisClientType;

    const sub = createClient({
      url: this.url,
      socket: {
        connectTimeout: 2_500,
        reconnectStrategy: (retries) => Math.min(5_000, 250 * Math.pow(1.5, Math.min(retries, 10))),
      },
    }) as RedisClientType;

    pub.on('ready', () => {
      this.isReadyPub = true;
      logger.info({ instanceId: this.instanceId }, 'Redis publisher ready');
    });
    pub.on('end', () => {
      this.isReadyPub = false;
    });
    pub.on('error', (err) => {
      this.isReadyPub = false;
      logger.warn({ instanceId: this.instanceId, err: String(err) }, 'Redis publisher error');
    });

    sub.on('ready', () => {
      this.isReadySub = true;
      logger.info({ instanceId: this.instanceId }, 'Redis subscriber ready');
    });
    sub.on('end', () => {
      this.isReadySub = false;
    });
    sub.on('error', (err) => {
      this.isReadySub = false;
      logger.warn({ instanceId: this.instanceId, err: String(err) }, 'Redis subscriber error');
    });

    this.publisher = pub;
    this.subscriber = sub;

    try {
      await Promise.race([
        Promise.all([pub.connect(), sub.connect()]),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('REDIS_CONNECT_TIMEOUT')), 4_000),
        ),
      ]);
      await sub.pSubscribe(CHANNEL_PATTERN, (rawMessage) => {
        this.handleIncoming(rawMessage);
      });
      logger.info(
        { instanceId: this.instanceId, channelPattern: CHANNEL_PATTERN },
        'Redis Pub/Sub subscribed across match channels',
      );
      return true;
    } catch (err) {
      logger.warn(
        { instanceId: this.instanceId, err: String(err) },
        'Redis unavailable at startup; operating degraded until Redis reconnects',
      );
      return false;
    }
  }

  private handleIncoming(rawMessage: string): void {
    let envelope: DistributedMatchEnvelope;
    try {
      envelope = JSON.parse(rawMessage) as DistributedMatchEnvelope;
    } catch {
      return;
    }
    if (!envelope || envelope.originInstanceId === this.instanceId || !envelope.matchId) {
      return;
    }
    for (const handler of this.handlers) {
      try {
        handler(envelope);
      } catch (err) {
        logger.error({ err }, 'Error in Redis envelope handler');
      }
    }
  }

  public async publishMatchEnvelope(
    matchId: string,
    eventType: 'ball' | 'match_event',
    payload: Record<string, unknown>,
    meta: { seq?: number; committedAtMs?: number } = {},
  ): Promise<boolean> {
    if (!this.isConnected() || !this.publisher) {
      return false;
    }
    const envelope: DistributedMatchEnvelope = {
      originInstanceId: this.instanceId,
      matchId,
      eventType,
      seq: meta.seq,
      committedAtMs: meta.committedAtMs,
      payload,
      publishedAtMs: Date.now(),
    };
    try {
      await this.publisher.publish(buildMatchChannel(matchId), JSON.stringify(envelope));
      return true;
    } catch (err) {
      logger.warn({ matchId, eventType, err: String(err) }, 'Redis publish failed');
      return false;
    }
  }

  public async close(): Promise<void> {
    this.isClosed = true;
    const sub = this.subscriber;
    const pub = this.publisher;
    this.subscriber = null;
    this.publisher = null;
    this.isReadyPub = false;
    this.isReadySub = false;
    await Promise.allSettled([
      sub ? sub.pUnsubscribe(CHANNEL_PATTERN).catch(() => {}) : Promise.resolve(),
    ]);
    await Promise.allSettled([
      sub?.isOpen ? sub.quit().catch(() => sub.disconnect()) : Promise.resolve(),
      pub?.isOpen ? pub.quit().catch(() => pub.disconnect()) : Promise.resolve(),
    ]);
    if (this.isClosed) {
      logger.info({ instanceId: this.instanceId }, 'Redis Pub/Sub connections closed');
    }
  }
}

export const redisBus = new RedisPubSubBus();
