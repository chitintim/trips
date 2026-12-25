import { useSettlementCarryovers, type SettlementCarryover } from './useSettlements'

const NONE: SettlementCarryover[] = []

/**
 * The ONE way a screen reads the balances carried from other trips. They move every money figure, so "not read yet" is never "none": no figure, no pay or
 * settle button, no payee and no suggested amount is worked out until `known`.
 *   `pending`: the FIRST read is on its way: wait, with the screen's skeleton. A retry after a failure is not that: a screen that went back to its
 *     skeleton would take down what had just asked, which asks again when it is put back, for ever.
 *   neither: it failed, or there is no signal and nothing saved: hand `query` to `loadView` and do what the screen does for a read it cannot do without,
 *            or say nothing about the money. A screen is never held on it.
 */
export function useCarriedBalances(tripId: string | undefined) {
  const query = useSettlementCarryovers(tripId)
  return { carryovers: query.data ?? NONE, known: query.data !== undefined, pending: query.isLoading && !query.errorUpdatedAt, query }
}
