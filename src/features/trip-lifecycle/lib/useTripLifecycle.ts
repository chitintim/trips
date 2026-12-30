import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { callRpc } from '../../../lib/callRpc'
import { queryKeys } from '../../../lib/queries/queryKeys'
import type { DeleteCheck, LeaveCheck } from './lifecycle'
import { tripKeys } from './tripGone'

/** Throws the database's refusal as it came (message + hint), so friendlyError words it. */
async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await callRpc<T>(fn, args)
  if (error) throw error
  return data as T
}

export function useSetTripArchived(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (archived: boolean) => rpc('set_trip_archived', { p_trip_id: tripId, p_archived: archived }),
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: queryKeys.trip(tripId) }), qc.invalidateQueries({ queryKey: queryKeys.trips() })]),
  })
}

export function useSetTripHidden() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ tripId, hidden }: { tripId: string; hidden: boolean }) => rpc('set_trip_hidden', { p_trip_id: tripId, p_hidden: hidden }),
    onSuccess: (_d, { tripId }) =>
      Promise.all([qc.invalidateQueries({ queryKey: queryKeys.participants(tripId) }), qc.invalidateQueries({ queryKey: queryKeys.trips() })]),
  })
}

export function useLeaveCheck(tripId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['leaveCheck', tripId] as const,
    queryFn: () => rpc<LeaveCheck>('trip_leave_check', { p_trip_id: tripId }),
    enabled,
    staleTime: 0,
    gcTime: 0,
  })
}

export function useDeleteCheck(tripId: string) {
  return useQuery({
    queryKey: ['deleteCheck', tripId] as const,
    queryFn: () => rpc<DeleteCheck>('trip_delete_check', { p_trip_id: tripId }),
    staleTime: 0,
    gcTime: 0,
  })
}

/**
 * After leaving or deleting: reads of the trip that are on their way are dropped, it is taken off the list and the list is read again (not waited for).
 * The trip's cached data goes only once its screen is down (`useTripGone`): removed or invalidated under a screen that is still up, it is asked for again,
 * and the database's "no such row" is recorded as a browser error.
 */
function useForgetTrip(tripId: string) {
  const qc = useQueryClient()
  return async () => {
    await Promise.all(tripKeys(tripId).map((queryKey) => qc.cancelQueries({ queryKey })))
    qc.setQueryData<Array<{ id: string }>>(queryKeys.trips(), (rows) => rows?.filter((t) => t.id !== tripId))
    void qc.invalidateQueries({ queryKey: queryKeys.trips() })
  }
}

export function useLeaveTrip(tripId: string) {
  const forget = useForgetTrip(tripId)
  return useMutation({ mutationFn: () => rpc('leave_trip', { p_trip_id: tripId }), onSuccess: forget })
}

export function useDeleteTrip(tripId: string) {
  const forget = useForgetTrip(tripId)
  return useMutation({
    mutationFn: ({ name, testOverride }: { name: string; testOverride: boolean }) =>
      rpc('delete_trip', { p_trip_id: tripId, p_confirm_name: name, p_test_override: testOverride }),
    onSuccess: forget,
  })
}

export function useSetTestAccount() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, isTest }: { userId: string; isTest: boolean }) => rpc('set_user_test_flag', { p_user_id: userId, p_is_test: isTest }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['adminUsers'] }), qc.invalidateQueries({ queryKey: ['test-accounts'] })]),
  })
}
