import { useState } from 'react'
import { Button, useToast } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import type { TripWithCount } from '../../../lib/queries/useTrip'
import { useSetTripHidden } from '../../trip-lifecycle/lib/useTripLifecycle'
import { TripCard } from './TripCard'

/** A closed section of the list for trips that are out of the way: "Archived", or the ones a person hid (which they can bring back). */
export function PutAwayTrips({ title, trips, unhide = false }: { title: string; trips: TripWithCount[]; unhide?: boolean }) {
  const [open, setOpen] = useState(false)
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
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="mb-3 flex min-h-11 items-center gap-2 text-sm font-semibold uppercase tracking-wide text-[var(--text-muted)]"
        aria-expanded={open}
      >
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        {title} ({trips.length})
      </button>
      {open && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {trips.map((trip) => (
            <div key={trip.id} className="space-y-2">
              <TripCard trip={trip} />
              {unhide && (
                <Button variant="secondary" size="sm" onClick={() => show(trip.id)} isLoading={setHidden.isPending && setHidden.variables?.tripId === trip.id}>
                  Show again
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
