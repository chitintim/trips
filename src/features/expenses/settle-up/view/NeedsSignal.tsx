import { useOnline } from '../../../../lib/useOnline'

/** Under a button that writes money down, while there is no connection. A payment is never kept to send later. */
export function NeedsSignal() {
  return useOnline() ? null : <p className="text-center text-meta text-[var(--text-muted)]">Needs signal</p>
}
