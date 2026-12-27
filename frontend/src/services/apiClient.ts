import axios from 'axios';
import { appConfig } from '../config/env';
import { useAuthStore } from '../store/useAuthStore';

export const apiClient = axios.create({
  baseURL: appConfig.apiUrl,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;
      const requestUrl = error.config?.url ?? '';
      const isAuthCredentialEndpoint =
        requestUrl.includes('/auth/login') || requestUrl.includes('/auth/signup');
      const errorCode = (
        error.response?.data as { error?: { code?: string } } | undefined
      )?.error?.code;

      if (
        status === 401 &&
        !isAuthCredentialEndpoint &&
        useAuthStore.getState().token !== null
      ) {
        const message =
          errorCode === 'TOKEN_EXPIRED'
            ? 'Your session has expired. Please log in again.'
            : 'Your session is no longer valid. Please log in again.';
        useAuthStore.getState().clearSession(message);
      }
    }
    return Promise.reject(error);
  },
);
