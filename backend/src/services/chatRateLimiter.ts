import { AppError } from '../utils/appError.js';
import { logger } from '../utils/logger.js';
import { redisBus } from './redisBus.js';

export const CHAT_RATE_LIMIT_MAX_MESSAGES = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
  mode: 'redis' | 'memory';
}

// Atomic Redis sliding-window Lua script ensuring exact 5-per-10s enforcement across all instances.
const REDIS_SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local maxCount = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)

if count >= maxCount then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestTs = now
  if oldest[2] then
    oldestTs = tonumber(oldest[2])
  end
  local retryMs = math.max(1000, window - (now - oldestTs))
  return {0, math.ceil(retryMs / 1000), 0}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window + 1000)
return {1, 0, maxCount - count - 1}
`;

/**
 * Rolling-window rate limiter supporting both distributed Redis mode (shared across
 * multiple backend instances) and single-instance in-memory mode when Redis is disabled.
 */
export class UserChatRateLimiter {
  private readonly maxMessages: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, number[]>();
  private cleanupCounter = 0;

  constructor(
    maxMessages: number = CHAT_RATE_LIMIT_MAX_MESSAGES,
    windowMs: number = CHAT_RATE_LIMIT_WINDOW_MS,
  ) {
    this.maxMessages = maxMessages;
    this.windowMs = windowMs;
  }

  public consume(userId: string, nowMs: number = Date.now()): RateLimitCheckResult {
    this.cleanupCounter += 1;
    if (this.cleanupCounter >= 200) {
      this.cleanupCounter = 0;
      this.cleanup(nowMs);
    }

    const cutoff = nowMs - this.windowMs;
    const existing = this.buckets.get(userId) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxMessages) {
      const oldest = active[0]!;
      const retryAfterMs = Math.max(1, this.windowMs - (nowMs - oldest));
      const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
      this.buckets.set(userId, active);
      return {
        allowed: false,
        retryAfterSeconds,
        remaining: 0,
        mode: 'memory',
      };
    }

    active.push(nowMs);
    this.buckets.set(userId, active);
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.maxMessages - active.length),
      mode: 'memory',
    };
  }

  public async consumeDistributed(userId: string, nowMs: number = Date.now()): Promise<RateLimitCheckResult> {
    if (!redisBus.isEnabled()) {
      return this.consume(userId, nowMs);
    }

    const pub = redisBus.getPublisher();
    if (!pub) {
      // Fail closed with 503 when Redis is enabled but unreachable so users cannot bypass limits across instances.
      logger.warn({ userId }, 'Redis unavailable for distributed chat rate limiting');
      throw new AppError(
        503,
        'RATE_LIMIT_UNAVAILABLE',
        'Chat is temporarily unavailable while reconnecting. Please try again shortly.',
      );
    }

    const key = `krikbuzz:ratelimit:chat:${userId}`;
    const member = `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      const raw = (await pub.eval(REDIS_SLIDING_WINDOW_LUA, {
        keys: [key],
        arguments: [String(nowMs), String(this.windowMs), String(this.maxMessages), member],
      })) as [number, number, number];

      return {
        allowed: Number(raw[0]) === 1,
        retryAfterSeconds: Number(raw[1]) || 0,
        remaining: Number(raw[2]) || 0,
        mode: 'redis',
      };
    } catch (err) {
      logger.warn({ userId, err: String(err) }, 'Redis rate limiter eval failed; failing closed');
      throw new AppError(
        503,
        'RATE_LIMIT_UNAVAILABLE',
        'Chat is temporarily unavailable while reconnecting. Please try again shortly.',
      );
    }
  }

  public cleanup(nowMs: number = Date.now()): void {
    const cutoff = nowMs - this.windowMs;
    for (const [userId, timestamps] of this.buckets.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.buckets.delete(userId);
      } else {
        this.buckets.set(userId, active);
      }
    }
  }

  public checkAndConsume(userId: string, nowMs: number = Date.now()): RateLimitCheckResult {
    return this.consume(userId, nowMs);
  }

  public stopCleanup(): void {
    // Cleanup runs inline on demand; retained for API compatibility.
  }

  public reset(): void {
    this.buckets.clear();
  }
}

export const RollingUserRateLimiter = UserChatRateLimiter;
export type RollingUserRateLimiter = UserChatRateLimiter;
export const chatRateLimiter = new UserChatRateLimiter();
