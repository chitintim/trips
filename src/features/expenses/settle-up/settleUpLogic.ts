/**
 * Settle Up v2 logic (plan §12): freeze -> suggest -> record -> confirm ->
 * done, min-cash-flow suggestions (ported debtMinimization, opt-in),
 * cross-trip carryover folding. Reads legacy trips.settlement_snapshot for
 * backward compatibility with trips that already froze balances under v1
 * (coordinator note: v2 supersedes with the settlements-row status flow but
 * MUST keep reading legacy snapshots for a trip that already has one).
 */
import { minimizeTransactions, type Person, type Transaction } from '../../../lib/debtMinimization'
import { fromMinorUnits, toMinorExact } from '../../../lib/money'
import { settleUnavailable } from '../../../lib/money/settleSupport'

/** Matches computeBalances' BALANCE_EPSILON_MINOR=1 threshold, currency-aware (0.01 for GBP/USD/EUR, 1 for JPY, 0.001 for BHD/KWD/JOD/OMR) -- see the doc comment on minimizeTransactions' `epsilon` param for why a hardcoded 0.01 was wrong. */
export function balanceEpsilonMajor(currency: string): number {
  return fromMinorUnits(1, currency)
}
import { computeBalances, carryoversToPseudoSettlements, partitionCarryovers } from '../lib/balances'
import { computePairwiseBreakdown } from '../money-space/moneyPosition'
import { countWaiting, findDuplicatePayments, type DuplicatePaymentGroup } from '../../../lib/money/position'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementSnapshot, SettlementCarryover } from '../../../lib/queries/useSettlements'

// Counting waiting payments and finding look-alike pairs live with the one position rule (lib/money/position.ts, review 115).
export { countWaiting, countWaiting as withSentPaymentsCounted, findDuplicatePayments, withinDuplicateWindow, DUPLICATE_WINDOW_MS, type DuplicatePaymentGroup } from '../../../lib/money/position'

export interface SettleUpPerson {
  userId: string
  name: string
  /** Removed from the trip (active=false) but still appears in the money. */
  left?: boolean
}

/**
 * Computes min-cash-flow suggested payments from current balances (opt-in
 * simplification per trip -- plan §12: "Simplification is opt-in per trip,
 * it changes who pays whom"). When `simplify` is false, returns direct
 * "everyone who owes pays the person(s) they owe" pairs derived straight
 * from expense splits/claims instead of the greedy min-transaction result.
 *
 * `carryovers` (already-folded settlement_carryovers rows for this trip)
 * are folded into the SAME computeBalances call used everywhere else, so a
 * folded cross-trip debt actually changes the suggested payment amounts --
 * not just the balances screen.
 */
export function computeSuggestedPayments(
  expenses: ExpenseWithDetails[],
  settlements: Settlement[],
  people: SettleUpPerson[],
  baseCurrency: string,
  simplify: boolean,
  carryovers: SettlementCarryover[] = []
): Transaction[] {
  const { balances } = computeBalances(
    expenses,
    settlements,
    people.map((p) => p.userId),
    baseCurrency,
    carryovers
  )

  const personInputs: Person[] = people.map((p) => {
    const balance = balances.find((b) => b.userId === p.userId)
    return {
      userId: p.userId,
      name: p.name,
      netBalance: balance ? fromMinorUnits(balance.netBalanceMinor, baseCurrency) : 0,
    }
  })

  const epsilon = balanceEpsilonMajor(baseCurrency)

  if (!simplify) {
    // Direct (non-minimized) mode: pairwise who-owes-whom straight from the
    // actual expense/settlement history, WITHOUT netting a debt through a
    // third party (previously both branches called minimizeTransactions
    // identically, making the simplify toggle a no-op). Reuses the exact
    // pairwise ledger MoneySpace's per-person breakdown is built on
    // (computePairwiseBreakdown), with usable carryovers folded in as
    // pseudo-settlements via the SAME partitionCarryovers rules
    // computeBalances applies, so figures stay in sync with the header.
    return computeDirectPayments(expenses, settlements, people, baseCurrency, carryovers)
  }

  return minimizeTransactions(personInputs, epsilon)
}

