import { useKeptExpenseCount } from '../../expenses/lib/keptExpenses'

/** The app opens on "Your trips", so without this line an expense written down with no signal is forgotten. */
export function KeptOnPhone({ tripId }: { tripId: string }) {
  const n = useKeptExpenseCount(tripId)
  if (n <= 0) return null
  return <span className="block text-meta text-[var(--text-secondary)]">{`${n} expense${n === 1 ? '' : 's'} on this phone, not added yet`}</span>
}
