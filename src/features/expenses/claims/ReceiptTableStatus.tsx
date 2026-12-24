import { useState } from 'react'
import { Button, Chip, Input, Modal, useToast } from '../../../components/ui'
import { useExtendDeadline, useReopenClaims, useSendToTable } from '../../../lib/queries/useReceiptTable'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { Expense } from '../../../types'
import { useTrip } from '../../../lib/queries/useTrip'
import { tripZone } from '../../../lib/time/tripToday'
import { DEADLINE_CHOICES, formatDeadline, formatDeadlineDay, pickDeadline, type DeadlineChoice } from '../../receipts/receiptFormat'
import { ShareRestNowSheet } from './ShareRestNowSheet'
import { describeSendReason, describeTableError, failedLine, REPLY_LABEL, sentLine, STATUS_COPY, type ReceiptColumns, type ReplySummary } from './receiptTable'

export interface ReceiptTableStatusProps {
  expense: Expense
  tripId: string
  columns: ReceiptColumns
  replies: ReplySummary
  participants: ParticipantWithUser[]
  /** Who got leftovers, for the closed line: "Sam £4.00 · Alex £2.50". Empty = none. */
  leftoversText: string
  /** Balances are frozen: show, don't change. */
  frozen?: boolean
}

/**
 * The payer's status line once a receipt is sent to the table: "Sent · reply by Fri 20 Nov · 3 of 8 have replied", who has
 * replied, and Extend / Share the rest now / Tell people what changed. Once closed, claims are final until the payer or an organizer taps Reopen.
 */
