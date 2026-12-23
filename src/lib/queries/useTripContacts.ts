/**
 * What an organiser may know about the people on a trip beyond their names, from the functions of 20261224130000. `available` is false for everybody else, while it
 * loads, and on a database without them: then nothing is drawn and nothing is an error.
 */
import { useCallback } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { callRpc } from '../callRpc'
import { isDeletedMember } from '../deletedMember'
import { queryKeys } from './queryKeys'
import { useCurrentUserRow, useParticipants } from './useTrip'

export interface UseTripEmailsResult {
  available: boolean
  /** The person's address, or null: not joined yet, left, or not known. */
  emailOf: (userId: string) => string | null
  /** False = put on the trip by somebody and has not used the link or said they may come: no emails, no contact details. True while unknown. */
  hasJoined: (userId: string) => boolean
}

/** `get_trip_emails`: everybody on the trip now who is there by their own action, by id. */
export async function fetchTripEmails(tripId: string): Promise<Map<string, string>> {
  const { data, error } = await callRpc<{ user_id: string; email: string }[]>('get_trip_emails', { p_trip_id: tripId })
  if (error || !Array.isArray(data)) throw new Error(error?.message ?? "Couldn't read the addresses")
  return new Map(data.map((r) => [r.user_id, r.email]))
}

/** One row of `get_unplaced_people`: a one-column function answers a plain list of ids. (A named type: scripts/list-client-rpcs.mjs reads no nested generics.) */
type Unplaced = string | { user_id: string }

export async function fetchUnplaced(tripId: string): Promise<string[]> {
  const { data, error } = await callRpc<Unplaced[]>('get_unplaced_people', { p_trip_id: tripId })
  if (error || !Array.isArray(data)) throw new Error(error?.message ?? "Couldn't read who has a place")
  return data.map((r) => (typeof r === 'string' ? r : r.user_id))
}

/** `grant_trip_place`. Rejects with a message to show. */
export async function grantPlace(tripId: string, userId: string): Promise<void> {
  const { error } = await callRpc('grant_trip_place', { p_trip_id: tripId, p_user_id: userId })
  if (!error) return
  const words =
    error.code === 'PGRST202' || error.code === '42883'
      ? "This isn't switched on yet."
      : error.hint === 'not_organizer'
        ? 'Only an organiser can give somebody a place.'
        : error.hint === 'not_on_trip'
          ? 'That person is no longer on this trip.'
          : "Couldn't give them a place. Try again."
  throw Object.assign(new Error(words), { hint: error.hint })
}

/** `get_trip_emails`: organisers of the trip and site admins. Nobody else even asks. */
export function useTripEmails(tripId: string | undefined): UseTripEmailsResult {
  const { user } = useAuth()
  const { data: people } = useParticipants(tripId)
  const { data: me } = useCurrentUserRow(user?.id)
  const mayAsk = !!user && (me?.role === 'admin' || !!people?.some((p) => p.user_id === user.id && p.role === 'organizer'))
  // who was on the trip when the question was asked: somebody added since is unknown, not "hasn't joined"
  const asked = (people ?? []).filter((p) => !isDeletedMember(p)).map((p) => p.user_id).sort()

  const { data } = useQuery({
    queryKey: [...queryKeys.trip(tripId ?? ''), 'emails', asked],
    enabled: !!tripId && !!people && mayAsk,
    retry: false,
    staleTime: 0,
    placeholderData: keepPreviousData,
    queryFn: async () => ({ tripId, asked: new Set(asked), emails: await fetchTripEmails(tripId as string) }),
  })
  const answer = mayAsk && data?.tripId === tripId ? data : undefined

  return {
    available: !!answer,
    emailOf: (id) => answer?.emails.get(id) ?? null,
    hasJoined: (id) => !answer || !answer.asked.has(id) || answer.emails.has(id),
  }
}

export interface UseUnplacedResult {
  available: boolean
  /** Going, but they took the place themselves after the trip had closed: no codes, booking files or payment details until an organiser gives it. */
  ids: readonly string[]
  /** `grant_trip_place`; organisers only. Rejects with a message to show. */
  give: (userId: string) => Promise<void>
}

const NONE: readonly string[] = []

/** `get_unplaced_people`: organisers see everybody, other people only themselves. */
export function useUnplacedPeople(tripId: string | undefined): UseUnplacedResult {
  const { user } = useAuth()
  const client = useQueryClient()
  const { data } = useQuery({
    queryKey: [...queryKeys.trip(tripId ?? ''), 'unplaced', user?.id],
    enabled: !!tripId && !!user,
    retry: false,
    staleTime: 0,
    queryFn: () => fetchUnplaced(tripId as string),
  })

  const give = useCallback(
    async (userId: string) => {
      try {
        await grantPlace(tripId as string, userId)
      } finally {
        // whatever the answer, somebody else may have changed it meanwhile: read the list, the people and the codes again
        await Promise.all(
          [[...queryKeys.trip(tripId ?? ''), 'unplaced'], queryKeys.participants(tripId ?? ''), [...queryKeys.trip(tripId ?? ''), 'essentials']].map((queryKey) =>
            client.invalidateQueries({ queryKey })
          )
        )
      }
    },
    [client, tripId]
  )

  return { available: !!data, ids: data ?? NONE, give }
}
