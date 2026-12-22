import { EmptyState, Icon } from '../../../components/ui'
import { TRIP_HUES } from '../../../lib/tripColour'
import type { ExpenseCategory } from '../types'
import { categoryLabel } from '../lib/categoryStyle'
import { formatMoney } from '../lib/formatMoney'
import type { CategoryBreakdownEntry } from './personalAnalytics'

export interface CategoryDonutChartProps {
  entries: CategoryBreakdownEntry[]
  currency: string
  size?: number
}

/** Each category keeps its own one of the six trip colours, whatever is in the list and in whatever order (src/styles/trip-tiles.css). */
const CATEGORY_TILE: Record<ExpenseCategory, (typeof TRIP_HUES)[number]> = {
  accommodation: 1,
  transport: 2,
  food: 3,
  activities: 4,
  equipment: 5,
  other: 6,
}
const colourOf = (category: ExpenseCategory) => `var(--trip-${CATEGORY_TILE[category] ?? CATEGORY_TILE.other})`

/** Segments that touch are kept apart by this much of the ring (in the 100-wide drawing), so two colours never run into each other. */
const GAP = 1

/** Hand-rolled SVG donut of category spend (no chart library), with every value written beside its mark. */
export function CategoryDonutChart({ entries, currency, size = 160 }: CategoryDonutChartProps) {
  const total = entries.reduce((sum, e) => sum + e.myTotalMajor, 0)
  if (total <= 0 || entries.length === 0) {
    return <EmptyState compact icon={<Icon name="chart-pie" />} title="No spending yet" description="A breakdown by category shows up here once you've added expenses." />
  }

  const radius = 45
  const circumference = 2 * Math.PI * radius
  let cumulativePercent = 0
  const gap = entries.filter((e) => e.myTotalMajor > 0).length > 1 ? GAP : 0

  const arcs = entries.map((entry) => {
    const percent = entry.myTotalMajor / total
    const length = circumference * percent
    // A sliver shorter than the gap still shows.
    const drawn = Math.max(length - gap, Math.min(length, 0.5))
    const dashArray = `${drawn} ${circumference - drawn}`
    const dashOffset = -cumulativePercent * circumference
    cumulativePercent += percent
    return { entry, percent, dashArray, dashOffset }
  })

  return (
    <div className="space-y-4">
      <div className="relative mx-auto" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label="Spending by category">
          <circle cx="50" cy="50" r={radius} fill="none" stroke="var(--surface-sunken)" strokeWidth="10" />
          {arcs.map(({ entry, dashArray, dashOffset }) => (
            <circle
              key={entry.category}
              data-category={entry.category}
              style={{ stroke: colourOf(entry.category) }}
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              strokeWidth="10"
              strokeDasharray={dashArray}
              strokeDashoffset={dashOffset}
              transform="rotate(-90 50 50)"
            />
          ))}
        </svg>
        <p className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
          <span className="max-w-full break-words text-body font-semibold tabular-nums text-[var(--text-primary)]">{formatMoney(total, currency)}</span>
          <span className="text-meta text-[var(--text-muted)]">total</span>
        </p>
      </div>

      <ul className="space-y-2">
        {entries.map((entry) => (
          <li key={entry.category} className="flex items-center gap-2 text-meta">
            <span data-category-dot={entry.category} aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: colourOf(entry.category) }} />
            <span className="min-w-0 flex-1 break-words text-[var(--text-primary)]">{categoryLabel(entry.category)}</span>
            <span className="tabular-nums text-[var(--text-muted)]">{Math.round(entry.percentOfMyTotal)}%</span>
            <span className="text-right font-medium tabular-nums text-[var(--text-primary)]">{formatMoney(entry.myTotalMajor, currency)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
