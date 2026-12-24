import { createPortal } from 'react-dom'
import { Button, Card, useToast } from '../../../components/ui'
import { SharingRule } from '../../receipts/SharingRule'
import { useReplyToReceipt } from '../../../lib/queries/useReceiptTable'
import { formatDeadlineDay, replyByLine } from '../../receipts/receiptFormat'
import { describeTableError, type ReceiptColumns } from './receiptTable'

export interface ClaimReplyBarProps {
  tripId: string
  expenseId: string
  userId: string
  columns: ReceiptColumns
  /** The server's answer (`expense_claim_responses`); the server always wins. */
  response: 'done' | 'not_there' | null
  /** You paid: "I wasn't there" does not apply. */
  isPayer: boolean
  /** You hold an ordinary item of your own (table items do not count): the server refuses "I wasn't there" until you take them off. */
  hasOwnItems: boolean
  /** The payer put you down for this; null when nobody did. */
  putDownLine: string | null
  /** Replies are allowed (the responses table exists and the receipt is open). */
  canReply: boolean
  /** The reply-by time has gone: show the answer read-only, like the public page. */
  deadlinePassed?: boolean
  frozen: boolean
  /** The payer's first name, for the "ask <payer> to change that first" message; left out when you paid. */
  payerName?: string
  /** You paid or organise, so you can reopen a finished receipt yourself. */
  canReopen?: boolean
  /** "That's everything" is the filled button: a reply is open and nothing is waiting to be saved. */
  primary?: boolean
  /** Given while there are unsaved items: "That's everything" saves them first and sends nothing if that fails. */
  saveFirst?: () => Promise<boolean>
  /** The items are being saved. */
  saving?: boolean
  /** The page's foot: "That's everything" is drawn there, filled, so the page has one button at a time. Null = not mounted yet. */
  footerSlot?: HTMLElement | null
  /** Something is waiting to be saved: the foot holds "Save my items" instead. */
  hideDone?: boolean
  /** The trip's clock, so the reply-by time can name it when it differs from the phone's. */
  tripZone?: string | null
  /** An answer is being given or taken back: the button tapped is about to be replaced. */
  onAnswer?: () => void
}

/**
 * On the claim page, once the receipt was sent to the table: the deadline, and "That's everything" / "I wasn't there"
 * with Undo. Your own item changes keep your reply; if SOMEONE ELSE changes your items the database deletes it (the screen refetches and shows
 * whatever the server says). The payer is done by definition when they send the receipt, so they get no "That's everything".
 */
export function ClaimReplyBar({ tripId, expenseId, userId, columns, response, isPayer, hasOwnItems, putDownLine, canReply, deadlinePassed = false, frozen, payerName, canReopen = false, primary = false, saveFirst, saving = false, footerSlot, hideDone = false, tripZone, onAnswer }: ClaimReplyBarProps) {
  const { showToast } = useToast()
  const reply = useReplyToReceipt(tripId)
  const closed = !!columns.claimsClosedAt
  const busy = reply.isPending || saving
  const set = async (value: 'done' | 'not_there' | null) => {
    onAnswer?.()
    try {
      await reply.mutateAsync({ expenseId, userId, response: value, deadline: columns.claimDeadline })
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't save your answer", description: describeTableError(err, undefined, payerName, canReopen ? undefined : payerName) })
    }
  }

  const done = async () => {
    if (saveFirst && !(await saveFirst())) return
    await set('done')
  }

  if (closed) {
    const closedAt = columns.claimsClosedAt as string
    const day = formatDeadlineDay(closedAt)
    // Closed by hand before the reply-by time: who closed it is who to ask. No "Reply by" on a closed receipt.
    const early = !!columns.claimDeadline && new Date(closedAt).getTime() < new Date(columns.claimDeadline).getTime()
    return (
      <Card>
        <p className="text-body text-[var(--text-primary)]">{early && payerName ? `${payerName} closed this on ${day}. If something's wrong, ask ${payerName}.` : `This closed on ${day}.`}</p>
      </Card>
    )
  }
  if (deadlinePassed) {
    return (
      <Card className="space-y-1">
        <p className="text-body text-[var(--text-primary)]">The reply-by time has gone. Anything nobody has picked is shared out soon.</p>
        {response === 'done' && <p className="text-meta text-[var(--text-muted)]">You said that's everything.</p>}
        {response === 'not_there' && <p className="text-meta text-[var(--text-muted)]">You said you weren't there.</p>}
      </Card>
    )
  }
  if (!canReply || isPayer) return null

  const inFoot = footerSlot !== undefined
  const doneButton = (
    <Button variant={primary ? 'primary' : 'secondary'} fullWidth={inFoot} onClick={done} isLoading={reply.isPending && reply.variables?.response === 'done'} disabled={busy}>
      That's everything
    </Button>
  )
  const rule = response === null && !!columns.claimDeadline
  const notThere = response === null && !hasOwnItems && !frozen
  const card = rule || !!putDownLine || !!columns.claimDeadline || response !== null || notThere || (!inFoot && !frozen)

  return (
    <>
      {card && (
        <Card className="space-y-3" data-reply="">
          {putDownLine && <p className="text-body font-medium text-[var(--text-primary)]">{putDownLine}</p>}
          {rule ? (
            <SharingRule deadline={columns.claimDeadline as string} tripZone={tripZone} />
          ) : (
            columns.claimDeadline && <p className="text-body text-[var(--text-primary)]">{replyByLine(columns.claimDeadline, undefined, tripZone)}</p>
          )}
          {response === 'done' && (
            <p className="text-body font-medium text-[var(--text-primary)]" role="status">
              You said that's everything
            </p>
          )}
          {response === 'not_there' && (
            <p className="text-body font-medium text-[var(--text-primary)]" role="status">
              You said you weren't there.
            </p>
          )}
          {!frozen && (response !== null || !inFoot || notThere) && (
            <div className="flex flex-wrap gap-2">
              {response === null ? (
                <>
                  {!inFoot && doneButton}
                  {!hasOwnItems && (
                    <Button variant="secondary" data-focus-next="" onClick={() => set('not_there')} isLoading={reply.isPending && reply.variables?.response === 'not_there'} disabled={busy}>
                      I wasn't there
                    </Button>
                  )}
                </>
              ) : (
                <Button variant="secondary" data-focus-next="" onClick={() => set(null)} isLoading={reply.isPending}>
                  Undo
                </Button>
              )}
            </div>
          )}
        </Card>
      )}
      {footerSlot && !hideDone && !frozen && response === null && createPortal(doneButton, footerSlot)}
    </>
  )
}
