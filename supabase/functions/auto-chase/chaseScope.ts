// Pure "who/what is still in scope for chasing" predicates, extracted from
// index.ts so they're unit-testable without a service-role client (same
// rationale as ./actionDueDate.ts and ./outstandingTargets.ts).

import { endOfDayInZone, startOfDayInZone } from '../_shared/time/zones.ts'
import { addDays } from '../_shared/time/ymd.ts'
import { tripZone } from '../_shared/time/tripToday.ts'

/**
 * A participant is chaseable when they are active AND have not declined or
 * cancelled. Declined/cancelled people are out of the trip: they must not get
 * vote, action, arrival or claim reminders. (RSVP-pending reminders go to
 * 'pending'/'interested' people, who pass this check.)
 */
export function isChaseableParticipant(p: { active?: boolean | null; confirmation_status?: string | null }): boolean {
  if (p.active === false) return false
  return p.confirmation_status !== 'declined' && p.confirmation_status !== 'cancelled'
}

/**
 * A trip still earns reminders unless it is marked completed or its end date has passed ON THE TRIP'S OWN CLOCK (time_zone, else London).
 * The end date itself still counts, to the last minute of that day.
 */
export function isTripOpenForReminders(trip: { status?: string | null; end_date?: string | null; time_zone?: string | null }, now: Date): boolean {
  if (trip.status === 'trip_completed') return false
  if (trip.end_date) {
    const endsAt = endOfDayInZone(trip.end_date.slice(0, 10), tripZone(trip))
    if (endsAt && endsAt.getTime() < now.getTime()) return false
  }
  return true
}

/** A planning section whose status is 'completed' is closed: nothing left to vote on or pick. */
export function isSectionClosed(section: { status?: string | null }): boolean {
  return section.status === 'completed'
}

/**
 * True when the participant joined AFTER the due day had fully elapsed (on the trip's clock): they must not be sent an "Overdue" email for a
 * deadline that passed before they were on the trip.
 */
export function joinedAfterDueDate(joinedAtIso: string | null | undefined, dueDate: string, zone: string = tripZone(null)): boolean {
  if (!joinedAtIso) return false
  const joined = new Date(joinedAtIso).getTime()
  if (Number.isNaN(joined)) return false
  const dayAfter = startOfDayInZone(addDays(dueDate.slice(0, 10), 1), zone)
  return !!dayAfter && joined >= dayAfter.getTime()
}

/**
 * Which chase families apply to a trip right now. Planning-phase chases
 * (votes, picks, RSVP, arrival details) stop once the trip is finished;
 * money chases (unclaimed items, settlements) never do -- settling up
 * happens exactly after the trip ends.
 */
export function chaseScopes(
  trip: { status?: string | null; end_date?: string | null; time_zone?: string | null },
  now: Date
): { planning: boolean; money: boolean } {
  return { planning: isTripOpenForReminders(trip, now), money: true }
}
