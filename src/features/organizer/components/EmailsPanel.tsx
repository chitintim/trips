import { useMemo, useState } from 'react'
import { Badge, Button, EmptyState, Select, Skeleton, UserAvatar } from '../../../components/ui'
import { useAllParticipants, useTrip } from '../../../lib/queries/useTrip'
import { formatDateTime, zoneTimeLabel } from '../../../lib/time'
import { zoneOfTrip } from '../lib/tripClock'
import { describeNotificationKind } from '../lib/activity'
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
  const { data: rows, isLoading: rowsLoading, isFetching } = useEmailLog(tripId, limit)
  const { data: participants, isLoading: participantsLoading } = useAllParticipants(tripId)
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [onlyNotSent, setOnlyNotSent] = useState(false)

  const usersById = useMemo(() => {
    const map = new Map<string, { name: string; avatar_url: unknown; avatar_data: unknown }>()
    for (const p of participants ?? []) {
      map.set(p.user_id, {
        name: p.user?.full_name || p.user?.email || 'A former member',
        avatar_url: p.user?.avatar_url ?? null,
        avatar_data: p.user?.avatar_data ?? null,
      })
    }
    return map
  }, [participants])

  const listed = useMemo(() => (rows ?? []).filter((n) => n.kind !== DAILY_LOCK_KIND), [rows])
  const visible = useMemo(() => (onlyNotSent ? listed.filter((n) => emailLogStatus(n).notSent) : listed), [listed, onlyNotSent])
  const notSentCount = useMemo(() => listed.filter((n) => emailLogStatus(n).notSent).length, [listed])

  const kindOptions = useMemo(() => {
    const seen = [...new Set(visible.map((n) => n.kind))].sort()
    return [
      { value: 'all', label: `All kinds (${visible.length})` },
      ...seen.map((kind) => ({ value: kind, label: describeNotificationKind(kind).label })),
    ]
  }, [visible])

  const filtered = kindFilter === 'all' ? visible : visible.filter((n) => n.kind === kindFilter)
  const zone = zoneOfTrip(trip)

  if (rowsLoading || participantsLoading) return <Skeleton variant="list" lines={5} />

  if (listed.length === 0) {
    return (
      <EmptyState
        icon="📭"
        title="No emails yet"
        description="Reminder emails for this trip will be listed here as they go out, with whether each one was sent."
        compact
      />
    )
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-[var(--text-muted)]">
        The reminder emails for this trip, newest first. Times are on the trip&apos;s clock ({zoneTimeLabel(zone)}).
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {kindOptions.length > 2 && (
          <Select
            size="sm"
            fullWidth={false}
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
            options={kindOptions}
            aria-label="Filter by email type"
          />
        )}
        {notSentCount > 0 && (
          <Button size="sm" variant={onlyNotSent ? 'primary' : 'secondary'} onClick={() => setOnlyNotSent((v) => !v)} aria-pressed={onlyNotSent}>
            Not sent ({notSentCount})
          </Button>
        )}
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon="🔍" title="No emails match this filter" compact />
      ) : (
        <ul className="divide-y divide-[var(--border-subtle)]">
          {filtered.map((n) => {
            const recipient = usersById.get(n.user_id)
            const { icon, label } = describeNotificationKind(n.kind)
            const status = emailLogStatus(n)
            return (
              <li key={n.id} className="flex items-start gap-3 py-2.5">
                {recipient ? (
                  <UserAvatar avatarData={recipient} size="sm" />
                ) : (
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-sm" aria-hidden="true">
                    {icon}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm text-[var(--text-primary)]">
                    <span className="font-medium">{recipient?.name ?? 'A former member'}</span> — {label}
                    {n.title && <> — &quot;{n.title}&quot;</>}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {formatDateTime(n.sent_at, zone)}
                    {status.reason && <> · {status.reason}</>}
                  </p>
                </div>
                <Badge variant={status.tone} size="sm">
                  {status.label}
                </Badge>
              </li>
            )
          })}
        </ul>
      )}

      {(rows?.length ?? 0) >= limit && (
        <div className="flex justify-center">
          <Button size="sm" variant="ghost" onClick={() => setLimit((l) => l + EMAIL_LOG_PAGE)} isLoading={isFetching}>
            Show more
          </Button>
        </div>
      )}
    </div>
  )
}
