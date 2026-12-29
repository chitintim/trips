import { useState } from 'react'
import { Modal } from '../../../components/ui'
import { useExpenseHistory } from '../../../lib/queries/useExpenseUndo'
import { tripZone } from '../../../lib/time'
import { describeExpenseChange, lastEditLine } from './describeExpenseChange'

export interface ExpenseHistoryNoteProps {
  tripId: string
  expenseId: string
  currency: string
  /** trips.time_zone (may be empty). */
  tripTimeZone: string | null | undefined
  /** A person's name from their id (people who left are still named by the caller). */
  nameOf: (userId: string) => string
}

/** "Edited by Sam on 3 Dec 2026, 17:04 · See changes" under the editor's title. Nothing at all for an expense nobody has edited. */
export function ExpenseHistoryNote({ tripId, expenseId, currency, tripTimeZone, nameOf }: ExpenseHistoryNoteProps) {
  const { data: rows = [] } = useExpenseHistory(tripId, expenseId)
  const [open, setOpen] = useState(false)
  const ctx = { nameOf, currency, tripZone: tripZone({ time_zone: tripTimeZone ?? null }) }
  const line = lastEditLine(rows, ctx)
  if (!line) return null
  const changes = [...rows].reverse().map((r) => describeExpenseChange(r, ctx)).filter((c) => c.lines.length > 0 || c.headline.endsWith('added this'))
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-muted)]">
      <span>{line}</span>
      <button type="button" className="min-h-11 px-1 font-medium text-accent-700 dark:text-accent-400 press-scale" onClick={() => setOpen(true)}>
        See changes
      </button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Changes to this expense" size="sm">
        <ol className="space-y-4">
          {changes.map((c) => (
            <li key={c.id} className="space-y-1">
              <p className="text-sm font-medium text-[var(--text-primary)]">{c.headline}</p>
              <p className="text-xs text-[var(--text-muted)]">{c.when}</p>
              {c.lines.map((l) => (
                <p key={l.label} className="text-sm text-[var(--text-secondary)]">
                  <span className="font-medium">{l.label}:</span> {l.from ?? 'nothing'} → {l.to ?? 'nothing'}
                </p>
              ))}
            </li>
          ))}
        </ol>
      </Modal>
    </div>
  )
}
