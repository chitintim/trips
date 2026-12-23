import { useBookings } from '../../../lib/queries/useBookings'
import { useTodos } from '../../../lib/queries/useTodos'
import { organiserOnlyTodos } from '../../../lib/todos/computeTodos'
import { tripZone } from '../../../lib/time'
import { upcomingCancellationDeadlines } from '../../organizer/lib/blockers'
import { isUrgentRow, organisingList } from './organisingList'
import type { Trip } from '../../../types'

/** Live bookings whose free cancellation ends within 7 days, as the Organising list and "Where you stand" read them. */
export function cancellationsSoon(trip: Trip, bookings: Parameters<typeof upcomingCancellationDeadlines>[0]) {
  const titles = new Map(bookings.map((b) => [b.id, b.title]))
  return upcomingCancellationDeadlines(bookings, Date.now(), undefined, tripZone(trip)).map((d) => ({
    bookingId: d.entityId as string,
    title: titles.get(d.entityId as string) ?? 'A booking',
    deadline: d.deadline as string,
  }))
}

/** The organiser's job that is due within 3 days, for "Where you stand" when they have nothing of their own to do. Only for a live trip. */
export function useUrgentOrganiserRow(trip: Trip, enabled: boolean, omit: ReadonlyArray<string>) {
  const { todos } = useTodos(trip.id)
  const { data: bookings = [] } = useBookings(trip.id)
  if (!enabled) return null
  const now = Date.now()
  const rows = organisingList({ deadlines: cancellationsSoon(trip, bookings), todos: organiserOnlyTodos(todos), winningDates: null, stage: null, waitingPeople: 0, readOnly: false, now, zone: tripZone(trip) })
  return rows.find((r) => isUrgentRow(r, now) && !omit.includes(r.id)) ?? null
}
