import { useState } from 'react'
import { Button, Icon, Row, useToast } from '../../../components/ui'
import { useSetRemindersMuted } from '../lib/useSetRemindersMuted'
import { useAuth } from '../../../hooks/useAuth'

/** The person's own row, with the column the generated types do not list yet (20261222150000_reminders.sql). */
export type ReminderRow = { user_id: string; reminders_muted?: boolean | null }

/**
 * "No reminder emails from this trip": the same setting as the link in a reminder email, for the signed-in person only. A row of the People screen's card.
 * Payment and receipt emails are not reminders and still arrive. Hidden where the database has no such setting yet.
 */
export function ReminderEmailsCard({ tripId, me }: { tripId: string; me: ReminderRow }) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const setMuted = useSetRemindersMuted()
  const [busy, setBusy] = useState(false)
  if (typeof me.reminders_muted !== 'boolean') return null
  const muted = me.reminders_muted
  const allOff = (user as { email_notifications_enabled?: boolean | null } | null)?.email_notifications_enabled === false

  const save = async () => {
    setBusy(true)
    try {
      const { error } = await setMuted(tripId, me.user_id, !muted)
      if (error) {
        showToast({ type: 'error', message: "Couldn't save that. Please try again." })
        return
      }
      showToast({ type: 'success', message: muted ? 'Reminder emails for this trip are on.' : 'Reminder emails for this trip are off.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Row
      leading={<Icon name="mail" />}
      title="Reminder emails"
      meta={
        allOff
          ? 'You have turned off all reminder emails in your profile.'
          : muted
            ? 'Off for this trip. You still get payment and receipt emails.'
            : 'On for this trip, when the organiser uses reminders.'
      }
      action={
        !allOff && (
          <Button variant="quiet" size="sm" isLoading={busy} onClick={save} aria-label={muted ? 'Turn on for this trip' : 'Turn off for this trip'}>
            {muted ? 'Turn on' : 'Turn off'}
          </Button>
        )
      }
    />
  )
}
