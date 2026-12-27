import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { matchEventBus, type BallCommittedEvent } from '../simulator/matchEvents.js';
import { logger } from '../utils/logger.js';
import { matchWsHub } from '../websocket/wsHub.js';
import { AIProviderError, getAIProvider, type AIProvider } from './aiProvider.js';
import { aiScheduler } from './aiScheduler.js';

export const commentaryOutputSchema = z.object({
  commentary: z.string().trim().min(5).max(160),
});

export interface CommentaryBallInput {
  id: string;
  matchId: string;
  seq: number;
  over: number;
  ballInOver: number;
  deliveryType: string;
  strikerName: string;
  nonStrikerName: string;
  bowlerName: string;
  runsOffBat: number;
  extraRuns: number;
  extraType: string;
  totalRuns: number;
  isWicket: boolean;
  dismissalType: string | null;
  scoreAfterBall: string;
  oversAfterBall: string;
}

export interface GeneratedCommentary {
  text: string;
  provider: string;
  model: string;
  isFallback: boolean;
}

const FORBIDDEN_HALLUCINATION_TERMS: readonly RegExp[] = [
  /\b(?:km\/h|kph|mph|kmph|speed|fastest|slowest)\b/i,
  /\b(?:crowd|stadium|audience|roars|spectators|fans\s+go\s+wild)\b/i,
  /\b(?:slip|gully|mid-?off|mid-?on|long-?on|long-?off|square\s+leg|fine\s+leg|deep\s+mid|third\s+man|point|covers?|boundary\s+rider|mid-?wicket)\b/i,
  /\b(?:yorker|bouncer|googly|doosra|slider|cutter|seam|swing|turn|spin)\b/i,
  /\b(?:career|history|average|salary|ipl|tomorrow|yesterday|weather|forecast)\b/i,
  // Reject misleading phrasing observed in small models (e.g. "2 runs needed", "required", "to win").
  /\b(?:needed|required|to\s+win|chase\s+down|target)\b/i,
];

function buildDeliverySpecificPrompts(
  ball: CommentaryBallInput,
  attempt: number,
): { systemPrompt: string; userPrompt: string } {
  // On retry attempts, use an alternative ultra-constrained paraphrase prompt anchored on verified facts.
  if (attempt >= 2) {
    const verifiedLine = buildFallbackCommentary(ball);
    return {
      systemPrompt:
        'Paraphrase this cricket sentence slightly (max 12 words). Keep EVERY player name and exact outcome word unchanged. Output only the sentence.',
      userPrompt: verifiedLine,
    };
  }

  if (ball.isWicket) {
    if (ball.dismissalType === 'CAUGHT') {
      return {
        systemPrompt:
          'Write one short cricket sentence starting with "OUT!". Never write "by" or name any fielder.',
        userPrompt: `${ball.strikerName} is out, caught out. Score ${ball.scoreAfterBall}.`,
      };
    }
    const how = ball.dismissalType ? ` ${ball.dismissalType.replace('_', ' ').toLowerCase()}` : '';
    return {
      systemPrompt: 'One natural cricket sentence, max 9 words. Say OUT. Exact names. No fielder.',
      userPrompt: `${ball.strikerName} faces ${ball.bowlerName}. OUT${how}.`,
    };
  }

  if (ball.extraType === 'WIDE') {
    return {
      systemPrompt: 'One natural cricket sentence, max 9 words. Say wide.',
      userPrompt: `${ball.bowlerName} bowls a wide, ${ball.extraRuns} extra run.`,
    };
  }

  if (ball.extraType === 'NO_BALL') {
    if (ball.runsOffBat === 6) {
      return {
        systemPrompt: 'One natural cricket sentence, max 13 words. Say no-ball, 1 extra, SIX, exact names.',
        userPrompt: `${ball.strikerName} faces ${ball.bowlerName}. No-ball (1 extra) plus SIX (6 bat runs).`,
      };
    }
    if (ball.runsOffBat === 4) {
      return {
        systemPrompt: 'One natural cricket sentence, max 13 words. Say no-ball, 1 extra, FOUR, exact names.',
        userPrompt: `${ball.strikerName} faces ${ball.bowlerName}. No-ball (1 extra) plus FOUR (4 bat runs).`,
      };
    }
    const batNote = ball.runsOffBat > 0 ? ` and ${ball.runsOffBat} off bat` : '';
    return {
      systemPrompt: 'One natural cricket sentence, max 11 words. Say no-ball and exact names.',
      userPrompt: `${ball.strikerName} faces ${ball.bowlerName}. No-ball, ${ball.extraRuns} extra${batNote}.`,
    };
  }

  if (ball.runsOffBat === 6) {
    return {
      systemPrompt: 'One natural cricket sentence, max 9 words. Say SIX and exact names.',
      userPrompt: `${ball.strikerName} faces ${ball.bowlerName}. Hit for SIX.`,
    };
  }

  if (ball.runsOffBat === 4) {
    return {
      systemPrompt: 'One natural cricket sentence, max 9 words. Say FOUR and exact names.',
      userPrompt: `${ball.strikerName} faces ${ball.bowlerName}. Hit for FOUR.`,
    };
  }

  if (ball.totalRuns === 0) {
    return {
      systemPrompt: 'One natural cricket sentence, max 9 words. Say no run or dot ball. Exact names.',
      userPrompt: `${ball.strikerName} faces ${ball.bowlerName}. Dot ball, no run.`,
    };
  }

  if (ball.totalRuns === 1) {
    return {
      systemPrompt: 'One natural cricket sentence, max 9 words. Say single or 1 run. Exact names.',
      userPrompt: `${ball.strikerName} faces ${ball.bowlerName}. Single, 1 run.`,
    };
  }

  return {
    systemPrompt: 'One natural cricket sentence, max 9 words. Exact runs and names.',
    userPrompt: `${ball.strikerName} faces ${ball.bowlerName}. ${ball.totalRuns} runs scored.`,
  };
}

