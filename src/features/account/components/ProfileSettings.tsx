import { saveEmailSwitch, saveTimeZone } from '../lib/profileWrites'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Select, LABEL_CLASS } from '../../../components/ui'
import { supabase } from '../../../lib/supabase'
import { deviceZone, todayInZone } from '../../../lib/time'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { useSetRemindersMuted } from '../../people/lib/useSetRemindersMuted'
import { useEmailChoices } from '../../../lib/queries/useEmailChoices'
import { fetchMyProfile } from '../../../lib/queries/myProfile'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { EMAIL_WORDS } from '../lib/emailWords'

/* trip_participants.reminders_muted and the embedded trip are read loosely. */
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

/** One of the email switches, saved as it changes. */
function EmailSwitch({ checked, onChange, title, detail, warning, saved }: { checked: boolean; onChange: (on: boolean) => void; title: string; detail: string; warning?: string; saved: boolean }) {
  return (
    <div>
      <div className="flex items-start gap-3">
        <label className="flex min-h-11 flex-1 cursor-pointer items-start gap-3">
          <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className={BOX} />
          <span className="min-w-0">
            <span className="block text-body font-medium text-[var(--text-primary)]">{title}</span>
            <span className="block text-body text-[var(--text-muted)]">{detail}</span>
          </span>
        </label>
        <Saved show={saved} />
      </div>
      {warning && !checked && (
        <p role="alert" className="mt-1 pl-8 text-meta text-[var(--text-warn)]">
          {warning}
        </p>
      )}
    </div>
  )
}

/**
 * Profile, "Emails and reminders": all reminder emails on or off, the time zone used for times in emails (automatic from the device unless chosen here),
 * and reminder emails per trip. Saved as soon as they change. The zone and the trips hide themselves if they cannot be read (for example before the
 * database is updated).
 *
 * The switches are enforced by the email functions on the server and never affect sign-in emails
 * (confirmation, password reset), which don't go through auto-chase at all.
 */
export function ProfileSettings({ userId, emailsOn, onChanged }: { userId: string; emailsOn: boolean | undefined; onChanged: () => void }) {
  const queryClient = useQueryClient()
  const setMuted = useSetRemindersMuted()
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [on, setOn] = useState(emailsOn ?? true)
  const choices = useEmailChoices(userId)
  const [personalChosen, setPersonalChosen] = useState<boolean | null>(null)

  const choosePersonal = async (next: boolean) => {
    setError(null)
    setSaved(null)
    setPersonalChosen(next)
    try {
      await choices.setPersonal(next)
      setSaved('personal')
    } catch (e) {
      setPersonalChosen(!next)
      setError(friendlyMessage(e))
    }
  }

  const chooseEmails = async (next: boolean) => {
    setError(null)
    setSaved(null)
    setOn(next)
    // With two switches this one is the reminders alone: a direct write of the old column would turn the money and place emails off with them.
    const { error } = choices.split
      ? await choices.setReminders(next).then(
          () => ({ error: null }),
          (e: unknown) => ({ error: e })
        )
      : await saveEmailSwitch(userId, next)
    if (error) {
      setOn(!next)
      setError(friendlyMessage(error))
      return
    }
    setSaved('emails')
    onChanged()
  }

  const zoneKey = [...queryKeys.currentUser(userId), 'zone']
  const zone = useQuery({
    queryKey: zoneKey,
    retry: false,
    // Where your own row cannot be read there is nothing to show and nothing to save over.
    queryFn: async () => {
      const { row, full } = await fetchMyProfile(userId)
      return full ? (row as { time_zone: string | null; time_zone_manual: boolean } | null) : null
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

  const save = async (queryKey: readonly unknown[], mark: string, write: () => PromiseLike<{ error: unknown }>) => {
    setError(null)
    setSaved(null)
    const { error } = await write()
    if (error) setError(friendlyMessage(error))
    else setSaved(mark)
    await queryClient.invalidateQueries({ queryKey })
  }

  const chooseZone = (value: string) =>
    save(zoneKey, 'zone', () => saveTimeZone(userId, value, deviceZone()))

  const chosen = zone.data?.time_zone_manual ? (zone.data.time_zone ?? '') : ''

  return (
    <div className="space-y-6">
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
      {emailsOn === undefined ? (
        <p className="text-body text-[var(--text-secondary)]">Your email settings aren't available just now.</p>
      ) : choices.split ? (
        <div className="space-y-4">
          <EmailSwitch checked={on} onChange={(v) => void chooseEmails(v)} title={EMAIL_WORDS.reminders} detail={EMAIL_WORDS.remindersDetail} saved={saved === 'emails'} />
          <EmailSwitch checked={personalChosen ?? choices.personal} onChange={(v) => void choosePersonal(v)} title={EMAIL_WORDS.personal} detail={EMAIL_WORDS.personalDetail} warning={EMAIL_WORDS.personalOff} saved={saved === 'personal'} />
        </div>
      ) : (
        <EmailSwitch checked={on} onChange={(v) => void chooseEmails(v)} title={EMAIL_WORDS.all} detail={EMAIL_WORDS.allDetail} saved={saved === 'emails'} />
      )}
      {zone.data && (
        <div className="space-y-1 overflow-hidden">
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
          <legend className={LABEL_CLASS}>Reminder emails by trip</legend>
          <ul className="space-y-2">
            {trips.data.map((t) => (
              <li key={t.trip_id} className="flex items-center gap-3">
                <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 text-body text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    className={BOX}
                    checked={!t.reminders_muted}
                    onChange={(e) => void save(['profile-mutes', userId], t.trip_id, () => setMuted(t.trip_id, userId, !e.target.checked))}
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
