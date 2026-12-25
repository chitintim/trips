/**
 * Everything money is read from, named once. The same payments are held twice (the settlements query, and the expenses query that Money reads),
 * so a write or a live update that refreshes only one leaves a screen asking for money already paid (review 168 B1). Every write that changes a
 * payment, a freeze or a carried balance, and the live update for them, calls `refreshMoney`; `refreshMoney.test.tsx` holds them to it.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { queryKeys } from './queryKeys'

export function moneyQueryKeys(tripId: string): QueryKey[] {
  return [
    // Money, Settle up, "What you paid and owe" (the payments come with the expenses; the receipt replies sit under the same prefix)
    queryKeys.expenses(tripId),
    // Settle up, Today, the to-dos
    queryKeys.settlements(tripId),
    queryKeys.settlementCarryovers(tripId),
    // the freeze and its list
    queryKeys.tripDetail(tripId),
    queryKeys.actions(tripId),
    queryKeys.activityFeed(tripId),
    // what another trip still offers to carry over, and what "Your trips" says needs doing
    ['carryoverCandidates'],
    queryKeys.trips(),
  ]
}

export function refreshMoney(queryClient: QueryClient, tripId: string): Promise<void> {
  return Promise.all(moneyQueryKeys(tripId).map((queryKey) => queryClient.invalidateQueries({ queryKey }))).then(() => undefined)
}