export function buildFallbackCommentary(ball: CommentaryBallInput): string {
  if (ball.isWicket) {
    const how = ball.dismissalType ? ` (${ball.dismissalType.replace('_', ' ').toLowerCase()})` : '';
    return `OUT! ${ball.strikerName} is dismissed${how} off ${ball.bowlerName}. Score: ${ball.scoreAfterBall}.`;
  }
  if (ball.extraType === 'WIDE') {
    return `Wide delivery from ${ball.bowlerName}, ${ball.extraRuns} extra run for the batting side. Score: ${ball.scoreAfterBall}.`;
  }
  if (ball.extraType === 'NO_BALL') {
    const batNote =
      ball.runsOffBat === 6
        ? ' plus a SIX (6 runs off the bat, 7 total runs)'
        : ball.runsOffBat === 4
          ? ' plus a FOUR (4 runs off the bat, 5 total runs)'
          : ball.runsOffBat > 0
            ? ` and ${ball.runsOffBat} off the bat`
            : '';
    return `No-ball by ${ball.bowlerName} to ${ball.strikerName}, ${ball.extraRuns} extra run${batNote}. Free hit next. Score: ${ball.scoreAfterBall}.`;
  }
  if (ball.runsOffBat === 6) {
    return `SIX! ${ball.strikerName} adds six runs off ${ball.bowlerName}. Score: ${ball.scoreAfterBall}.`;
  }
  if (ball.runsOffBat === 4) {
    return `FOUR! ${ball.strikerName} adds four runs off ${ball.bowlerName}. Score: ${ball.scoreAfterBall}.`;
  }
  if (ball.totalRuns === 0) {
    return `${ball.strikerName} scores no run against ${ball.bowlerName}.`;
  }
  if (ball.totalRuns === 1) {
    return `${ball.strikerName} collects a single off ${ball.bowlerName}.`;
  }
  return `${ball.strikerName} takes ${ball.totalRuns} runs against ${ball.bowlerName}.`;
}

