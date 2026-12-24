import { formatDateLong, formatDay } from '../../../lib/time/format'
import { addDays } from '../../../lib/tripWindow'
import { daysUntil } from '../../../lib/dates'
import { getMyExtraTravelLegs, getMyTravelEvents, travelLegOtherEnd } from './travelDetails'
import type { TimelineEvent, TripStatus } from '../../../types'

/** Travel this many days before the start is taken to belong to the dates the trip had before it was moved. */
const MOVED_AFTER_DAYS = 14

export interface SetOffInput {
  events: TimelineEvent[]
  userId: string | undefined
  start: string
  end: string
  /** The group is still choosing the dates: the stored ones are a placeholder. */
  undecided: boolean
  stage: TripStatus
  /** The trip's date. */
  today: string
}

export interface SetOffLine {
  text: string
  /** The travel does not fit the trip any more: the line opens Your travel. */
  change?: true
}

/**
 * The person's first day of travel, and which of the two days was typed. The stored travel falls back to the ARRIVAL day when no set-off day was
 * typed (travelDetails), so the two are told apart here.
 */
function firstTravel(events: TimelineEvent[], userId: string | undefined): { day: string; setOff: boolean } | null {
  if (!userId) return null
  const days: Array<{ day: string; setOff: boolean }> = []
  const { arrival } = getMyTravelEvents(events, userId)
  if (arrival) {
    const typed = travelLegOtherEnd(arrival).setOffDate
    if (typed) days.push({ day: typed, setOff: true })
    else if (arrival.event_date) days.push({ day: arrival.event_date, setOff: false })
  }
  // A journey of their own before the trip is a day they set off.
  for (const e of getMyExtraTravelLegs(events, userId).before) if (e.event_date) days.push({ day: e.event_date, setOff: true })
  return days.sort((a, b) => a.day.localeCompare(b.day))[0] ?? null
}

/** "You set off tomorrow", "You arrive on Friday 22 January", or the question for travel a moved trip left behind (141 section 4.5). */
export function setOffLine({ events, userId, start, end, undecided, stage, today }: SetOffInput): SetOffLine | null {
  if (undecided || stage === 'trip_completed') return null
  const travel = firstTravel(events, userId)
  if (!travel) return null
  const { day, setOff } = travel
  if (day < addDays(start, -MOVED_AFTER_DAYS) || day > end) {
    return { text: `Your travel is down for ${formatDay(day)}, and the trip now starts ${formatDay(start)}. Does it need changing?`, change: true }
  }
  const away = daysUntil(day, today)
  if (away < 0) return null
  if (setOff && away <= 1) return { text: away === 0 ? 'You set off today' : 'You set off tomorrow' }
  if (stage !== 'booked_awaiting_departure' && stage !== 'trip_ongoing') return null
  if (!setOff && away <= 1) return { text: away === 0 ? 'You arrive today' : 'You arrive tomorrow' }
  const when = formatDateLong(day).replace(/ \d{4}$/, '') // "Friday 22 January"
  return { text: `${setOff ? 'You set off' : 'You arrive'} on ${when}` }
}
