import { logger } from '../utils/logger.js';

export type AIPriority = 'high' | 'normal' | 'low';

interface ScheduledTask {
  id: number;
  priority: AIPriority;
  label: string;
  enqueuedAtMs: number;
  run: () => Promise<void>;
}

const PRIORITY_RANK: Record<AIPriority, number> = {
  high: 0,
  normal: 1,
  low: 2,
};

/**
 * Single-concurrency priority scheduler for the local CPU-bound Ollama service.
 * Ensures interactive user requests (chat moderation, Ask the Match) ALWAYS preempt
 * background commentary generation so burst chat requests never starve into HTTP 503.
 */
export class AIPriorityScheduler {
  private readonly queues: Record<AIPriority, ScheduledTask[]> = {
    high: [],
    normal: [],
    low: [],
  };
  private isRunning = false;
  private nextId = 1;

  public schedule<T>(priority: AIPriority, label: string, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const task: ScheduledTask = {
        id: this.nextId++,
        priority,
        label,
        enqueuedAtMs: Date.now(),
        run: async () => {
          try {
            const value = await fn();
            resolve(value);
          } catch (err) {
            reject(err);
          }
        },
      };
      this.queues[priority].push(task);
      this.pump();
    });
  }

  public hasHigherPriorityWaiting(than: AIPriority): boolean {
    const rank = PRIORITY_RANK[than];
    if (rank > 0 && this.queues.high.length > 0) return true;
    if (rank > 1 && this.queues.normal.length > 0) return true;
    return false;
  }

  public getStats(): { high: number; normal: number; low: number; isRunning: boolean } {
    return {
      high: this.queues.high.length,
      normal: this.queues.normal.length,
      low: this.queues.low.length,
      isRunning: this.isRunning,
    };
  }

  private pickNext(): ScheduledTask | undefined {
    if (this.queues.high.length > 0) return this.queues.high.shift();
    if (this.queues.normal.length > 0) return this.queues.normal.shift();
    if (this.queues.low.length > 0) return this.queues.low.shift();
    return undefined;
  }

  private pump(): void {
    if (this.isRunning) {
      return;
    }
    const next = this.pickNext();
    if (!next) {
      return;
    }
    this.isRunning = true;
    const waitMs = Date.now() - next.enqueuedAtMs;
    if (waitMs > 5_000) {
      logger.debug({ label: next.label, priority: next.priority, waitMs }, 'AI task dequeued after wait');
    }
    void next
      .run()
      .finally(() => {
        this.isRunning = false;
        this.pump();
      });
  }
}

export const aiScheduler = new AIPriorityScheduler();
