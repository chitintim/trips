import { useMemo, useState } from 'react'
import { useToast } from '../../../components/ui'
import { useParticipants, useOptimisticUpdateTrip } from '../../../lib/queries/useTrip'
import { useBookings } from '../../../lib/queries/useBookings'
import { useTripActivityLog } from '../../organizer'
import { useRsvpStandings } from '../../people/lib/useRsvpStanding'
import { getTripStatusLabel } from '../../../lib/tripStatus'
import { computeStageSuggestion } from './stageSuggestions'
import { isCardDismissed, dismissCard } from './dismissals'
import type { Trip, TripStatus } from '../../../types'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

/**
 * The stage the trip could move on to (UX_REDESIGN "Trip status: derived, suggested, never nagging"): `apply` updates the STORED status and logs it,
 * `dismiss` remembers "Not now" for this suggestion. The caller gates it to organisers.
 */
export function useStageSuggestion(trip: Trip, effectiveStage: TripStatus) {
  const { showToast } = useToast()
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: bookings = [] } = useBookings(trip.id)
  const updateTrip = useOptimisticUpdateTrip(trip.id)
  const logActivity = useTripActivityLog(trip.id)
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const standings = useRsvpStandings(trip, participants)

  const suggestion = useMemo(
    () =>
      computeStageSuggestion({
        storedStatus: trip.status,
        effectiveStage,
        confirmationEnabled: trip.confirmation_enabled === true,
        standings: [...standings.values()],
        bookingCount: bookings.filter((b) => b.status !== 'cancelled').length,
      }),
    [trip.status, effectiveStage, trip.confirmation_enabled, standings, bookings]
  )

  if (!suggestion) return null
  if (dismissedKey === suggestion.key || isCardDismissed(trip.id, `stage-${suggestion.key}`)) return null

  const apply = async () => {
    try {
      await updateTrip.mutateAsync({ status: suggestion.to })
      logActivity({
        verb: 'status_changed',
        entity: { type: 'trip', id: trip.id, label: getTripStatusLabel(suggestion.to) },
        metadata: { from: trip.status, to: suggestion.to, source: 'stage_suggestion' },
      })
      showToast({ type: 'success', message: `Trip is now "${getTripStatusLabel(suggestion.to)}"` })
      return true
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't update the trip status", description: friendlyMessage(err) })
      return false
    }
  }

  const dismiss = () => {
    dismissCard(trip.id, `stage-${suggestion.key}`)
    setDismissedKey(suggestion.key)
  }

  return { suggestion, apply, dismiss, pending: updateTrip.isPending }
}
