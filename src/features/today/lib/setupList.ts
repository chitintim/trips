/** "Set up the trip": whether it shows, and its rows. The rows tick themselves from the trip's data; nothing here is a to-do. */
import { useSyncExternalStore } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useBookings } from '../../../lib/queries/useBookings'
import { useSections } from '../../../lib/queries/usePlanning'
import { useParticipants } from '../../../lib/queries/useTrip'
import { isIdeasBucket } from '../../../lib/ideasBucket'
import { diffDays, useTripToday } from '../../../lib/time'
import { offerable } from '../../../lib/deletedMember'
import { isTripFinished } from '../../../lib/answers/answers'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import type { Trip } from '../../../types'

/** The list goes this many days before the trip starts, or at its first booking, whichever comes first. */
export const SETUP_UNTIL_DAYS = 14

export type SetupKey = 'ask' | 'places' | 'replyBy' | 'invite' | 'question'

export interface SetupRow {
  key: SetupKey
  title: string
  meta?: string
  done: boolean
}

export interface SetupFacts {
  asking: boolean
  places: number | null
  replyBy: boolean
  /** People on the trip, and how many of them are coming. */
  people: number
  taken: number
  questions: number
}

export function setupRows(f: SetupFacts): SetupRow[] {
  const places = f.places && f.places > 0 ? f.places : null
  const free = places === null ? 0 : Math.max(0, places - f.taken)
  const more = f.people >= 2 && free > 0
  return [
    { key: 'ask', title: "Ask people if they're coming", done: f.asking },
    { key: 'places', title: 'Say how many places there are', meta: places ? `${places} ${places === 1 ? 'place' : 'places'}` : undefined, done: places !== null },
    { key: 'replyBy', title: 'Set a reply-by date', done: f.replyBy },
    { key: 'invite', title: more ? 'Invite more people' : 'Invite people', meta: more ? `${free} ${free === 1 ? 'place' : 'places'} free` : undefined, done: f.people >= 2 && !more },
    { key: 'question', title: 'Ask the first question', done: f.questions > 0 },
  ]
}

// ---- "Hide this", remembered on this device ----------------------------------------------------------------------------------------------------------------

export const setupHiddenKey = (userId: string, tripId: string) => `trips.setup-hidden:${userId}:${tripId}`

const listeners = new Set<() => void>()
/** For where the device will not store it (private mode): hidden until the page is closed. */
const hiddenHere = new Set<string>()

function readHidden(key: string): boolean {
  if (hiddenHere.has(key)) return true
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

export function hideSetupList(userId: string, tripId: string) {
  const key = setupHiddenKey(userId, tripId)
  try {
    localStorage.setItem(key, '1')
  } catch {
    hiddenHere.add(key)
  }
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** The rows to draw, or null when the list is not for this person, trip or moment. */
export function useSetupList(trip: Trip): SetupRow[] | null {
  const { user } = useAuth()
  const { canManageTrip } = useTripPermissions(trip)
  const { data: people } = useParticipants(trip.id)
  const { data: sections } = useSections(trip.id)
  const { data: bookings } = useBookings(trip.id)
  const today = useTripToday(trip)
  const key = setupHiddenKey(user?.id ?? '', trip.id)
  const hidden = useSyncExternalStore(subscribe, () => readHidden(key))

  if (!canManageTrip || hidden || !people || !sections || !bookings) return null
  if (tripWriteState(trip).readOnly || isTripFinished(trip)) return null
  if ((diffDays(today, trip.start_date) ?? 0) <= SETUP_UNTIL_DAYS) return null
  if (bookings.some((b) => b.status !== 'cancelled')) return null
  // While this person is still asked "Are you coming?", Today is that question and nothing sits above it.
  const me = people.find((p) => p.user_id === user?.id)
  if (trip.confirmation_enabled === true && me && (me.confirmation_status ?? 'pending') === 'pending') return null

  const here = offerable(people)
  const rows = setupRows({
    asking: trip.confirmation_enabled === true,
    places: trip.capacity_limit ?? null,
    replyBy: !!trip.confirmation_deadline,
    people: here.length,
    taken: here.filter((p) => p.confirmation_status === 'confirmed').length,
    questions: sections.filter((s) => !isIdeasBucket(s)).length,
  })
  return rows.every((r) => r.done) ? null : rows
}

/** Whether Today shows "Set up the trip". While it does, Organising leaves out the rows it covers (invite, first question). */
export function useSetupListShown(trip: Trip): boolean {
  return useSetupList(trip) !== null
}
