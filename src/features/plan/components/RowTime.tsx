import { formatDay } from '../../../lib/time/format'

/** The 56px column on the left of a Days row. `date` is given only where the heading does not say the day (before and after the trip). */
export function RowTime({ date, time, month = false }: { date?: string | null; time?: string | null; month?: boolean }) {
  return (
    <span className="flex w-14 flex-col text-meta tabular-nums text-[var(--text-secondary)]">
      {date && <span>{formatDay(date).split(' ').slice(0, 2).join(' ')}</span>}
      {/* More than a week out, "Thu 18" alone could be any month. */}
      {date && month && <span>{formatDay(date).split(' ')[2]}</span>}
      {time && <span>{time}</span>}
    </span>
  )
}