/**
 * Direct pairwise payments: for every participant, each counterparty they
 * NET owe (per computePairwiseBreakdown's ledger over expenses +
 * settlements) becomes one payment from them to that counterparty. Uses the
 * same BALANCE_EPSILON_MINOR threshold as the breakdown (1 minor unit,
 * matching balanceEpsilonMajor), so a settled pair never produces a
 * dust-amount payment.
 */
function computeDirectPayments(
  expenses: ExpenseWithDetails[],
  settlements: Settlement[],
  people: SettleUpPerson[],
  baseCurrency: string,
  carryovers: SettlementCarryover[]
): Transaction[] {
  const participantUserIds = people.map((p) => p.userId)
  const { usable: usableCarryovers } = partitionCarryovers(carryovers, baseCurrency, participantUserIds)
  const settlementsWithCarryovers =
    usableCarryovers.length > 0 ? [...settlements, ...carryoversToPseudoSettlements(usableCarryovers)] : settlements

  const nameOf = new Map(people.map((p) => [p.userId, p.name]))
  const transactions: Transaction[] = []
  for (const person of people) {
    const rows = computePairwiseBreakdown(expenses, settlementsWithCarryovers, participantUserIds, person.userId, baseCurrency)
    for (const row of rows) {
      // Negative netMinor = this person owes that counterparty. Only the
      // debtor side emits the payment, so each pair appears exactly once.
      if (row.netMinor < 0) {
        transactions.push({
          from: person.userId,
          to: row.userId,
          fromName: nameOf.get(person.userId) ?? person.userId,
          toName: nameOf.get(row.userId) ?? row.userId,
          amount: fromMinorUnits(-row.netMinor, baseCurrency),
        })
      }
    }
  }
  return transactions
}

/** True once every participant's net balance is within epsilon of zero. */
export function isFullySettled(
  people: SettleUpPerson[],
  expenses: ExpenseWithDetails[],
  settlements: Settlement[],
  baseCurrency: string,
  carryovers: SettlementCarryover[] = []
): boolean {
  const { balances } = computeBalances(expenses, settlements, people.map((p) => p.userId), baseCurrency, carryovers)
  return balances.every((b) => b.isBalanced)
}

/**
 * Reads a legacy (pre-v2) trips.settlement_snapshot for display when
 * present, so a trip already frozen under v1 doesn't lose its recorded
 * state. v2's own freeze flow writes the same shape (SettlementSnapshot),
 * so this reader works unchanged for both.
 */
export function readLegacySnapshot(raw: unknown): SettlementSnapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const snap = raw as Partial<SettlementSnapshot>
  if (!Array.isArray(snap.transactions) || !Array.isArray(snap.balances)) return null
  return snap as SettlementSnapshot
}

/**
 * For each 'marked_paid' settlement (payer says they paid, awaiting the
 * payee's confirmation), compares the amount recorded when it was marked
 * paid against what today's LIVE (unfrozen) suggested-payments computation
 * would say for that from/to pair. A mismatch means expenses changed after
 * the payer marked it paid -- surfaced to the payee/organizer as a warning
 * so they can review before confirming. The row itself is never auto-
 * corrected or deleted; it's real payment history.
 *
 * Returns a map of settlementId -> recomputed live amount (0 if the pair no
 * longer owes anything at all).
 */
export function computePendingMismatches(
  settlements: Settlement[],
  liveSuggested: Transaction[],
  baseCurrency: string
): Map<string, number> {
  const live = new Map(liveSuggested.map((t) => [`${t.from}:${t.to}`, t.amount]))
  const map = new Map<string, number>()
  for (const s of settlements) {
    if (s.status !== 'marked_paid') continue
    const recomputed = live.get(`${s.from_user_id}:${s.to_user_id}`) ?? 0
    if (Math.abs(recomputed - s.amount) > balanceEpsilonMajor(s.currency ?? baseCurrency)) {
      map.set(s.id, recomputed)
    }
  }
  return map
}

