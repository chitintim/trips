import { useMemo } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useAllParticipants, useParticipants } from '../../../lib/queries/useTrip'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements } from '../../../lib/queries/useSettlements'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { displayNames } from '../../expenses/claims/claimNames'
import { computeRemainingSuggestions } from '../../expenses/settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../../expenses/settle-up/settleUpPeople'
import { useHeld } from '../../../lib/queries/useHeld'
import { toMinorUnits } from '../../../lib/money/minorUnits'
import type { Trip } from '../../../types'

/**
 * Who the person's money goes to, by first name: the same payments Settle up lists (the frozen rows, else what it suggests with its own default of as
 * few payments as possible). No amount comes from here: that is useMoneyPosition's, passed in as `owed`. People are named only when the list says the
 * same as that figure: no payment on it comes to this person, and theirs add up to it. Otherwise "You owe £…" stands alone.
 */
export function usePayees(trip: Trip, owed: number | null): string[] {
  const { user } = useAuth()
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: allParticipants = [] } = useAllParticipants(trip.id)
  const { data: expensesData } = useExpenses(trip.id)
  const { data: settlements = [] } = useSettlements(trip.id)
  const carried = useCarriedBalances(trip.id)
  const { carryovers } = carried
  const frozen = trip.settlement_snapshot != null
  const held = useHeld(trip.id, user?.id)
  // nobody is named to be paid unless it is known that they may be asked
  const mayPay = held.known && !held.held

  return useMemo(() => {
    if (!user || owed === null || !carried.known) return []
    const expenses = expensesData?.expenses ?? []
    const people = buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency: trip.base_currency, active: participants, all: allParticipants })
    const rows = frozen
      ? settlements.filter((s) => s.status === 'suggested').map((s) => ({ from: s.from_user_id, to: s.to_user_id, amount: Number(s.amount), currency: s.currency || trip.base_currency }))
      : computeRemainingSuggestions(expenses, settlements, people, trip.base_currency, true, carryovers).map((t) => ({ from: t.from, to: t.to, amount: t.amount, currency: trip.base_currency }))
    if (rows.some((r) => r.to === user.id)) return []
    // somebody who owes only because of money not yet confirmed pays nobody yet, as on Settle up
    if (!mayPay) return []
    const mine = rows.filter((r) => r.from === user.id)
    const minor = (amount: number) => toMinorUnits(amount, trip.base_currency)
    if (mine.some((r) => r.currency !== trip.base_currency) || mine.reduce((sum, r) => sum + minor(r.amount), 0) !== minor(owed)) return []
    const to = mine.map((r) => r.to)
    const names = displayNames(people.map((p) => ({ id: p.userId, fullName: p.name })))
    return [...new Set(to)].map((id) => names.get(id)?.label ?? 'someone')
  }, [user, owed, frozen, expensesData, settlements, carried.known, carryovers, participants, allParticipants, trip.base_currency, mayPay])
}
