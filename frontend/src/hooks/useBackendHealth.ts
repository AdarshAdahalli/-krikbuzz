import { useQuery } from '@tanstack/react-query';
import { fetchBackendHealth } from '../services/healthService';

export type BackendConnectionState = 'checking' | 'online' | 'offline';

export function useBackendHealth() {
  const query = useQuery({
    queryKey: ['backend-health'],
    queryFn: fetchBackendHealth,
    retry: 1,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    staleTime: 5_000,
  });

  let connectionState: BackendConnectionState = 'checking';
  if (query.isSuccess && query.data.status === 'ok') {
    connectionState = 'online';
  } else if (query.isError) {
    connectionState = 'offline';
  }

  return {
    ...query,
    connectionState,
  };
}
