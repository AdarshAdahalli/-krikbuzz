import { describe, expect, it, vi } from 'vitest';
import { AIProviderError, type AIProvider } from '../src/ai/aiProvider.js';
import { checkObviousAbuse, moderateChatMessage } from '../src/ai/chatModeration.js';
import { RollingUserRateLimiter } from '../src/services/chatRateLimiter.js';
import { AppError } from '../src/utils/appError.js';

function makeMockProvider(impl: AIProvider['generateStructuredJson']): AIProvider {
  return {
    name: 'mock',
    model: 'mock-model',
    generateStructuredJson: impl,
    generateText: vi.fn().mockResolvedValue('ok'),
  };
}

describe('Chat rolling window rate limiter', () => {
  it('allows exactly 5 messages in 10s, rejects 6th with Retry-After, and resets after window', () => {
    const limiter = new RollingUserRateLimiter(5, 10_000);
    const t0 = 1_000_000;

    for (let i = 0; i < 5; i += 1) {
      expect(limiter.checkAndConsume('user-a', t0 + i * 500).allowed).toBe(true);
    }

    const sixth = limiter.checkAndConsume('user-a', t0 + 2500);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(sixth.retryAfterSeconds).toBeLessThanOrEqual(10);

    // Different user is completely unaffected.
    expect(limiter.checkAndConsume('user-b', t0 + 2500).allowed).toBe(true);

    // After rolling window expires past oldest timestamp, sending resumes.
    expect(limiter.checkAndConsume('user-a', t0 + 10_001).allowed).toBe(true);
    limiter.stopCleanup();
  });

  it('prevents concurrent burst calls from bypassing the 5-message limit', async () => {
    const limiter = new RollingUserRateLimiter(5, 10_000);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => Promise.resolve(limiter.checkAndConsume('burst-user', 5000))),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
    expect(results.filter((r) => !r.allowed)).toHaveLength(5);
    limiter.stopCleanup();
  });
});

describe('AI chat moderation service (mocked provider)', () => {
  it('allows safe cricket messages and passes them through the AI provider', async () => {
    const mock = makeMockProvider(async () => ({ allowed: true, reason: 'safe' }));
    const res = await moderateChatMessage('What a brilliant six!', mock);
    expect(res).toEqual({ allowed: true, reason: 'safe' });
  });

  it('rejects abusive messages returned by AI provider', async () => {
    const mock = makeMockProvider(async () => ({ allowed: false, reason: 'personal attack' }));
    const res = await moderateChatMessage('You are an idiot fan', mock);
    expect(res.allowed).toBe(false);
  });

  it('catches obvious abuse via deterministic safeguard', () => {
    expect(checkObviousAbuse('You are a fucking idiot')?.allowed).toBe(false);
    expect(checkObviousAbuse('What a terrible shot.')).toBeNull();
    expect(checkObviousAbuse('Kya batting hai!')).toBeNull();
  });

  it('fails closed with HTTP 503 on timeout, unavailable, or invalid AI output', async () => {
    for (const code of ['AI_TIMEOUT', 'AI_UNAVAILABLE', 'AI_INVALID_RESPONSE'] as const) {
      const mock = makeMockProvider(async () => {
        throw new AIProviderError(code, 'simulated failure');
      });
      let caught: unknown;
      try {
        await moderateChatMessage('Great cover drive!', mock);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).statusCode).toBe(503);
      expect((caught as AppError).code).toBe('MODERATION_UNAVAILABLE');
    }
  });
});
