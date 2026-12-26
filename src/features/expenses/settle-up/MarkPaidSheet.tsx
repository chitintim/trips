import { useEffect, useRef, useState } from 'react'
import { Button, Modal, SheetForm, Input, Select, Skeleton, TextArea, ConfirmDiscardSheet, useToast } from '../../../components/ui'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { useUpdateSettlementStatus, type Settlement } from '../../../lib/queries/useSettlements'
import { todayLocal } from '../../../lib/localDate'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { buildMarkPaidDetails } from './paymentPayloads'
import { usePayGate } from '../../../lib/queries/useHeld'
import type { PayPermit } from '../../../lib/money/payGate'
import { holdWords } from '../../../lib/money/positionWords'
import { useAllParticipants } from '../../../lib/queries/useTrip'
import { firstNames } from './firstNames'
import { MoneyUnread } from '../components/MoneyUnread'
import { HELD_CONFIRM_ALONE, HELD_DISPUTED_ALONE } from '../lib/heldWords'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

export interface MarkPaidSheetProps {
  isOpen: boolean
  onClose: () => void
  /** null while no row is targeted -- caller keeps this mounted and gates on isOpen (same as PaymentDetailsSheet), so this can also be safely rendered with a null settlement between opens. */
  settlement: Settlement | null
  tripId: string
  toName: string
}

const PAYMENT_METHOD_OPTIONS = [
  { value: 'Bank transfer', label: 'Bank transfer' }, // copy-ok: the name of a way to pay
  { value: 'Cash', label: 'Cash' },
  { value: 'PayPal', label: 'PayPal' },
  { value: 'Other', label: 'Other' },
]

function todayIso() {
  // The person's own calendar date (the UTC date is yesterday in Hong Kong or Japan before 08:00).
  return todayLocal()
}

/**
 * "Mark paid" note-tracking sheet (settle-up review: "no note tracking for
 * me to confirm when and how I settled"). Captures payment method, the
 * actual settled date, and an optional note before flipping a settlement
 * row 'suggested' -> 'marked_paid' -- previously that transition recorded
 * nothing but the status itself, and settled_at was silently pinned to
 * freeze time. Modeled on PaymentDetailsSheet.tsx's pattern (Modal +
 * useUnsavedChangesGuard, own supabase-backed hooks rather than props).
 */
