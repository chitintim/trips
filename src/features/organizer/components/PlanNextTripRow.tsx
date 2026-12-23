import { useState } from 'react'
import { Card, Icon, Row } from '../../../components/ui'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { isTripFinished } from '../../../lib/answers/answers'
import { CreateTripWizard } from '../../dashboard/components/CreateTripWizard'
import type { Trip } from '../../../types'

/** "Plan the next one", for the organisers of a finished trip: the new-trip form, started from this one. `bare` for use inside a card. */
export function PlanNextTripRow({ trip, bare = false }: { trip: Trip; bare?: boolean }) {
  const { canManageTrip } = useTripPermissions(trip)
  const [open, setOpen] = useState(false)

  if (!canManageTrip || !isTripFinished(trip)) return null

  const row = (
    <Row
      leading={<Icon name="refresh" />}
      title="Plan the next one"
      meta="Start a new trip with the same settings and people"
      aria-haspopup="dialog"
      onClick={() => setOpen(true)}
    />
  )
  return (
    <>
      {bare ? row : <Card noPadding>{row}</Card>}
      <CreateTripWizard isOpen={open} onClose={() => setOpen(false)} fromTrip={trip} />
    </>
  )
}
