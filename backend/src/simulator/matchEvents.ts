import { EventEmitter } from 'node:events';

export interface BallCommittedEvent {
  type: 'ball';
  seq: number;
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  overNumber: number;
  ballInOver: number;
  ball: Record<string, unknown>;
  scoreboard: Record<string, unknown>;
  overTotalRuns: number;
  committedAtMs: number;
}

export interface OverStartedEvent {
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  overNumber: number;
  seq: number;
  triggerDeliveryType: string;
}

export interface OverCompletedEvent {
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  overNumber: number;
  totalRunsInOver: number;
  wicketsInOver: number;
  legalBallsInOver: number;
  seq: number;
}

export interface InningsCompletedEvent {
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  seq: number;
}

export interface MatchCompletedEvent {
  matchId: string;
  cycleNumber: number;
  nextCycleNumber: number | null;
  winnerTeamId: string | null;
  resultSummary: string;
  seq: number;
}

export interface MatchEventMap {
  ball: [BallCommittedEvent];
  over_started: [OverStartedEvent];
  over_completed: [OverCompletedEvent];
  innings_completed: [InningsCompletedEvent];
  match_completed: [MatchCompletedEvent];
}

class SafeMatchEventBus extends EventEmitter {
  public emitSafe<K extends keyof MatchEventMap>(event: K, payload: MatchEventMap[K][0]): void {
    // Dispatch asynchronously after commit so future non-blocking listeners (e.g., AI commentary)
    // can never block or crash the live simulator tick.
    setImmediate(() => {
      try {
        this.emit(event, payload);
      } catch {
        // Individual listener failures must never interrupt simulator progression.
      }
    });
  }

  public onEvent<K extends keyof MatchEventMap>(
    event: K,
    listener: (...args: MatchEventMap[K]) => void,
  ): this {
    return this.on(event, listener);
  }

  public offEvent<K extends keyof MatchEventMap>(
    event: K,
    listener: (...args: MatchEventMap[K]) => void,
  ): this {
    return this.off(event, listener);
  }
}

export const matchEventBus = new SafeMatchEventBus();
matchEventBus.setMaxListeners(100);
