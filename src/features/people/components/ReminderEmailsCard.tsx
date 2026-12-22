import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Card, useToast } from '../../../components/ui'
import { supabase } from '../../../lib/supabase'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { useAuth } from '../../../hooks/useAuth'

/** The person's own row, with the column the generated types do not list yet (20261222150000_reminders.sql). */
export type ReminderRow = { user_id: string; reminders_muted?: boolean | null }

/**
 * "No reminder emails from this trip": the same setting as the link in a reminder email, for the signed-in person only.
 * Payment and receipt emails are not reminders and still arrive. Hidden where the database has no such setting yet.
 */
export function ReminderEmailsCard({ tripId, me }: { tripId: string; me: ReminderRow }) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  if (typeof me.reminders_muted !== 'boolean') return null
  const muted = me.reminders_muted
  const allOff = (user as { email_notifications_enabled?: boolean | null } | null)?.email_notifications_enabled === false

  const save = async () => {
    setBusy(true)
    try {
      const { data, error } = await supabase
        .from('trip_participants')
        .update({ reminders_muted: !muted } as never)
        .eq('trip_id', tripId)
        .eq('user_id', me.user_id)
        .select('user_id')
      if (error || !data?.length) {
        showToast({ type: 'error', message: "Couldn't save that. Please try again." })
        return
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.participants(tripId) })
      showToast({ type: 'success', message: muted ? 'Reminder emails for this trip are on.' : 'Reminder emails for this trip are off.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <Card.Content className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Your reminder emails</h3>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            {allOff
              ? 'You have turned off all reminder emails in your profile.'
              : muted
                ? 'Off for this trip. You still get payment and receipt emails.'
                : 'On for this trip, when the organiser uses reminders.'}
          </p>
        </div>
        {!allOff && (
          <Button variant="outline" size="sm" isLoading={busy} onClick={save}>
            {muted ? 'Turn on for this trip' : 'Turn off for this trip'}
          </Button>
        )}
      </Card.Content>
    </Card>
  )
}
