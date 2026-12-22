import { Icon, type IconName } from '../../../components/ui'
import { formatDay } from '../../../lib/time/format'

/**
 * The 56px column on the left of a Days row. `date` is given only where the heading does not say the day (before and after the trip). With neither
 * a date nor a time the column holds `icon`, so it is never empty.
 */
export function RowTime({ date, time, month = false, icon }: { date?: string | null; time?: string | null; month?: boolean; icon?: IconName }) {
  return (
    <span className="flex w-14 flex-col text-meta tabular-nums text-[var(--text-secondary)]">
      {date && <span>{formatDay(date).split(' ').slice(0, 2).join(' ')}</span>}
      {/* More than a week out, "Thu 18" alone could be any month. */}
      {date && month && <span>{formatDay(date).split(' ')[2]}</span>}
      {time && <span>{time}</span>}
      {!date && !time && icon && <Icon name={icon} size={20} className="text-[var(--text-muted)]" />}
    </span>
  )
}