export function validateCommentaryText(text: string, ball: CommentaryBallInput): boolean {
  const cleaned = text.trim();
  if (cleaned.length < 6 || cleaned.length > 160 || cleaned.includes('\n')) {
    return false;
  }

  for (const pattern of FORBIDDEN_HALLUCINATION_TERMS) {
    if (pattern.test(cleaned)) {
      return false;
    }
  }

  const lower = cleaned.toLowerCase();
  const actualTeamRuns = Number.parseInt(ball.scoreAfterBall.split('/')[0] ?? '0', 10);

  // Reject misleading "total runs to X" / "score to X" / "brings total to X" where X !== team runs!
  const totalClaimMatch =
    /(?:total\s+(?:runs|score)\s+(?:to|is|at)|bringing\s+(?:the\s+)?(?:total|score)\s+to|takes\s+(?:the\s+)?(?:total|score)\s+to|score\s+(?:moves\s+)?to)\s+(\d+)/i.exec(
      cleaned,
    );
  if (totalClaimMatch && totalClaimMatch[1]) {
    const claimed = Number.parseInt(totalClaimMatch[1], 10);
    if (claimed !== actualTeamRuns) {
      return false;
    }
  }

  // Reject inventing personal batter cumulative score ("bringing his score to 6").
  if (/\b(?:his|her|batter'?s?)\s+score\s+to\b/i.test(lower)) {
    return false;
  }

  // Reject mentioning an incorrect score X/Y if a score fraction appears.
  const scoreFracMatch = /\b(\d+)\/(\d{1,2})\b/.exec(cleaned);
  if (scoreFracMatch && scoreFracMatch[0] !== ball.scoreAfterBall) {
    return false;
  }

  // Reject contradictory outcomes strictly.
  if (ball.isWicket) {
    if (!/\b(?:out|wicket|dismissed|gone|falls)\b/i.test(lower)) {
      return false;
    }
  } else if (/\b(?:out|wicket|dismissed)\b/i.test(lower)) {
    return false;
  }

  if (ball.extraType === 'WIDE') {
    if (!/\bwide\b/i.test(lower)) {
      return false;
    }
  } else if (/\bwide\b/i.test(lower)) {
    return false;
  }

  if (ball.extraType === 'NO_BALL') {
    if (!/\bno[\s-]?ball\b/i.test(lower)) {
      return false;
    }
  } else if (/\bno[\s-]?ball\b/i.test(lower)) {
    return false;
  }

  if (ball.runsOffBat === 6) {
    if (!/\b(?:six|6)\b/i.test(lower)) {
      return false;
    }
  } else if (/\b(?:six|6\s+runs?)\b/i.test(lower)) {
    return false;
  }

  if (ball.runsOffBat === 4) {
    if (!/\b(?:four|4)\b/i.test(lower)) {
      return false;
    }
  } else if (/\b(?:four|4\s+runs?)\b/i.test(lower)) {
    return false;
  }

  if (ball.totalRuns === 0 && !ball.isWicket) {
    if (
      /\b(?:single|double|triple|four|six|boundar(?:y|ies)|1\s+run|2\s+runs|3\s+runs|4\s+runs|6\s+runs)\b/i.test(
        lower,
      )
    ) {
      return false;
    }
  }

  // Reject claiming "boundary" on non-boundary deliveries (1, 2, 3, dot, wide, no-ball w/o 4/6).
  if (ball.runsOffBat !== 4 && ball.runsOffBat !== 6 && /\bboundar(?:y|ies)\b/i.test(lower)) {
    return false;
  }

  // Reject inventing a specific catcher when fielder identity is not stored.
  if (ball.isWicket && /\bcaught\s+by\b/i.test(lower)) {
    return false;
  }

  // Reject claiming "no extras" when there actually were extras.
  if (ball.extraRuns > 0 && /\bno\s+extras?\b/i.test(lower)) {
    return false;
  }

  // Must mention actual striker (or bowler/batting side on a wide).
  const strikerLast = ball.strikerName.split(/\s+/).pop()?.toLowerCase() ?? '';
  const bowlerLast = ball.bowlerName.split(/\s+/).pop()?.toLowerCase() ?? '';
  if (ball.extraType === 'WIDE') {
    if (bowlerLast && !lower.includes(bowlerLast) && !lower.includes('batting side')) {
      return false;
    }
  } else if (strikerLast && !lower.includes(strikerLast)) {
    return false;
  }

  // Prevent small models from swapping bowler as the batter ("Bowler scores zero against Batter").
  if (
    ball.extraType !== 'WIDE' &&
    !ball.isWicket &&
    bowlerLast &&
    strikerLast &&
    bowlerLast !== strikerLast &&
    new RegExp(`\\b${bowlerLast}\\b\\s+(?:scores?|hits?|collects?|takes?|adds?|smashes?)`, 'i').test(
      lower,
    )
  ) {
    return false;
  }

  // Reject inventing a dismissal method when unavailable.
  if (ball.isWicket && !ball.dismissalType) {
    if (/\b(?:bowled|caught|lbw|run\s+out|stumped|hit\s+wicket)\b/i.test(lower)) {
      return false;
    }
  }

  return true;
}

export async function generateBallCommentary(
  ball: CommentaryBallInput,
  providerArg?: AIProvider,
  timeoutMs: number = 5_000,
  attempt: number = 1,
): Promise<GeneratedCommentary> {
  const provider = providerArg ?? getAIProvider();
  const { systemPrompt, userPrompt } = buildDeliverySpecificPrompts(ball, attempt);

  try {
    let rawText: string;
    if (providerArg === undefined) {
      rawText = await provider.generateText({
        systemPrompt,
        userPrompt,
        timeoutMs,
        temperature: attempt >= 2 ? 0 : 0.1,
        numPredict: ball.extraType === 'NO_BALL' && ball.runsOffBat >= 4 ? 30 : 22,
        stop: ['\n'],
      });
    } else {
      // Preserve structured-JSON contract for injected mock providers in unit tests.
      const out = await provider.generateStructuredJson({
        systemPrompt,
        userPrompt,
        schema: commentaryOutputSchema,
        timeoutMs,
        temperature: 0.1,
        numPredict: 28,
      });
      rawText = out.commentary;
    }

    const cleaned = rawText
      .trim()
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/\s+/g, ' ');

    if (validateCommentaryText(cleaned, ball)) {
      return {
        text: cleaned,
        provider: provider.name,
        model: provider.model,
        isFallback: false,
      };
    }

    logger.debug(
      { seq: ball.seq, rejectedText: cleaned },
      'AI commentary failed factual validation; using fallback',
    );
  } catch (err) {
    if (err instanceof AIProviderError) {
      logger.debug({ seq: ball.seq, code: err.code }, 'AI commentary fell back');
    } else {
      logger.warn({ seq: ball.seq, err }, 'Unexpected AI commentary error; using fallback');
    }
  }

  return {
    text: buildFallbackCommentary(ball),
    provider: 'fallback',
    model: 'deterministic-v1',
    isFallback: true,
  };
}

