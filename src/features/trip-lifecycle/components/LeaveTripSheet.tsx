import { Button, Modal, Skeleton, useToast } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlementCarryovers } from '../../../lib/queries/useSettlements'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { computeBalances, withMoneyParticipants } from '../../expenses/lib/balances'
import { personName } from '../../people/lib/personName'
import { blockerSentences, type PersonBalance } from '../lib/lifecycle'
import { useLeaveCheck, useLeaveTrip } from '../lib/useTripLifecycle'

interface Props {
  tripId: string
  tripName: string
  userId: string
  baseCurrency: string
  participants: ParticipantWithUser[]
  onClose: () => void
  onLeft: () => void
}

/** Leave a trip: says exactly what is in the way, or asks once and does it. */
export function LeaveTripSheet({ tripId, tripName, userId, baseCurrency, participants, onClose, onLeft }: Props) {
  const { showToast } = useToast()
  const check = useLeaveCheck(tripId, true)
  const leave = useLeaveTrip(tripId)
  const { data: money } = useExpenses(tripId)
  const { data: carryovers = [] } = useSettlementCarryovers(tripId)

  // Everyone's balance, only to name who to pay; whether the person may leave is the database's answer.
  let balances: PersonBalance[] | null = null
  if (money) {
    const ids = withMoneyParticipants(participants.map((p) => p.user_id), money.expenses, money.settlements, baseCurrency, carryovers)
    balances = computeBalances(money.expenses, money.settlements, ids, baseCurrency, carryovers).balances.map((b) => ({
      userId: b.userId,
      netBalanceMinor: b.netBalanceMinor,
      name: personName(participants.find((p) => p.user_id === b.userId)?.user, { fallback: 'someone' }),
    }))
  }

  const run = async () => {
    try {
      await leave.mutateAsync()
      showToast({ type: 'success', message: `You left ${tripName}` })
      onLeft()
    } catch (err) {
      showToast({ type: 'error', message: friendlyMessage(err) })
      void check.refetch()
    }
  }

  const blockers = check.data && !check.data.can_leave ? blockerSentences(check.data.blockers, balances, userId) : []

  return (
    <Modal isOpen onClose={onClose} size="sm" title="Leave this trip?">
      <div className="space-y-4">
        {check.isLoading && <Skeleton variant="text" lines={3} />}
        {check.isError && <p role="alert" className="text-sm text-[var(--text-secondary)]">{friendlyMessage(check.error)}</p>}
        {blockers.length > 0 && (
          <div role="alert" className="space-y-1 rounded-[var(--radius-md)] border border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] p-3 text-sm text-[var(--text-warn-on-soft)]">
            <p className="font-medium">You can’t leave {tripName} yet.</p>
            {blockers.map((s) => (
              <p key={s}>{s}</p>
            ))}
          </div>
        )}
        {check.data?.can_leave && (
          <p className="text-sm text-[var(--text-secondary)]">
            You will no longer see {tripName}. Your place is freed, your unfinished to-dos go back to the group and your name stays on past expenses. An organiser can add you back.
          </p>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={leave.isPending}>
            {check.data?.can_leave ? 'Stay' : 'Close'}
          </Button>
          {check.data?.can_leave && (
            <Button variant="danger" onClick={run} isLoading={leave.isPending}>
              Leave trip
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}
