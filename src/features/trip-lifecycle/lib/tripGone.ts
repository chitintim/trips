import { createContext, useContext } from 'react'
import { useNavigate } from 'react-router-dom'
import type { QueryClient } from '@tanstack/react-query'
import { queryKeys } from '../../../lib/queries/queryKeys'

/** Everything cached about one trip: the trip's own branch and the few keys that live outside it. */
export function tripKeys(tripId: string) {
  return [queryKeys.trip(tripId), queryKeys.chatAvailability(tripId), ['leaveCheck', tripId], ['deleteCheck', tripId]] as const
}

/** Drops it all. Only when nothing on screen reads it any more: a screen still up would ask for it again. Never `invalidate`, which asks at once. */
export function forgetTripData(client: QueryClient, tripId: string): void {
  for (const queryKey of tripKeys(tripId)) client.removeQueries({ queryKey })
}

/** Set by the trip's route (pages/TripRoute): takes the whole trip screen down, then forgets the trip and lands on the list. */
export const TripGoneContext = createContext<(() => void) | null>(null)

/** What to call once the person has left or deleted the trip on screen. */
export function useTripGone(): () => void {
  const gone = useContext(TripGoneContext)
  const navigate = useNavigate()
  return gone ?? (() => navigate('/', { replace: true }))
}
