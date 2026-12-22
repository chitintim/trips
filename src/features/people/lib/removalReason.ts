import type { RemovalGuardResult } from './removalGuard'

/**
 * The one line under "Remove from trip" when it cannot be done (null when it can). The rules are removalGuard's and the last-organiser rule; this only says
 * which one to put right first. `firstName` is '' for yourself.
 */
export function removalReason({ isSoleOrganizer, guard, firstName }: { isSoleOrganizer: boolean; guard: RemovalGuardResult; firstName: string }): string | null {
  if (isSoleOrganizer) return 'Make someone else an organiser first.'
  if (guard.loading) return 'Checking the balance…'
  const settle = firstName ? `Settle up with ${firstName} first.` : 'Settle up first.'
  if (guard.hasBalance) return settle
  if (guard.hasUnconvertedExpenses) return 'Add the missing exchange rates first.'
  if (guard.hasOpenSettlement) return settle
  return null
}
