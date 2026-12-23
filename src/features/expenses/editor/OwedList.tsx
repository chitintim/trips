/** What a save does: what happened to the expense first, then each person's share before and after, then anything else, a line each. */
import type { ReactNode } from 'react'

export interface OwedRow {
  userId: string
  name: string
  was: string
  now: string
  /** The same in the expense's own currency, where the row is in the trip's. */
  also?: string
  /** This person paid for the expense: the figure is their own share of it. */
  paid?: boolean
  left?: boolean
}

export interface Owed {
  /** What happens to the expense: at most two lines. */
  summary: string[]
  rows: OwedRow[]
  notes: string[]
  /** Somebody's money moves: otherwise there is only something to know before saving. */
  money: boolean
}


const about = (r: OwedRow) =>
  r.paid && r.left ? 'Paid for this expense. Has left the trip.' : r.paid ? 'Paid for this expense. This is their own share.' : r.left ? 'Has left the trip.' : null

export function OwedList({ summary, rows, notes, children }: Pick<Owed, 'summary' | 'rows' | 'notes'> & { children?: ReactNode }) {
  return (
    <div className="space-y-3">
      {summary.map((s) => (
        <p key={s} className="text-body text-[var(--text-primary)]">
          {s}
        </p>
      ))}
      {children}
      {rows.length > 0 && (
        <div>
          <p className="text-meta font-semibold text-[var(--text-secondary)]">Each person's share</p>
          <ul className="divide-y divide-[var(--border-default)]">
            {rows.map((r) => (
              <li key={r.userId} className="min-h-11 py-2">
                <span className="block break-words text-body text-[var(--text-primary)]">{r.name}</span>{' '}
                {about(r) && <span className="block text-meta text-[var(--text-secondary)]">{about(r)}</span>}{' '}
                <span className="block text-body font-semibold tabular-nums text-[var(--text-primary)]">
                  was {r.was}, now {r.now}
                </span>
                {r.also && <span className="block text-meta tabular-nums text-[var(--text-secondary)]"> {r.also}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {notes.map((n) => (
        <p key={n} className="text-meta text-[var(--text-secondary)]">
          {n}
        </p>
      ))}
    </div>
  )
}
