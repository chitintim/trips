import { useMemo } from 'react'
import { useAllParticipants, useParticipants, useTrip } from '../../../lib/queries/useTrip'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements } from '../../../lib/queries/useSettlements'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { settleRows, type SettleRow } from './settleRows'

/** Settle up's rows for this trip; null until everything they are made from has been read. */
export function useSettleRows(tripId: string): SettleRow[] | null {
  const { data: trip } = useTrip(tripId)
  const { data: active } = useParticipants(tripId)
  const { data: all } = useAllParticipants(tripId)
  const { data: money } = useExpenses(tripId)
  const { data: settlements } = useSettlements(tripId)
  const carried = useCarriedBalances(tripId)
  return useMemo(() => {
    if (!trip || !active || !all || !money || !settlements || !carried.known) return null
    return settleRows({
      expenses: money.expenses,
      settlements,
      carryovers: carried.carryovers,
      active,
      all,
      baseCurrency: trip.base_currency,
      frozen: trip.settlement_snapshot != null,
    })
  }, [trip, active, all, money, settlements, carried.known, carried.carryovers])
}
