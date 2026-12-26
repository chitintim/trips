/** Who I pay and who pays me: exactly the rows Settle up shows (the frozen ones once frozen, else what is left to suggest, fewest payments). */
import { computeRemainingSuggestions } from '../settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../settle-up/settleUpPeople'
import { formatMoney } from '../lib/formatMoney'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'

export interface MyPayment {
  from: string
  to: string
  amount: number
  currency: string
  /** Why this one is not to be paid yet, where it is not (the gate): said beside it. */
  waits?: string
}

type Person = Parameters<typeof buildSettleUpPeople>[0]['active'][number]

export function myPayments(input: {
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  carryovers: SettlementCarryover[]
  active: Person[]
  all: Person[]
  me: string
  baseCurrency: string
  frozen: boolean
}): MyPayment[] {
  const { expenses, settlements, carryovers, me, baseCurrency, frozen } = input
  const mine = (p: MyPayment) => p.from === me || p.to === me
  if (frozen) {
    return settlements
      .filter((s) => s.status === 'suggested')
      .map((s) => ({ from: s.from_user_id, to: s.to_user_id, amount: s.amount, currency: s.currency || baseCurrency }))
      .filter(mine)
  }
  const people = buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency, active: input.active, all: input.all })
  return computeRemainingSuggestions(expenses, settlements, people, baseCurrency, true, carryovers)
    .map((t) => ({ from: t.from, to: t.to, amount: t.amount, currency: baseCurrency }))
    .filter(mine)
}

/** "you pay Olivia £1,205.45", "Priya pays you £40.00 and Sam pays you £3.00"; null when there is nothing left to pay. */
export function paymentWords(payments: MyPayment[], me: string, nameOf: (id: string) => string): string | null {
  const each = payments.map((p) => {
    const amount = formatMoney(p.amount, p.currency)
    const words = p.from === me ? `you pay ${nameOf(p.to)} ${amount}` : `${nameOf(p.from)} pays you ${amount}`
    return p.waits ? `${words}, ${p.waits.charAt(0).toLowerCase()}${p.waits.slice(1)}` : words
  })
  if (each.length === 0) return null
  return each.length === 1 ? each[0] : `${each.slice(0, -1).join(', ')} and ${each[each.length - 1]}`
}
