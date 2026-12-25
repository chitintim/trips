import { formatMoney } from '../lib/formatMoney'
import type { PaidVsOwedEntry } from './personalAnalytics'
import { useStackedBars } from './useStackedBars'

export interface PaidVsOwedChartProps {
  entries: PaidVsOwedEntry[]
  currency: string
}

/**
 * Hand-rolled SVG horizontal paired-bar chart: what each person paid beside their share of what was spent
 * (plan §8/§10). No chart library; small SVG per row, token colors.
 */
export function PaidVsOwedChart({ entries, currency }: PaidVsOwedChartProps) {
  const maxValue = Math.max(1, ...entries.flatMap((e) => [e.paidMajor, e.owedMajor]))
  const [listRef, stacked] = useStackedBars({ label: 3, amount: 5 })

  return (
    // One set of columns for every row, so the bars are on one scale however long a sum is.
    <div ref={listRef} className={stacked ? 'space-y-3' : 'grid grid-cols-[3rem_minmax(0,1fr)_minmax(5rem,auto)] gap-x-2 gap-y-3'}>
      {entries.map((entry) => (
        <div key={entry.userId} className={stacked ? '' : 'col-span-3 grid grid-cols-subgrid'}>
          <p className="col-span-3 mb-1 break-words text-meta font-medium text-[var(--text-secondary)]">{entry.name}</p>
          <div className={stacked ? 'space-y-1' : 'col-span-3 grid grid-cols-subgrid gap-y-1'}>
            <BarRow stacked={stacked} label="Paid" value={entry.paidMajor} max={maxValue} color="var(--action)" currency={currency} />
            <BarRow stacked={stacked} label="Share" value={entry.owedMajor} max={maxValue} color="var(--border-control)" currency={currency} />
          </div>
        </div>
      ))}
    </div>
  )
}

function BarRow({ stacked, label, value, max, color, currency }: { stacked: boolean; label: string; value: number; max: number; color: string; currency: string }) {
  const percent = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return (
    <div className={stacked ? 'flex flex-wrap items-baseline justify-between gap-x-2' : 'col-span-3 grid grid-cols-subgrid items-center'}>
      <span data-part="label" className="text-meta text-[var(--text-muted)]">
        {label}
      </span>
      {/* Audit finding #10: siblings (DayByDayBarChart/CategoryDonutChart) both label their SVGs -- these per-row bars didn't. */}
      <svg
        viewBox="0 0 100 8"
        width="100%"
        height="10"
        preserveAspectRatio="none"
        className={stacked ? 'order-last basis-full' : 'min-w-0'}
        role="img"
        aria-label={`${label}: ${formatMoney(value, currency)}`}
      >
        <rect x="0" y="0" width="100" height="8" rx="2" fill="var(--surface-sunken)" />
        <rect x="0" y="0" width={percent} height="8" rx="2" fill={color} />
      </svg>
      <span data-part="amount" className={`text-right text-meta tabular-nums ${stacked ? 'ml-auto min-w-0 [overflow-wrap:anywhere]' : 'whitespace-nowrap'}`}>
        {formatMoney(value, currency)}
      </span>
    </div>
  )
}
