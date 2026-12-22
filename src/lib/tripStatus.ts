import { todayLocal } from './time/tripToday'
import { diffDays } from './time/ymd'
import { Database } from '../types/database.types'

export type TripStatus = Database['public']['Enums']['trip_status']

export type BadgeVariant = 'info' | 'success' | 'warning' | 'error' | 'neutral'

/**
 * confirmation_enabled is a nullable boolean (default NULL on the trips
 * table). NULL and false both mean "off" -- only an explicit `true` (what
 * ConfirmationSettingsSheet writes when the organizer flips the toggle on)
 * means confirmation tracking is active. Every RSVP/confirmation-status UI
 * site should gate through this helper rather than re-deriving the check.
 */
export function isConfirmationEnabled(trip: { confirmation_enabled: boolean | null } | null | undefined): boolean {
  return trip?.confirmation_enabled === true
}

/**
 * Get badge variant for a trip status
 */
export function getTripStatusBadgeVariant(status: TripStatus): BadgeVariant {
  switch (status) {
    case 'gathering_interest':
      return 'warning' // Yellow - early stages
    case 'confirming_participants':
      return 'warning' // Yellow - still gathering commitments
    case 'booking_details':
      return 'info' // Blue - actively planning/booking
    case 'booked_awaiting_departure':
      return 'success' // Green - ready to go!
    case 'trip_ongoing':
      return 'info' // Blue - happening now
    case 'trip_completed':
      return 'neutral' // Gray - all done
    default:
      return 'neutral'
  }
}

/**
 * Get display label for a trip status. These are the five stage words
 * (UX redesign 2.2): they never collide with item statuses such as Booked.
 */
export function getTripStatusLabel(status: TripStatus): string {
  switch (status) {
    case 'gathering_interest':
      return "Who's coming"
    case 'confirming_participants':
      return "Who's coming"
    case 'booking_details':
      return 'Planning'
    case 'booked_awaiting_departure':
      return 'Ready to go'
    case 'trip_ongoing':
      return 'On the trip'
    case 'trip_completed':
      return 'Finished'
    default:
      return status
  }
}

/**
 * Get trip timing information based on dates
 * Returns an object with label and badge variant
 */
export function getTripTiming(startDate: string, endDate: string, today: string = todayLocal()): {
  label: string
  variant: BadgeVariant
} | null {
  // `today` is the trip's own date (tripToday); plain YYYY-MM-DD strings compare as dates.
  // Trip is ongoing
  if (today >= startDate && today <= endDate) {
    return {
      label: 'Happening Now',
      variant: 'info'
    }
  }

  // Trip is completed
  if (today > endDate) {
    return {
      label: 'Completed',
      variant: 'neutral'
    }
  }

  // Trip is upcoming - calculate days until departure
  const daysUntil = diffDays(today, startDate) ?? 0

  if (daysUntil === 0) {
    return {
      label: 'Departing Today',
      variant: 'warning'
    }
  } else if (daysUntil === 1) {
    return {
      label: 'Tomorrow',
      variant: 'warning'
    }
  } else if (daysUntil <= 7) {
    return {
      label: `${daysUntil} days away`,
      variant: 'warning'
    }
  } else if (daysUntil <= 30) {
    return {
      label: `${daysUntil} days away`,
      variant: 'info'
    }
  } else {
    // More than 30 days away - show neutral badge with days remaining
    return {
      label: `${daysUntil} days away`,
      variant: 'neutral'
    }
  }
}
