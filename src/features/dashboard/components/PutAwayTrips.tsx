import { Button, Card, Disclosure, useToast } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import type { TripWithCount } from '../../../lib/queries/useTrip'
import { useSetTripHidden } from '../../trip-lifecycle/lib/useTripLifecycle'
import { TripRow } from './TripRow'

/** A closed section of the list for trips that are out of the way: "Archived", or the ones a person hid (which they can bring back). */
export function PutAwayTrips({ title, trips, unhide = false }: { title: string; trips: TripWithCount[]; unhide?: boolean }) {
  const { showToast } = useToast()
  const setHidden = useSetTripHidden()
  if (trips.length === 0) return null

  const show = async (tripId: string) => {
    try {
      await setHidden.mutateAsync({ tripId, hidden: false })
      showToast({ type: 'success', message: 'Back in your list' })
    } catch (err) {
      showToast({ type: 'error', message: friendlyMessage(err) })
    }
  }

  return (
    <Card noPadding>
      <Disclosure title={`${title} (${trips.length})`}>
        <div className="border-t border-[var(--border-subtle)]">
          {trips.map((trip) => (
            <TripRow
              key={trip.id}
              trip={trip}
              tile={!unhide}
              action={
                unhide ? (
                  <Button variant="quiet" size="sm" onClick={() => show(trip.id)} isLoading={setHidden.isPending && setHidden.variables?.tripId === trip.id}>
                    Show again
                  </Button>
                ) : undefined
              }
            />
          ))}
        </div>
      </Disclosure>
    </Card>
  )
}
