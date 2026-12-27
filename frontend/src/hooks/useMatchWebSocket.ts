import { useEffect } from 'react';
import type { PredictionBucket } from '@krikbuzz/shared';
import { appConfig } from '../config/env';
import { apiClient } from '../services/apiClient';
import { fetchChatHistory } from '../services/chatService';
import { fetchMatchLeaderboard, fetchMyPredictionState } from '../services/predictionService';
import { useAuthStore } from '../store/useAuthStore';
import { useMatchStore } from '../store/useMatchStore';
import type {
  ChatMessageItem,
  InningsSummaryItem,
  LeaderboardRow,
  LiveBall,
  LiveScoreboard,
} from '../types/match';
import {
  loadPublicScorecardCache,
  savePublicScorecardCache,
} from '../utils/offlineScorecardCache';

export function computeReconnectDelayMs(attempt: number, random: () => number = Math.random): number {
  const baseMs = Math.min(30_000, 500 * Math.pow(2, attempt));
  const jitter = 0.75 + random() * 0.5;
  return Math.round(baseMs * jitter);
}

interface WsIncomingMessage {
  type: string;
  seq?: number;
  code?: string;
  scoreboard?: LiveScoreboard;
  lastSeq?: number;
  cycle?: number;
  innings?: number;
  over?: number;
  totalRuns?: number;
  winningBucket?: PredictionBucket;
  entries?: LeaderboardRow[];
  message?: ChatMessageItem | string;
  ballSeq?: number;
  commentary?: string;
  source?: string;
  summary?: InningsSummaryItem;
  isReplay?: boolean;
}

export function buildMatchWebSocketUrl(baseUrl: string, matchId: string, sinceSeq: number): string {
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}matchId=${encodeURIComponent(matchId)}&since=${sinceSeq}`;
}

const inFlightRefresh = new Map<string, Promise<void>>();

export async function refreshMatchSideState(matchId: string): Promise<void> {
  const existing = inFlightRefresh.get(matchId);
  if (existing) {
    return existing;
  }

  const run = (async () => {
    const store = useMatchStore.getState();
    const lastSeq = store.lastSeq;
    const hasToken = Boolean(useAuthStore.getState().token);

    const tasks: Array<Promise<unknown>> = [
      fetchMatchLeaderboard(matchId)
        .then((lb) => {
          useMatchStore.getState().setLeaderboard(lb.cycle, lb.entries);
        })
        .catch(() => {
          useMatchStore.getState().setLeaderboardError('Unable to load leaderboard');
        }),
      fetchChatHistory(matchId, { limit: 50 })
        .then((chat) => {
          useMatchStore.getState().setChatHistory(chat.messages, chat.nextCursor, chat.hasMore);
        })
        .catch(() => {
          useMatchStore.getState().setChatError('Unable to load chat history');
        }),
      apiClient
        .get<{ summaries: InningsSummaryItem[] }>(
          `/matches/${encodeURIComponent(matchId)}/summaries`,
        )
        .then((res) => {
          if (Array.isArray(res.data.summaries)) {
            useMatchStore.getState().setInningsSummaries(res.data.summaries);
          }
        })
        .catch(() => {
          // Non-fatal innings summary hydration failure.
        }),
    ];

    if (lastSeq > 0) {
      const since = Math.max(0, lastSeq - 40);
      tasks.push(
        apiClient
          .get<{ balls: LiveBall[] }>(
            `/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
          )
          .then((res) => {
            useMatchStore.getState().hydrateRecentCommentary(res.data.balls);
          })
          .catch(() => {
            // Non-fatal commentary hydration failure.
          }),
      );
    }

    if (hasToken) {
      tasks.push(
        fetchMyPredictionState(matchId)
          .then((predState) => {
            useMatchStore.getState().setMyPredictionState(predState);
          })
          .catch(() => {
            // Expired token handled centrally by Axios interceptor.
          }),
      );
    }

    await Promise.allSettled(tasks);
  })();

  inFlightRefresh.set(matchId, run);
  try {
    await run;
  } finally {
    if (inFlightRefresh.get(matchId) === run) {
      inFlightRefresh.delete(matchId);
    }
  }
}

