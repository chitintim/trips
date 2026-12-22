import { Link } from 'react-router-dom'
import { Banner } from '../../../components/ui'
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
        <Banner
          key={n.id}
          action={
            <Link
              to={`/${tripId}?open=claim:${n.expenseId}`}
              className="inline-flex min-h-11 items-center rounded-control border border-[var(--border-control)] px-3 text-body font-semibold text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]"
            >
              That&apos;s wrong
            </Link>
          }
        >
          You were charged a share of the leftovers on {n.description ? <>&quot;{n.description}&quot;</> : 'a receipt'}.
        </Banner>
      ))}
    </div>
  )
}
