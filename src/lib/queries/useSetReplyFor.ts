/**
 * An organiser writes down the reply somebody gave them in person or in the chat (database function `set_reply_for`, 20261224120000).
 * It is recorded as done by the organiser (`reply_set_by` / `reply_set_at` on the person's row) and the person can change it.
 *
 * `available` is true for an organiser once those columns are in the participants the app has already read. Nothing calls the function to find out,
 * so against a database without the migration nothing is offered.
 */
import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { callRpc } from '../callRpc'
import { queryKeys } from './queryKeys'
import { useCurrentUserRow, useParticipants } from './useTrip'

export type ReplyForSomeone = 'confirmed' | 'interested' | 'declined'

export interface UseSetReplyForResult {
  available: boolean
  /** Resolves the reply the database stored: a full trip turns "confirmed" into "waitlist". */
  setReply: (userId: string, reply: ReplyForSomeone, note?: string) => Promise<ReplyForSomeone | 'waitlist'>
}

export function useSetReplyFor(tripId: string | undefined): UseSetReplyForResult {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const { data: participants } = useParticipants(tripId)
  const { data: userRow } = useCurrentUserRow(user?.id)
  const mine = participants?.find((p) => p.user_id === user?.id)
  const organiser = mine?.role === 'organizer' || userRow?.role === 'admin'
  const available = organiser && !!participants?.some((p) => 'reply_set_by' in p)

  const setReply = useCallback<UseSetReplyForResult['setReply']>(
    async (userId, reply, note) => {
      const id = tripId as string
      const { data, error } = await callRpc<ReplyForSomeone | 'waitlist'>('set_reply_for', {
        p_trip_id: id,
        p_user_id: userId,
        p_status: reply,
        p_note: note?.trim() || null,
      })
      // refused or not, what is on screen may be out of date: the person may just have answered
      await Promise.all(
        [queryKeys.participants(id), queryKeys.confirmationSummary(id), queryKeys.activityFeed(id)].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
      )
      if (error) throw Object.assign(new Error(error.message), { hint: error.hint, code: error.code })
      return data as ReplyForSomeone | 'waitlist'
    },
    [queryClient, tripId]
  )

  return { available, setReply }
}
