import { useMemo, useState } from 'react'
import { Badge, Button, Card, Chip, EmptyState, Icon, Row, Select, Skeleton, UserAvatar } from '../../../components/ui'
import { useAllParticipants, useTrip } from '../../../lib/queries/useTrip'
import { formatDateTime, zoneTimeLabel } from '../../../lib/time'
import { zoneOfTrip } from '../lib/tripClock'
import { describeNotificationKind } from '../lib/activity'
import { parseChaseSettings } from '../lib/chaseSettings'
import { loadView } from '../../../lib/queries/loadView'
import { MetaText } from '../../../components/ui/MetaText'
import { useTripEmails } from '../../../lib/queries/useTripContacts'
import { NO_ADDRESSES, addressesBeside } from '../../people/lib/contacts'
import { SendTripLink } from '../../people/components/SendTripLink'
import { DAILY_LOCK_KIND, emailLogStatus } from '../lib/emailLog'
import { EMAIL_LOG_PAGE, useEmailLog } from '../lib/useEmailLog'

export interface EmailsPanelProps {
  tripId: string
}

/**
 * Organiser "Emails" panel: what was sent about this trip, to whom, and whether it went. Newest first.
 *
 * Source: the `notifications` table, written by the reminder engine (auto-chase) and by the payment and receipt notice functions. Each row
 * says what the email was about (`title`, saved when it was sent), and carries a status: sent, will retry, not sent (with the plain reason), or
 * sending. The per-person daily lock rows (kind 'digest') are bookkeeping and are not listed.
 * Times are shown on the trip's own clock, with its name.
 */
export function EmailsPanel({ tripId }: EmailsPanelProps) {
  const [limit, setLimit] = useState(EMAIL_LOG_PAGE)
  const { data: trip } = useTrip(tripId)
  const log = useEmailLog(tripId, limit)
  const { data: rows, isFetching, refetch } = log
  const everyone = useAllParticipants(tripId)
  const { data: participants, isLoading: participantsLoading } = everyone
  const view = loadView(log)
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [onlyNotSent, setOnlyNotSent] = useState(false)
  const emails = useTripEmails(tripId)

  const addresses = useMemo(
    () => (emails.available ? addressesBeside(participants ?? [], emails.emailOf) : NO_ADDRESSES),
    [emails, participants]
  )

  const usersById = useMemo(() => {
    const map = new Map<string, { name: string; avatar_url: unknown; avatar_data: unknown }>()
    for (const p of participants ?? []) {
      map.set(p.user_id, {
        name: p.user?.full_name || (p.user ? 'Someone' : 'A former member'),
        avatar_url: p.user?.avatar_url ?? null,
        avatar_data: p.user?.avatar_data ?? null,
      })
    }
    return map
  }, [participants])

  const listed = useMemo(() => (rows ?? []).filter((n) => n.kind !== DAILY_LOCK_KIND), [rows])
  const visible = useMemo(() => (onlyNotSent ? listed.filter((n) => emailLogStatus(n).notSent) : listed), [listed, onlyNotSent])
  const notSentCount = useMemo(() => listed.filter((n) => emailLogStatus(n).notSent).length, [listed])

  // Filtered by the words shown, so that two kinds with the same words are one choice.
  const kindOptions = useMemo(() => {
    const seen = [...new Set([...visible].sort((a, b) => a.kind.localeCompare(b.kind)).map((n) => describeNotificationKind(n.kind).label))]
    return [{ value: 'all', label: `All kinds (${visible.length})` }, ...seen.map((label) => ({ value: label, label }))]
  }, [visible])

  const filtered = kindFilter === 'all' ? visible : visible.filter((n) => describeNotificationKind(n.kind).label === kindFilter)
  const zone = zoneOfTrip(trip)
  const chase = trip ? parseChaseSettings(trip.chase_settings) : null
  const remindersOff = !!chase && (!chase.enabled || chase.paused)
  // "Send the trip link" once per person, beside their newest email that was held back because they had not joined, while that is still so.
  const linkRows = new Map<string, string>()
  for (const n of filtered) {
    const stillOut = participants?.some((p) => p.user_id === n.user_id && p.active !== false) && !(emails.available && emails.hasJoined(n.user_id))
    if (n.detail === 'not_joined' && emailLogStatus(n).notSent && stillOut && !linkRows.has(n.user_id)) linkRows.set(n.user_id, n.id)
  }

  if (view === 'loading' || participantsLoading) return <Skeleton variant="list" lines={5} />

  if (view === 'failed') {
    return (
      <EmptyState
        title="Couldn't load the emails"
        description="Check your connection and try again."
        action={
          <Button variant="secondary" onClick={() => void refetch()}>
            Try again
          </Button>
        }
      />
    )
  }

  if (listed.length === 0) {
    return <EmptyState title="No emails yet." description="Reminder emails for this trip are listed here as they go out, with whether each one was sent." compact />
  }

  return (
    <div className="space-y-3">
      <p className="text-meta text-[var(--text-muted)]">
        The reminder emails for this trip, newest first. Times are on the trip&apos;s clock ({zoneTimeLabel(zone)}).
      </p>
      {remindersOff && <p className="text-body text-[var(--text-primary)]">Reminder emails are off now. These went out before.</p>}

      {(kindOptions.length > 2 || notSentCount > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {kindOptions.length > 2 && (
            <Select fullWidth={false} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)} options={kindOptions} aria-label="Filter by email type" />
          )}
          {notSentCount > 0 && (
            <Chip selected={onlyNotSent} onClick={() => setOnlyNotSent((v) => !v)} className="min-h-11">
              Not sent ({notSentCount})
            </Chip>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState title="No emails match this filter." compact />
      ) : (
        <Card noPadding>
          {filtered.map((n) => {
            const recipient = usersById.get(n.user_id)
            const { icon, label } = describeNotificationKind(n.kind)
            const status = emailLogStatus(n)
            const address = addresses.get(n.user_id)
            const row = (
              <Row
                leading={
                  recipient ? (
                    // Hidden from screen readers: the name is read from the row's title.
                    <span aria-hidden="true" className="flex">
                      <UserAvatar avatarData={recipient} alt="" size="sm" />
                    </span>
                  ) : (
                    <Icon name={icon} />
                  )
                }
                title={recipient?.name ?? 'A former member'}
                meta={
                  <>
                    {address && <span className="block break-all">{address}</span>}
                    <span className="block">
                      <MetaText parts={[label, n.title ? `"${n.title}"` : null]} />
                    </span>
                    <span className="block">
                      <MetaText parts={[formatDateTime(n.sent_at, zone), status.reason]} />
                    </span>
                  </>
                }
                trailing={<Badge variant={status.tone}>{status.label}</Badge>}
              />
            )
            return (
              <div key={n.id} className="row-line">
                {row}
                {linkRows.get(n.user_id) === n.id && (
                  <div className="pb-3 pl-[68px] pr-4 pt-2">
                    <SendTripLink tripId={tripId} name={recipient?.name.split(' ')[0] ?? 'them'} size="sm" fullWidth={false} />
                  </div>
                )}
              </div>
            )
          })}
        </Card>
      )}

      {(rows?.length ?? 0) >= limit && (
        <div className="flex justify-center">
          <Button size="sm" variant="quiet" onClick={() => setLimit((l) => l + EMAIL_LOG_PAGE)} isLoading={isFetching}>
            Show more
          </Button>
        </div>
      )}
    </div>
  )
}
