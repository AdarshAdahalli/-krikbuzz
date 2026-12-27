export const appConfig = {
  apiUrl: (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:5000/api',
  wsUrl: (import.meta.env.VITE_WS_URL as string | undefined) ?? 'ws://localhost:5000/ws',
  appName: 'Krikbuzz Live',
} as const;
