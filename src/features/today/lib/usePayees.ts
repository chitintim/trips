import { useMemo } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useAllParticipants, useParticipants } from '../../../lib/queries/useTrip'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements, useSettlementCarryovers } from '../../../lib/queries/useSettlements'
import { displayNames } from '../../expenses/claims/claimNames'
import { computeRemainingSuggestions } from '../../expenses/settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../../expenses/settle-up/settleUpPeople'
import type { Trip } from '../../../types'

/**
 * Who the person's money goes to, by first name: the same payments Settle up lists (the frozen rows, else what it suggests with its own default of as
 * few payments as possible). No amount comes from here: that is useMoneyPosition's.
 */
export function usePayees(trip: Trip): string[] {
  const { user } = useAuth()
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: allParticipants = [] } = useAllParticipants(trip.id)
  const { data: expensesData } = useExpenses(trip.id)
  const { data: settlements = [] } = useSettlements(trip.id)
  const { data: carryovers = [] } = useSettlementCarryovers(trip.id)
  const frozen = trip.settlement_snapshot != null

  return useMemo(() => {
    if (!user) return []
    const expenses = expensesData?.expenses ?? []
    const people = buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency: trip.base_currency, active: participants, all: allParticipants })
    const to = frozen
      ? settlements.filter((s) => s.status === 'suggested' && s.from_user_id === user.id).map((s) => s.to_user_id)
      : computeRemainingSuggestions(expenses, settlements, people, trip.base_currency, true, carryovers).filter((t) => t.from === user.id).map((t) => t.to)
    const names = displayNames(people.map((p) => ({ id: p.userId, fullName: p.name })))
    return [...new Set(to)].map((id) => names.get(id)?.label ?? 'someone')
  }, [user, frozen, expensesData, settlements, carryovers, participants, allParticipants, trip.base_currency])
}
