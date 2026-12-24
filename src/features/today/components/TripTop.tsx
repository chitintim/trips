import { MetaText } from '../../../components/ui/MetaText'
import { DateTile, Icon, ProgressBar } from '../../../components/ui'
import { daysUntil } from '../../../lib/dates'
import { formatDateLong, formatDateRange, useTripToday } from '../../../lib/time'
import { getTripStatusLabel } from '../../../lib/tripStatus'
import { dayNofM } from '../../plan/lib/derivedMilestones'
import { DATES_UNDECIDED } from '../../../lib/tripDates'
import type { SetOffLine } from '../../people/lib/setOffLine'
import type { Trip, TripStatus } from '../../../types'

export interface TripTopProps {
  trip: Trip
  /** effectiveTripStage(trip). */
  stage: TripStatus
  /** "You set off tomorrow", from the person's own travel (setOffLine). */
  setOff?: SetOffLine | null
  /** Opens Your travel, for a line that asks about it. */
  onChangeTravel?: () => void
  /** The dates question is still open: no countdown and no date to count from. `line` is "2 options, answers by Fri 15 Jan". */
  undecided?: { line: string | null } | null
}

/**
 * The top of Today: the date tile, the one line that matters about time ("16 days to go", "Day 2 of 8", the place once it is over), then place, dates
 * and stage. The trip's name is in the header above. Everything is judged on the trip's calendar, and turns at the trip's midnight.
 */
export function TripTop({ trip, stage, setOff, onChangeTravel, undecided = null }: TripTopProps) {
  const today = useTripToday(trip)
  const day = stage === 'trip_ongoing' ? dayNofM(today, trip.start_date, trip.end_date) : null
  const days = daysUntil(trip.start_date, today)
  const finished = stage === 'trip_completed'
  const range = `${formatDateRange(trip.start_date, trip.end_date)} · ${getTripStatusLabel(stage)}`
  // The stored dates are a placeholder while the group is choosing: none of them is drawn or counted.
  const pending = !!undecided

  let headline: string
  let lines: Array<string | null | undefined>
  if (undecided) {
    headline = DATES_UNDECIDED
    lines = [undecided.line, trip.location]
  } else if (day) {
    headline = `Day ${day.n} of ${day.m}`
    lines = [trip.location, formatDateLong(today).replace(/ \d{4}$/, '')]
  } else if (finished) {
    headline = trip.location || getTripStatusLabel(stage)
    lines = [range]
  } else if (days >= 0) {
    headline = days === 0 ? 'It starts today' : `${days} ${days === 1 ? 'day' : 'days'} to go`
    lines = [trip.location, range]
  } else {
    headline = trip.location || getTripStatusLabel(stage)
    lines = [range]
  }

  return (
    <div className="flex flex-wrap items-center gap-3" data-testid="trip-top">
      {pending ? (
        // The stored dates are only a placeholder: no date is drawn.
        <span aria-hidden="true" className="flex h-[52px] w-12 shrink-0 items-center justify-center rounded-control bg-[var(--surface-sunken)] text-[var(--text-muted)]">
          <Icon name="plan" />
        </span>
      ) : (
        <DateTile seed={trip.id} date={day ? today : trip.start_date} />
      )}
      <div className="text-room">
        <p className="break-words text-heading text-[var(--text-primary)]">{headline}</p>
        {day && <ProgressBar size="sm" variant="neutral" value={day.n} max={day.m} aria-hidden="true" className="my-2" />}
        {lines.filter(Boolean).map((line) => (
          <p key={line} className="break-words text-meta text-[var(--text-muted)]">
            <MetaText text={line!} />
          </p>
        ))}
        {setOff &&
          (setOff.change && onChangeTravel ? (
            <button type="button" onClick={onChangeTravel} className="min-h-11 break-words text-left text-meta font-medium text-[var(--text-action)]">
              {setOff.text}
            </button>
          ) : (
            <p className="break-words text-meta font-medium text-[var(--text-primary)]">{setOff.text}</p>
          ))}
      </div>
    </div>
  )
}
