import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  AIProviderError,
  CloudflareProvider,
  createAIProvider,
  OllamaProvider,
} from '../src/ai/aiProvider.js';
import { moderateChatMessage } from '../src/ai/chatModeration.js';
import { generateBallCommentary } from '../src/ai/commentaryService.js';
import {
  buildDeterministicHighlights,
  validateInningsSummaryText,
  type InningsFacts,
} from '../src/ai/inningsSummaryService.js';
import { buildGroundedAnswer } from '../src/ai/askTheMatch.js';
import { matchEventBus } from '../src/simulator/matchEvents.js';
import type { ActiveCycleMatchSnapshot } from '../src/repositories/matchStatsRepository.js';

function makeJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('AI Provider selection', () => {
  it('selects CloudflareProvider and OllamaProvider via configuration', () => {
    const cf = createAIProvider('cloudflare');
    expect(cf).toBeInstanceOf(CloudflareProvider);
    expect(cf.name).toBe('cloudflare');

    const ol = createAIProvider('ollama');
    expect(ol).toBeInstanceOf(OllamaProvider);
    expect(ol.name).toBe('ollama');

    expect(() => createAIProvider('unknown-provider')).toThrow(AIProviderError);
  });
});

describe('CloudflareProvider REST integration (mocked fetch)', () => {
  it('sends Bearer auth to the official Workers AI endpoint and parses valid text & JSON responses', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: parsedBody,
      });
      if (parsedBody.response_format) {
        return makeJsonResponse(200, {
          success: true,
          result: { response: '```json\n{"allowed":true,"reason":"safe"}\n```' },
        });
      }
      return makeJsonResponse(200, {
        success: true,
        result: { response: 'FOUR! Aarav Nair hits four runs.' },
      });
    });

    const provider = new CloudflareProvider({
      accountId: 'acc-123',
      apiToken: 'tok-secret-never-log',
      model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    const text = await provider.generateText({
      systemPrompt: 'Write one line.',
      userPrompt: 'Aarav Nair hit four.',
      numPredict: 24,
    });
    expect(text).toBe('FOUR! Aarav Nair hits four runs.');

    const structured = await provider.generateStructuredJson({
      systemPrompt: 'Return JSON.',
      userPrompt: 'What a shot!',
      schema: z.object({ allowed: z.boolean(), reason: z.string() }),
    });
    expect(structured).toEqual({ allowed: true, reason: 'safe' });

    expect(calls[0]!.url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acc-123/ai/run/@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    );
    expect(calls[0]!.url).not.toContain('localhost:11434');
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok-secret-never-log');
    expect(calls[1]!.body.response_format).toEqual({ type: 'json_object' });
  });

  it('supports already-parsed JSON objects returned by Workers AI', async () => {
    const provider = new CloudflareProvider({
      accountId: 'acc-123',
      apiToken: 'tok-123',
      fetchImpl: vi.fn(async () =>
        makeJsonResponse(200, {
          success: true,
          result: { response: { allowed: false, reason: 'abusive' } },
        }),
      ) as unknown as typeof fetch,
    });

    const out = await provider.generateStructuredJson({
      systemPrompt: 'Return JSON.',
      userPrompt: 'insult',
      schema: z.object({ allowed: z.boolean(), reason: z.string() }),
    });
    expect(out).toEqual({ allowed: false, reason: 'abusive' });
  });

  it('rejects invalid JSON and schema mismatches with AI_INVALID_RESPONSE', async () => {
    const badJsonProvider = new CloudflareProvider({
      accountId: 'acc-123',
      apiToken: 'tok-123',
      fetchImpl: vi.fn(async () =>
        makeJsonResponse(200, { success: true, result: { response: 'not json at all' } }),
      ) as unknown as typeof fetch,
    });

    await expect(
      badJsonProvider.generateStructuredJson({
        systemPrompt: 'Return JSON.',
        userPrompt: 'hello',
        schema: z.object({ allowed: z.boolean(), reason: z.string() }),
      }),
    ).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });

    const badSchemaProvider = new CloudflareProvider({
      accountId: 'acc-123',
      apiToken: 'tok-123',
      fetchImpl: vi.fn(async () =>
        makeJsonResponse(200, { success: true, result: { response: '{"foo":"bar"}' } }),
      ) as unknown as typeof fetch,
    });

    await expect(
      badSchemaProvider.generateStructuredJson({
        systemPrompt: 'Return JSON.',
        userPrompt: 'hello',
        schema: z.object({ allowed: z.boolean(), reason: z.string() }),
      }),
    ).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });
  });

  it('fails safely without making network requests when credentials are missing', async () => {
    const mockFetch = vi.fn();
    const provider = new CloudflareProvider({
      accountId: '',
      apiToken: '',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    await expect(
      provider.generateText({ systemPrompt: 's', userPrompt: 'u' }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('throws AI_AUTH_FAILED without retrying on HTTP 401/403 and never leaks token', async () => {
    const mockFetch = vi.fn(async () =>
      makeJsonResponse(401, { success: false, errors: [{ message: 'Invalid token' }] }),
    );
    const provider = new CloudflareProvider({
      accountId: 'acc-123',
      apiToken: 'super-secret-cf-token',
      maxRetries: 2,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    let caught: unknown;
    try {
      await provider.generateText({ systemPrompt: 's', userPrompt: 'u' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AIProviderError);
    expect((caught as AIProviderError).code).toBe('AI_AUTH_FAILED');
    expect((caught as AIProviderError).message).not.toContain('super-secret-cf-token');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('retries HTTP 429 within bounds and throws AI_RATE_LIMITED when exhausted', async () => {
    let attempts = 0;
    const recoveredProvider = new CloudflareProvider({
      accountId: 'acc-123',
      apiToken: 'tok-123',
      maxRetries: 2,
      fetchImpl: vi.fn(async () => {
        attempts += 1;
        if (attempts === 1) {
          return makeJsonResponse(429, { success: false }, { 'Retry-After': '0.01' });
        }
        return makeJsonResponse(200, { success: true, result: { response: 'Safe!' } });
      }) as unknown as typeof fetch,
    });
    expect(await recoveredProvider.generateText({ systemPrompt: 's', userPrompt: 'u' })).toBe('Safe!');
    expect(attempts).toBe(2);

    const exhaustedFetch = vi.fn(async () =>
      makeJsonResponse(429, { success: false }, { 'Retry-After': '0.01' }),
    );
    const exhaustedProvider = new CloudflareProvider({
      accountId: 'acc-123',
      apiToken: 'tok-123',
      maxRetries: 1,
      fetchImpl: exhaustedFetch as unknown as typeof fetch,
    });
    await expect(
      exhaustedProvider.generateText({ systemPrompt: 's', userPrompt: 'u' }),
    ).rejects.toMatchObject({ code: 'AI_RATE_LIMITED' });
    expect(exhaustedFetch).toHaveBeenCalledTimes(2);
  });

  it('maps aborted requests to AI_TIMEOUT', async () => {
    const provider = new CloudflareProvider({
      accountId: 'acc-123',
      apiToken: 'tok-123',
      fetchImpl: vi.fn(async (_url, init) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }) as unknown as typeof fetch,
    });

    await expect(
      provider.generateText({ systemPrompt: 's', userPrompt: 'u', timeoutMs: 30 }),
    ).rejects.toMatchObject({ code: 'AI_TIMEOUT' });
  });
});

describe('All 4 AI features with CloudflareProvider', () => {
  it('approves safe chat, rejects abusive chat, and fails closed (503) on rate limit', async () => {
    const allowProvider = new CloudflareProvider({
      accountId: 'acc',
      apiToken: 'tok',
      fetchImpl: vi.fn(async () =>
        makeJsonResponse(200, {
          success: true,
          result: { response: '{"allowed":true,"reason":"safe"}' },
        }),
      ) as unknown as typeof fetch,
    });
    expect(await moderateChatMessage('Kya batting hai!', allowProvider)).toEqual({
      allowed: true,
      reason: 'safe',
    });

    const rejectProvider = new CloudflareProvider({
      accountId: 'acc',
      apiToken: 'tok',
      fetchImpl: vi.fn(async () =>
        makeJsonResponse(200, {
          success: true,
          result: { response: '{"allowed":false,"reason":"personal attack"}' },
        }),
      ) as unknown as typeof fetch,
    });
    expect(await moderateChatMessage('You are an absolute clown', rejectProvider)).toEqual({
      allowed: false,
      reason: 'personal attack',
    });

    const rateLimitedProvider = new CloudflareProvider({
      accountId: 'acc',
      apiToken: 'tok',
      maxRetries: 0,
      fetchImpl: vi.fn(async () => makeJsonResponse(429, { success: false })) as unknown as typeof fetch,
    });
    await expect(moderateChatMessage('Great shot!', rateLimitedProvider)).rejects.toMatchObject({
      statusCode: 503,
      code: 'MODERATION_UNAVAILABLE',
      message: expect.stringMatching(/busy right now/i),
    });
  });

  it('validates factual ball commentary and never labels fallback as cloudflare', async () => {
    const ball = {
      id: 'b1',
      matchId: 'demo',
      seq: 10,
      over: 2,
      ballInOver: 4,
      deliveryType: 'FOUR',
      strikerName: 'Aarav Nair',
      nonStrikerName: 'Siddharth Rao',
      bowlerName: 'Deepak Chahar',
      runsOffBat: 4,
      extraRuns: 0,
      extraType: 'NONE',
      totalRuns: 4,
      isWicket: false,
      dismissalType: null,
      scoreAfterBall: '28/1',
      oversAfterBall: '1.4',
    };

    const goodCf = new CloudflareProvider({
      accountId: 'acc',
      apiToken: 'tok',
      fetchImpl: vi.fn(async () =>
        makeJsonResponse(200, {
          success: true,
          result: { response: JSON.stringify({ commentary: 'FOUR! Aarav Nair adds four runs off Chahar.' }) },
        }),
      ) as unknown as typeof fetch,
    });
    const ok = await generateBallCommentary(ball, goodCf);
    expect(ok.isFallback).toBe(false);
    expect(ok.provider).toBe('cloudflare');

    const failCf = new CloudflareProvider({
      accountId: 'acc',
      apiToken: 'tok',
      maxRetries: 0,
      fetchImpl: vi.fn(async () => makeJsonResponse(500, { success: false })) as unknown as typeof fetch,
    });
    const fb = await generateBallCommentary(ball, failCf);
    expect(fb.isFallback).toBe(true);
    expect(fb.provider).toBe('fallback');
  });

  it('produces grounded answers for all required match questions and refuses unsupported ones', () => {
    const snapshot: ActiveCycleMatchSnapshot = {
      matchId: 'demo',
      title: 'Coastal Comets vs Deccan Strikers',
      status: 'LIVE',
      totalOvers: 20,
      cycleNumber: 1,
      currentInningsNumber: 1,
      homeTeam: { id: 't1', name: 'Coastal Comets' },
      awayTeam: { id: 't2', name: 'Deccan Strikers' },
      players: [
        { id: 'p1', name: 'Aarav Nair', teamId: 't1', role: 'BATTER' },
        { id: 'p2', name: 'Siddharth Rao', teamId: 't1', role: 'BATTER' },
        { id: 'b1', name: 'Deepak Chahar', teamId: 't2', role: 'BOWLER' },
      ],
      innings: [
        {
          id: 'i1',
          inningsNumber: 1,
          battingTeamId: 't1',
          bowlingTeamId: 't2',
          runs: 26,
          wickets: 1,
          legalBalls: 12,
          extras: 1,
          wides: 1,
          noBalls: 0,
          fours: 2,
          sixes: 2,
          target: null,
          isCompleted: false,
          strikerId: 'p1',
          nonStrikerId: 'p2',
          currentBowlerId: 'b1',
        },
      ],
      balls: [
        {
          seq: 12,
          inningsNumber: 1,
          overNumber: 2,
          ballInOver: 6,
          isLegalDelivery: true,
          deliveryType: 'SIX',
          strikerId: 'p1',
          strikerName: 'Aarav Nair',
          nonStrikerId: 'p2',
          bowlerId: 'b1',
          bowlerName: 'Deepak Chahar',
          runsOffBat: 6,
          extraRuns: 0,
          extraType: 'NONE',
          totalRuns: 6,
          isBoundaryFour: false,
          isBoundarySix: true,
          isWicket: false,
          dismissalType: null,
          dismissedPlayerId: null,
          scoreAfterBall: '26/1',
          oversAfterBall: '2.0',
        },
      ],
      batting: [{ playerId: 'p1', playerName: 'Aarav Nair', runs: 18, ballsFaced: 8, fours: 1, sixes: 2 }],
      bowling: [{ playerId: 'b1', playerName: 'Deepak Chahar', legalBalls: 12, runsConceded: 26, wickets: 1, wides: 1, noBalls: 0 }],
      oversSummary: [{ inningsNumber: 1, overNumber: 2, runs: 14, wickets: 0, legalBalls: 6 }],
    };

    expect(buildGroundedAnswer(snapshot, { intent: 'TOP_SCORER', playerName: null, inningsNumber: null })).toContain('Aarav Nair');
    expect(buildGroundedAnswer(snapshot, { intent: 'CURRENT_SCORE', playerName: null, inningsNumber: null })).toContain('26/1');
    expect(buildGroundedAnswer(snapshot, { intent: 'WICKETS_FALLEN', playerName: null, inningsNumber: null })).toContain('1 wicket');
    expect(buildGroundedAnswer(snapshot, { intent: 'CURRENT_RUN_RATE', playerName: null, inningsNumber: null })).toContain('13');
    expect(buildGroundedAnswer(snapshot, { intent: 'TOTAL_SIXES', playerName: null, inningsNumber: null })).toContain('2');
    expect(buildGroundedAnswer(snapshot, { intent: 'CURRENT_BATTERS', playerName: null, inningsNumber: null })).toContain('Aarav Nair');
    expect(buildGroundedAnswer(snapshot, { intent: 'LAST_BALL', playerName: null, inningsNumber: null })).toContain('Aarav Nair');
    expect(buildGroundedAnswer(snapshot, { intent: 'UNSUPPORTED', playerName: null, inningsNumber: null })).toBe(
      'I can only answer questions using the available data from this match.',
    );
  });

  it('validates innings summary text strictly against verified match facts', () => {
    const facts: InningsFacts = {
      matchId: 'demo',
      cycleId: 'c1',
      cycleNumber: 1,
      inningsNumber: 1,
      battingTeamName: 'Coastal Comets',
      bowlingTeamName: 'Deccan Strikers',
      runs: 180,
      wickets: 5,
      legalBalls: 120,
      overs: '20.0',
      runRate: '9.00',
      extras: 8,
      fours: 16,
      sixes: 7,
      target: null,
      finalScore: '180/5',
      deterministicHighlights: buildDeterministicHighlights({
        runs: 180,
        wickets: 5,
        overs: '20.0',
        extras: 8,
        fours: 16,
        sixes: 7,
        topBatter: { name: 'Aarav Nair', runs: 64, balls: 38 },
        bestBowler: { name: 'Deepak Chahar', wickets: 2, runs: 31, overs: '4.0' },
        bestOver: { overNumber: 17, runs: 21 },
      }),
      allowedPlayerNames: ['Aarav Nair', 'Deepak Chahar'],
      allowedNumbers: new Set(['180', '5', '181', '120', '20.0', '9.00', '8', '16', '7', '1', '20', '2', '3', '4', '6', '10']),
    };

    expect(facts.deterministicHighlights).toHaveLength(3);
    expect(
      validateInningsSummaryText('Coastal Comets posted 180/5 in 20.0 overs at 9.00 RPO.', facts),
    ).toBe(true);
    expect(
      validateInningsSummaryText('Coastal Comets defeated Deccan Strikers with 180/5.', facts),
    ).toBe(false);
  });

  it('dispatches ball events asynchronously without blocking on slow AI handlers', async () => {
    let aiCompleted = false;
    let ballDeliveredAt = 0;
    const listener = () => {
      ballDeliveredAt = Date.now();
      setTimeout(() => {
        aiCompleted = true;
      }, 80);
    };
    matchEventBus.onEvent('ball', listener);
    const emittedAt = Date.now();
    matchEventBus.emitSafe('ball', {
      type: 'ball',
      seq: 1,
      matchId: 'demo',
      cycleNumber: 1,
      inningsNumber: 1,
      overNumber: 1,
      ballInOver: 1,
      ball: {},
      scoreboard: {},
      overTotalRuns: 0,
      committedAtMs: emittedAt,
    });
    // emitSafe returns immediately before the delayed AI work finishes.
    expect(aiCompleted).toBe(false);
    await new Promise((r) => setTimeout(r, 15));
    expect(ballDeliveredAt).toBeGreaterThanOrEqual(emittedAt);
    expect(aiCompleted).toBe(false);
    matchEventBus.offEvent('ball', listener);
  });
});