interface CommentaryJob {
  ball: CommentaryBallInput;
  attempts: number;
  priority: 'live' | 'backfill';
  enqueuedAtMs: number;
  allowUpgradeFallback: boolean;
}

export class CommentaryQueue {
  private readonly maxQueueSize: number;
  private readonly maxAttempts: number;
  private readonly queue: CommentaryJob[] = [];
  private readonly pendingKeys = new Set<string>();
  private isProcessing = false;
  private isStopped = false;
  private activePromise: Promise<void> | null = null;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private isLeaderCheck: () => boolean = () => true;

  public setLeaderCheck(check: () => boolean): void {
    this.isLeaderCheck = check;
  }

  public stats = {
    aiGenerated: 0,
    fallbackGenerated: 0,
    upgradedFromFallback: 0,
    dropped: 0,
    totalLatencyMs: 0,
    latencySamples: 0,
  };

  private readonly handleBallBound = (event: BallCommittedEvent) => {
    const b = event.ball;
    this.enqueue(
      {
        id: String(b.id),
        matchId: String(b.matchId),
        seq: Number(b.seq),
        over: Number(b.over),
        ballInOver: Number(b.ballInOver),
        deliveryType: String(b.deliveryType),
        strikerName: String(b.strikerName),
        nonStrikerName: String(b.nonStrikerName),
        bowlerName: String(b.bowlerName),
        runsOffBat: Number(b.runsOffBat),
        extraRuns: Number(b.extraRuns),
        extraType: String(b.extraType),
        totalRuns: Number(b.totalRuns),
        isWicket: Boolean(b.isWicket),
        dismissalType: b.dismissalType ? String(b.dismissalType) : null,
        scoreAfterBall: String(b.scoreAfterBall),
        oversAfterBall: String(b.oversAfterBall),
      },
      'live',
      true,
    );
  };

  constructor(maxQueueSize = 80, maxAttempts = 3) {
    this.maxQueueSize = maxQueueSize;
    this.maxAttempts = maxAttempts;
  }

  public start(): void {
    this.isStopped = false;
    matchEventBus.onEvent('ball', this.handleBallBound);
    // Light periodic recovery sweep for pending/fallback deliveries ONLY on the leader instance
    // and only when queue is empty and no interactive AI request is waiting.
    if (!this.recoveryTimer) {
      this.recoveryTimer = setInterval(() => {
        if (
          !this.isStopped &&
          this.isLeaderCheck() &&
          this.queue.length === 0 &&
          !aiScheduler.hasHigherPriorityWaiting('low')
        ) {
          void recoverRecentPendingCommentary('demo', 8).catch((err: unknown) => {
            logger.debug({ err }, 'Periodic commentary recovery sweep failed');
          });
        }
      }, 30_000);
      this.recoveryTimer.unref();
    }
    logger.info({ maxQueueSize: this.maxQueueSize }, 'Non-blocking AI commentary queue started');
  }

