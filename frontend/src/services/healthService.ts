import { healthResponseSchema, type HealthResponse } from '@krikbuzz/shared';
import { apiClient } from './apiClient';

export async function fetchBackendHealth(): Promise<HealthResponse> {
  const response = await apiClient.get<unknown>('/health');
  return healthResponseSchema.parse(response.data);
}
