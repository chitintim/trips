import { useMemo } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements } from '../../../lib/queries/useSettlements'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { useMoneyRead } from '../../../lib/queries/useHeld'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { useMoneyInputsSettled } from '../../expenses/money-space/useMoneyInputsSettled'
import { buildMoneyPositionView } from '../../expenses/money-space/moneyPositionView'
import { payGate } from '../../../lib/money/payGate'
import { holdWords } from '../../../lib/money/positionWords'
import { frozenReader } from '../../expenses/settle-up/frozenReader'
import { displayNames } from '../../expenses/claims/claimNames'
import { personName } from '../../people/lib/personName'
import type { Trip } from '../../../types'

const NONE: never[] = []

/**
 * Where the person stands, using the SAME balance maths and words as the Money tab (explainMoneyPosition + buildMoneyPositionView), so money already
 * marked paid is never called "You owe", and a frozen trip with stale suggested rows is never called square. Null until everything it is made of has been read (`useMoneyRead`).
 */
export function useMoneyPosition(trip: Trip) {
  const { user } = useAuth()
  const { canManageTrip } = useTripPermissions(trip)
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: expensesData } = useExpenses(trip.id)
  const { data: settlements = [] } = useSettlements(trip.id)
  // Folded cross-trip carryovers move real money on this trip: without them a phantom (even sign-flipped) balance would show once a
  // carryover-inclusive settlement is paid, disagreeing with Money / Settle up. Same maths, same inputs, everywhere.
  const carried = useCarriedBalances(trip.id)
  const { carryovers } = carried
  const inputsSettled = useMoneyInputsSettled(trip.id)
  // no figure until everything it is made of has been read (payments not read yet are not "no payments")
  const read = useMoneyRead(trip.id).known

  return useMemo(() => {
    if (!user || participants.length === 0 || !carried.known || !read) return null
    // First names; the fuller name only where two people on the trip share one.
    const shown = displayNames(participants.map((p) => ({ id: p.user_id, fullName: personName(p.user, { fallback: 'someone' }) })))
    const names: Record<string, string> = {}
    for (const [id, name] of shown) names[id] = name.label
    const equation = explainMoneyPosition({
      expenses: expensesData?.expenses ?? [],
      settlements,
      participantUserIds: participants.map((p) => p.user_id),
      currentUserId: user.id,
      baseCurrency: trip.base_currency,
      carryovers,
      frozen: trip.settlement_snapshot != null,
      inputsSettled,
      names,
      // who froze the figures is asked about them, as on Money and Settle up
      frozenReader: frozenReader({
        frozenBy: trip.settlement_snapshot_by,
        viewerId: user.id,
        canManage: canManageTrip,
        organiserIds: participants.filter((p) => p.role === 'organizer').map((p) => p.user_id),
        nameOf: (id) => names[id],
      }),
    })
    const gate = payGate({ expenses: expensesData?.expenses ?? NONE, settlements, participantIds: participants.map((p) => p.user_id), baseCurrency: trip.base_currency, carryovers, frozen: trip.settlement_snapshot != null }, user.id)
    return {
      /** What they may be asked to pay right now (`payGate`). */
      gate,
      /** On hold: whose payments are being looked at, who sorts that out and what there is to do (`holdWords`). */
      hold: gate.kind === 'onHold' ? holdWords(gate.hold, user.id, user.id, (id) => names[id] ?? 'Someone') : null,
      view: buildMoneyPositionView(equation),
      kind: equation.headline.kind,
      amount: equation.headline.amount,
      currency: equation.currency,
      hasExpenses: (expensesData?.expenses ?? []).length > 0,
      /** What the figure is made of while something is waiting. */
      why: equation.headline.why,
      /** Somebody says they sent this person money: theirs to confirm. */
      toConfirm: equation.receivedWaiting > 0,
    }
  }, [user, participants, expensesData, settlements, trip.base_currency, trip.settlement_snapshot, trip.settlement_snapshot_by, canManageTrip, carried.known, carryovers, inputsSettled, read])
}

export type MoneyPosition = NonNullable<ReturnType<typeof useMoneyPosition>>
