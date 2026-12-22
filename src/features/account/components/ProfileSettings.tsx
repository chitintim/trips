import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Select } from '../../../components/ui'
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

/**
 * Profile: the time zone used for times in emails (automatic from the device unless chosen here), and reminder emails per trip.
 * Saved as soon as they change. Each part hides itself if it cannot be read (for example before the database is updated).
 */
export function ProfileSettings({ userId }: { userId: string }) {
  const queryClient = useQueryClient()
  const setMuted = useSetRemindersMuted()
  const [error, setError] = useState<string | null>(null)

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

  const save = async (key: string, write: () => PromiseLike<{ error: unknown }>) => {
    setError(null)
    const { error } = await write()
    if (error) setError(friendlyMessage(error))
    await queryClient.invalidateQueries({ queryKey: [key, userId] })
  }

  const chooseZone = (value: string) =>
    save('profile-zone', () =>
      table('users')
        .update(value ? { time_zone: value, time_zone_manual: true } : { time_zone: deviceZone(), time_zone_manual: false })
        .eq('id', userId)
    )

  const chosen = zone.data?.time_zone_manual ? (zone.data.time_zone ?? '') : ''

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-[var(--text-danger-on-soft)]">{error}</p>}
      {zone.data && (
        <Select
          label="Time zone"
          value={chosen}
          onChange={(e) => void chooseZone(e.target.value)}
          helperText="Used for times in emails to you."
          options={[{ value: '', label: `Automatic (${deviceZone()})` }, ...zoneList(chosen || null).map((z) => ({ value: z, label: z.replace(/_/g, ' ') }))]}
        />
      )}
      {!!trips.data?.length && (
        <fieldset className="rounded-[var(--radius-md)] border border-[var(--border-default)] p-3">
          <legend className="px-1 text-sm font-medium text-[var(--text-primary)]">Reminder emails by trip</legend>
          <ul className="space-y-2">
            {trips.data.map((t) => (
              <li key={t.trip_id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-accent-600"
                    checked={!t.reminders_muted}
                    onChange={(e) => void save('profile-mutes', () => setMuted(t.trip_id, userId, !e.target.checked))}
                  />
                  {t.trips!.name}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
    </div>
  )
}
