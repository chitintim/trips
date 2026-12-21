import { Link } from 'react-router-dom'
import { Card } from '../../../components/ui'
import { useLeftoverNotices } from '../lib/useLeftoverNotices'

export interface LeftoverNoticeCardProps {
  tripId: string
}

/**
 * For the person charged part of the unclaimed items of a receipt once its claim deadline passed. Mirrors the email, so it is not missed.
 * Shows nothing when there is nothing to say. "That's wrong" opens the receipt (the same `?open=claim:` link the emails use).
 */
export function LeftoverNoticeCard({ tripId }: LeftoverNoticeCardProps) {
  const { data } = useLeftoverNotices(tripId)
  if (!data || data.length === 0) return null
  return (
    <div className="space-y-2" data-testid="leftover-notices">
      {data.map((n) => (
        <Card key={n.id} variant="flat">
          <Card.Content className="flex items-center justify-between gap-3">
            <p className="min-w-0 break-words text-sm text-[var(--text-primary)]">
              You were charged a share of the leftovers on {n.description ? <>&quot;{n.description}&quot;</> : 'a receipt'}.
            </p>
            <Link
              to={`/${tripId}?open=claim:${n.expenseId}`}
              className="shrink-0 text-sm font-medium text-accent-700 underline"
            >
              That&apos;s wrong
            </Link>
          </Card.Content>
        </Card>
      ))}
    </div>
  )
}