export function MarkPaidSheet({ isOpen, onClose, settlement, tripId, toName }: MarkPaidSheetProps) {
  const { showToast } = useToast()
  const updateStatus = useUpdateSettlementStatus(tripId)
  const logTypedActivity = useTripActivityLog(tripId)
  const gate = usePayGate(tripId, settlement?.from_user_id)
  const { data: allParticipants } = useAllParticipants(tripId)
  const shortNames = firstNames(allParticipants ?? [], [])

  const initial = useRef({ method: 'Bank transfer', customMethod: '', date: todayIso(), note: '' }) // copy-ok: the name of a way to pay
  const [method, setMethod] = useState(initial.current.method)
  const [customMethod, setCustomMethod] = useState(initial.current.customMethod)
  const [date, setDate] = useState(initial.current.date)
  const [note, setNote] = useState(initial.current.note)

  // Re-seed on every open (same "mounted unconditionally, re-seed on
  // isOpen false->true" fix PaymentDetailsSheet already needed -- see its
  // audit-finding-#5 comment) so a previous discard or a different
  // settlement row never leaks into the next open.
  // Set synchronously on the first submit so a double tap (or Enter + click)
  // cannot fire a second write before React re-renders the disabled button.
  const submitting = useRef(false)
  const wasOpen = useRef(isOpen)
  useEffect(() => {
    if (isOpen && !wasOpen.current) {
      submitting.current = false
      const seeded = { method: 'Bank transfer', customMethod: '', date: todayIso(), note: '' } // copy-ok: the name of a way to pay
      initial.current = seeded
      setMethod(seeded.method)
      setCustomMethod(seeded.customMethod)
      setDate(seeded.date)
      setNote(seeded.note)
    }
    wasOpen.current = isOpen
  }, [isOpen])

  const isDirty =
    method !== initial.current.method ||
    customMethod !== initial.current.customMethod ||
    date !== initial.current.date ||
    note !== initial.current.note
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(onClose)

  if (!settlement) return null

  // The row this sheet targets is the thing that transitions (never a new
  // insert); if it is no longer 'suggested' (already marked paid, e.g. from
  // another tab) there is nothing left to submit.
  const alreadyMarked = settlement.status !== 'suggested'

  /** The sheet that says why there is nothing to press. */
  const notNow = (title: string, words: string) => (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="sm">
      <div className="space-y-4">
        <p className="text-body text-[var(--text-primary)]">{words}</p>
        <Button variant="secondary" fullWidth onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  )

  // Not known yet whether they may be asked to pay: nothing here can be pressed that says they have.
  if (!alreadyMarked && gate.kind === 'unknown') {
    return (
      <Modal isOpen={isOpen} onClose={onClose} title="Settle up" size="sm">
        {gate.pending ? <Skeleton variant="list" lines={3} /> : <MoneyUnread carriedFailed={gate.carriedFailed} onRetry={gate.retry} />}
      </Modal>
    )
  }
  // They owe only because of money not yet confirmed: there is nothing to mark as paid, whatever opened this.
  // (This sheet says nothing else about the money, so "it" would point at nothing.)
  if (!alreadyMarked && gate.kind === 'held') return notNow('Nothing to pay yet', gate.disputed ? HELD_DISPUTED_ALONE : HELD_CONFIRM_ALONE)
  if (!alreadyMarked && gate.kind === 'onHold') return notNow('Hold off for now', holdWords(gate.hold, settlement.from_user_id, settlement.from_user_id, (id) => shortNames[id] ?? 'Someone'))
  const permit = gate.kind === 'pay' && gate.rows.some((r) => r.listedId === settlement.id) ? gate : null
  // the list has changed under the sheet: there is no such amount to pay any more
  if (!alreadyMarked && !permit) return notNow('Nothing to pay yet', 'This payment is no longer on the list.')

  const resolvedMethod = method === 'Other' ? customMethod.trim() : method

  // The picker greys out later days, but a typed one gets through: you cannot have paid on a day that has not happened.
  const inFuture = date > todayIso()

  const handleSave = (may: PayPermit | null) => {
    if (submitting.current || alreadyMarked || !may || inFuture) return
    submitting.current = true
    updateStatus.mutate(
      {
        settlementId: settlement.id,
        status: 'marked_paid',
        permit: may,
        ...buildMarkPaidDetails(resolvedMethod, note, date),
      },
      {
        onSuccess: () => {
          logTypedActivity({
            verb: 'settlement_marked_paid',
            entity: { type: 'settlement', id: settlement.id, label: `You → ${toName}` }, // design-ok: the activity log's wording
          })
          showToast({ type: 'success', message: `Recorded, not confirmed yet. ${toName} is asked to confirm it.` })
          onClose()
        },
        onError: (err) => {
          submitting.current = false
          showToast({ type: 'error', message: "Couldn't mark as paid", description: friendlyMessage(err) })
        },
      }
    )
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Mark as paid" size="sm">
      <SheetForm
        onSubmit={() => handleSave(permit)}
        submitLabel="Mark as paid"
        pending={updateStatus.isPending}
        blocked={alreadyMarked ? { text: 'This payment is already recorded.' } : null}
        missing={
          method === 'Other' && !customMethod.trim()
            ? { text: 'Name the method.', field: 'mark-paid-method' }
            : inFuture
              ? { text: 'Pick today or an earlier day.', field: 'mark-paid-date' }
              : null
        }
      >
        <p className="text-body text-[var(--text-secondary)]">
          How and when did you pay {toName}? This is kept as your record — {toName} will see it when confirming.
        </p>

        <Select label="Payment method" options={PAYMENT_METHOD_OPTIONS} value={method} onChange={(e) => setMethod(e.target.value)} />

        {method === 'Other' && <Input id="mark-paid-method" label="Method name" value={customMethod} maxLength={100} placeholder="e.g. Wise" onChange={(e) => setCustomMethod(e.target.value)} />}

        <Input id="mark-paid-date" label="Date paid" type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />

        <TextArea
          label="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          placeholder="e.g. Sent via Revolut, ref 'Sicily trip'"
        />
      </SheetForm>

      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
