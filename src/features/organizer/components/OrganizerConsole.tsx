import { useState } from 'react'
import { Button, Card, EmptyState, Row, SegmentedControl, Skeleton, Icon } from '../../../components/ui'
import { useTrip, useParticipants } from '../../../lib/queries/useTrip'
import { loadView } from '../../../lib/queries/loadView'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { ARCHIVED_BANNER, tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { WaitingOnBoard } from './WaitingOnBoard'
import { BookingsTracker } from './BookingsTracker'
import { ActivityFeedPanel } from './ActivityFeedPanel'
import { EmailsPanel } from './EmailsPanel'
import { ChaseSettingsSheet } from './ChaseSettingsSheet'
import { RemindersOffCard } from './RemindersOffCard'
import { PlanNextTripRow } from './PlanNextTripRow'
import { parseChaseSettings } from '../lib/chaseSettings'
import { remindersCardShows } from '../lib/remindersCard'

export interface OrganizerConsoleProps {
  tripId: string
  /** Tab to open on. Defaults to 'waiting' (Waiting on), so a plain `?tab=organizer` lands there. */
  initialView?: ConsoleView
}

export type ConsoleView = 'waiting' | 'bookings' | 'activity' | 'emails'

/**
 * Organiser tools (plan §14): Waiting on, bookings, the activity feed and the
 * reminder emails behind one organiser-only sheet, plus the per-trip reminder
 * settings. The component self-guards so a deep link can't expose it.
 */
export function OrganizerConsole({ tripId, initialView = 'waiting' }: OrganizerConsoleProps) {
  const tripQuery = useTrip(tripId)
  const participantsQuery = useParticipants(tripId)
  const { data: trip, refetch: refetchTrip } = tripQuery
  const { refetch: refetchParticipants } = participantsQuery
  // An error only when there is nothing to show: a saved copy stays up when a refresh fails.
  const load = loadView(tripQuery, participantsQuery)
  const [view, setView] = useState<ConsoleView>(initialView)
  const [chaseOpen, setChaseOpen] = useState(false)
  const [remindersPutOff, setRemindersPutOff] = useState(false)
  const { canManageTrip, isLoading: permissionsLoading } = useTripPermissions(trip)

  if (load === 'loading' || permissionsLoading) return <Skeleton variant="list" lines={5} />

  if (load === 'failed' || !trip) {
    return (
      <EmptyState
        title="Couldn't load Organiser tools"
        description="Check your connection and try again."
        action={
          <Button
            variant="secondary"
            onClick={() => {
              refetchTrip()
              refetchParticipants()
            }}
          >
            Try again
          </Button>
        }
      />
    )
  }

  if (!canManageTrip) {
    return <p className="py-6 text-center text-body text-[var(--text-secondary)]">{tripWriteState(trip).archived ? ARCHIVED_BANNER : 'Organiser tools are only visible to trip organisers.'}</p>
  }

  const chase = parseChaseSettings(trip.chase_settings)
  const reminderSettings = (
    <Card noPadding>
      <Row
        leading={<Icon name="bell" />}
        title="Reminder settings"
        meta={chase.paused ? 'Reminder emails are paused' : chase.enabled ? 'Reminder emails are on' : 'Reminder emails are off'}
        aria-haspopup="dialog"
        onClick={() => setChaseOpen(true)}
      />
    </Card>
  )

  return (
    <div className="space-y-6">
      <SegmentedControl
        fullWidth
        value={view}
        onChange={(v) => setView(v as ConsoleView)}
        // Four words have to sit on one line at 320px, so the sides are tighter than usual.
        className="flex-wrap gap-y-1 [&>button]:min-h-11 [&>button]:flex-auto [&>button]:px-1"
        options={[
          { value: 'waiting', label: 'Waiting on' },
          { value: 'bookings', label: 'Bookings' },
          { value: 'activity', label: 'Activity' },
          { value: 'emails', label: 'Emails' },
        ]}
      />

      <PlanNextTripRow trip={trip} />

      {view === 'waiting' && (
        <>
          <RemindersOffCard trip={trip} onNotNow={() => setRemindersPutOff(true)} />
          <WaitingOnBoard trip={trip} quietNew={!remindersPutOff && remindersCardShows(trip)} />
          {reminderSettings}
        </>
      )}
      {view === 'bookings' && <BookingsTracker trip={trip} />}
      {view === 'activity' && <ActivityFeedPanel tripId={tripId} />}
      {view === 'emails' && (
        <>
          {reminderSettings}
          <EmailsPanel tripId={tripId} />
        </>
      )}

      <ChaseSettingsSheet isOpen={chaseOpen} onClose={() => setChaseOpen(false)} trip={trip} />
    </div>
  )
}