/**
 * The waiting payments that no longer match what they are checked against (see computePendingMismatches). Unfrozen: fewest
 * payments, today. Frozen: the list that was frozen, made the way the organiser chose (the snapshot says which); a payment
 * that is one of the frozen rows is never a mismatch.
 */
export function mismatchesNow({ expenses, settlements, people, baseCurrency, carryovers = [], snapshot }: {
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  people: SettleUpPerson[]
  baseCurrency: string
  carryovers?: SettlementCarryover[]
  snapshot: unknown
}): Map<string, number> {
  // Stored amounts are two-decimal: in a three-decimal currency the difference is rounding, not a change (and there is no paying there).
  if (settleUnavailable(baseCurrency)) return new Map()
  const stored = snapshot ? readLegacySnapshot(snapshot) : null
  const live = computeSuggestedPayments(expenses, settlements, people, baseCurrency, stored?.fewest ?? true, carryovers)
  const map = computePendingMismatches(settlements, live, baseCurrency)
  for (const s of settlements) {
    if (stored?.transactions.some((t) => t.from === s.from_user_id && t.to === s.to_user_id && Math.abs(t.amount - s.amount) <= balanceEpsilonMajor(s.currency ?? baseCurrency))) map.delete(s.id)
  }
  return map
}

/**
 * What is still left to pay: computeSuggestedPayments over the balances with
 * already-sent (marked_paid) base-currency payments counted. A pair that has
 * sent in full gets no suggestion, a partial payment shrinks it, and an
 * overpayment flips it into the reverse suggestion (never a negative amount).
 * Used for the pre-freeze list and for the rows a (re)freeze inserts. Do NOT
 * use it for computePendingMismatches, which must compare a pending row with
 * the debt as if that row did not exist.
 */
export function computeRemainingSuggestions(
  expenses: ExpenseWithDetails[],
  settlements: Settlement[],
  people: SettleUpPerson[],
  baseCurrency: string,
  simplify: boolean,
  carryovers: SettlementCarryover[] = []
): Transaction[] {
  return dedupeTransactions(
    computeSuggestedPayments(expenses, countWaiting(settlements, baseCurrency), people, baseCurrency, simplify, carryovers)
  )
}

/** Drops repeated identical (from, to, amount) suggestions so a freeze can never insert the same payment twice. */
export function dedupeTransactions(transactions: Transaction[]): Transaction[] {
  const seen = new Set<string>()
  return transactions.filter((t) => {
    const key = `${t.from}:${t.to}:${t.amount}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Duplicate groups that still need a human: at least one row is not yet
 * confirmed (so it can be removed). Freeze is blocked while any exist, because
 * the amounts to suggest would otherwise rest on a payment that may not be real.
 * A group of only confirmed rows is already in the balances and cannot be
 * removed here, so it does not block.
 */
export function unresolvedDuplicateGroups(settlements: Settlement[], baseCurrency: string): DuplicatePaymentGroup[] {
  return findDuplicatePayments(settlements, baseCurrency).filter((g) => g.rows.some((r) => r.status === 'marked_paid'))
}

/** Builds a fresh SettlementSnapshot to write on freeze, from the current suggested payments. */
export function buildSnapshot(transactions: Transaction[], people: SettleUpPerson[], balancesMinor: Map<string, number>, baseCurrency: string, fewest: boolean): SettlementSnapshot {
  return {
    fewest,
    transactions: transactions.map((t) => ({
      from: t.from,
      to: t.to,
      fromName: t.fromName,
      toName: t.toName,
      amount: fromMinorUnits(toMinorExact(t.amount, baseCurrency), baseCurrency),
      settled: false,
    })),
    balances: people.map((p) => ({
      userId: p.userId,
      name: p.name,
      netBalance: fromMinorUnits(balancesMinor.get(p.userId) ?? 0, baseCurrency),
    })),
    created_at: new Date().toISOString(),
  }
}
