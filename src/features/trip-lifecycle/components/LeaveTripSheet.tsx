import { useNavigate } from 'react-router-dom'
import { Banner, Button, Icon, Modal, Row, Skeleton, useToast } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlementCarryovers } from '../../../lib/queries/useSettlements'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { computeBalances, withMoneyParticipants } from '../../expenses/lib/balances'
import { SETTLE_UP_LINK } from '../../expenses/money-space/moneyPositionView'
import { personName } from '../../people/lib/personName'
import { blockerSentences, type LeaveBlocker, type PersonBalance } from '../lib/lifecycle'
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

/** Where the person goes to clear what is in the way. Money comes first when several things are. */
function nextStep(tripId: string, blockers: LeaveBlocker[]): { label: string; to: string } | null {
  const has = (...codes: LeaveBlocker['code'][]) => blockers.some((b) => codes.includes(b.code))
  if (has('balance', 'open_payment')) return { label: 'Settle up', to: `/${tripId}${SETTLE_UP_LINK}` }
  if (has('missing_rates')) return { label: 'Open Money', to: `/${tripId}/money` }
  if (has('last_organiser')) return { label: 'Open People', to: `/${tripId}/people` }
  return null
}

/** Leave a trip: says exactly what is in the way, or asks once and does it. */
export function LeaveTripSheet({ tripId, tripName, userId, baseCurrency, participants, onClose, onLeft }: Props) {
  const { showToast } = useToast()
  const navigate = useNavigate()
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
  const next = blockers.length > 0 ? nextStep(tripId, check.data!.blockers) : null
  const go = (to: string) => {
    onClose()
    navigate(to)
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="sm"
      title="Leave this trip?"
      footer={
        check.data?.can_leave ? (
          <div className="flex gap-3">
            <Button type="button" variant="secondary" fullWidth onClick={onClose} disabled={leave.isPending}>
              Cancel
            </Button>
            <Button type="button" variant="danger" fullWidth onClick={run} isLoading={leave.isPending}>
              Leave trip
            </Button>
          </div>
        ) : next ? (
          <Button type="button" variant="primary" fullWidth onClick={() => go(next.to)}>
            {next.label}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {check.isLoading && <Skeleton variant="text" lines={3} />}
        {check.isError && (
          <Banner tone="danger" role="alert" action={<Button type="button" variant="secondary" size="sm" onClick={() => check.refetch()}>Try again</Button>}>
            {friendlyMessage(check.error)}
          </Banner>
        )}
        {blockers.length > 0 && (
          <div role="alert" className="space-y-2">
            <p className="text-body font-semibold text-[var(--text-primary)]">You can’t leave {tripName} yet.</p>
            <div className="-mx-4">
              {blockers.map((s) => (
                <Row key={s} leading={<Icon name="blocked" />} title={s} />
              ))}
            </div>
          </div>
        )}
        {check.data?.can_leave && (
          <p className="text-body text-[var(--text-secondary)]">
            You will no longer see {tripName}. Your place is freed, your unfinished to-dos go back to the group and your name stays on past expenses. An organiser can add you back.
          </p>
        )}
      </div>
    </Modal>
  )
}
