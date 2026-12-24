/** A line of a sum as printed (contract 145; the same shape as `sumRows` in lib/money/positionWords returns). */
export interface SumRow {
  key: string
  label: string
  sign: '' | '+' | '−' | '='
  spoken: '' | 'plus' | 'less' | 'comes to'
  amount: string
  /** Never below 0. */
  minor: number
  note?: string
  strong: boolean
}

/**
 * The one way a sum is shown (142, 6.2): words, then the sign directly left of its figure, so the column can be added up. A subtotal has a light line
 * above it; the total is last, bold, under a firmer one. Where the room is narrow for the text size the figure goes under the words, still at the right.
 */
export function SumRows({ rows }: { rows: SumRow[] }) {
  return (
    <ul className="@container grid grid-cols-[minmax(0,1fr)_1rem_auto] gap-x-2 gap-y-2 text-body text-[var(--text-primary)]">
      {rows.map((row) => {
        const rule = row.strong ? 'border-t border-[var(--border-control)] pt-2 font-semibold' : row.sign === '=' ? 'border-t border-[var(--border-subtle)] pt-2' : ''
        return (
          <li key={row.key} className={`col-span-3 grid grid-cols-subgrid items-baseline ${rule}`.trim()}>
            <span className="min-w-0 break-words @max-[14em]:col-span-3">
              {row.label}
              {row.note && <span className="block text-meta font-normal text-[var(--text-secondary)]">{row.note}</span>}
            </span>
            <span aria-hidden="true" className="text-right tabular-nums @max-[14em]:col-start-2">
              {row.sign}
            </span>
            <span className="sr-only">{row.spoken}</span>
            <span className="whitespace-nowrap text-right tabular-nums @max-[14em]:col-start-3">{row.amount}</span>
          </li>
        )
      })}
    </ul>
  )
}