  public async stop(): Promise<void> {
    this.isStopped = true;
    matchEventBus.offEvent('ball', this.handleBallBound);
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    }
    this.queue.length = 0;
    this.pendingKeys.clear();
    if (this.activePromise) {
      await this.activePromise;
    }
    logger.info('AI commentary queue stopped cleanly');
  }

  public getQueueLength(): number {
    return this.queue.length;
  }

  public enqueue(
    ball: CommentaryBallInput,
    priority: 'live' | 'backfill' = 'live',
    allowUpgradeFallback = false,
    initialAttempts = 0,
  ): boolean {
    if (this.isStopped) {
      return false;
    }
    const key = `${ball.matchId}:${ball.seq}`;
    if (this.pendingKeys.has(key)) {
      return false;
    }

    if (this.queue.length >= this.maxQueueSize) {
      const backfillIdx = this.queue.findIndex((j) => j.priority === 'backfill');
      const dropIdx = backfillIdx !== -1 ? backfillIdx : 0;
      const dropped = this.queue.splice(dropIdx, 1)[0];
      if (dropped) {
        this.pendingKeys.delete(`${dropped.ball.matchId}:${dropped.ball.seq}`);
        this.stats.dropped += 1;
      }
    }

    this.pendingKeys.add(key);
    this.queue.push({
      ball,
      attempts: initialAttempts,
      priority,
      enqueuedAtMs: Date.now(),
      allowUpgradeFallback,
    });

    this.kickWorker();
    return true;
  }

  private pickNextJob(): CommentaryJob | undefined {
    if (this.queue.length === 0) {
      return undefined;
    }
    // Always prioritize live deliveries (newest-first so the live feed catches up immediately)
    // and only process backfill when no live delivery is waiting.
    let newestLiveIdx = -1;
    let newestLiveSeq = -1;
    for (let i = 0; i < this.queue.length; i++) {
      const job = this.queue[i]!;
      if (job.priority === 'live' && job.ball.seq > newestLiveSeq) {
        newestLiveSeq = job.ball.seq;
        newestLiveIdx = i;
      }
    }
    if (newestLiveIdx !== -1) {
      return this.queue.splice(newestLiveIdx, 1)[0];
    }

    const backfillIdx = this.queue.findIndex((j) => j.priority === 'backfill');
    if (backfillIdx !== -1) {
      return this.queue.splice(backfillIdx, 1)[0];
    }

    return this.queue.shift();
  }

  private kickWorker(): void {
    if (this.isProcessing || this.isStopped) {
      return;
    }
    this.isProcessing = true;
    const task = (async () => {
      try {
        while (!this.isStopped && this.queue.length > 0) {
          const job = this.pickNextJob();
          if (!job) break;
          await this.processJob(job);
          if (job.priority === 'backfill' && !this.isStopped && this.queue.length > 0) {
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, 180);
              t.unref();
            });
          }
        }
      } finally {
        this.isProcessing = false;
        this.activePromise = null;
        if (!this.isStopped && this.queue.length > 0) {
          this.kickWorker();
        }
      }
    })();
    this.activePromise = task;
  }

  private async processJob(job: CommentaryJob): Promise<void> {
    const key = `${job.ball.matchId}:${job.ball.seq}`;
    if (this.isStopped || (job.priority === 'backfill' && aiScheduler.hasHigherPriorityWaiting('low'))) {
      this.pendingKeys.delete(key);
      return;
    }
    job.attempts += 1;
    const t0 = Date.now();

    try {
      let existing: { id: string; provider: string } | null = null;
      // Skip redundant DB read on fresh first-attempt live deliveries to cut latency by ~200ms.
      if (job.priority !== 'live' || job.attempts > 1) {
        existing = await prisma.aICommentary.findUnique({
          where: { ballId: job.ball.id },
          select: { id: true, provider: true },
        });
      }

      // Never overwrite genuine AI commentary; allow safe upgrade of fallback commentary.
      if (existing && existing.provider !== 'fallback') {
        this.pendingKeys.delete(key);
        return;
      }
      if (existing && existing.provider === 'fallback' && !job.allowUpgradeFallback) {
        this.pendingKeys.delete(key);
        return;
      }

      const timeoutMs = this.queue.length > 4 ? 4_500 : 7_000;
      const generated = await aiScheduler.schedule('low', `commentary:${job.ball.seq}`, () =>
        generateBallCommentary(job.ball, undefined, timeoutMs, job.attempts),
      );
      const elapsedMs = Date.now() - t0;
      this.stats.totalLatencyMs += elapsedMs;
      this.stats.latencySamples += 1;

      if (generated.isFallback) {
        this.stats.fallbackGenerated += 1;
      } else {
        this.stats.aiGenerated += 1;
        if (existing?.provider === 'fallback') {
          this.stats.upgradedFromFallback += 1;
        }
      }

      // If we already have a fallback row and the retry also fell back, leave it without re-broadcasting.
      if (existing?.provider === 'fallback' && generated.isFallback) {
        this.pendingKeys.delete(key);
        return;
      }

      const saved = await prisma.aICommentary.upsert({
        where: { ballId: job.ball.id },
        update: {
          text: generated.text,
          provider: generated.provider,
          model: generated.model,
        },
        create: {
          matchId: job.ball.matchId,
          ballId: job.ball.id,
          ballSeq: job.ball.seq,
          text: generated.text,
          provider: generated.provider,
          model: generated.model,
        },
      });

      matchWsHub.broadcastMatchEvent(job.ball.matchId, {
        type: 'commentary',
        matchId: job.ball.matchId,
        ballSeq: saved.ballSeq,
        commentary: saved.text,
        source: saved.provider,
      });

      // If a live/retry ball fell back, schedule a safe background upgrade attempt with backoff.
      if (generated.isFallback && job.attempts < this.maxAttempts && !this.isStopped) {
        const retryDelayMs = Math.min(10_000, 2_000 * job.attempts);
        const nextAttempts = job.attempts;
        this.pendingKeys.delete(key);
        setTimeout(() => {
          if (!this.isStopped) {
            this.enqueue(job.ball, 'backfill', true, nextAttempts);
          }
        }, retryDelayMs).unref();
        return;
      }

      this.pendingKeys.delete(key);
    } catch (err) {
      if (job.attempts < this.maxAttempts && !this.isStopped) {
        logger.debug({ seq: job.ball.seq, attempt: job.attempts }, 'Retrying AI commentary job');
        this.queue.push(job);
      } else {
        this.pendingKeys.delete(key);
        logger.warn({ seq: job.ball.seq, err }, 'AI commentary job failed after retries');
      }
    }
  }
}

