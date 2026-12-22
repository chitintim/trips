import { useParticipants } from '../../../lib/queries/useTrip'
import { useSuggestionsAvailable } from '../../../lib/queries/useSuggestions'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { canSuggestOption } from './suggestOption'
import type { SectionWithOptions } from '../../../lib/queries/usePlanning'
import type { Trip } from '../../../types'
import type { ModelViewer } from './answerModel'

/** Whether this viewer is offered "Suggest an option" on a question (organisers add options through Manage instead). */
export function useCanSuggestOption(trip: Trip, section: SectionWithOptions, viewer: ModelViewer, asOrganizer = false): boolean {
  const available = useSuggestionsAvailable()
  const { canManageTrip } = useTripPermissions(trip)
  const { data: participants } = useParticipants(trip.id)
  if (tripWriteState(trip).readOnly) return false
  return canSuggestOption({
    rpcAvailable: available,
    userId: (participants ?? []).some((p) => p.user_id === viewer.userId) ? viewer.userId : null,
    viewerOut: !!viewer.out,
    tripFinished: !!viewer.tripFinished,
    canManageTrip: canManageTrip || asOrganizer,
    section,
  })
}
