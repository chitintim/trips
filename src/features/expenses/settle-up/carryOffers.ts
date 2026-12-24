/**
 * What can be brought over from another trip (review 143 item 8, 140 fault B1). What is still open on the SOURCE trip is that trip's own "who pays
 * whom" list, made from its positions (lib/money/position), never from pairs of expenses: so somebody who is square there is in no offer, one
 * person's offers never come to more than they stand at, and a waiting payment is already counted. Pure.
 *
 * The database's ceiling (guard_carried_debt) is greatest(0, least(-position(from), position(to))) on the source trip: no offer is above it.
 */
import { minimizeTransactions } from '../../../lib/debtMinimization'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money/minorUnits'
import { findDuplicatePayments, heldPayers, positions } from '../../../lib/money/position'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'

export interface CarrySource {
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  /** Into the source trip, and out of it as "moved" lines (lib/money/carried). */
  carryovers: SettlementCarryover[]
  participantIds: string[]
  baseCurrency: string
  /** The source trip's balances are frozen. */
  frozen: boolean
}

interface Owing {
  from: string
  to: string
  minor: number
}

/** Who pays whom on the source trip now, in minor units. */
function openPayments({ expenses, settlements, carryovers, participantIds, baseCurrency, frozen }: CarrySource, moved: (from: string, to: string) => boolean): Owing[] {
  const stands = positions({ expenses, settlements, participantIds, baseCurrency, carryovers, frozen })
  const listed = frozen ? settlements.filter((s) => s.status === 'suggested' && (s.currency ?? baseCurrency) === baseCurrency) : []
  if (listed.length > 0) {
    // The listed rows, each lowered to what its payer still owes and its receiver is still owed (the arithmetic of trim_carried_proposals,
    // which lets a pair that has been carried take what is left after the others).
    const left = new Map(stands)
    const order = [...listed].sort((a, b) => Number(moved(a.from_user_id, a.to_user_id)) - Number(moved(b.from_user_id, b.to_user_id)) || a.amount - b.amount || a.id.localeCompare(b.id))
    const rows = order.flatMap((r) => {
      const [from, to] = [r.from_user_id, r.to_user_id]
      const minor = Math.max(0, Math.min(toMinorUnits(r.amount, baseCurrency), -(left.get(from) ?? 0), left.get(to) ?? 0))
      left.set(from, (left.get(from) ?? 0) + minor)
      left.set(to, (left.get(to) ?? 0) - minor)
      return minor > 0 ? [{ from, to, minor }] : []
    })
    if (rows.length > 0) return rows
  }
  // by id first, so that everybody who looks is given the same list
  const people = [...stands].sort(([a], [b]) => a.localeCompare(b)).map(([userId, minor]) => ({ userId, name: userId, netBalance: fromMinorUnits(minor, baseCurrency) }))
  return minimizeTransactions(people, fromMinorUnits(1, baseCurrency)).map((t) => ({ from: t.from, to: t.to, minor: toMinorUnits(t.amount, baseCurrency) }))
}

/** Other person's id -> minor units still open between us on a SOURCE trip (above 0 = they owe me). Empty when I am square there. */
export function carryOffers(source: CarrySource, me: string): Map<string, number> {
  // A moved line is the debt turned round. The database holds one line a source trip and direction, so that pair is never offered again.
  const carried = new Set(source.carryovers.filter((c) => c.movedTo).map((c) => `${c.to_user_id}>${c.from_user_id}`))
  const moved = (from: string, to: string) => carried.has(`${from}>${to}`)
  // While two payments on the source trip look the same, what either of the two people in them owes is not yet known.
  const inDoubt = new Set(
    findDuplicatePayments(source.settlements, source.baseCurrency)
      .filter((g) => g.rows.some((r) => r.status === 'marked_paid'))
      .flatMap((g) => [g.from, g.to]),
  )
  const offers = new Map<string, number>()
  if (inDoubt.has(me)) return offers
  // What somebody owes only through money not yet confirmed is not carried: on the other trip it would be asked for.
  const held = heldPayers(source)
  for (const p of openPayments(source, moved)) {
    if ((p.from !== me && p.to !== me) || moved(p.from, p.to) || held.has(p.from)) continue
    const other = p.from === me ? p.to : p.from
    if (inDoubt.has(other)) continue
    offers.set(other, (offers.get(other) ?? 0) + (p.to === me ? p.minor : -p.minor))
  }
  return offers
}
