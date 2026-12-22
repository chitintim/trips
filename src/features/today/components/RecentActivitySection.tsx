import { useMemo, useState } from 'react'
import { Button, Card, Disclosure, Icon, type IconName } from '../../../components/ui'
import { ICONS } from '../../../components/ui/Icon/icons'
import { ACTIVITY_PAGE, useActivityFeed } from '../../../lib/queries/useActivityFeed'
import { useParticipants } from '../../../lib/queries/useTrip'
import { renderActivity } from '../../organizer'
import { formatRelativeTime } from '../../notes'

const SHOWN = 8

/** The activity model gives an icon's name; anything else (an emoji from before that change) is shown as it is. Decoration either way. */
function ActivityIcon({ icon }: { icon: string }) {
  return Object.prototype.hasOwnProperty.call(ICONS, icon) ? <Icon name={icon as IconName} size={20} /> : <span aria-hidden="true">{icon}</span>
}

/** "Recent activity", closed, at the bottom of Today. The full feed is in Organiser tools. */
export function RecentActivitySection({ tripId }: { tripId: string }) {
  const [shown, setShown] = useState(SHOWN)
  // one more than is shown is enough to know whether there is more
  const { data: entries = [] } = useActivityFeed(tripId, Math.ceil((shown + 1) / ACTIVITY_PAGE) * ACTIVITY_PAGE)
  const { data: participants = [] } = useParticipants(tripId)

  const nameFor = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of participants) map.set(p.user_id, p.user?.first_name || p.user?.full_name || 'Someone')
    return (userId: string | null) => (userId ? (map.get(userId) ?? 'Someone') : 'Someone')
  }, [participants])

  if (entries.length === 0) return null

  return (
    <Card noPadding>
      <Disclosure title="Recent activity">
        <ul>
          {entries.slice(0, shown).map((entry) => {
            const rendered = renderActivity(entry, nameFor(entry.actor), (id) => nameFor(id))
            return (
              <li key={entry.id} className="flex gap-3 border-t border-[var(--border-subtle)] px-4 py-3">
                <span className="flex w-6 shrink-0 justify-center text-[var(--text-muted)]">
                  <ActivityIcon icon={rendered.icon} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-body text-[var(--text-primary)]">{rendered.text}</span>
                  <span className="block text-meta text-[var(--text-muted)]">{formatRelativeTime(entry.created_at)}</span>
                </span>
              </li>
            )
          })}
        </ul>
        {entries.length > shown && (
          <div className="flex justify-end border-t border-[var(--border-subtle)] px-2 py-1">
            <Button size="sm" variant="quiet" onClick={() => setShown((n) => n + SHOWN * 2)}>
              Show more
            </Button>
          </div>
        )}
      </Disclosure>
    </Card>
  )
}
