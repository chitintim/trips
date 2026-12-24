import { useMemo, useState } from 'react'
import { formatRelative } from '../../../lib/time'
import { Button, Card, EmptyState, Icon, Row, Skeleton } from '../../../components/ui'
import { ACTIVITY_PAGE, useActivityFeed } from '../../../lib/queries/useActivityFeed'
import { loadView } from '../../../lib/queries/loadView'
import { useParticipants } from '../../../lib/queries/useTrip'
import { renderActivity } from '../lib/activity'

export interface ActivityFeedPanelProps {
  tripId: string
}

/**
 * Lightweight per-trip activity feed (plan §14) with human-readable verbs:
 * "Alex claimed 3 items", "Poll 'Saturday dinner' closed".
 */
export function ActivityFeedPanel({ tripId }: ActivityFeedPanelProps) {
  const [limit, setLimit] = useState(ACTIVITY_PAGE)
  const feed = useActivityFeed(tripId, limit)
  const { data: entries, isFetching, refetch } = feed
  const view = loadView(feed)
  const { data: participants } = useParticipants(tripId)

  const names = useMemo(() => new Map((participants ?? []).map((p) => [p.user_id, p.user?.full_name || 'Someone'])), [participants])

  if (view === 'loading') return <Skeleton variant="list" lines={5} />

  if (view === 'failed') {
    return (
      <EmptyState
        title="Couldn't load the activity"
        description="Check your connection and try again."
        action={
          <Button variant="secondary" onClick={() => void refetch()}>
            Try again
          </Button>
        }
      />
    )
  }

  if (!entries || entries.length === 0) {
    return <EmptyState title="Nothing has happened yet." compact />
  }

  return (
    <div className="space-y-3">
      <Card noPadding>
        {entries.map((entry) => {
          const actorName = (entry.actor ? names.get(entry.actor) : undefined) ?? (entry.actor ? 'Someone' : 'Trips')
          const rendered = renderActivity(entry, actorName, (id) => names.get(id))
          return <Row key={entry.id} leading={<Icon name={rendered.icon} />} title={rendered.text} meta={formatRelative(entry.created_at)} />
        })}
      </Card>
      {entries.length >= limit && (
        <div className="flex justify-center">
          <Button size="sm" variant="quiet" onClick={() => setLimit((l) => l + ACTIVITY_PAGE)} isLoading={isFetching}>
            Show more
          </Button>
        </div>
      )}
    </div>
  )
}
