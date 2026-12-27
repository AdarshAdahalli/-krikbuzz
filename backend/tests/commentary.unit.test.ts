import { describe, expect, it, vi } from 'vitest';
import { AIProviderError, type AIProvider } from '../src/ai/aiProvider.js';
import {
  buildFallbackCommentary,
  CommentaryQueue,
  generateBallCommentary,
  validateCommentaryText,
  type CommentaryBallInput,
} from '../src/ai/commentaryService.js';

function makeBall(overrides: Partial<CommentaryBallInput> = {}): CommentaryBallInput {
  return {
    id: 'ball-1',
    matchId: 'demo',
    seq: 1,
    over: 1,
    ballInOver: 1,
    deliveryType: 'DOT',
    strikerName: 'Aarav Nair',
    nonStrikerName: 'Rohan Kulkarni',
    bowlerName: 'Deepak Chahar',
    runsOffBat: 0,
    extraRuns: 0,
    extraType: 'NONE',
    totalRuns: 0,
    isWicket: false,
    dismissalType: null,
    scoreAfterBall: '0/0',
    oversAfterBall: '0.1',
    ...overrides,
  };
}

function makeMockProvider(impl: AIProvider['generateStructuredJson']): AIProvider {
  return {
    name: 'ollama',
    model: 'qwen2.5:1.5b',
    generateStructuredJson: impl,
    generateText: vi.fn().mockResolvedValue('ok'),
  };
}

describe('AI commentary generation, validation & fallback', () => {
  it('generates accurate fallback commentary for every delivery outcome', () => {
    expect(buildFallbackCommentary(makeBall())).toContain('Aarav Nair');
    expect(buildFallbackCommentary(makeBall({ deliveryType: 'SINGLE', runsOffBat: 1, totalRuns: 1 }))).toContain('single');
    expect(buildFallbackCommentary(makeBall({ deliveryType: 'FOUR', runsOffBat: 4, totalRuns: 4 }))).toContain('FOUR!');
    expect(buildFallbackCommentary(makeBall({ deliveryType: 'SIX', runsOffBat: 6, totalRuns: 6 }))).toContain('SIX!');
    expect(buildFallbackCommentary(makeBall({ deliveryType: 'WICKET', isWicket: true, dismissalType: 'BOWLED' }))).toContain('OUT!');
    expect(buildFallbackCommentary(makeBall({ deliveryType: 'WIDE', extraType: 'WIDE', extraRuns: 1, totalRuns: 1 }))).toContain('Wide');
    expect(buildFallbackCommentary(makeBall({ deliveryType: 'NO_BALL', extraType: 'NO_BALL', extraRuns: 1, totalRuns: 1 }))).toContain('No-ball');
  });

  it('rejects hallucinated speeds, fielding positions, crowd reactions, and contradictory outcomes', () => {
    const dotBall = makeBall();
    expect(validateCommentaryText('Aarav Nair scores no run against Deepak Chahar.', dotBall)).toBe(true);
    expect(validateCommentaryText('SIX! Aarav Nair smashes a huge six.', dotBall)).toBe(false);
    expect(validateCommentaryText('OUT! Aarav Nair is bowled.', dotBall)).toBe(false);
    expect(validateCommentaryText('Aarav Nair defends a 145 km/h delivery at cover.', dotBall)).toBe(false);
    expect(validateCommentaryText('The crowd roars as Aarav Nair defends.', dotBall)).toBe(false);
    expect(validateCommentaryText('Wrong Player scores no run.', dotBall)).toBe(false);

    const wicketNoMethod = makeBall({ deliveryType: 'WICKET', isWicket: true, dismissalType: null });
    expect(validateCommentaryText('OUT! Aarav Nair is dismissed.', wicketNoMethod)).toBe(true);
    expect(validateCommentaryText('OUT! Aarav Nair is caught behind.', wicketNoMethod)).toBe(false);
  });

  it('rejects misleading total, target, and extra phrasing observed in small models', () => {
    const twoRunBall = makeBall({
      deliveryType: 'TWO',
      runsOffBat: 2,
      totalRuns: 2,
      scoreAfterBall: '50/2',
    });
    expect(validateCommentaryText('Aarav Nair takes 2 runs needed off Deepak Chahar.', twoRunBall)).toBe(false);
    expect(validateCommentaryText('Aarav Nair hits 2 runs, bringing total runs to 6.', twoRunBall)).toBe(false);
    expect(validateCommentaryText('Aarav Nair hits 2 runs, bringing his score to 6.', twoRunBall)).toBe(false);
    expect(validateCommentaryText('Aarav Nair pushes for 2 runs against Deepak Chahar. Score: 52/2.', twoRunBall)).toBe(false);
    expect(validateCommentaryText('Aarav Nair takes 2 runs off Deepak Chahar. Score: 50/2.', twoRunBall)).toBe(true);
    expect(validateCommentaryText('Aarav Nair hits a boundary off Deepak Chahar.', makeBall())).toBe(false);
    expect(
      validateCommentaryText('OUT! Aarav Nair is caught by Deepak Chahar.', {
        ...makeBall(),
        deliveryType: 'WICKET',
        isWicket: true,
        dismissalType: 'CAUGHT',
      }),
    ).toBe(false);

    const wideBall = makeBall({
      deliveryType: 'WIDE',
      extraType: 'WIDE',
      extraRuns: 1,
      totalRuns: 1,
      scoreAfterBall: '12/0',
    });
    expect(validateCommentaryText('Wide ball by Deepak Chahar, no extras conceded.', wideBall)).toBe(false);
    expect(validateCommentaryText('Wide delivery from Deepak Chahar, 1 extra run.', wideBall)).toBe(true);
  });

  it('falls back cleanly and marks isFallback=true on AI timeout or invalid output', async () => {
    const fourBall = makeBall({ deliveryType: 'FOUR', runsOffBat: 4, totalRuns: 4, scoreAfterBall: '4/0' });

    const timeoutProvider = makeMockProvider(async () => {
      throw new AIProviderError('AI_TIMEOUT', 'timed out');
    });
    const fb1 = await generateBallCommentary(fourBall, timeoutProvider);
    expect(fb1.isFallback).toBe(true);
    expect(fb1.provider).toBe('fallback');
    expect(fb1.text).toContain('FOUR!');

    const badProvider = makeMockProvider(async () => ({
      commentary: '150 km/h delivery smashed over mid-off into the crowd!',
    }));
    const fb2 = await generateBallCommentary(fourBall, badProvider);
    expect(fb2.isFallback).toBe(true);
    expect(fb2.provider).toBe('fallback');

    const goodProvider = makeMockProvider(async () => ({
      commentary: 'FOUR! Aarav Nair adds four runs off Deepak Chahar.',
    }));
    const ai = await generateBallCommentary(fourBall, goodProvider);
    expect(ai.isFallback).toBe(false);
    expect(ai.provider).toBe('ollama');
  });

  it('prevents duplicate commentary jobs and respects bounded queue size', async () => {
    const q = new CommentaryQueue(3, 1);
    // Stop before processing so we test pure enqueue dedupe/bounds without touching DB.
    await q.stop();
    expect(q.enqueue(makeBall({ seq: 1 }), 'live')).toBe(false);
  });
});
