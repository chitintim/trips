/**
 * Made-up trips for the "one figure on every screen" tests (review 115 section 1.8). Seeded, so a failure can be run again.
 * 2 to 6 people; plain and itemised expenses; up to 6 payments between any two people in either direction, confirmed, waiting or
 * disputed; part, exact, up to twice the debt and with no debt at all; look-alike pairs inside and outside 24 hours; a payment in
 * another currency; money carried over both ways; one-penny debts; somebody who has left.
 */
import { computeRemainingSuggestions } from '../../features/expenses/settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../../features/expenses/settle-up/settleUpPeople'
import { fromMinorUnits } from '../money/minorUnits'
import { positions } from '../money/position'
import type { ExpenseWithDetails } from '../queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../queries/useSettlements'

export const IDS = ['a', 'b', 'c', 'd', 'e', 'f']
export const NAMES: Record<string, string> = { a: 'Ann', b: 'Ben', c: 'Cat', d: 'Dan', e: 'Eve', f: 'Fay' }

export type Variant = 'unfrozen' | 'frozen-fewest' | 'frozen-direct'
export const VARIANTS: Variant[] = ['unfrozen', 'frozen-fewest', 'frozen-direct']

export interface Person {
  user_id: string
  user: { id: string; full_name: string }
}

export interface Trip {
  seed: number
  currency: string
  /** Everybody who was ever on the trip. */
  all: Person[]
  /** Those still on it. */
  active: Person[]
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  carryovers: SettlementCarryover[]
}

/** A repeatable random number source. */
export function random(seed: number) {
  let s = seed
  return (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff
    return Math.floor((s / 2147483648) * n)
  }
}

const at = (hours: number) => new Date(Date.UTC(2027, 0, 2) + hours * 3_600_000).toISOString()

