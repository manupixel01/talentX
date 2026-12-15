import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';

export interface PendingCounts {
  studentAccountRequests: number;
  withdrawalRequests: number;
  total: number;
}

export function usePendingCounts() {
  return useQuery<PendingCounts>({
    queryKey: ['pending-counts'],
    queryFn: async () => (await api.get('/dashboard/pending-counts')).data,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}
