import { EmptyState, Icon } from '../../../components/ui'
import { TRIP_HUES } from '../../../lib/tripColour'
import { categoryLabel } from '../lib/categoryStyle'
import { formatMoney } from '../lib/formatMoney'
import type { CategoryBreakdownEntry } from './personalAnalytics'

export interface CategoryDonutChartProps {
  entries: CategoryBreakdownEntry[]
  currency: string
  size?: number
}

/** The segments take the six trip hues, at the date tile's saturation and lightness (index.css works out --trip from the hue). */
const hueOf = (i: number) => ({ '--trip-h': TRIP_HUES[i % TRIP_HUES.length] }) as React.CSSProperties

/** Hand-rolled SVG donut of category spend (no chart library), with every value written beside its mark. */
export function CategoryDonutChart({ entries, currency, size = 160 }: CategoryDonutChartProps) {
  const total = entries.reduce((sum, e) => sum + e.myTotalMajor, 0)
  if (total <= 0 || entries.length === 0) {
    return <EmptyState compact icon={<Icon name="chart-pie" />} title="No spending yet" description="A breakdown by category shows up here once you've added expenses." />
  }

  const radius = 45
  const circumference = 2 * Math.PI * radius
  let cumulativePercent = 0

  const arcs = entries.map((entry) => {
    const percent = entry.myTotalMajor / total
    const dashArray = `${circumference * percent} ${circumference * (1 - percent)}`
    const dashOffset = -cumulativePercent * circumference
    cumulativePercent += percent
    return { entry, percent, dashArray, dashOffset }
  })

  return (
    <div className="space-y-4">
      <div className="relative mx-auto" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label="Spending by category">
          <circle cx="50" cy="50" r={radius} fill="none" stroke="var(--surface-sunken)" strokeWidth="10" />
          {arcs.map(({ entry, dashArray, dashOffset }, i) => (
            <circle
              key={entry.category}
              data-trip-hue=""
              style={hueOf(i)}
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              stroke="var(--trip)"
              strokeWidth="10"
              strokeDasharray={dashArray}
              strokeDashoffset={dashOffset}
              transform="rotate(-90 50 50)"
            />
          ))}
        </svg>
        <p className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
          <span className="break-all text-body font-semibold tabular-nums text-[var(--text-primary)]">{formatMoney(total, currency)}</span>
          <span className="text-meta text-[var(--text-muted)]">total</span>
        </p>
      </div>

      <ul className="space-y-2">
        {entries.map((entry, i) => (
          <li key={entry.category} className="flex items-center gap-2 text-meta">
            <span data-trip-hue="" className="h-3 w-3 shrink-0 rounded-full bg-[var(--trip)]" style={hueOf(i)} />
            <span className="min-w-0 flex-1 break-words text-[var(--text-primary)]">{categoryLabel(entry.category)}</span>
            <span className="tabular-nums text-[var(--text-muted)]">{Math.round(entry.percentOfMyTotal)}%</span>
            <span className="text-right font-medium tabular-nums text-[var(--text-primary)]">{formatMoney(entry.myTotalMajor, currency)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