export function makeTrip(seed: number, currency: string): Trip {
  const pick = random(seed * 7919 + currency.charCodeAt(0))
  const major = (minor: number) => fromMinorUnits(minor, currency)
  const ids = IDS.slice(0, 2 + pick(5))
  const one = () => ids[pick(ids.length)]
  const other = (not: string) => {
    const rest = ids.filter((i) => i !== not)
    return rest[pick(rest.length)]
  }

  const base = (i: number, paidBy: string) => ({ id: `e${i}`, trip_id: 't', description: `Thing ${i}`, currency, fx_rate: null, paid_by: paidBy, payment_date: '2027-01-01', category: 'other' })
  const expenses = Array.from({ length: pick(9) }, (_, i) => {
    const paidBy = one()
    const some = ids.filter(() => pick(3) > 0)
    const who = some.length ? some : [ids[0]]
    const kind = pick(10)
    // A one-penny debt: one person owes the payer the smallest amount there is.
    if (kind === 0) {
      const debtor = other(paidBy)
      return { ...base(i, paidBy), amount: major(1), status: null, ai_parsed: false, line_items: [], claims: [], splits: [{ user_id: debtor, amount: major(1), split_type: 'custom' }] }
    }
    if (kind <= 2) {
      const lines = who.map((u, k) => ({ u, id: `l${i}-${k}`, minor: 1 + pick(3000) }))
      const spare = pick(3) === 0 ? 1 + pick(500) : 0
      const total = lines.reduce((s, l) => s + l.minor, 0) + spare
      return {
        ...base(i, paidBy), amount: major(total), status: 'pending_allocation', ai_parsed: true, splits: [], allocation_link: null,
        line_items: [...lines, ...(spare ? [{ u: '', id: `l${i}-x`, minor: spare }] : [])].map((l, k) => ({ id: l.id, expense_id: `e${i}`, line_number: k + 1, name_original: 'x', name_english: null, quantity: 1, unit_price: major(l.minor), subtotal: major(l.minor), total_amount: major(l.minor) })),
        claims: lines.map((l) => ({ id: `k${l.id}`, expense_id: `e${i}`, line_item_id: l.id, user_id: l.u, quantity_claimed: 1, amount_owed: major(l.minor) })),
      }
    }
    const shares = who.map(() => (kind <= 6 ? 0 : 1 + pick(4000)))
    const each = 1 + pick(5000)
    const amounts = shares.map((s) => s || each)
    return {
      ...base(i, paidBy), amount: major(amounts.reduce((a, b) => a + b, 0)), status: null, ai_parsed: false, line_items: [], claims: [],
      splits: who.map((u, k) => ({ user_id: u, amount: major(amounts[k]), split_type: 'custom' })),
    }
  }) as unknown as ExpenseWithDetails[]

  const carryovers = Array.from({ length: pick(4) === 0 ? 1 + pick(2) : 0 }, (_, i) => {
    const from = one()
    return { id: `c${i}`, trip_id: 't', source_trip_id: 'x', from_user_id: from, to_user_id: other(from), amount: major(1 + pick(3000)), currency, created_by: from, created_at: at(i) }
  }) as unknown as SettlementCarryover[]

  const settlements: Settlement[] = []
  const row = (from: string, to: string, minor: number, status: string, hours: number, extra: Partial<Settlement> = {}): Settlement =>
    ({ id: `s${settlements.length}`, trip_id: 't', from_user_id: from, to_user_id: to, amount: major(minor), currency, status, notes: null, payment_method: null, created_by: from, settled_at: at(hours), created_at: at(hours), receipt_disputed_at: null, ...extra }) as unknown as Settlement
  const statusOf = () => (['confirmed', 'marked_paid', 'marked_paid', 'disputed'] as const)[pick(4)]
  const count = pick(7)
  for (let i = 0; i < count; i++) {
    const stands = positions({ expenses, settlements, participantIds: ids, baseCurrency: currency, carryovers })
    const debtors = ids.filter((u) => (stands.get(u) ?? 0) < 0)
    const creditors = ids.filter((u) => (stands.get(u) ?? 0) > 0)
    let from = one()
    let to = other(from)
    let debt = 0
    // Mostly from somebody who owes to somebody who is owed; sometimes the other way round, sometimes any two.
    if (debtors.length && creditors.length && pick(4) > 0) {
      from = debtors[pick(debtors.length)]
      to = creditors[pick(creditors.length)]
      debt = Math.min(-(stands.get(from) ?? 0), stands.get(to) ?? 0)
      if (pick(5) === 0) [from, to] = [to, from]
    }
    const how = pick(3)
    const amount = debt <= 0 ? 1 + pick(5000) : how === 0 ? debt : how === 1 ? 1 + pick(debt) : 1 + pick(debt * 2)
    const status = statusOf()
    const hours = 24 * (i + 1) * 3
    const dispute = status === 'disputed' ? { receipt_disputed_at: at(hours + 1) } : {}
    settlements.push(row(from, to, amount, status === 'disputed' ? 'marked_paid' : status, hours, dispute))
    // A look-alike: the same payment again, an hour later or two days later.
    if (pick(8) === 0) settlements.push(row(from, to, amount, pick(3) === 0 ? 'confirmed' : 'marked_paid', hours + (pick(2) === 0 ? 1 : 48)))
  }
  if (pick(6) === 0) {
    const from = one()
    settlements.push(row(from, other(from), 1 + pick(5000), pick(2) === 0 ? 'marked_paid' : 'confirmed', 600, { currency: currency === 'EUR' ? 'USD' : 'EUR' }))
  }

  const all = ids.map((id) => ({ user_id: id, user: { id, full_name: NAMES[id] } }))
  const gone = ids.length > 2 && pick(6) === 0 ? one() : null
  return { seed, currency, all, active: all.filter((p) => p.user_id !== gone), expenses, settlements, carryovers }
}

/** The rows of a trip frozen just now: the payments it has, and the ones the freeze lists. */
export function freeze(trip: Trip, variant: Variant): Settlement[] {
  if (variant === 'unfrozen') return trip.settlements
  const { expenses, settlements, carryovers, currency } = trip
  const people = buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency: currency, active: trip.active, all: trip.all })
  const list = computeRemainingSuggestions(expenses, settlements, people, currency, variant === 'frozen-fewest', carryovers)
  return [
    ...settlements,
    ...list.map((t, i) => ({ id: `f${i}`, trip_id: 't', from_user_id: t.from, to_user_id: t.to, amount: t.amount, currency, status: 'suggested', created_at: at(900), settled_at: null }) as unknown as Settlement),
  ]
}
