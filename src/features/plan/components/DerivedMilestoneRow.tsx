import { Button, Row, type IconName } from '../../../components/ui'
import { readableTitle } from '../../../lib/readableTitle'
import { formatDay } from '../../../lib/time/format'
import { RowTime } from './RowTime'
import type { DerivedMilestone, DerivedMilestoneKind } from '../lib/derivedMilestones'

const ICON: Record<DerivedMilestoneKind, IconName> = { arrival_day: 'arrive', departure_day: 'depart', accommodation_span: 'bed', flight_day: 'plane' }

export interface DerivedMilestoneRowProps {
  milestone: DerivedMilestone
  onMaterialize: (milestone: DerivedMilestone) => void
  isMaterializing?: boolean
  /** Organisers only: turns the line into a plan item they can give a time and change. */
  canMaterialize?: boolean
  /** Before and after the trip, the row carries its own date. */
  date?: string | null
}

/** A stay or a flight that is in the bookings but not yet on the plan itself. It follows the booking until an organiser makes it an event. */
export function DerivedMilestoneRow({ milestone, onMaterialize, isMaterializing, canMaterialize = true, date = null }: DerivedMilestoneRowProps) {
  const until = milestone.endDate !== milestone.date ? `until ${formatDay(milestone.endDate)}` : null
  const title = readableTitle(milestone.title).text
  const row = (
    <Row
      className="min-w-0 flex-1 basis-64 !border-t-0"
      leading={<RowTime date={date} icon={ICON[milestone.kind]} />}
      title={title}
      meta={[milestone.subtitle, until].filter(Boolean).join(', ') || undefined}
    />
  )
  // The words keep their room: where the button does not fit beside them it goes on a line of its own under them.
  return (
    <div className="flex flex-wrap items-center border-t border-[var(--border-subtle)] first:border-t-0">
      {row}
      {canMaterialize && (
        <span className="ml-auto mr-2 flex py-1 pl-2">
          <Button variant="quiet" size="sm" aria-label={`Make it an event: ${title}`} disabled={isMaterializing} onClick={() => onMaterialize(milestone)}>
            Make it an event
          </Button>
        </span>
      )}
    </div>
  )
}
