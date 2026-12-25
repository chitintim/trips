import { MetaText } from '../../../components/ui/MetaText'
import type { SumRow } from '../../../lib/money/positionWords'
/**
 * The one way a sum is shown (142, 6.2): words, then the sign directly left of its figure, so the column can be added up. A subtotal has a light line
 * above it; the total is last, bold, under a firmer one. Where the room is narrow for the text size the figure goes under the words, still at the right.
 */
/** `good`: the figure is in your favour, drawn green (a person's lines, where colour says who gains). */
export function SumRows({ rows }: { rows: Array<SumRow & { good?: boolean }> }) {
  return (
    <ul className="@container grid grid-cols-[minmax(0,1fr)_1rem_minmax(0,auto)] gap-x-2 gap-y-2 text-body text-[var(--text-primary)]">
      {rows.map((row) => {
        const rule = row.strong ? 'border-t border-[var(--border-control)] pt-2 font-semibold' : row.sign === '=' ? 'border-t border-[var(--border-subtle)] pt-2' : ''
        return (
          <li key={row.key} className={`col-span-3 grid grid-cols-subgrid items-baseline ${rule}`.trim()}>
            <span className="min-w-0 break-words @max-[14em]:col-span-3">
              <MetaText text={row.label} />
              {/* long small text is hard to read: from 120 characters a note is 16px, as `Note` does */}
              {row.note && <span className={`block font-normal text-[var(--text-secondary)] ${row.note.length >= 120 ? 'text-body' : 'text-meta'}`}>{row.note}</span>}
            </span>
            <span aria-hidden="true" className="text-right tabular-nums @max-[14em]:col-start-2">
              {row.sign}
            </span>
            <span className="sr-only">{row.spoken}</span>
            {/* never broken where there is room; where there is none (large text, a very long figure) it takes two lines rather than run off */}
            <span className={`whitespace-nowrap text-right tabular-nums @max-[14em]:whitespace-normal @max-[14em]:[overflow-wrap:anywhere] @max-[14em]:col-start-3 ${row.good ? 'text-[var(--text-success)]' : ''}`}>{row.amount}</span>
          </li>
        )
      })}
    </ul>
  )
}
