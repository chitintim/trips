import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { LoadFailure } from '../components/LoadFailure'
import { useAuth } from '../hooks/useAuth'
import { isUuid } from '../lib/isUuid'
import { dropCopy } from '../lib/offline/store'
import { forgetTripData, TripGoneContext } from '../features/trip-lifecycle/lib/tripGone'

/** What the database answers for a trip that is not there, so an address that cannot be one reads the same. */
const NO_SUCH_TRIP = { code: 'PGRST116' }

/**
 * Stands in front of everything a trip's address mounts, including the saved copy, so that two things can be settled before any of it asks a question:
 * an address whose id cannot be a trip, and a trip the person has just left or deleted (nothing may ask about it again).
 */
export function TripRoute({ children }: { children: ReactNode }) {
  const { tripId = '' } = useParams<{ tripId: string }>()
  const navigate = useNavigate()
  const [gone, setGone] = useState<string | null>(null)

  if (!isUuid(tripId)) return <LoadFailure error={NO_SUCH_TRIP} onBack={() => navigate('/', { replace: true })} />
  if (gone === tripId) return <Forget tripId={tripId} />
  return <TripGoneContext.Provider value={() => setGone(tripId)}>{children}</TripGoneContext.Provider>
}

/** Rendered in the trip screen's place, so by the time this runs nothing is reading the trip. */
function Forget({ tripId }: { tripId: string }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const { user } = useAuth()
  useEffect(() => {
    forgetTripData(client, tripId)
    // The copy kept for use without signal goes now, not when the list next arrives.
    if (user) void dropCopy(user.id, tripId)
    navigate('/', { replace: true })
  }, [client, tripId, user, navigate])
  return null
}
