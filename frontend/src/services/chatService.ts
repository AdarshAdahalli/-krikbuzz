import axios from 'axios';
import type { ChatMessageItem } from '../types/match';
import { apiClient } from './apiClient';

export interface ChatHistoryResponse {
  matchId: string;
  messages: ChatMessageItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export async function fetchChatHistory(
  matchId: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<ChatHistoryResponse> {
  const params = new URLSearchParams();
  if (options.limit) params.set('limit', String(options.limit));
  if (options.cursor) params.set('cursor', options.cursor);
  const query = params.toString();
  const response = await apiClient.get<ChatHistoryResponse>(
    `/matches/${encodeURIComponent(matchId)}/chat${query ? `?${query}` : ''}`,
  );
  return response.data;
}

export async function sendChatMessage(matchId: string, text: string): Promise<ChatMessageItem> {
  const response = await apiClient.post<{ message: ChatMessageItem }>(
    `/matches/${encodeURIComponent(matchId)}/chat`,
    { text },
  );
  return response.data.message;
}

export function extractRetryAfterSeconds(err: unknown): number | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 429) {
    return null;
  }
  const bodyDetails = (
    err.response?.data as { error?: { details?: { retryAfterSeconds?: number } } } | undefined
  )?.error?.details?.retryAfterSeconds;
  if (typeof bodyDetails === 'number' && bodyDetails > 0) {
    return Math.ceil(bodyDetails);
  }
  const headerVal = err.response?.headers?.['retry-after'] as string | undefined;
  const parsed = headerVal ? Number.parseInt(headerVal, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
}
