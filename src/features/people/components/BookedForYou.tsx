import { useBookings } from '../../../lib/queries/useBookings'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { useSettleRows } from '../lib/useSettleRows'
import { formatMoneyMinor } from '../../expenses/lib/formatMoney'
import { bookedForLine } from '../lib/droppingOut'
import { heldAsk, paymentWaitingFor } from '../../expenses/lib/heldWords'
import { evaluateRemovalGuard } from '../lib/removalGuard'
import { BOOKED_COSTS_STAND } from '../lib/rsvpTerms'

interface BookedForYouProps {
  tripId: string
  userId: string
  activeUserIds: string[]
  baseCurrency: string
  frozen: boolean
}

/**
 * "If I drop out now, what do I still owe?": the person's share of what is booked, and what they owe on the trip. Figures that cannot be told are
 * left out; the plain sentence about booked costs is always there.
 */
export function BookedForYou({ tripId, userId, activeUserIds, baseCurrency, frozen }: BookedForYouProps) {
  const { data: bookings } = useBookings(tripId)
  const { data: expensesData } = useExpenses(tripId)
  const carried = useCarriedBalances(tripId)
  const rows = useSettleRows(tripId)
  const booked = bookings && expensesData ? bookedForLine(userId, bookings, expensesData.expenses, baseCurrency) : null
  const guard = evaluateRemovalGuard({
    userId,
    expenses: carried.known ? expensesData?.expenses : undefined,
    settlements: expensesData?.settlements,
    carryovers: carried.carryovers,
    activeUserIds,
    baseCurrency,
    frozen,
  })
  const to = (rows ?? []).filter((r) => r.from === userId)
  // on hold: what is owed is said with why it is not to be paid yet
  const onHold = to.find((r) => r.onHold)?.onHold?.(userId)
  const owes = guard.hasBalance && !guard.hasUnconvertedExpenses && (guard.netBalanceMinor ?? 0) < 0 ? -(guard.netBalanceMinor ?? 0) : 0

  return (
    <div className="space-y-2" data-testid="booked-for-you">
      {booked && <p>{booked}</p>}
      {owes > 0 && !guard.loading && guard.held && <p>{`${paymentWaitingFor('you')}. ${heldAsk(expensesData?.settlements ?? [], userId)}`}</p>}
      {owes > 0 && !guard.loading && !guard.held && (
        <p>
          At the moment you owe {formatMoneyMinor(owes, baseCurrency)}
          {to.length === 1 ? ` to ${to[0].toName}` : to.length > 1 ? ` to ${to.length} people` : ''}.{onHold ? ` ${onHold}` : ''}
        </p>
      )}
      <p>{BOOKED_COSTS_STAND}</p>
    </div>
  )
}
