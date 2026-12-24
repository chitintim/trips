/**
 * Every row of "who pays whom" as Settle up lists it (the frozen ones once frozen, else what is left to suggest, fewest payments), with names:
 * first names, whole where two people share one, and somebody who has left still by their own. The same rows as `myPayments`, for anybody.
 */
import { computeRemainingSuggestions } from '../../expenses/settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../../expenses/settle-up/settleUpPeople'
import { displayNames } from '../../expenses/claims/claimNames'
import { toMinorUnits } from '../../../lib/money/minorUnits'
import { heldPayers } from '../../../lib/money/position'
import { heldIsDisputed } from '../../expenses/lib/heldWords'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'

export interface SettleRow {
  from: string
  to: string
  fromName: string
  toName: string
  /** Minor units of `currency`. */
  minor: number
  currency: string
  /** The payer owes only because of money not yet confirmed (`heldPayers`): Settle up asks them for nothing. */
  held?: boolean
  /** Held, and they have answered that none of it arrived. */
  heldDisputed?: boolean
}

type Person = Parameters<typeof buildSettleUpPeople>[0]['active'][number]

export function settleRows(input: {
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  carryovers: SettlementCarryover[]
  active: Person[]
  all: Person[]
  baseCurrency: string
  frozen: boolean
}): SettleRow[] {
  const { expenses, settlements, carryovers, baseCurrency, frozen } = input
  const people = buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency, active: input.active, all: input.all })
  const names = displayNames(people.map((p) => ({ id: p.userId, fullName: p.name })))
  const name = (id: string) => names.get(id)?.label ?? 'Someone'
  const rows = frozen
    ? settlements.filter((s) => s.status === 'suggested').map((s) => ({ from: s.from_user_id, to: s.to_user_id, amount: Number(s.amount), currency: s.currency || baseCurrency }))
    : computeRemainingSuggestions(expenses, settlements, people, baseCurrency, true, carryovers).map((t) => ({ from: t.from, to: t.to, amount: t.amount, currency: baseCurrency }))
  const notAsked = heldPayers({ expenses, settlements, participantIds: input.active.map((p) => p.user_id), baseCurrency, carryovers, frozen })
  return rows.map((r) => ({ ...(notAsked.has(r.from) ? { held: true, ...(heldIsDisputed(settlements, r.from) ? { heldDisputed: true } : {}) } : {}), from: r.from, to: r.to, fromName: name(r.from), toName: name(r.to), minor: toMinorUnits(r.amount, r.currency), currency: r.currency }))
}
