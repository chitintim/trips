import { computeBalances, settleFrozenDrift, withMoneyParticipants } from '../../expenses/lib/balances'
import { balanceEpsilonMajor } from '../../expenses/settle-up/settleUpLogic'
import { positions } from '../../../lib/money/position'
import { payGate, type PayGate } from '../../../lib/money/payGate'
import { heldIsDisputed } from '../../expenses/lib/heldWords'
import { fromMinorUnits } from '../../../lib/money'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'

export interface RemovalGuardInput {
  userId: string
  /** undefined while expenses/settlements are still loading. */
  expenses: ExpenseWithDetails[] | undefined
  settlements: Settlement[] | undefined
  carryovers: SettlementCarryover[]
  activeUserIds: string[]
  baseCurrency: string
  /** trips.settlement_snapshot is set: a few pence of old rounding counts as settled (same rule as the ledger and the server). */
  frozen?: boolean
}

interface RemovalGuardAnswer {
  /** Where they stand, waiting payments counted (lib/money/position), in base-currency minor units (positive = owed money): the figure to show. Null while loading. */
  netBalanceMinor: number | null
  hasBalance: boolean
  hasOpenSettlement: boolean
  /** They paid or are split on expenses with no FX rate, so their balance is unknown. */
  hasUnconvertedExpenses: boolean
  blocked: boolean
}

export type RemovalGuardResult = RemovalGuardAnswer &
  (
    | {
        /** True while the data needed to decide has not loaded: removal must stay blocked. There is no `held` to read: it is not known. */
        loading: true
      }
    | {
        loading: false
        /** They owe only because of money not yet confirmed (the gate's `held`): still not settled, and nothing for them to pay. */
        held: boolean
        /** What they may be asked to pay (`payGate`). */
        gate: PayGate
        /** Held, and they have answered that none of it arrived. */
        heldDisputed: boolean
      }
  )

/**
 * Whether removing (deactivating) a participant would make money disappear.
 * Mirrors the server trigger guard_participant_removal
 * (20261116130000_guard_participant_removal.sql): same rules, so the UI
 * shows the reason before the server would refuse.
 */
export function evaluateRemovalGuard(input: RemovalGuardInput): RemovalGuardResult {
  const { userId, expenses, settlements, carryovers, activeUserIds, baseCurrency, frozen = false } = input
  if (!expenses || !settlements) {
    return { loading: true, netBalanceMinor: null, hasBalance: false, hasOpenSettlement: false, hasUnconvertedExpenses: false, blocked: true }
  }

  const ids = withMoneyParticipants(activeUserIds, expenses, settlements, baseCurrency, carryovers)
  const computed = computeBalances(expenses, settlements, ids, baseCurrency, carryovers)
  const { expensesMissingRate } = computed
  // Frozen trip: the ledger reads a residual within the foreign-currency drift tolerance as settled, so the sheet must too.
  const balances = frozen ? settleFrozenDrift(computed.balances, expenses, settlements, baseCurrency) : computed.balances
  const over = (minor: number) => Math.abs(fromMinorUnits(minor, baseCurrency)) > balanceEpsilonMajor(baseCurrency)
  // Whether removal is allowed is the database's question (received payments only); what is said about them is where they stand.
  const ledgerOpen = over(balances.find((b) => b.userId === userId)?.netBalanceMinor ?? 0)
  const net = positions({ expenses, settlements, participantIds: activeUserIds, baseCurrency, carryovers, frozen }).get(userId) ?? 0
  const hasBalance = over(net)

  const hasOpenSettlement = settlements.some(
    (s) => (s.from_user_id === userId || s.to_user_id === userId) && (s.status ?? 'confirmed') !== 'confirmed'
  )

  const missing = new Set(expensesMissingRate)
  const hasUnconvertedExpenses = expenses.some(
    (e) =>
      missing.has(e.id) &&
      (e.paid_by === userId || e.splits.some((s) => s.user_id === userId) || e.claims.some((c) => c.user_id === userId))
  )

  const gate = payGate({ expenses, settlements, participantIds: activeUserIds, baseCurrency, carryovers, frozen }, userId)
  return {
    loading: false,
    gate,
    netBalanceMinor: net,
    hasBalance,
    hasOpenSettlement,
    held: gate.kind === 'held',
    heldDisputed: heldIsDisputed(settlements, userId),
    hasUnconvertedExpenses,
    blocked: ledgerOpen || hasBalance || hasOpenSettlement || hasUnconvertedExpenses,
  }
}
