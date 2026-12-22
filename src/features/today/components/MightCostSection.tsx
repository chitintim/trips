import { Card, Row, Section, Skeleton } from '../../../components/ui'
import { useYourCostModel } from '../../../lib/queries/useYourCostModel'
import { mightCost } from '../lib/mightCost'
import { fullCostLink } from '../lib/organizerLink'
import type { Trip } from '../../../types'

/** For somebody who has not replied: the figure, and the organiser's full-cost link, which they need before they answer. */
export function MightCostSection({ trip }: { trip: Trip }) {
  const { model, isLoading } = useYourCostModel(trip)
  const cost = isLoading ? null : mightCost(model, trip)
  const link = fullCostLink(trip)
  if (!isLoading && !cost && !link) return null
  return (
    <Section title="What it might cost">
      <Card noPadding>
        {isLoading && (
          <div className="p-4">
            <Skeleton variant="text" lines={2} />
          </div>
        )}
        {cost && <Row title="Planned so far" meta={cost.meta} trailing={cost.amount} />}
        {link && (
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-14 items-center break-all border-t border-[var(--border-subtle)] px-4 py-3 text-body font-semibold text-[var(--text-action)] first:border-t-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)]"
          >
            Organiser’s link: {link.host}
          </a>
        )}
      </Card>
    </Section>
  )
}
