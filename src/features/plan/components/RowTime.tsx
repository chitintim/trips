import { formatDay } from '../../../lib/time/format'

/** The 56px column on the left of a Days row. `date` is given only where the heading does not say the day (before and after the trip). */
export function RowTime({ date, time }: { date?: string | null; time?: string | null }) {
  return (
    <span className="flex w-14 flex-col text-meta tabular-nums text-[var(--text-secondary)]">
      {date && <span>{formatDay(date).split(' ').slice(0, 2).join(' ')}</span>}
      {time && <span>{time}</span>}
    </span>
  )
}
