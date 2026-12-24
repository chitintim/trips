import { useState } from 'react'
import { Button, Card, IconButton, useToast } from '../../../components/ui'
import { useUpdateTrip } from '../../../lib/queries/useTrip'
import { parseChaseSettings } from '../lib/chaseSettings'
import { dismissKey, remindersCardShows } from '../lib/remindersCard'
import type { Trip } from '../../../types'
import { buildRemindersOnUpdate } from '../lib/chaseWrites'
import { keepFocus, rememberFocus, sheetTitle } from '../../people/lib/keepFocus'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

export interface RemindersOffCardProps {
  trip: Trip
  /** "Not now" was tapped: the card is gone, so what is below it may take over the filled button. */
  onNotNow?: () => void
}

/**
 * For organisers, one line: "Reminders are off" with "Turn on" (older trips are not switched on for you), or "Reminders are paused" with "Resume".
 * Hidden once the trip is finished, when reminders are on, or after "Not now" (remembered per trip on this device).
 */
export function RemindersOffCard({ trip, onNotNow }: RemindersOffCardProps) {
  const { showToast } = useToast()
  const updateTrip = useUpdateTrip(trip.id)
  const [dismissed, setDismissed] = useState(false)
  const settings = parseChaseSettings(trip.chase_settings)
  const paused = settings.paused

  if (dismissed || !remindersCardShows(trip)) return null

  // The card goes once it has done its job: focus goes to the sheet's title.
  const turnOn = async () => {
    const back = rememberFocus()
    try {
      await updateTrip.mutateAsync(buildRemindersOnUpdate(trip.chase_settings))
      keepFocus(sheetTitle)
      showToast({
        type: 'success',
        message: paused ? 'Reminders resumed' : 'Reminders are on',
        description: 'Each person gets at most one email a day, at about 8 am on their own clock.',
      })
    } catch (err) {
      back()
      showToast({ type: 'error', message: "Couldn't turn reminders on", description: friendlyMessage(err) })
    }
  }

  const notNow = () => {
    try {
      localStorage.setItem(dismissKey(trip.id), '1')
    } catch {
      // private mode: it just comes back next time
    }
    setDismissed(true)
    keepFocus(sheetTitle)
    onNotNow?.()
  }

  return (
    <Card data-testid="reminders-off-card" className="flex items-center gap-2">
      <p className="min-w-0 flex-1 text-body font-medium text-[var(--text-primary)]">{paused ? 'Reminders are paused' : 'Reminders are off'}</p>
      <Button size="sm" onClick={turnOn} isLoading={updateTrip.isPending} className="shrink-0">
        {paused ? 'Resume' : 'Turn on'}
      </Button>
      {!paused && <IconButton icon="close" label="Not now" onClick={notNow} />}
    </Card>
  )
}
