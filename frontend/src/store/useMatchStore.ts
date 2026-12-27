import { create } from 'zustand';
import type {
  ChatMessageItem,
  InningsSummaryItem,
  LeaderboardRow,
  LiveBall,
  LiveConnectionStatus,
  LiveScoreboard,
  OverResultSummary,
  PredictionTarget,
  PredictionWindowState,
  UserPredictionRecord,
} from '../types/match';

const MAX_FEED_BALLS = 150;
const DEFAULT_TOTAL_OVERS = 20;

export function comparePredictionTarget(a: PredictionTarget, b: PredictionTarget): number {
  if (a.cycle !== b.cycle) return a.cycle - b.cycle;
  if (a.innings !== b.innings) return a.innings - b.innings;
  return a.over - b.over;
}

function isWindowNewerOrEqual(
  incomingSeq: number | undefined,
  currentSeq: number,
): boolean {
  if (incomingSeq === undefined) return true;
  return incomingSeq >= currentSeq;
}

function isOverResultStale(
  result: OverResultSummary | null,
  cycle: number,
  innings: number,
): boolean {
  if (!result) return false;
  return cycle > result.cycle || (cycle === result.cycle && innings > result.innings);
}

export type ApplyBallOutcome = 'applied' | 'duplicate' | 'gap';

interface MatchState {
  matchId: string | null;
  connectionStatus: LiveConnectionStatus;
  lastError: string | null;
  lastSeq: number;
  lastLiveBallSeq: number;
  scoreboard: LiveScoreboard | null;
  balls: LiveBall[];
  lastAnnouncement: string;
  eligiblePrediction: PredictionTarget | null;
  lockedOver: PredictionTarget | null;
  allowFutureOvers: boolean;
  totalOvers: number;
  predictionSyncSeq: number;
  lastOverResult: OverResultSummary | null;
  myPredictions: UserPredictionRecord[];
  leaderboard: LeaderboardRow[];
  leaderboardCycle: number | null;
  leaderboardLoading: boolean;
  leaderboardError: string | null;
  chatMessages: ChatMessageItem[];
  chatNextCursor: string | null;
  chatHasMore: boolean;
  chatLoading: boolean;
  chatError: string | null;
  inningsSummaries: InningsSummaryItem[];
  isShowingCachedScorecard: boolean;
  cachedUpdatedAt: string | null;
  resetMatch: (matchId: string) => void;
  setConnectionStatus: (status: LiveConnectionStatus, error?: string | null) => void;
  setScoreboardSnapshot: (scoreboard: LiveScoreboard) => void;
  applyBallEvent: (ball: LiveBall, options?: { isReplay?: boolean }) => ApplyBallOutcome;
  applyBallBatch: (balls: LiveBall[], options?: { isReplay?: boolean }) => void;
  setPredictionOpen: (target: PredictionTarget, sourceSeq?: number) => void;
  setPredictionLocked: (target: PredictionTarget, sourceSeq?: number) => void;
  applyAuthoritativePredictionWindow: (window: PredictionWindowState) => void;
  setOverResult: (result: OverResultSummary) => void;
  setMyPredictionState: (payload: {
    cycle: number;
    innings: number;
    eligibleOver: number | null;
    lockedOver: number | null;
    totalOvers?: number;
    lastSeq?: number;
    allowFutureOvers?: boolean;
    predictions: UserPredictionRecord[];
  }) => void;
  upsertMyPrediction: (prediction: UserPredictionRecord) => void;
  clearMyPredictions: () => void;
  setLeaderboard: (cycle: number, entries: LeaderboardRow[]) => void;
  setLeaderboardLoading: (loading: boolean) => void;
  setLeaderboardError: (error: string | null) => void;
  setChatHistory: (messages: ChatMessageItem[], nextCursor: string | null, hasMore: boolean) => void;
  prependChatHistory: (
    messages: ChatMessageItem[],
    nextCursor: string | null,
    hasMore: boolean,
  ) => void;
  appendChatMessage: (message: ChatMessageItem) => void;
  setChatLoading: (loading: boolean) => void;
  setChatError: (error: string | null) => void;
  applyBallCommentary: (ballSeq: number, commentary: string, source?: string | null) => void;
  hydrateRecentCommentary: (
    items: Array<{ seq: number; commentary?: string | null; commentarySource?: string | null }>,
  ) => void;
  setInningsSummaries: (summaries: InningsSummaryItem[]) => void;
  upsertInningsSummary: (summary: InningsSummaryItem) => void;
  setCachedScorecardFallback: (payload: {
    scoreboard: LiveScoreboard;
    balls: LiveBall[];
    lastSeq: number;
    updatedAt: string;
  }) => void;
  clearCachedScorecardBanner: () => void;
}

