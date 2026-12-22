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

  const maxValue = Math.max(1, ...entries.map((e) => e.myTotalMajor))

  return (
    <ul className="space-y-2" aria-label="Spending per day">
      {entries.map((entry) => (
        <li key={entry.date} className="flex items-center gap-2 text-meta">
          <span className="w-24 shrink-0 break-words text-[var(--text-muted)]">{entry.label}</span>
          <svg viewBox="0 0 100 8" width="100%" height="8" preserveAspectRatio="none" className="min-w-0 flex-1" aria-hidden="true">
            <rect x="0" y="0" width="100" height="8" fill="var(--surface-sunken)" />
            <rect x="0" y="0" width={Math.max(0, (entry.myTotalMajor / maxValue) * 100)} height="8" fill="var(--action)" />
          </svg>
          <span className="w-20 shrink-0 text-right tabular-nums text-[var(--text-primary)]">{formatMoney(entry.myTotalMajor, currency)}</span>
        </li>
      ))}
    </ul>
  )
}
