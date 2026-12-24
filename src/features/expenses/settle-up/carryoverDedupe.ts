/**
 * Pure carryover de-dupe arithmetic, split out from useCarryoverCandidates
 * (which imports supabase at module scope, making it untestable in
 * isolation without a live/mocked client) so it's directly unit-testable.
 */
import { toMinorUnits } from '../../../lib/money'
import { countWaiting } from '../../../lib/money/position'
import { computePairwiseBreakdown, mergeSettlementsWithUsableCarryovers } from '../money-space/moneyPosition'
import { withMoneyParticipants } from '../lib/balances'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'
import type { Tables } from '../../../types/database.types'

export type CarryoverRow = Pick<Tables<'settlement_carryovers'>, 'from_user_id' | 'to_user_id' | 'amount' | 'currency'>

/**
 * A source trip is only eligible for carryover candidates when it is
 * completed AND its base currency matches the TARGET trip's base currency.
 * There is no FX-conversion path for carryovers (settlement_carryovers has
 * no fx_rate concept), so offering a cross-currency fold would store an
 * amount the target trip's balance math cannot use -- worse, reading its
 * minor units 1:1 would count JPY 10,000 as GBP 100.00 (~2x its real
 * value). Cross-currency source trips are therefore not offered at all,
 * rather than converted.
 */
export function isEligibleCarryoverSourceTrip(
  trip: { status: string | null; base_currency: string },
  targetBaseCurrency: string
): boolean {
  return trip.status === 'trip_completed' && trip.base_currency === targetBaseCurrency
}

/**
 * Nets a pairwise balance (in minor units, positive = otherUserId owes
 * currentUserId -- same sign convention as computePairwiseBreakdown's
 * netMinor) against any carryovers already folded for that exact
 * (currentUserId, otherUserId) pair, in either direction. Returns the
 * remaining un-folded amount in minor units.
 */
export function computeRemainingCarryoverMinor(
  pairwiseNetMinor: number,
  existingCarryovers: CarryoverRow[],
  currentUserId: string,
  otherUserId: string
): number {
  const alreadyFoldedMinor = existingCarryovers
    .filter(
      (c) =>
        (c.from_user_id === currentUserId && c.to_user_id === otherUserId) ||
        (c.from_user_id === otherUserId && c.to_user_id === currentUserId)
    )
    .reduce((sum, c) => {
      const amountMinor = toMinorUnits(c.amount, c.currency)
      const signed = c.to_user_id === currentUserId ? amountMinor : -amountMinor
      return sum + signed
    }, 0)

  return pairwiseNetMinor - alreadyFoldedMinor
}

export interface SourcePair {
  /** The source trip's own expenses and payments. */
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  /** Debts brought INTO the source trip from earlier ones: owed there, so a payment of one there is not money lent. */
  carriedIn: SettlementCarryover[]
  /** Debts already taken OUT of the source trip into another. */
  carriedOut: CarryoverRow[]
  participantIds: string[]
  baseCurrency: string
  currentUserId: string
  otherUserId: string
}

/**
 * What is still owed between two people on one trip and has not been carried anywhere else, in minor units (positive = the other owes me).
 * Every debt is on exactly one trip: it leaves the trip it was carried out of and counts on the trip it was carried into.
 */
export function carryoverCandidateMinor(p: SourcePair): number {
  const counted = countWaiting(p.settlements, p.baseCurrency)
  const ids = withMoneyParticipants(p.participantIds, p.expenses, counted, p.baseCurrency, p.carriedIn)
  const merged = mergeSettlementsWithUsableCarryovers(counted, p.carriedIn, p.baseCurrency, ids)
  const row = computePairwiseBreakdown(p.expenses, merged, ids, p.currentUserId, p.baseCurrency).find((r) => r.userId === p.otherUserId)
  // No row means the pair nets to nothing here, which must not skip the subtraction: money carried out and then repaid here is owed back.
  return computeRemainingCarryoverMinor(row?.netMinor ?? 0, p.carriedOut.filter((c) => c.currency === p.baseCurrency), p.currentUserId, p.otherUserId)
}