export function useMatchWebSocket(matchId: string) {
  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    let syncedOnCurrentSocket = false;
    let replayBuffer: LiveBall[] = [];

    const store = useMatchStore.getState();
    store.resetMatch(matchId);

    // Pre-hydrate cached public scorecard when opening offline so the fan sees the last synced score.
    if (!navigator.onLine) {
      void loadPublicScorecardCache(matchId).then((cached) => {
        if (!disposed && cached) {
          useMatchStore.getState().setCachedScorecardFallback({
            scoreboard: cached.scoreboard,
            balls: cached.recentBalls,
            lastSeq: cached.lastSeq,
            updatedAt: cached.updatedAt,
          });
        }
      });
    }

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const scheduleReconnect = (reason: 'reconnecting' | 'offline' = 'reconnecting') => {
      if (disposed) {
        return;
      }
      clearReconnectTimer();
      if (!navigator.onLine) {
        useMatchStore.getState().setConnectionStatus('offline', 'Waiting for network connection');
        return;
      }
      useMatchStore.getState().setConnectionStatus(reason, null);
      const delay = computeReconnectDelayMs(attempt);
      attempt += 1;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };

    const connect = () => {
      if (disposed) {
        return;
      }
      if (!navigator.onLine) {
        useMatchStore.getState().setConnectionStatus('offline', 'Waiting for network connection');
        return;
      }

      syncedOnCurrentSocket = false;
      replayBuffer = [];
      const sinceSeq = useMatchStore.getState().lastSeq;
      const wsUrl = buildMatchWebSocketUrl(appConfig.wsUrl, matchId, sinceSeq);
      useMatchStore
        .getState()
        .setConnectionStatus(attempt === 0 && sinceSeq === 0 ? 'connecting' : 'reconnecting', null);

      try {
        socket = new WebSocket(wsUrl);
      } catch (err) {
        useMatchStore
          .getState()
          .setConnectionStatus(
            'error',
            err instanceof Error ? err.message : 'Failed to open WebSocket connection',
          );
        scheduleReconnect('reconnecting');
        return;
      }

      const currentSocket = socket;

      currentSocket.onmessage = (event) => {
        if (disposed || currentSocket !== socket) {
          return;
        }
        let parsed: WsIncomingMessage;
        try {
          parsed = JSON.parse(String(event.data)) as WsIncomingMessage;
        } catch {
          return;
        }

        if (parsed.type === 'scoreboard' && parsed.scoreboard) {
          useMatchStore.getState().setScoreboardSnapshot(parsed.scoreboard);
          return;
        }

        if (parsed.type === 'ball' && typeof parsed.seq === 'number') {
          const ball = parsed as unknown as LiveBall;
          // Batch historical replay balls into a single Zustand/React commit on sync_complete
          // so cold loads with thousands of persisted deliveries never freeze the main thread.
          if (!syncedOnCurrentSocket) {
            replayBuffer.push({ ...ball, isReplay: true });
            return;
          }
          const outcome = useMatchStore.getState().applyBallEvent(ball, {
            isReplay: Boolean(parsed.isReplay),
          });
          if (outcome === 'applied') {
            const latestState = useMatchStore.getState();
            if (latestState.scoreboard) {
              void savePublicScorecardCache(
                matchId,
                latestState.scoreboard,
                latestState.balls,
                latestState.lastSeq,
              );
            }
          }
          if (outcome === 'gap') {
            attempt = 0;
            currentSocket.close(4002, 'Sequence gap recovery');
          }
          return;
        }

        if (
          parsed.type === 'prediction_open' &&
          typeof parsed.cycle === 'number' &&
          typeof parsed.innings === 'number' &&
          typeof parsed.over === 'number'
        ) {
          useMatchStore.getState().setPredictionOpen(
            {
              cycle: parsed.cycle,
              innings: parsed.innings,
              over: parsed.over,
            },
            typeof parsed.lastSeq === 'number' ? parsed.lastSeq : undefined,
          );
          return;
        }

        if (
          parsed.type === 'prediction_locked' &&
          typeof parsed.cycle === 'number' &&
          typeof parsed.innings === 'number' &&
          typeof parsed.over === 'number'
        ) {
          useMatchStore.getState().setPredictionLocked(
            {
              cycle: parsed.cycle,
              innings: parsed.innings,
              over: parsed.over,
            },
            typeof parsed.lastSeq === 'number' ? parsed.lastSeq : undefined,
          );
          return;
        }

        if (
          parsed.type === 'over_result' &&
          typeof parsed.cycle === 'number' &&
          typeof parsed.innings === 'number' &&
          typeof parsed.over === 'number' &&
          typeof parsed.totalRuns === 'number' &&
          parsed.winningBucket
        ) {
          useMatchStore.getState().setOverResult({
            cycle: parsed.cycle,
            innings: parsed.innings,
            over: parsed.over,
            totalRuns: parsed.totalRuns,
            winningBucket: parsed.winningBucket,
          });
          if (useAuthStore.getState().token) {
            void fetchMyPredictionState(matchId)
              .then((res) => {
                if (!disposed) useMatchStore.getState().setMyPredictionState(res);
              })
              .catch(() => {});
          }
          return;
        }

        if (
          parsed.type === 'leaderboard_update' &&
          typeof parsed.cycle === 'number' &&
          Array.isArray(parsed.entries)
        ) {
          useMatchStore.getState().setLeaderboard(parsed.cycle, parsed.entries);
          return;
        }

        if (
          parsed.type === 'chat_message' &&
          typeof parsed.message === 'object' &&
          parsed.message !== null
        ) {
          useMatchStore.getState().appendChatMessage(parsed.message);
          return;
        }

        if (
          parsed.type === 'commentary' &&
          typeof parsed.ballSeq === 'number' &&
          typeof parsed.commentary === 'string'
        ) {
          useMatchStore
            .getState()
            .applyBallCommentary(parsed.ballSeq, parsed.commentary, parsed.source ?? null);
          return;
        }

        if (parsed.type === 'innings_summary' && parsed.summary) {
          useMatchStore.getState().upsertInningsSummary(parsed.summary);
          return;
        }

        if (parsed.type === 'sync_complete') {
          if (replayBuffer.length > 0) {
            useMatchStore.getState().applyBallBatch(replayBuffer, { isReplay: true });
            replayBuffer = [];
          }
          syncedOnCurrentSocket = true;
          attempt = 0;
          const s = useMatchStore.getState();
          s.clearCachedScorecardBanner();
          s.setConnectionStatus('live', null);
          if (s.scoreboard) {
            void savePublicScorecardCache(matchId, s.scoreboard, s.balls, s.lastSeq);
          }
          void refreshMatchSideState(matchId);
          return;
        }

        if (parsed.type === 'error') {
          useMatchStore
            .getState()
            .setConnectionStatus(
              'error',
              (typeof parsed.message === 'string' ? parsed.message : undefined) ??
                parsed.code ??
                'Stream error',
            );
        }
      };

      currentSocket.onerror = () => {
        if (disposed || currentSocket !== socket) {
          return;
        }
        useMatchStore.getState().setConnectionStatus('error', 'WebSocket connection error');
      };

      currentSocket.onclose = (event) => {
        if (disposed || currentSocket !== socket) {
          return;
        }
        socket = null;
        if (event.code === 4004 || event.code === 4000) {
          return;
        }
        scheduleReconnect(navigator.onLine ? 'reconnecting' : 'offline');
      };
    };

    const handleOffline = () => {
      if (disposed) {
        return;
      }
      clearReconnectTimer();
      useMatchStore.getState().setConnectionStatus('offline', 'Network disconnected');
      const snap = useMatchStore.getState();
      if (snap.scoreboard) {
        void savePublicScorecardCache(matchId, snap.scoreboard, snap.balls, snap.lastSeq);
      } else {
        void loadPublicScorecardCache(matchId).then((cached) => {
          if (!disposed && cached) {
            useMatchStore.getState().setCachedScorecardFallback({
              scoreboard: cached.scoreboard,
              balls: cached.recentBalls,
              lastSeq: cached.lastSeq,
              updatedAt: cached.updatedAt,
            });
          }
        });
      }
      if (socket) {
        try {
          socket.close(4001, 'Client offline');
        } catch {
          // Ignore close errors.
        }
        socket = null;
      }
    };

    const handleOnline = () => {
      if (disposed) {
        return;
      }
      attempt = 0;
      clearReconnectTimer();
      if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
        return;
      }
      connect();
    };

    const handleVisibilityChange = () => {
      if (disposed || document.visibilityState !== 'visible') {
        return;
      }
      if (!socket && navigator.onLine) {
        attempt = 0;
        clearReconnectTimer();
        connect();
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    connect();

    return () => {
      disposed = true;
      clearReconnectTimer();
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (socket) {
        try {
          socket.close(1000, 'Navigating away');
        } catch {
          // Ignore unmount close errors.
        }
        socket = null;
      }
    };
  }, [matchId]);
}
