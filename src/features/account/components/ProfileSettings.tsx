import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Select } from '../../../components/ui'
import { supabase } from '../../../lib/supabase'
import { deviceZone, todayInZone } from '../../../lib/time'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { useSetRemindersMuted } from '../../people/lib/useSetRemindersMuted'

/* users.time_zone_manual arrives with migration 20261223120000 and is not in the generated types yet. */
/* eslint-disable @typescript-eslint/no-explicit-any */
const table = (name: string): any => (supabase as any).from(name)

function zoneList(current: string | null): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: 'timeZone') => string[] }
  const all = intl.supportedValuesOf?.('timeZone') ?? []
  return [...new Set([...(current ? [current] : []), deviceZone(), 'Europe/London', 'UTC', ...all])].sort()
}

const BOX = 'h-6 w-6 shrink-0 accent-[var(--action)]'

/** "Saved", beside the thing that was just saved. */
function Saved({ show }: { show: boolean }) {
  return (
    <span role="status" className="shrink-0 text-meta font-medium text-[var(--text-success)]">
      {show ? 'Saved' : ''}
    </span>
  )
}

/**
 * Profile, "Emails and reminders": all reminder emails on or off, the time zone used for times in emails (automatic from the device unless chosen here),
 * and reminder emails per trip. Saved as soon as they change. The zone and the trips hide themselves if they cannot be read (for example before the
 * database is updated).
 *
 * The one account-wide switch is enforced server-side in auto-chase (users.email_notifications_enabled) and never affects sign-in emails
 * (confirmation, password reset), which don't go through auto-chase at all.
 */
export function ProfileSettings({ userId, emailsOn, onChanged }: { userId: string; emailsOn: boolean; onChanged: () => void }) {
  const queryClient = useQueryClient()
  const setMuted = useSetRemindersMuted()
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [on, setOn] = useState(emailsOn)

  const chooseEmails = async (next: boolean) => {
    setError(null)
    setSaved(null)
    setOn(next)
    const { error } = await table('users').update({ email_notifications_enabled: next }).eq('id', userId)
    if (error) {
      setOn(!next)
      setError(friendlyMessage(error))
      return
    }
    setSaved('emails')
    onChanged()
  }

  const zone = useQuery({
    queryKey: ['profile-zone', userId],
    retry: false,
    queryFn: async () => {
      const { data, error } = await table('users').select('time_zone, time_zone_manual').eq('id', userId).maybeSingle()
      if (error) throw error
      return (data ?? null) as { time_zone: string | null; time_zone_manual: boolean } | null
    },
  })

  const trips = useQuery({
    queryKey: ['profile-mutes', userId],
    retry: false,
    queryFn: async () => {
      const { data, error } = await table('trip_participants').select('trip_id, reminders_muted, trips(name, end_date, archived_at)').eq('user_id', userId).eq('active', true).order('trip_id')
      if (error) throw error
      const today = todayInZone(new Date(), deviceZone())
      return ((data ?? []) as { trip_id: string; reminders_muted: boolean; trips: { name: string; end_date: string; archived_at?: string | null } | null }[])
        .filter((r) => r.trips && r.trips.end_date >= today && !r.trips.archived_at) // an archived trip sends nothing
        .sort((a, b) => a.trips!.name.localeCompare(b.trips!.name))
    },
  })

  const save = async (key: string, mark: string, write: () => PromiseLike<{ error: unknown }>) => {
    setError(null)
    setSaved(null)
    const { error } = await write()
    if (error) setError(friendlyMessage(error))
    else setSaved(mark)
    await queryClient.invalidateQueries({ queryKey: [key, userId] })
  }

  const chooseZone = (value: string) =>
    save('profile-zone', 'zone', () =>
      table('users')
        .update(value ? { time_zone: value, time_zone_manual: true } : { time_zone: deviceZone(), time_zone_manual: false })
        .eq('id', userId)
    )

  const chosen = zone.data?.time_zone_manual ? (zone.data.time_zone ?? '') : ''

  return (
    <div className="space-y-6">
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
      <div className="flex items-start gap-3">
        <label className="flex min-h-11 flex-1 cursor-pointer items-start gap-3">
          <input type="checkbox" checked={on} onChange={(e) => void chooseEmails(e.target.checked)} className={BOX} />
          <span className="min-w-0">
            <span className="block text-body font-medium text-[var(--text-primary)]">Email notifications</span>
            <span className="block text-body text-[var(--text-muted)]">
              Trip reminders and to-do deadline reminders by email. Turning this off stops all of them at once — account emails like sign-in confirmation
              and password reset are unaffected and always send.
            </span>
          </span>
        </label>
        <Saved show={saved === 'emails'} />
      </div>
      {zone.data && (
        <div className="space-y-1">
          <Select
            label="Time zone"
            value={chosen}
            onChange={(e) => void chooseZone(e.target.value)}
            helperText="Used for times in emails to you."
            options={[{ value: '', label: `Automatic (${deviceZone()})` }, ...zoneList(chosen || null).map((z) => ({ value: z, label: z.replace(/_/g, ' ') }))]}
          />
          <Saved show={saved === 'zone'} />
        </div>
      )}
      {!!trips.data?.length && (
        <fieldset>
          <legend className="text-body font-semibold text-[var(--text-primary)]">Reminder emails by trip</legend>
          <ul>
            {trips.data.map((t) => (
              <li key={t.trip_id} className="flex items-center gap-3">
                <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 text-body text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    className={BOX}
                    checked={!t.reminders_muted}
                    onChange={(e) => void save('profile-mutes', t.trip_id, () => setMuted(t.trip_id, userId, !e.target.checked))}
                  />
                  <span className="min-w-0 break-words">{t.trips!.name}</span>
                </label>
                <Saved show={saved === t.trip_id} />
              </li>
            ))}
          </ul>
        </fieldset>
      )}
    </div>
  )
}
