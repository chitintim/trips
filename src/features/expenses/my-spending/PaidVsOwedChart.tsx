import { formatMoney } from '../lib/formatMoney'
import type { PaidVsOwedEntry } from './personalAnalytics'

export interface PaidVsOwedChartProps {
  entries: PaidVsOwedEntry[]
  currency: string
}

/**
 * Hand-rolled SVG horizontal paired-bar chart: per-person paid vs owed
 * (plan §8/§10). No chart library; small SVG per row, token colors.
 */
export function PaidVsOwedChart({ entries, currency }: PaidVsOwedChartProps) {
  const maxValue = Math.max(1, ...entries.flatMap((e) => [e.paidMajor, e.owedMajor]))

  return (
    <div className="space-y-3">
      {entries.map((entry) => (
        <div key={entry.userId}>
          <p className="mb-1 break-words text-meta font-medium text-[var(--text-secondary)]">{entry.name}</p>
          <div className="space-y-1">
            <BarRow label="Paid" value={entry.paidMajor} max={maxValue} color="var(--action)" currency={currency} />
            <BarRow label="Owed" value={entry.owedMajor} max={maxValue} color="var(--border-control)" currency={currency} />
          </div>
        </div>
      ))}
    </div>
  )
}

function BarRow({ label, value, max, color, currency }: { label: string; value: number; max: number; color: string; currency: string }) {
  const percent = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-meta text-[var(--text-muted)]">{label}</span>
      {/* Audit finding #10: siblings (DayByDayBarChart/CategoryDonutChart) both label their SVGs -- these per-row bars didn't. */}
      <svg
        viewBox="0 0 100 8"
        width="100%"
        height="10"
        preserveAspectRatio="none"
        className="flex-1"
        role="img"
        aria-label={`${label}: ${formatMoney(value, currency)}`}
      >
        <rect x="0" y="0" width="100" height="8" rx="2" fill="var(--surface-sunken)" />
        <rect x="0" y="0" width={percent} height="8" rx="2" fill={color} />
      </svg>
      <span className="w-20 shrink-0 text-right text-meta tabular-nums">{formatMoney(value, currency)}</span>
    </div>
  )
}
