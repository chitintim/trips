import { effectiveTripStage } from '../../../lib/tripStage'
import type { Trip } from '../../../types'

/** What the admin Invitations tab shows for one invitation. */
export type InvitationDisplayStatus = 'active' | 'pending_verification' | 'completed' | 'expired'

/**
 * Completed first (an account exists, whatever the dates say), then expired by the clock (the stored status
 * only changes when something runs, so an old code can still say "active"), then whatever the invitation says.
 */
export function invitationDisplayStatus(
  inv: { status?: InvitationDisplayStatus | null; account_user_id?: string | null; expires_at?: string | null },
  now: Date = new Date()
): InvitationDisplayStatus {
  if (inv.account_user_id || inv.status === 'completed') return 'completed'
  if (inv.expires_at && new Date(inv.expires_at).getTime() < now.getTime()) return 'expired'
  return inv.status ?? 'active'
}

/**
 * The admin Trips tab buckets, by the same effective stage the rest of the app uses (a trip stored as
 * "completed" stays past; a trip whose dates are over is past even if nobody marked it).
 * Ongoing: soonest to end first. Upcoming: soonest to start first. Past: most recent first.
 */
export function bucketAndSortTrips<T extends Pick<Trip, 'status' | 'start_date' | 'end_date'>>(
  trips: T[],
  today: Date | string = new Date()
): { ongoing: T[]; upcoming: T[]; past: T[]; ordered: T[] } {
  const stage = (t: T) => effectiveTripStage(t, today)
  const ongoing = trips.filter((t) => stage(t) === 'trip_ongoing').sort((a, b) => a.end_date.localeCompare(b.end_date))
  const past = trips.filter((t) => stage(t) === 'trip_completed').sort((a, b) => b.start_date.localeCompare(a.start_date))
  const upcoming = trips
    .filter((t) => stage(t) !== 'trip_ongoing' && stage(t) !== 'trip_completed')
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
  return { ongoing, upcoming, past, ordered: [...ongoing, ...upcoming, ...past] }
}
