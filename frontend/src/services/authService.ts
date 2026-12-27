import axios from 'axios';
import {
  authResponseSchema,
  type APIError,
  type AuthResponse,
  type LoginRequest,
  type SignupRequest,
} from '@krikbuzz/shared';
import { apiClient } from './apiClient';

export async function signup(payload: SignupRequest): Promise<AuthResponse> {
  const response = await apiClient.post<unknown>('/auth/signup', payload);
  return authResponseSchema.parse(response.data);
}

export async function login(payload: LoginRequest): Promise<AuthResponse> {
  const response = await apiClient.post<unknown>('/auth/login', payload);
  return authResponseSchema.parse(response.data);
}

export function extractApiErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const body = err.response?.data as Partial<APIError> | undefined;
    if (body?.error?.message) {
      return body.error.message;
    }
    if (err.code === 'ERR_NETWORK') {
      return 'Unable to reach the server. Please check that the backend is running.';
    }
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}
