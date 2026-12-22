import { Button, EmptyState } from '../../../components/ui'

export interface ExpenseFetchErrorStateProps {
  /** What failed to load, e.g. "expenses" or "your spending" -- feeds the title copy. */
  label: string
  /** Refetch handler, typically the `refetch` returned by the failing useQuery. */
  onRetry: () => void
}

/** Shown in place of a list whose query failed, so a failed fetch never looks like "no expenses yet". */
export function ExpenseFetchErrorState({ label, onRetry }: ExpenseFetchErrorStateProps) {
  return (
    <EmptyState
      title={`Couldn't load ${label}`}
      description="Check your connection and try again."
      action={<Button onClick={onRetry}>Try again</Button>}
    />
  )
}
