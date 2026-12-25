import { useMemo } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements } from '../../../lib/queries/useSettlements'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { heldPayers } from '../../expenses/settle-up/heldPayments'
import type { Trip } from '../../../types'

/** True when the person owes only because of money not yet confirmed: Today offers them nothing to pay, like Settle up. */
export function useHeld(trip: Trip): boolean {
  const { user } = useAuth()
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: expensesData } = useExpenses(trip.id)
  const { data: settlements = [] } = useSettlements(trip.id)
  const carried = useCarriedBalances(trip.id)
  const { carryovers } = carried
  const frozen = trip.settlement_snapshot != null
  return useMemo(
    () =>
      // until the carried balances are read nothing is offered to pay
      !carried.known ||
      !!user &&
      heldPayers({ expenses: expensesData?.expenses ?? [], settlements, participantIds: participants.map((p) => p.user_id), baseCurrency: trip.base_currency, carryovers, frozen }).has(user.id),
    [user, expensesData, settlements, participants, trip.base_currency, carried.known, carryovers, frozen]
  )
}
