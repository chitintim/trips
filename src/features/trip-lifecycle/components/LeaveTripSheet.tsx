import { useNavigate } from 'react-router-dom'
import { Banner, Button, Icon, Modal, Row, Skeleton, useToast } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements } from '../../../lib/queries/useSettlements'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { useAllParticipants, useTrip, type ParticipantWithUser } from '../../../lib/queries/useTrip'
import { loadView } from '../../../lib/queries/loadView'
import { useSettleRows } from '../../people/lib/useSettleRows'
import { heldPayers, positions } from '../../../lib/money/position'
import { heldIsDisputed } from '../../expenses/lib/heldWords'
import { SETTLE_UP_LINK } from '../../expenses/money-space/moneyPositionView'
import { personName } from '../../people/lib/personName'
import { blockerSentences, sentBy, type LeaveBlocker, type PersonBalance } from '../lib/lifecycle'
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
function nextStep(tripId: string, blockers: LeaveBlocker[], held: boolean): { label: string; to: string } | null {
  const has = (...codes: LeaveBlocker['code'][]) => blockers.some((b) => codes.includes(b.code))
  // a held person's thing to do is the payment waiting for them, which is at the top of Money
  if (held && has('balance', 'open_payment')) return { label: 'Open Money', to: `/${tripId}/money` }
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
  const { data: money, isLoading: moneyLoading } = useExpenses(tripId)
  const carried = useCarriedBalances(tripId)
  const { carryovers } = carried
  const { isLoading: paymentsLoading } = useSettlements(tripId)
  const { data: trip } = useTrip(tripId)
  // Somebody who has left is still on the old expenses, and is named.
  const { data: everyone, isLoading: peopleLoading } = useAllParticipants(tripId)
  const rows = useSettleRows(tripId)

  // Who is asked for nothing until a payment has been answered (`heldPayers`): their sentences say that instead of what they owe.
  const settlements = money?.settlements ?? []
  // no sentence about who owes what is worked out without the carried balances
  const heldIds = money && carried.known
    ? heldPayers({ expenses: money.expenses, settlements, participantIds: participants.map((p) => p.user_id), baseCurrency, carryovers, frozen: trip?.settlement_snapshot != null })
    : new Set<string>()
  const held = { ids: heldIds, disputed: heldIsDisputed(settlements, userId), disputedIds: new Set([...heldIds].filter((id) => heldIsDisputed(settlements, id))), sentByMe: sentBy(settlements, userId, baseCurrency) }

  // Everyone's balance, only to name who to pay; whether the person may leave is the database's answer.
  let balances: PersonBalance[] | null = null
  if (money && carried.known) {
    const stands = positions({ expenses: money.expenses, settlements: money.settlements, participantIds: participants.map((p) => p.user_id), baseCurrency, carryovers, frozen: trip?.settlement_snapshot != null })
    balances = [...stands].map(([id, netBalanceMinor]) => ({
      userId: id,
      netBalanceMinor,
      name: personName([...(everyone ?? []), ...participants].find((p) => p.user_id === id)?.user, { fallback: 'someone' }),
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

  // Settle up's rows say which person each listed payment is from: nothing is said about them until they are read.
  const reading = rows === null && (moneyLoading || carried.pending || paymentsLoading || peopleLoading)
  const blockers = !reading && check.data && !check.data.can_leave ? blockerSentences(check.data.blockers, balances, userId, rows ?? [], held) : []
  const next = blockers.length > 0 ? nextStep(tripId, check.data!.blockers, heldIds.has(userId)) : null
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
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="secondary" className="flex-1" onClick={onClose} disabled={leave.isPending}>
              Cancel
            </Button>
            <Button type="button" variant="danger" className="flex-1" onClick={run} isLoading={leave.isPending}>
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
        {(loadView(check) === 'loading' || (reading && check.data?.can_leave === false)) && <Skeleton variant="text" lines={3} />}
        {loadView(check) === 'failed' && (
          <Banner tone="danger" role="alert" action={<Button type="button" variant="secondary" size="sm" onClick={() => check.refetch()}>Try again</Button>}>
            {friendlyMessage(check.error)}
          </Banner>
        )}
        {blockers.length > 0 && (
          <div role="alert" className="space-y-2">
            <p className="text-body font-semibold text-[var(--text-primary)]">You can’t leave {tripName} yet.</p>
            <div className="-mx-[16px]">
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
