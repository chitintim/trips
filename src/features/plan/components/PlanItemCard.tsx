import { Badge, Row } from '../../../components/ui'
import { formatTime } from '../../timeline/lib/categoryConfig'
import { RowTime } from './RowTime'
import type { PlanItem } from '../lib/planItems'
import type { Tables } from '../../../types/database.types'
import type { Trip } from '../../../types'

export interface PlanItemCardProps {
  item: PlanItem
  place?: Tables<'places'>
  onOpen: (item: PlanItem) => void
  /** Accepted for older callers; the row reads nothing from the trip. */
  trip?: Trip
  /** Accepted for older callers; every item is one row now. */
  compact?: boolean
  dense?: boolean
  /**
   * The date is more than a week from the trip dates (`isBeyondTravelWindow`): "Check the date", in case the trip dates changed or the year was
   * mistyped. Never moved for them.
   */
  checkDate?: boolean
  /** A short extra line, e.g. a travel leg's "Sets off Sat 21 Dec 21:00 · lands next day". */
  subline?: string | null
  /** This item's time overlaps another item on the same day. */
  timeClash?: boolean
  /** The titles of what it overlaps, so the row can say which. */
  clashesWith?: readonly string[]
  /** Where, for an event that has words for a location but no saved place. */
  where?: string | null
  /** Before and after the trip, the row carries its own date above the time. */
  date?: string | null
}

function clashText(titles: readonly string[]): string {
  if (titles.length === 0) return 'Clashes with something else'
  if (titles.length === 1) return `Clashes with ${titles[0]}`
  return `Clashes with ${titles[0]} and ${titles.length - 1} more`
}

/** One thing on the plan: its time on the left, its title, one second line, and "Booked" if it is. A tap opens it. */
export function PlanItemCard({ item, place, onOpen, checkDate = false, subline = null, timeClash = false, clashesWith = [], where = null, date = null }: PlanItemCardProps) {
  const cancelled = !!item.booking?.cancelled
  const start = !item.allDay && item.startTime ? formatTime(item.startTime) : null
  const end = start && item.endTime ? `Until ${formatTime(item.endTime)}${item.endTime < item.startTime! ? ' next day' : ''}` : null
  const details = [checkDate ? 'Check the date' : null, end, subline, place?.name ?? where].filter(Boolean).join(' · ')
  const meta = cancelled ? 'Booking cancelled, needs rebooking' : timeClash ? clashText(clashesWith) : details
  return (
    <Row
      leading={<RowTime date={date} month={checkDate} time={start ?? (item.allDay ? 'All day' : null)} />}
      title={item.title}
      meta={meta || undefined}
      metaTone={cancelled ? 'danger' : timeClash || checkDate ? 'warn' : 'muted'}
      trailing={item.stage === 'booked' && !cancelled ? <Badge variant="success">Booked</Badge> : undefined}
      chevron={false}
      aria-haspopup="dialog"
      onClick={() => onOpen(item)}
    />
  )
}
