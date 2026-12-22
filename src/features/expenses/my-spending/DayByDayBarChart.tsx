import { EmptyState, Icon } from '../../../components/ui'
import { formatMoney } from '../lib/formatMoney'
import type { DayBreakdownEntry } from './personalAnalytics'

export interface DayByDayBarChartProps {
  entries: DayBreakdownEntry[]
  currency: string
}

/** Spend per day: one bar per day with its amount beside it. Plain SVG, no chart library. */
export function DayByDayBarChart({ entries, currency }: DayByDayBarChartProps) {
  // Audit finding #10: returning null here left a heading with nothing under it.
  if (entries.length === 0) {
    return <EmptyState compact icon={<Icon name="chart-bars" />} title="No spending yet" description="Day-by-day spend shows up here once you've added expenses." />
  }

  const spent = entries.filter((e) => e.myTotalMajor !== 0)
  const quiet = entries.length - spent.length
  const maxValue = Math.max(1, ...spent.map((e) => e.myTotalMajor))

  return (
    <div className="space-y-2">
      {spent.length > 0 && (
        // The three columns are shared by every row, so a label is as wide as the longest one and stays on one line.
        <ul className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2 gap-y-2" aria-label="Spending per day">
          {spent.map((entry) => (
            <li key={entry.date} className="col-span-3 grid grid-cols-subgrid items-center text-meta">
              <span className="whitespace-nowrap text-[var(--text-muted)]">{entry.label}</span>
              <svg viewBox="0 0 100 8" width="100%" height="8" preserveAspectRatio="none" className="min-w-0" aria-hidden="true">
                <rect x="0" y="0" width="100" height="8" fill="var(--surface-sunken)" />
                <rect x="0" y="0" width={Math.max(0, (entry.myTotalMajor / maxValue) * 100)} height="8" fill="var(--action)" />
              </svg>
              <span className="whitespace-nowrap text-right tabular-nums text-[var(--text-primary)]">{formatMoney(entry.myTotalMajor, currency)}</span>
            </li>
          ))}
        </ul>
      )}
      {quiet > 0 && (
        <p className="text-meta text-[var(--text-muted)]">
          No spending on {quiet} {quiet === 1 ? 'day' : 'days'}
        </p>
      )}
    </div>
  )
}
