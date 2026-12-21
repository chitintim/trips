import { useState } from 'react'
import { Button, Card, useToast } from '../../../components/ui'
import { useUpdateTrip } from '../../../lib/queries/useTrip'
import { isTripFinished } from '../../../lib/answers/answers'
import { parseChaseSettings } from '../lib/chaseSettings'
import type { Trip } from '../../../types'
import type { Json } from '../../../types/database.types'

const dismissKey = (tripId: string) => `reminders-card-dismissed:${tripId}`

function wasDismissed(tripId: string): boolean {
  try {
    return localStorage.getItem(dismissKey(tripId)) === '1'
  } catch {
    return false
  }
}

export interface RemindersOffCardProps {
  trip: Trip
}

/**
 * For organisers: "Reminders are off for this trip. Turn on?" (older trips are not switched on for you), or "Reminders are paused. Resume?".
 * Hidden once the trip is finished, when reminders are on, or after "Not now" (remembered per trip on this device).
 */
export function RemindersOffCard({ trip }: RemindersOffCardProps) {
  const { showToast } = useToast()
  const updateTrip = useUpdateTrip(trip.id)
  const [dismissed, setDismissed] = useState(() => wasDismissed(trip.id))
  const settings = parseChaseSettings(trip.chase_settings)
  const paused = settings.paused

  if (isTripFinished(trip) || dismissed || (settings.enabled && !paused)) return null

  const turnOn = async () => {
    const existing =
      trip.chase_settings && typeof trip.chase_settings === 'object' && !Array.isArray(trip.chase_settings)
        ? (trip.chase_settings as Record<string, Json>)
        : {}
    try {
      await updateTrip.mutateAsync({ chase_settings: // Turning reminders on must not also start deciding questions for people (auto-decide only ever ran on trips with reminders on): keep it off unless it was set.
        { ...existing, enabled: true, paused: false, auto_decide: existing.auto_decide ?? false } as Json })
      showToast({
        type: 'success',
        message: paused ? 'Reminders resumed' : 'Reminders are on',
        description: 'Each person gets at most one email a day, at about 8 am on their own clock.',
      })
    } catch (err) {
      showToast({ type: 'error', message: 'Could not turn reminders on', description: (err as Error).message })
    }
  }

  const notNow = () => {
    try {
      localStorage.setItem(dismissKey(trip.id), '1')
    } catch {
      // private mode: it just comes back next time
    }
    setDismissed(true)
  }

  return (
    <Card variant="flat" data-testid="reminders-off-card">
      <Card.Content className="space-y-2">
        <p className="text-sm font-medium text-[var(--text-primary)]">
          {paused ? 'Reminders are paused for this trip. Resume?' : 'Reminders are off for this trip. Turn on?'}
        </p>
        <p className="text-xs text-[var(--text-muted)]">
          People get one email a day, at about 8 am on their own clock, listing what they still owe. They can switch it off themselves.
        </p>
        <div className="flex gap-2">
          <Button size="sm" onClick={turnOn} isLoading={updateTrip.isPending}>
            {paused ? 'Resume' : 'Turn on'}
          </Button>
          {!paused && (
            <Button size="sm" variant="ghost" onClick={notNow}>
              Not now
            </Button>
          )}
        </div>
      </Card.Content>
    </Card>
  )
}
