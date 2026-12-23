import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Disclosure, Icon, Row, type IconName } from '../../../components/ui'
import { ICONS } from '../../../components/ui/Icon/icons'
import { ACTIVITY_PAGE, useActivityFeed, type ActivityFeedEntry } from '../../../lib/queries/useActivityFeed'
import { useParticipants } from '../../../lib/queries/useTrip'
import { expensePath } from '../../../lib/share/tripLinks'
import { renderActivity } from '../../organizer'
import { formatRelativeTime } from '../../notes'

const SHOWN = 8

/** The activity model gives an icon's name; anything else (an emoji from before that change) is shown as it is. Decoration either way. */
function ActivityIcon({ icon }: { icon: string }) {
  return Object.prototype.hasOwnProperty.call(ICONS, icon) ? <Icon name={icon as IconName} size={20} /> : <span aria-hidden="true">{icon}</span>
}

/** Where an entry leads, from the thing it is about. Null when it names nothing that can be opened (no id, or it says the thing was deleted). */
function activityPath(tripId: string, entry: ActivityFeedEntry): string | null {
  const entity = entry.entity && typeof entry.entity === 'object' && !Array.isArray(entry.entity) ? (entry.entity as Record<string, unknown>) : null
  const id = typeof entity?.id === 'string' ? entity.id : null
  if (!id || /deleted|removed/.test(entry.verb)) return null
  switch (entity!.type) {
    case 'expense':
      return expensePath(tripId, id)
    case 'section':
      return `/${tripId}?open=question:${id}`
    case 'option':
    case 'timeline_event':
      return `/${tripId}?open=item:${id}`
    case 'settlement':
      return `/${tripId}?open=settle`
    case 'checklist_item':
      return `/${tripId}?open=todo:${id}`
    case 'participant':
    case 'confirmation':
    case 'user':
      return `/${tripId}/people`
    default:
      return null
  }
}

/** "Recent activity", closed, at the bottom of Today. The full feed is in Organiser tools. */
export function RecentActivitySection({ tripId }: { tripId: string }) {
  const navigate = useNavigate()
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
            const path = activityPath(tripId, entry)
            return (
              <li key={entry.id} className="inset-line">
                <Row
                  leading={
                    <span className="flex w-6 justify-center">
                      <ActivityIcon icon={rendered.icon} />
                    </span>
                  }
                  title={rendered.text}
                  meta={formatRelativeTime(entry.created_at)}
                  onClick={path ? () => navigate(path) : undefined}
                />
              </li>
            )
          })}
        </ul>
        {entries.length > shown && (
          <div className="inset-line flex justify-end px-2 py-1">
            <Button size="sm" variant="quiet" onClick={() => setShown((n) => n + SHOWN * 2)}>
              Show more
            </Button>
          </div>
        )}
      </Disclosure>
    </Card>
  )
}
