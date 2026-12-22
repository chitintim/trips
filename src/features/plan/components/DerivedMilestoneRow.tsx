import { IconButton, Row } from '../../../components/ui'
import { formatDay } from '../../../lib/time/format'
import { RowTime } from './RowTime'
import type { DerivedMilestone } from '../lib/derivedMilestones'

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
  return (
    <Row
      leading={<RowTime date={date} />}
      title={milestone.title}
      meta={[milestone.subtitle, until].filter(Boolean).join(', ') || undefined}
      action={
        canMaterialize ? (
          <IconButton icon="add" label={`Make ${milestone.title} an event`} disabled={isMaterializing} onClick={() => onMaterialize(milestone)} />
        ) : undefined
      }
    />
  )
}
