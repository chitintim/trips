import { useQuery } from '@tanstack/react-query'
import { fetchAdminHealth } from './health'

/** `enabled` must be the site-admin check; other people never call the RPC (it refuses them anyway). Refreshes every minute while the tab is open. */
export function useAdminHealth(enabled: boolean) {
  return useQuery({
    queryKey: ['adminHealth'] as const,
    queryFn: () => fetchAdminHealth(),
    enabled,
    staleTime: 30_000,
    refetchInterval: enabled ? 60_000 : false,
    retry: false,
  })
}
