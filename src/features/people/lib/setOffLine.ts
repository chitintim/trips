import { formatDateLong } from '../../../lib/time/format'
import { daysUntil } from '../../../lib/dates'

/**
 * The extra pre-trip countdown line: "You set off today / tomorrow / Sunday 6 December".
 * Null when there is no own travel date, it is not before the trip start, or it is already past.
 * `today` is the trip's date (tripToday) or a local Date (never derived from toISOString).
 */
export function setOffLine(
  earliestTravelDate: string | null,
  tripStartDate: string,
  today: Date | string = new Date(),
): string | null {
  if (!earliestTravelDate || earliestTravelDate >= tripStartDate) return null
  const away = daysUntil(earliestTravelDate, today)
  if (away < 0) return null
  if (away === 0) return 'You set off today'
  if (away === 1) return 'You set off tomorrow'
  const when = formatDateLong(earliestTravelDate).replace(/ \d{4}$/, '') // "Sunday 6 December"
  return `You set off ${when}`
}
