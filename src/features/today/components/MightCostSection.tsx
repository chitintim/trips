import { Card, Row, Section, Skeleton } from '../../../components/ui'
import { useYourCostModel } from '../../../lib/queries/useYourCostModel'
import { mightCost } from '../lib/mightCost'
import type { Trip } from '../../../types'

export function MightCostSection({ trip }: { trip: Trip }) {
  const { model, isLoading } = useYourCostModel(trip)
  const cost = isLoading ? null : mightCost(model, trip)
  if (!isLoading && !cost) return null
  return (
    <Section title="What it might cost">
      <Card noPadding>
        {cost ? (
          <Row title="Planned so far" meta={cost.meta} trailing={cost.amount} />
        ) : (
          <div className="p-4">
            <Skeleton variant="text" lines={2} />
          </div>
        )}
      </Card>
    </Section>
  )
}
