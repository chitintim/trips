/** What a save changes for other people: one row each, was and now; anything else said as its own short line. */
export interface OwedRow {
  userId: string
  name: string
  was: string
  now: string
  /** The same in the expense's own currency, where the row is in the trip's. */
  also?: string
}

export interface Owed {
  rows: OwedRow[]
  notes: string[]
}

export function OwedList({ rows, notes }: Owed) {
  return (
    <div className="space-y-3">
      {rows.length > 0 && (
        <ul className="divide-y divide-[var(--border-default)]">
          {rows.map((r) => (
            <li key={r.userId} className="py-2">
              <span className="block break-words text-body text-[var(--text-primary)]">{r.name}</span>{' '}
              <span className="block text-body font-semibold tabular-nums text-[var(--text-primary)]">
                was {r.was}, now {r.now}
              </span>
              {r.also && <span className="block text-meta tabular-nums text-[var(--text-secondary)]">{r.also}</span>}
            </li>
          ))}
        </ul>
      )}
      {notes.map((n) => (
        <p key={n} className="text-meta text-[var(--text-secondary)]">
          {n}
        </p>
      ))}
    </div>
  )
}
