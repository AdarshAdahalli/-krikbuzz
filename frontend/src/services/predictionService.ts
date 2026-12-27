import type { CreatePredictionRequest } from '@krikbuzz/shared';
import type {
  FanPredictionHistoryResponse,
  LeaderboardRow,
  UserPredictionRecord,
} from '../types/match';
import { apiClient } from './apiClient';

export interface MyPredictionStateResponse {
  matchId: string;
  cycle: number;
  innings: number;
  eligibleOver: number | null;
  lockedOver: number | null;
  totalOvers?: number;
  currentOver?: number;
  ballsInCurrentOver?: number;
  lastSeq?: number;
  allowFutureOvers?: boolean;
  predictions: UserPredictionRecord[];
}

export interface LeaderboardResponse {
  matchId: string;
  cycle: number;
  entries: LeaderboardRow[];
}

export async function submitMatchPrediction(
  matchId: string,
  payload: CreatePredictionRequest,
): Promise<UserPredictionRecord> {
  const response = await apiClient.post<{ prediction: UserPredictionRecord }>(
    `/matches/${encodeURIComponent(matchId)}/predictions`,
    payload,
  );
  return response.data.prediction;
}

export async function fetchMyPredictionState(
  matchId: string,
): Promise<MyPredictionStateResponse> {
  const response = await apiClient.get<MyPredictionStateResponse>(
    `/matches/${encodeURIComponent(matchId)}/predictions/me`,
  );
  return response.data;
}

export async function fetchMatchLeaderboard(matchId: string): Promise<LeaderboardResponse> {
  const response = await apiClient.get<LeaderboardResponse>(
    `/matches/${encodeURIComponent(matchId)}/leaderboard`,
  );
  return response.data;
}

export async function fetchFanPredictionHistory(
  matchId: string,
  userId: string,
): Promise<FanPredictionHistoryResponse> {
  const response = await apiClient.get<FanPredictionHistoryResponse>(
    `/matches/${encodeURIComponent(matchId)}/leaderboard/${encodeURIComponent(userId)}/history`,
  );
  return response.data;
}
