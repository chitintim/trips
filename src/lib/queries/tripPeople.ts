/**
 * The names and pictures of everybody who has ever been on a trip (`get_trip_people`). Once the `users` table is locked down, the row embedded beside an expense,
 * a vote or a note is empty for somebody who has left: their name comes from here, so that money history keeps it. Asked only when a row came back without its
 * person, once for the trip, and never an error: somebody who cannot be named is "Someone".
 */
import { callRpc } from '../callRpc'
import { sharedRead } from './sharedRead'
import type { User } from '../../types'

interface TripPersonRow {
  user_id: string
  full_name: string | null
  first_name: string | null
  last_name: string | null
  avatar_url: string | null
  avatar_data: unknown
}

/** What a deleted account is renamed to (the database does it). The function does not say `deleted_at`, and such a person must never be offered in a picker. */
const DELETED_NAME = 'Deleted member'

function person(id: string, row: TripPersonRow | undefined): User {
  return {
    id,
    full_name: row?.full_name ?? null,
    first_name: row?.first_name ?? null,
    last_name: row?.last_name ?? null,
    avatar_url: row?.avatar_url ?? null,
    avatar_data: row?.avatar_data ?? null,
    deleted_at: row?.full_name === DELETED_NAME ? new Date(0).toISOString() : null,
  } as unknown as User
}

function readTripPeople(tripId: string): Promise<Map<string, TripPersonRow>> {
  return sharedRead(`tripPeople:${tripId}`, async () => {
    const { data } = await callRpc<TripPersonRow[]>('get_trip_people', { p_trip_id: tripId })
    return new Map((Array.isArray(data) ? data : []).map((r) => [r.user_id, r]))
  })
}

/** A row that should carry a person: the row, the property that holds them, and whose id it is. */
export type PersonSlot = readonly [row: object, key: string, userId: string | null | undefined]

/** Puts a person wherever one is missing. Rows are changed in place (they have just been read). */
export async function fillMissingPeople(tripId: string, slots: PersonSlot[]): Promise<void> {
  const missing = slots.filter(([row, key, id]) => !!id && !(row as Record<string, unknown>)[key])
  if (missing.length === 0) return
  const people = await readTripPeople(tripId)
  for (const [row, key, id] of missing) (row as Record<string, unknown>)[key] = person(id as string, people.get(id as string))
}
