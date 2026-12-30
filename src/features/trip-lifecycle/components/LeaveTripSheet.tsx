import { useNavigate } from 'react-router-dom'
import { Banner, Button, Icon, Modal, Row, Skeleton, useToast } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useMoneyRead } from '../../../lib/queries/useHeld'
import { MoneyUnread } from '../../expenses/components/MoneyUnread'
import { useAllParticipants, type ParticipantWithUser } from '../../../lib/queries/useTrip'
import { loadView } from '../../../lib/queries/loadView'
import { useSettleRows } from '../../people/lib/useSettleRows'
import { positions } from '../../../lib/money/position'
import { payGates } from '../../../lib/money/payGate'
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
  // a held person's thing to do is the payment waiting for them, which is at the top of Money, and so is one on hold's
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
  const { data: money } = useExpenses(tripId)
  // Who is held, and every amount, is told only once all of the money has been read: unknown is not "no" (review 171 M1).
  const read = useMoneyRead(tripId)
  const unread = !read.known && !read.pending
  // Somebody who has left is still on the old expenses, and is named.
  const { data: everyone, isLoading: peopleLoading } = useAllParticipants(tripId)
  const rows = useSettleRows(tripId)

  // Who is asked for nothing until a payment has been answered (the gate's `held`): their sentences say that instead of what they owe.
  const settlements = money?.settlements ?? []
  const heldIds = new Set(Object.entries(read.known ? payGates(read.input) : {}).flatMap(([id, gate]) => (gate.kind === 'held' ? [id] : [])))
  const held = { ids: heldIds, disputed: heldIsDisputed(settlements, userId), disputedIds: new Set([...heldIds].filter((id) => heldIsDisputed(settlements, id))), sentByMe: sentBy(settlements, userId, baseCurrency) }

  // Everyone's balance, only to name who to pay; whether the person may leave is the database's answer.
  let balances: PersonBalance[] | null = null
  if (read.known) {
    const stands = positions(read.input)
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
  const reading = (!read.known && read.pending) || (rows === null && peopleLoading)
  // without the money, only what is in the way for another reason is said, and nothing about paying
  const inTheWay = (check.data?.blockers ?? []).filter((b) => !unread || (b.code !== 'balance' && b.code !== 'open_payment'))
  const blockers = !reading && check.data && !check.data.can_leave ? blockerSentences(inTheWay, balances, userId, rows ?? [], held) : []
  // held or on hold: what there is to look at is in Money, and there is no "Settle up" to press
  const next = blockers.length > 0 ? nextStep(tripId, inTheWay, heldIds.has(userId) || (rows ?? []).some((r) => r.from === userId && !!r.onHold)) : null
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
              Not now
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
        {unread && check.data && !check.data.can_leave && inTheWay.length < check.data.blockers.length && <MoneyUnread carriedFailed={read.carriedFailed} onRetry={read.retry} />}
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
