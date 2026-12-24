import { useMemo } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements, useSettlementCarryovers } from '../../../lib/queries/useSettlements'
import { heldPayers } from '../../expenses/settle-up/heldPayments'
import type { Trip } from '../../../types'

/** True when the person owes only because of money not yet confirmed: Today offers them nothing to pay, like Settle up. */
export function useHeld(trip: Trip): boolean {
  const { user } = useAuth()
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: expensesData } = useExpenses(trip.id)
  const { data: settlements = [] } = useSettlements(trip.id)
  const { data: carryovers = [] } = useSettlementCarryovers(trip.id)
  const frozen = trip.settlement_snapshot != null
  return useMemo(
    () =>
      !!user &&
      heldPayers({ expenses: expensesData?.expenses ?? [], settlements, participantIds: participants.map((p) => p.user_id), baseCurrency: trip.base_currency, carryovers, frozen }).has(user.id),
    [user, expensesData, settlements, participants, trip.base_currency, carryovers, frozen]
  )
}
