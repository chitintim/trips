import { useMutation, useQueryClient } from '@tanstack/react-query'
import { callRpc } from '../../../lib/callRpc'
import { queryKeys } from '../../../lib/queries/queryKeys'

/**
 * Organiser actions on the waitlist, both through database functions (supabase/migrations/20261222140000_people_waitlist_invites.sql):
 *
 *   offer_waitlist_place(trip, person)    writes the 48-hour offer. Refuses unless the person is on the waitlist and a place is really free.
 *                                         The hourly reminder job emails any live offer that has no email yet, so a hand-made offer is told like an automatic one
 *                                         ("Offer sent. They'll get an email within the hour").
 *   withdraw_waitlist_offer(trip, person) takes an offer back without changing anyone's reply.
 *
 * Claiming an offer is the person's own normal answer ("I'm in", see useUpdateConfirmationStatus); the capacity trigger honours it because they hold the offer.
 * No optimistic update: the database decides whether a place is free, so the screen waits for its answer and then refetches.
 */
/** Refresh everything that shows who is on the waitlist and who holds an offer. */
function useRefreshPeople(tripId: string) {
  const queryClient = useQueryClient()
  return () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.participants(tripId) })
    queryClient.invalidateQueries({ queryKey: queryKeys.confirmationSummary(tripId) })
  }
}

export function useOfferWaitlistSpot(tripId: string) {
  const refresh = useRefreshPeople(tripId)
  return useMutation({
    mutationFn: async ({ userId, hours }: { userId: string; hours?: number }) => {
      const { data, error } = await callRpc<{ expires_at?: string }>('offer_waitlist_place', { p_trip_id: tripId, p_user_id: userId, ...(hours ? { p_hours: hours } : {}) })
      if (error) throw new Error(error.message)
      return data
    },
    onSettled: refresh,
  })
}

/** Take an offer back (the person stays on the waitlist, in the same place). */
export function useClearWaitlistOffer(tripId: string) {
  const refresh = useRefreshPeople(tripId)
  return useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await callRpc('withdraw_waitlist_offer', { p_trip_id: tripId, p_user_id: userId })
      if (error) throw new Error(error.message)
    },
    onSettled: refresh,
  })
}
