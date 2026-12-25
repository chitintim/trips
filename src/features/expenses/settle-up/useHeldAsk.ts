import { useParticipants, useTrip } from '../../../lib/queries/useTrip'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements } from '../../../lib/queries/useSettlements'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { heldPayers } from './heldPayments'
import { heldAsk } from '../lib/heldWords'

/**
 * For a form that would pay or record a payment by `userId`: the sentence that says nothing is to be paid yet, or null when they are not held
 * (`heldPayers`) or it cannot be told.
 */
export function useHeldAsk(tripId: string | undefined, userId: string | null | undefined): string | null {
  const { data: trip } = useTrip(tripId)
  const { data: participants } = useParticipants(tripId)
  const { data: money } = useExpenses(tripId)
  const { data: settlements } = useSettlements(tripId)
  const carried = useCarriedBalances(tripId)
  if (!userId || !trip?.base_currency || !participants || !money || !settlements || !carried.known) return null
  const held = heldPayers({
    expenses: money.expenses,
    settlements,
    participantIds: participants.map((p) => p.user_id),
    baseCurrency: trip.base_currency,
    carryovers: carried.carryovers,
    frozen: trip.settlement_snapshot != null,
  })
  return held.has(userId) ? heldAsk(settlements, userId) : null
}