export const useMatchStore = create<MatchState>((set, get) => ({
  matchId: null,
  connectionStatus: 'connecting',
  lastError: null,
  lastSeq: 0,
  lastLiveBallSeq: 0,
  scoreboard: null,
  balls: [],
  lastAnnouncement: '',
  eligiblePrediction: null,
  lockedOver: null,
  allowFutureOvers: false,
  totalOvers: DEFAULT_TOTAL_OVERS,
  predictionSyncSeq: 0,
  lastOverResult: null,
  myPredictions: [],
  leaderboard: [],
  leaderboardCycle: null,
  leaderboardLoading: false,
  leaderboardError: null,
  chatMessages: [],
  chatNextCursor: null,
  chatHasMore: false,
  chatLoading: false,
  chatError: null,
  inningsSummaries: [],
  isShowingCachedScorecard: false,
  cachedUpdatedAt: null,

  resetMatch: (matchId) =>
    set((state) => {
      if (state.matchId === matchId && state.scoreboard) {
        return {
          connectionStatus: 'connecting',
          lastError: null,
        };
      }
      return {
        matchId,
        connectionStatus: 'connecting',
        lastError: null,
        lastSeq: 0,
        lastLiveBallSeq: 0,
        scoreboard: null,
        balls: [],
        lastAnnouncement: '',
        eligiblePrediction: null,
        lockedOver: null,
        allowFutureOvers: false,
        totalOvers: DEFAULT_TOTAL_OVERS,
        predictionSyncSeq: 0,
        lastOverResult: null,
        myPredictions: [],
        leaderboard: [],
        leaderboardCycle: null,
        leaderboardLoading: true,
        leaderboardError: null,
        chatMessages: [],
        chatNextCursor: null,
        chatHasMore: false,
        chatLoading: true,
        chatError: null,
        inningsSummaries: [],
        isShowingCachedScorecard: false,
        cachedUpdatedAt: null,
      };
    }),

  setConnectionStatus: (status, error = null) =>
    set({
      connectionStatus: status,
      lastError: error,
    }),

  setScoreboardSnapshot: (scoreboard) =>
    set((state) => {
      const nextScoreboard =
        !state.scoreboard || scoreboard.lastSeq >= state.scoreboard.lastSeq
          ? scoreboard
          : state.scoreboard;

      const pw = scoreboard.predictionWindow;
      if (pw && isWindowNewerOrEqual(pw.lastSeq, state.predictionSyncSeq)) {
        const cycleChanged = state.leaderboardCycle !== null && pw.cycle > state.leaderboardCycle;
        const clearResult =
          cycleChanged || isOverResultStale(state.lastOverResult, pw.cycle, pw.innings);
        return {
          scoreboard: nextScoreboard,
          predictionSyncSeq: Math.max(state.predictionSyncSeq, pw.lastSeq),
          totalOvers: pw.totalOvers || state.totalOvers,
          ...(typeof pw.allowFutureOvers === 'boolean'
            ? { allowFutureOvers: pw.allowFutureOvers }
            : {}),
          eligiblePrediction:
            pw.eligibleOver !== null
              ? { cycle: pw.cycle, innings: pw.innings, over: pw.eligibleOver }
              : null,
          lockedOver:
            pw.lockedOver !== null
              ? { cycle: pw.cycle, innings: pw.innings, over: pw.lockedOver }
              : cycleChanged || clearResult
                ? null
                : state.lockedOver,
          ...(cycleChanged ? { myPredictions: [] } : {}),
          ...(clearResult ? { lastOverResult: null } : {}),
        };
      }
      const clearResultFromScoreboard = isOverResultStale(
        state.lastOverResult,
        nextScoreboard.cycle,
        nextScoreboard.inningsNumber,
      );
      return {
        scoreboard: nextScoreboard,
        ...(clearResultFromScoreboard ? { lastOverResult: null } : {}),
      };
    }),

  applyBallEvent: (ball, options) => {
    const state = get();
    if (ball.seq <= state.lastSeq) {
      return 'duplicate';
    }

    if (state.lastSeq > 0 && ball.seq > state.lastSeq + 1) {
      return 'gap';
    }

    const isReplay = Boolean(options?.isReplay ?? ball.isReplay);
    const enrichedBall: LiveBall = { ...ball, isReplay };
    const updatedBalls = [enrichedBall, ...state.balls];
    if (updatedBalls.length > MAX_FEED_BALLS) {
      updatedBalls.length = MAX_FEED_BALLS;
    }

    const nextScoreboard = ball.scoreboard
      ? ball.scoreboard
      : state.scoreboard
        ? {
            ...state.scoreboard,
            runs: ball.runsAfterBall,
            wickets: ball.wicketsAfterBall,
            overs: ball.oversAfterBall,
            legalBalls: ball.legalBallsAfterBall,
            lastSeq: ball.seq,
            inningsNumber: ball.innings,
            cycle: ball.cycle,
          }
        : null;

    let nextLockedOver: PredictionTarget | null = {
      cycle: ball.cycle,
      innings: ball.innings,
      over: ball.over,
    };
    let nextEligiblePrediction: PredictionTarget | null = state.eligiblePrediction;
    let nextPredictionSyncSeq = state.predictionSyncSeq;

    const pw = ball.scoreboard?.predictionWindow;
    if (pw && isWindowNewerOrEqual(pw.lastSeq, state.predictionSyncSeq)) {
      nextPredictionSyncSeq = Math.max(state.predictionSyncSeq, pw.lastSeq);
      nextEligiblePrediction =
        pw.eligibleOver !== null
          ? { cycle: pw.cycle, innings: pw.innings, over: pw.eligibleOver }
          : null;
      nextLockedOver =
        pw.lockedOver !== null
          ? { cycle: pw.cycle, innings: pw.innings, over: pw.lockedOver }
          : null;
    } else if (state.eligiblePrediction) {
      const sameWindow =
        state.eligiblePrediction.cycle === ball.cycle &&
        state.eligiblePrediction.innings === ball.innings;
      if (sameWindow && ball.over >= state.eligiblePrediction.over) {
        const totalOvers = ball.scoreboard?.predictionWindow?.totalOvers ?? DEFAULT_TOTAL_OVERS;
        nextEligiblePrediction =
          ball.over < totalOvers
            ? { cycle: ball.cycle, innings: ball.innings, over: ball.over + 1 }
            : null;
      } else if (
        ball.cycle > state.eligiblePrediction.cycle ||
        (ball.cycle === state.eligiblePrediction.cycle &&
          ball.innings > state.eligiblePrediction.innings)
      ) {
        const totalOvers = ball.scoreboard?.predictionWindow?.totalOvers ?? DEFAULT_TOTAL_OVERS;
        nextEligiblePrediction =
          ball.over < totalOvers
            ? { cycle: ball.cycle, innings: ball.innings, over: ball.over + 1 }
            : null;
      }
      nextPredictionSyncSeq = Math.max(state.predictionSyncSeq, ball.seq);
    }

    const activeCycle = pw?.cycle ?? ball.cycle;
    const activeInnings = pw?.innings ?? ball.innings;
    const cycleChanged = state.leaderboardCycle !== null && activeCycle > state.leaderboardCycle;
    const clearResult =
      cycleChanged || isOverResultStale(state.lastOverResult, activeCycle, activeInnings);

    const announcement =
      !isReplay && (ball.isWicket || ball.isBoundarySix || ball.isBoundaryFour)
        ? ball.isWicket
          ? `Wicket! ${ball.scoreAfterBall} after ${ball.oversAfterBall} overs.`
          : ball.isBoundarySix
            ? `Six! ${ball.scoreAfterBall} after ${ball.oversAfterBall} overs.`
            : `Four! ${ball.scoreAfterBall} after ${ball.oversAfterBall} overs.`
        : '';

    set({
      lastSeq: ball.seq,
      lastLiveBallSeq: isReplay ? state.lastLiveBallSeq : ball.seq,
      balls: updatedBalls,
      scoreboard: nextScoreboard,
      lockedOver: nextLockedOver,
      eligiblePrediction: nextEligiblePrediction,
      predictionSyncSeq: nextPredictionSyncSeq,
      ...(pw?.totalOvers ? { totalOvers: pw.totalOvers } : {}),
      ...(typeof pw?.allowFutureOvers === 'boolean'
        ? { allowFutureOvers: pw.allowFutureOvers }
        : {}),
      ...(cycleChanged ? { myPredictions: [] } : {}),
      ...(clearResult ? { lastOverResult: null } : {}),
      ...(announcement ? { lastAnnouncement: announcement } : {}),
    });

    return 'applied';
  },

  applyBallBatch: (incoming, options) => {
    if (incoming.length === 0) return;
    const state = get();
    const isReplay = Boolean(options?.isReplay);
    const fresh: LiveBall[] = [];
    let maxSeq = state.lastSeq;
    for (const ball of incoming) {
      if (ball.seq > maxSeq) {
        maxSeq = ball.seq;
        fresh.push({ ...ball, isReplay: isReplay || Boolean(ball.isReplay) });
      }
    }
    if (fresh.length === 0) return;

    const latest = fresh[fresh.length - 1]!;
    const reversedFresh = fresh.slice().reverse();
    const updatedBalls = [...reversedFresh, ...state.balls];
    if (updatedBalls.length > MAX_FEED_BALLS) {
      updatedBalls.length = MAX_FEED_BALLS;
    }

    const nextScoreboard = latest.scoreboard
      ? latest.scoreboard
      : state.scoreboard
        ? {
            ...state.scoreboard,
            runs: latest.runsAfterBall,
            wickets: latest.wicketsAfterBall,
            overs: latest.oversAfterBall,
            legalBalls: latest.legalBallsAfterBall,
            lastSeq: latest.seq,
            inningsNumber: latest.innings,
            cycle: latest.cycle,
          }
        : null;

    const pw = latest.scoreboard?.predictionWindow;
    let nextEligiblePrediction = state.eligiblePrediction;
    let nextLockedOver: PredictionTarget | null = {
      cycle: latest.cycle,
      innings: latest.innings,
      over: latest.over,
    };
    let nextPredictionSyncSeq = state.predictionSyncSeq;

    if (pw && isWindowNewerOrEqual(pw.lastSeq, state.predictionSyncSeq)) {
      nextPredictionSyncSeq = Math.max(state.predictionSyncSeq, pw.lastSeq);
      nextEligiblePrediction =
        pw.eligibleOver !== null
          ? { cycle: pw.cycle, innings: pw.innings, over: pw.eligibleOver }
          : null;
      nextLockedOver =
        pw.lockedOver !== null
          ? { cycle: pw.cycle, innings: pw.innings, over: pw.lockedOver }
          : null;
    } else if (
      state.eligiblePrediction &&
      ((state.eligiblePrediction.cycle === latest.cycle &&
        state.eligiblePrediction.innings === latest.innings &&
        latest.over >= state.eligiblePrediction.over) ||
        latest.cycle > state.eligiblePrediction.cycle ||
        (latest.cycle === state.eligiblePrediction.cycle &&
          latest.innings > state.eligiblePrediction.innings))
    ) {
      const totalOvers = latest.scoreboard?.predictionWindow?.totalOvers ?? DEFAULT_TOTAL_OVERS;
      nextEligiblePrediction =
        latest.over < totalOvers
          ? { cycle: latest.cycle, innings: latest.innings, over: latest.over + 1 }
          : null;
      nextPredictionSyncSeq = Math.max(state.predictionSyncSeq, latest.seq);
    }

    const batchCycle = pw?.cycle ?? latest.cycle;
    const batchInnings = pw?.innings ?? latest.innings;
    const batchCycleChanged =
      state.leaderboardCycle !== null && batchCycle > state.leaderboardCycle;
    const batchClearResult =
      batchCycleChanged || isOverResultStale(state.lastOverResult, batchCycle, batchInnings);

    set({
      lastSeq: maxSeq,
      lastLiveBallSeq: isReplay ? state.lastLiveBallSeq : latest.seq,
      balls: updatedBalls,
      scoreboard: nextScoreboard,
      lockedOver: nextLockedOver,
      eligiblePrediction: nextEligiblePrediction,
      predictionSyncSeq: nextPredictionSyncSeq,
      ...(pw?.totalOvers ? { totalOvers: pw.totalOvers } : {}),
      ...(typeof pw?.allowFutureOvers === 'boolean'
        ? { allowFutureOvers: pw.allowFutureOvers }
        : {}),
      ...(batchCycleChanged ? { myPredictions: [] } : {}),
      ...(batchClearResult ? { lastOverResult: null } : {}),
    });
  },

  setPredictionOpen: (target, sourceSeq) =>
    set((state) => {
      if (!isWindowNewerOrEqual(sourceSeq, state.predictionSyncSeq)) {
        return state;
      }
      // Never allow an older or already-locked over to overwrite newer eligibility.
      if (state.eligiblePrediction && comparePredictionTarget(target, state.eligiblePrediction) < 0) {
        return state;
      }
      if (
        state.lockedOver &&
        target.cycle === state.lockedOver.cycle &&
        target.innings === state.lockedOver.innings &&
        target.over <= state.lockedOver.over
      ) {
        return state;
      }
      const cycleChanged =
        state.leaderboardCycle !== null && target.cycle > state.leaderboardCycle;
      const inningsAdvanced =
        state.lockedOver !== null &&
        target.cycle === state.lockedOver.cycle &&
        target.innings > state.lockedOver.innings;
      const clearResult =
        cycleChanged || isOverResultStale(state.lastOverResult, target.cycle, target.innings);
      return {
        eligiblePrediction: target,
        predictionSyncSeq:
          sourceSeq !== undefined
            ? Math.max(state.predictionSyncSeq, sourceSeq)
            : state.predictionSyncSeq,
        ...(cycleChanged ? { myPredictions: [] } : {}),
        ...(cycleChanged || inningsAdvanced ? { lockedOver: null } : {}),
        ...(clearResult ? { lastOverResult: null } : {}),
      };
    }),

  setPredictionLocked: (target, sourceSeq) =>
    set((state) => {
      if (!isWindowNewerOrEqual(sourceSeq, state.predictionSyncSeq)) {
        return state;
      }
      const nextLocked =
        !state.lockedOver || comparePredictionTarget(target, state.lockedOver) >= 0
          ? target
          : state.lockedOver;

      let nextEligible = state.eligiblePrediction;
      if (
        state.eligiblePrediction &&
        state.eligiblePrediction.cycle === target.cycle &&
        state.eligiblePrediction.innings === target.innings &&
        target.over >= state.eligiblePrediction.over
      ) {
        nextEligible =
          target.over < state.totalOvers
            ? { cycle: target.cycle, innings: target.innings, over: target.over + 1 }
            : null;
      }

      return {
        lockedOver: nextLocked,
        eligiblePrediction: nextEligible,
        predictionSyncSeq:
          sourceSeq !== undefined
            ? Math.max(state.predictionSyncSeq, sourceSeq)
            : state.predictionSyncSeq,
      };
    }),

  applyAuthoritativePredictionWindow: (window) =>
    set((state) => {
      if (!isWindowNewerOrEqual(window.lastSeq, state.predictionSyncSeq)) {
        return state;
      }
      const cycleChanged =
        state.leaderboardCycle !== null && window.cycle > state.leaderboardCycle;
      const clearResult =
        cycleChanged || isOverResultStale(state.lastOverResult, window.cycle, window.innings);
      return {
        eligiblePrediction:
          window.eligibleOver !== null
            ? { cycle: window.cycle, innings: window.innings, over: window.eligibleOver }
            : null,
        lockedOver:
          window.lockedOver !== null
            ? { cycle: window.cycle, innings: window.innings, over: window.lockedOver }
            : cycleChanged || clearResult
              ? null
              : state.lockedOver,
        totalOvers: window.totalOvers || state.totalOvers,
        ...(typeof window.allowFutureOvers === 'boolean'
          ? { allowFutureOvers: window.allowFutureOvers }
          : {}),
        predictionSyncSeq: Math.max(state.predictionSyncSeq, window.lastSeq),
        ...(cycleChanged ? { myPredictions: [] } : {}),
        ...(clearResult ? { lastOverResult: null } : {}),
      };
    }),

  setOverResult: (result) =>
    set((state) => {
      // Ignore delayed over results from an earlier cycle or innings.
      if (
        state.scoreboard &&
        isOverResultStale(result, state.scoreboard.cycle, state.scoreboard.inningsNumber)
      ) {
        return state;
      }
      return { lastOverResult: result };
    }),

  setMyPredictionState: (payload) =>
    set((state) => {
      const isFresh = isWindowNewerOrEqual(payload.lastSeq, state.predictionSyncSeq);
      if (!isFresh) {
        // Keep newer WebSocket eligibility; only merge user predictions (and server mode flag) from REST.
        return {
          myPredictions: payload.predictions,
          ...(typeof payload.allowFutureOvers === 'boolean'
            ? { allowFutureOvers: payload.allowFutureOvers }
            : {}),
          ...(payload.totalOvers ? { totalOvers: payload.totalOvers } : {}),
        };
      }
      const clearResult = isOverResultStale(state.lastOverResult, payload.cycle, payload.innings);
      return {
        eligiblePrediction:
          payload.eligibleOver !== null
            ? { cycle: payload.cycle, innings: payload.innings, over: payload.eligibleOver }
            : null,
        lockedOver:
          payload.lockedOver !== null
            ? { cycle: payload.cycle, innings: payload.innings, over: payload.lockedOver }
            : null,
        totalOvers: payload.totalOvers || state.totalOvers,
        ...(typeof payload.allowFutureOvers === 'boolean'
          ? { allowFutureOvers: payload.allowFutureOvers }
          : {}),
        predictionSyncSeq:
          payload.lastSeq !== undefined
            ? Math.max(state.predictionSyncSeq, payload.lastSeq)
            : state.predictionSyncSeq,
        myPredictions: payload.predictions,
        ...(clearResult ? { lastOverResult: null } : {}),
      };
    }),

  upsertMyPrediction: (prediction) =>
    set((state) => {
      const idx = state.myPredictions.findIndex(
        (p) =>
          p.cycle === prediction.cycle &&
          p.innings === prediction.innings &&
          p.over === prediction.over,
      );
      if (idx === -1) {
        return { myPredictions: [...state.myPredictions, prediction] };
      }
      const next = [...state.myPredictions];
      next[idx] = prediction;
      return { myPredictions: next };
    }),

  clearMyPredictions: () => set({ myPredictions: [] }),

  setLeaderboard: (cycle, entries) =>
    set({
      leaderboardCycle: cycle,
      leaderboard: entries,
      leaderboardLoading: false,
      leaderboardError: null,
    }),

  setLeaderboardLoading: (loading) => set({ leaderboardLoading: loading }),

  setLeaderboardError: (error) =>
    set({
      leaderboardLoading: false,
      leaderboardError: error,
    }),

  setChatHistory: (messages, nextCursor, hasMore) =>
    set((state) => {
      // Merge newest history with any already-received live WS messages, deduplicated by id.
      const byId = new Map<string, ChatMessageItem>();
      for (const m of messages) byId.set(m.id, m);
      for (const m of state.chatMessages) byId.set(m.id, m);
      const merged = [...byId.values()].sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      );
      return {
        chatMessages: merged,
        chatNextCursor: nextCursor,
        chatHasMore: hasMore,
        chatLoading: false,
        chatError: null,
      };
    }),

  prependChatHistory: (olderMessages, nextCursor, hasMore) =>
    set((state) => {
      const existingIds = new Set(state.chatMessages.map((m) => m.id));
      const uniqueOlder = olderMessages.filter((m) => !existingIds.has(m.id));
      return {
        chatMessages: [...uniqueOlder, ...state.chatMessages],
        chatNextCursor: nextCursor,
        chatHasMore: hasMore,
        chatLoading: false,
      };
    }),

  appendChatMessage: (message) =>
    set((state) => {
      if (state.chatMessages.some((m) => m.id === message.id)) {
        return state;
      }
      return {
        chatMessages: [...state.chatMessages, message],
      };
    }),

  setChatLoading: (loading) => set({ chatLoading: loading }),

  setChatError: (error) =>
    set({
      chatLoading: false,
      chatError: error,
    }),

  applyBallCommentary: (ballSeq, commentary, source = null) =>
    set((state) => {
      const idx = state.balls.findIndex((b) => b.seq === ballSeq);
      if (idx === -1) {
        return state;
      }
      const existing = state.balls[idx]!;
      // Avoid duplicate/redundant updates if the same commentary is already attached.
      if (existing.commentary === commentary && existing.commentarySource === source) {
        return state;
      }
      const nextBalls = [...state.balls];
      nextBalls[idx] = {
        ...existing,
        commentary,
        commentarySource: source ?? existing.commentarySource ?? null,
      };
      return { balls: nextBalls };
    }),

  hydrateRecentCommentary: (items) =>
    set((state) => {
      if (items.length === 0 || state.balls.length === 0) {
        return state;
      }
      const lookup = new Map(
        items.filter((i) => i.commentary).map((i) => [i.seq, i]),
      );
      if (lookup.size === 0) {
        return state;
      }
      let changed = false;
      const nextBalls = state.balls.map((ball) => {
        const hit = lookup.get(ball.seq);
        if (hit && hit.commentary && hit.commentary !== ball.commentary) {
          changed = true;
          return {
            ...ball,
            commentary: hit.commentary,
            commentarySource: hit.commentarySource ?? ball.commentarySource ?? null,
          };
        }
        return ball;
      });
      return changed ? { balls: nextBalls } : state;
    }),

  setInningsSummaries: (summaries) => set({ inningsSummaries: summaries }),

  upsertInningsSummary: (summary) =>
    set((state) => {
      const idx = state.inningsSummaries.findIndex(
        (s) => s.cycle === summary.cycle && s.inningsNumber === summary.inningsNumber,
      );
      if (idx === -1) {
        return { inningsSummaries: [...state.inningsSummaries, summary] };
      }
      const next = [...state.inningsSummaries];
      next[idx] = summary;
      return { inningsSummaries: next };
    }),

  setCachedScorecardFallback: (payload) =>
    set((state) => {
      if (state.scoreboard && state.scoreboard.lastSeq >= payload.lastSeq) {
        return state;
      }
      return {
        scoreboard: payload.scoreboard,
        balls: state.balls.length > 0 ? state.balls : payload.balls,
        lastSeq: Math.max(state.lastSeq, payload.lastSeq),
        isShowingCachedScorecard: true,
        cachedUpdatedAt: payload.updatedAt,
      };
    }),

  clearCachedScorecardBanner: () =>
    set({
      isShowingCachedScorecard: false,
      cachedUpdatedAt: null,
    }),
}));