export const commentaryQueue = new CommentaryQueue();

/**
 * Recovers ALL pending balls missing AI commentary (and optionally fallback rows)
 * in bounded paced batches after restart so older balls are never forgotten while
 * live deliveries keep priority.
 */
export async function recoverRecentPendingCommentary(
  matchId = 'demo',
  batchSize = 25,
): Promise<number> {
  const missing = await prisma.ball.findMany({
    where: {
      matchId,
      OR: [{ aiCommentary: null }, { aiCommentary: { provider: 'fallback' } }],
    },
    orderBy: { seq: 'desc' },
    take: batchSize,
    include: {
      striker: { select: { name: true } },
      nonStriker: { select: { name: true } },
      bowler: { select: { name: true } },
      aiCommentary: { select: { provider: true } },
    },
  });

  let queued = 0;
  for (const ball of missing.reverse()) {
    const ok = commentaryQueue.enqueue(
      {
        id: ball.id,
        matchId: ball.matchId,
        seq: ball.seq,
        over: ball.overNumber,
        ballInOver: ball.ballInOver,
        deliveryType: ball.deliveryType,
        strikerName: ball.striker.name,
        nonStrikerName: ball.nonStriker.name,
        bowlerName: ball.bowler.name,
        runsOffBat: ball.runsOffBat,
        extraRuns: ball.extraRuns,
        extraType: ball.extraType,
        totalRuns: ball.totalRuns,
        isWicket: ball.isWicket,
        dismissalType: ball.dismissalType,
        scoreAfterBall: ball.scoreAfterBall,
        oversAfterBall: ball.oversAfterBall,
      },
      'backfill',
      ball.aiCommentary?.provider === 'fallback',
    );
    if (ok) queued += 1;
  }
  if (queued > 0) {
    logger.info({ matchId, queued }, 'Queued pending/fallback commentary recovery after restart');
  }
  return queued;
}
