/**
 * Payments that look the same, waiting for the viewer: ONE card with the question and its answers, never a "Confirm received" on each (review 143
 * item 4, 141 M25). The answers are several writes, done in order; if one fails it is said and the card draws what is true now.
 */
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../../../../lib/queries/queryKeys'
import { Badge, Button, ButtonStack, useToast } from '../../../../components/ui'
import { useReceiverDisputeReceipt, useUpdateSettlementStatus } from '../../../../lib/queries/useSettlements'
import { useTripActivityLog } from '../../../organizer/lib/activity'
import { friendlyMessage } from '../../../../lib/errors/friendlyError'
import { deviceZone, formatInstantDay } from '../../../../lib/time'
import { fromMinorUnits, toMinorUnits } from '../../../../lib/money/minorUnits'
import type { DuplicatePaymentGroup } from '../../../../lib/money/position'
import { formatMoney } from '../../lib/formatMoney'
import { countWord } from '../../../../lib/todos/copy'
import { lookAlikeWrites, type LookAlikeAnswer } from '../confirmPayments'

export interface LookAlikeCardProps {
  tripId: string
  group: DuplicatePaymentGroup
  payerName: string
  receiverName: string
  /** The card holds the screen's one filled button. */
  primary: boolean
  /** The database knows "It hasn't arrived". */
  canDispute: boolean
  /** Three or more: "Some of them" opens Settle up, where each payment has its own row. Left out on Settle up. */
  onSomeOfThem?: () => void
  /** Give the rows the ids a link to a payment scrolls to (Settle up only: one of each on the page). */
  anchor?: boolean
  id?: string
}

export function LookAlikeCard({ tripId, group, payerName, receiverName, primary, canDispute, onSomeOfThem, anchor = false, id }: LookAlikeCardProps) {
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const updateStatus = useUpdateSettlementStatus(tripId)
  const dispute = useReceiverDisputeReceipt(tripId)
  const logActivity = useTripActivityLog(tripId)
  const running = useRef(false)
  const [busy, setBusy] = useState<LookAlikeAnswer | null>(null)

  const n = group.rows.length
  const money = (v: number) => formatMoney(v, group.currency)
  const all = fromMinorUnits(toMinorUnits(group.amount, group.currency) * n, group.currency)
  const someReceived = group.rows.some((r) => r.status === 'confirmed')

  /** What was recorded, said once (the card is gone by then, and the heading it leaves may read as before). */
  const recorded: Record<LookAlikeAnswer, string> = {
    all: n === 2 ? 'Recorded: two arrived' : `Recorded: all ${n} arrived`,
    one: 'Recorded: only one arrived',
    none: n === 2 ? 'Recorded: neither has arrived' : 'Recorded: none have arrived',
  }
  const answer = async (choice: LookAlikeAnswer) => {
    if (running.current) return
    running.current = true
    setBusy(choice)
    try {
      for (const step of lookAlikeWrites(group.rows, choice, canDispute)) {
        try {
          if (step.write === 'confirm') {
            await updateStatus.mutateAsync({ settlementId: step.id, status: 'confirmed' })
            logActivity({ verb: 'settlement_confirmed', entity: { type: 'settlement', id: step.id, label: `${payerName} → ${receiverName}` } }) // design-ok: stored label, the same as Settle up writes
          } else await dispute.mutateAsync(step.id)
        } catch (err) {
          showToast({ type: 'error', message: step.write === 'confirm' ? "Couldn't confirm payment" : "Couldn't save that", description: friendlyMessage(err) })
          return
        }
      }
      showToast({ type: 'success', message: recorded[choice] })
    } finally {
      // read again whatever happened, so that what somebody else did in between is what is drawn (Money reads its payments with the expenses)
      await Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.settlements(tripId) }), queryClient.invalidateQueries({ queryKey: queryKeys.expenses(tripId) })])
      running.current = false
      setBusy(null)
    }
  }
  const button = (choice: LookAlikeAnswer, words: string, filled: boolean) => (
    <Button write fullWidth variant={filled && primary ? 'primary' : 'secondary'} isLoading={busy === choice} onClick={() => void answer(choice)}>
      {words}
    </Button>
  )

  return (
    <div id={id} tabIndex={id ? -1 : undefined} className="space-y-2" data-testid="look-alike-card">
      <p className="break-words text-body font-semibold text-[var(--text-primary)]">
        {payerName} says they sent you <span className="whitespace-nowrap tabular-nums">{money(group.amount)}</span>, {n === 2 ? 'twice' : `${n} times`}
      </p>
      <p className="text-body text-[var(--text-secondary)]">
        The {countWord(n)} look the same. Did you get one payment or {countWord(n)}?
      </p>
      <ul className="space-y-1">
        {group.rows.map((r) => {
          const day = formatInstantDay(r.settled_at ?? r.created_at, deviceZone())
          return (
            <li key={r.id} id={anchor ? `settlement-${r.id}` : undefined} className="flex flex-wrap items-center gap-2 text-meta text-[var(--text-secondary)]">
              <span>{r.payment_method ? `By ${r.payment_method} on ${day}` : `On ${day}`}</span>
              {r.status === 'confirmed' && <Badge variant="success" size="sm">Received</Badge>}
              {r.notes && <span className="block w-full break-words">Note from {payerName}: "{r.notes}"</span>}
            </li>
          )
        })}
      </ul>
      <ButtonStack>
        {button('all', n === 2 ? `Two arrived, ${money(all)} in all` : `All ${n} arrived`, false)}
        {(canDispute || !someReceived) && button('one', 'Only one arrived', true)}
        {canDispute && !someReceived && button('none', n === 2 ? 'Neither has arrived' : 'None have arrived', false)}
        {n > 2 && onSomeOfThem && (
          <Button variant="quiet" fullWidth onClick={onSomeOfThem}>
            Some of them
          </Button>
        )}
      </ButtonStack>
    </div>
  )
}