// one-primary: "Reopen" (closed receipt) and "Extend" (open one) are never shown together, and each is its own sheet
export function ReceiptTableStatus({ expense, tripId, columns, replies, participants, leftoversText, frozen = false }: ReceiptTableStatusProps) {
  const { showToast } = useToast()
  const { data: trip } = useTrip(tripId)
  const tripClock = trip ? tripZone(trip) : null
  const extend = useExtendDeadline(tripId)
  const resend = useSendToTable(tripId)
  const reopen = useReopenClaims(tripId)
  const [reopenOpen, setReopenOpen] = useState(false)
  const [extendOpen, setExtendOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [choice, setChoice] = useState<DeadlineChoice>('three_days')
  const [custom, setCustom] = useState('')
  const [pickError, setPickError] = useState<string | null>(null)

  const closed = !!columns.claimsClosedAt
  const deadline = columns.claimDeadline

  const deadlineChooser = (label: string) => (
    <>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
        {DEADLINE_CHOICES.map((c) => (
          <Chip key={c.value} role="radio" aria-pressed={undefined} aria-checked={choice === c.value} selected={choice === c.value} onClick={() => setChoice(c.value)} className="min-h-11">
            {c.label}
          </Chip>
        ))}
      </div>
      {choice === 'custom' && <Input type="datetime-local" aria-label={`${label} date and time`} value={custom} onChange={(e) => setCustom(e.target.value)} />}
      {pickError && (
        <p className="text-body text-[var(--text-danger)]" role="alert">
          {pickError}
        </p>
      )}
    </>
  )

  if (closed) {
    const closedDay = formatDeadlineDay(columns.claimsClosedAt as string)
    const doReopen = async () => {
      const pick = pickDeadline(choice, new Date(), custom)
      if (!pick.ok) return setPickError(pick.error)
      setPickError(null)
      try {
        await reopen.mutateAsync({ expenseId: expense.id, deadline: pick.send })
        showToast({ type: 'success', message: 'Reopened', description: 'The leftovers are unshared again and every answer is kept.' })
        setReopenOpen(false)
      } catch (err) {
        setPickError(describeTableError(err))
      }
    }
    return (
      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
        <p className="text-body font-medium text-[var(--text-primary)]" role="status">
          {leftoversText ? STATUS_COPY.closedLeftovers(closedDay, leftoversText) : STATUS_COPY.closed(closedDay)}
        </p>
        <p className="text-meta text-[var(--text-muted)]">What people picked is final. Reopen it to change anything.</p>
        {!frozen && (
          <>
            <Button variant="secondary" size="sm" onClick={() => setReopenOpen(true)}>
              {STATUS_COPY.reopen}
            </Button>
            <Modal isOpen={reopenOpen} onClose={() => setReopenOpen(false)} title="Reopen this receipt?">
              <div className="space-y-3">
                <p className="text-body text-[var(--text-secondary)]">
                  The shared leftovers are taken back and people can change their items again. Everyone's answers are kept. Pick the new reply time.
                </p>
                {deadlineChooser('New reply time')}
                <div className="flex flex-wrap gap-2 justify-end">
                  <Button variant="quiet" onClick={() => setReopenOpen(false)}>
                    Not now
                  </Button>
                  <Button variant="primary" onClick={doReopen} isLoading={reopen.isPending}>
                    Reopen
                  </Button>
                </div>
              </div>
            </Modal>
          </>
        )}
      </div>
    )
  }

  const day = deadline ? formatDeadlineDay(deadline) : ''
  const line = day ? (replies.total > 0 ? STATUS_COPY.sent(day, replies.replied, replies.total) : STATUS_COPY.sentNoCount(day)) : 'Sent'
  const canAct = !frozen

  // Every option counts from now, so "Tomorrow" can be earlier than the current deadline: say so instead of calling it an extension.
  const extendPick = pickDeadline(choice, new Date(), custom)
  const movesEarlier = extendPick.ok && !!deadline && new Date(extendPick.iso).getTime() < new Date(deadline).getTime()

  const doExtend = async () => {
    const pick = pickDeadline(choice, new Date(), custom)
    if (!pick.ok) return setPickError(pick.error)
    setPickError(null)
    try {
      await extend.mutateAsync({ expenseId: expense.id, deadline: pick.iso })
      showToast({ type: 'success', message: `Reply time moved to ${formatDeadlineDay(pick.iso)}` })
      setExtendOpen(false)
    } catch (err) {
      setPickError(describeTableError(err))
    }
  }

  const doResend = async () => {
    const result = await resend.mutateAsync({ expenseId: expense.id })
    if (!result.ok) return showToast({ type: 'error', message: describeSendReason(result.reason) })
    showToast({ type: result.failed > 0 ? 'warning' : 'success', message: sentLine(result), ...(result.failed > 0 ? { description: `${failedLine(result.failed)}. Tap "${STATUS_COPY.resend}" to retry.` } : {}) })
  }

  return (
    <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
      <div>
        <p className="text-body font-medium text-[var(--text-primary)]" role="status">
          {line}
        </p>
        {deadline && <p className="text-meta text-[var(--text-muted)]">Reply by {formatDeadline(deadline, undefined, tripClock)}</p>}
      </div>

      {replies.rows.length > 0 && (
        <details className="text-body">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-[var(--text-action)]">Who has replied</summary>
          <ul className="space-y-1 pb-1">
            {replies.rows.map((r) => (
              <li key={r.userId} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 break-words text-[var(--text-primary)]">{r.name}</span>
                <span className={r.state === 'none' ? 'text-[var(--text-muted)]' : 'text-[var(--text-secondary)]'}>{REPLY_LABEL[r.state]}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {canAct && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setExtendOpen(true)}>
            {STATUS_COPY.extend}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setShareOpen(true)}>
            {STATUS_COPY.shareNow}
          </Button>
          <Button variant="quiet" size="sm" onClick={doResend} isLoading={resend.isPending}>
            {STATUS_COPY.resend}
          </Button>
        </div>
      )}

      <Modal isOpen={extendOpen} onClose={() => setExtendOpen(false)} title={movesEarlier ? "Move the reply time earlier" : "Extend the reply time"}>
        <div className="space-y-3">
          {deadlineChooser('New reply time')}
          <div className="flex flex-wrap gap-2 justify-end">
            <Button variant="quiet" onClick={() => setExtendOpen(false)}>
              Not now
            </Button>
            <Button variant="primary" onClick={doExtend} isLoading={extend.isPending}>
              {movesEarlier && extendPick.ok ? `Move the deadline to ${formatDeadlineDay(extendPick.iso)}` : 'Extend'}
            </Button>
          </div>
        </div>
      </Modal>

      <ShareRestNowSheet isOpen={shareOpen} onClose={() => setShareOpen(false)} expense={expense} participants={participants} tripId={tripId} />
    </div>
  )
}
