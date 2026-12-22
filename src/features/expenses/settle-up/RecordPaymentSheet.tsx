import { useEffect, useRef, useState } from 'react'
import { offerable } from '../../../lib/deletedMember'
import { Modal, Button, Select, Input, TextArea, SegmentedControl, ConfirmDiscardSheet, useToast } from '../../../components/ui'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { useAuth } from '../../../hooks/useAuth'
import { useParticipants, useTrip } from '../../../lib/queries/useTrip'
import { useRecordPayment, useRemoveRecordedPayment, overDebtFigures, duplicateOf, notifyRecordedPayment, type RecordPaymentResult } from '../../../lib/queries/useRecordPayment'
import { useQueryClient } from '@tanstack/react-query'
import { DuplicatePaymentQuestion } from './DuplicatePaymentQuestion'
import { newExpenseClientId } from '../editor/clientId'
import { todayLocal } from '../../../lib/localDate'
import {
  PAYMENT_METHODS,
  overDebtWarning,
  recordButtonLabel,
  recordHint,
  recordPaymentErrorMessage,
  recordedToast,
  validateRecordPayment,
  type PaymentDirection,
  type RecordPaymentForm,
} from './recordPaymentLogic'
import { PayOptions } from './pay/PayOptions'
import { PayReturnPrompt } from './pay/PayReturnPrompt'
import { clearPayment, startPayment } from './pay/pendingPayment'
import { EMPTY_PAYEE, usePayees } from './pay/usePayees'
import { toMinorUnits } from '../../../lib/money/minorUnits'

export interface RecordPaymentSheetProps {
  isOpen: boolean
  onClose: () => void
  tripId: string
  baseCurrency: string
  /** Balances are frozen: the payments are the listed ones, so recording by hand is closed (the database says the same). */
  frozen: boolean
  /** Start with this person chosen (e.g. from a row). */
  presetOtherUserId?: string
}

// one-primary: "Record it anyway" replaces the submit button, never beside it
function blankForm(otherUserId = ''): RecordPaymentForm {
  return { direction: 'i_paid', otherUserId, amountText: '', method: 'Cash', customMethod: '', paidOn: todayLocal(), note: '' }
}

/**
 * "Record a payment": "I paid Sam £40" (or "Sam paid me £40") at any time, without freezing the trip. One idempotent save: the id is chosen when the sheet opens,
 * so a double tap or a retry records it once. The payer's record waits for the receiver to confirm; the receiver's own record counts at once.
 */
export function RecordPaymentSheet({ isOpen, onClose, tripId, baseCurrency, frozen, presetOtherUserId }: RecordPaymentSheetProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const { data: participants = [] } = useParticipants(tripId)
  const record = useRecordPayment(tripId)
  const tripName = useTrip(isOpen ? tripId : undefined).data?.name ?? 'Trip'

  const initial = useRef(blankForm(presetOtherUserId))
  const [form, setForm] = useState<RecordPaymentForm>(initial.current)
  const [clientId, setClientId] = useState(() => newExpenseClientId())
  const [warning, setWarning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // the other person recorded this payment too: `saved` is mine if it was written (null when the database refused it as more than is owed)
  const [duplicate, setDuplicate] = useState<{ who: string; saved: RecordPaymentResult | null } | null>(null)
  const remove = useRemoveRecordedPayment(tripId)
  const queryClient = useQueryClient()
  // set synchronously so a double tap cannot start two saves before React re-renders the disabled button
  const submitting = useRef(false)
  const wasOpen = useRef(isOpen)

  useEffect(() => {
    if (isOpen && !wasOpen.current) {
      const seeded = blankForm(presetOtherUserId)
      initial.current = seeded
      setForm(seeded)
      setClientId(newExpenseClientId())
      setWarning(null)
      setError(null)
      setDuplicate(null)
      submitting.current = false
    }
    wasOpen.current = isOpen
  }, [isOpen, presetOtherUserId])

  const isDirty = form.amountText !== '' || form.note !== '' || form.otherUserId !== initial.current.otherUserId
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  // closing on the question keeps what was saved, so the receiver is still asked to confirm it
  const handleClose = () => (duplicate?.saved ? keep(duplicate.saved) : confirmClose(onClose))

  const { data: payees } = usePayees(isOpen && !frozen && form.direction === 'i_paid' && form.otherUserId ? [form.otherUserId] : [])

  const others = offerable(participants).filter((p) => p.active && p.user_id !== user?.id)
  const otherName = (id: string) => {
    const u = others.find((p) => p.user_id === id)?.user
    return u?.full_name?.split(' ')[0] || u?.first_name || 'them'
  }
  const patch = (p: Partial<RecordPaymentForm>) => {
    setForm((f) => ({ ...f, ...p }))
    // a changed figure is a new question: the "more than you owe" warning belongs to the old one
    if ('amountText' in p || 'otherUserId' in p || 'direction' in p) {
      setWarning(null)
      setDuplicate(null)
    }
    setError(null)
  }

  const check = validateRecordPayment(form, baseCurrency, todayLocal())
  const name = form.otherUserId ? otherName(form.otherUserId) : 'them'

  const save = (confirmOver: boolean) => {
    if (submitting.current || !check.ok || !user) return
    submitting.current = true
    const iPaid = form.direction === 'i_paid'
    record.mutate(
      {
        toUserId: iPaid ? form.otherUserId : user.id,
        fromUserId: iPaid ? null : form.otherUserId,
        amountMajor: check.amountMajor,
        note: check.note,
        method: check.method,
        paidOn: form.paidOn,
        clientId,
        confirmOver,
      },
      {
        onSuccess: (res) => {
          if (res.possible_duplicate && !confirmOver) {
            submitting.current = false
            setDuplicate({ who: res.possible_duplicate.recorded_by_name, saved: res })
            return
          }
          recorded(res)
        },
        onError: (err) => {
          submitting.current = false
          const other = duplicateOf(err)
          if (other) {
            setDuplicate({ who: other.recorded_by_name, saved: null })
            return
          }
          const figures = overDebtFigures(err)
          if (figures) setWarning(overDebtWarning(figures.owesMinor, baseCurrency, form.direction, name))
          else setError(recordPaymentErrorMessage(err))
        },
      }
    )
  }

  const recorded = (res: RecordPaymentResult) => {
    clearPayment()
    showToast({ type: 'success', ...recordedToast(res.status, form.direction, name, res.replayed) })
    onClose()
  }
  const keep = (saved: RecordPaymentResult) => {
    notifyRecordedPayment(queryClient, tripId, saved)
    recorded(saved)
  }
  const sameOne = () => {
    const done = () => {
      clearPayment()
      showToast({ type: 'success', message: 'Kept as one payment' })
      onClose()
    }
    if (!duplicate?.saved) return done()
    remove.mutate(duplicate.saved.id, { onSuccess: done, onError: () => setError('Couldn’t take yours off. Remove it on Settle up, or try again.') })
  }

  const showQuietAmountError = !check.ok && check.field === 'amount' && !check.quiet

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Record a payment" size="sm">
      {frozen ? (
        <div className="space-y-4">
          <p className="text-body text-[var(--text-secondary)]">
            Balances are frozen while people settle up, so the payments are the ones listed on Settle up. Mark one of those as paid, or ask an organiser to unfreeze them.
          </p>
          <Button variant="secondary" fullWidth onClick={onClose}>
            Close
          </Button>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            save(false)
          }}
        >
          <SegmentedControl<PaymentDirection>
            aria-label="Who paid"
            fullWidth
            options={[
              { value: 'i_paid', label: 'I paid' },
              { value: 'they_paid', label: 'They paid me' },
            ]}
            value={form.direction}
            onChange={(direction) => patch({ direction })}
          />

          <Select
            id="rec-person"
            label={form.direction === 'i_paid' ? 'Who did you pay?' : 'Who paid you?'}
            placeholder="Choose a person"
            options={others.map((p) => ({ value: p.user_id, label: p.user.full_name || p.user.email || 'Someone' }))}
            value={form.otherUserId}
            onChange={(e) => patch({ otherUserId: e.target.value })}
          />

          <Input
            id="rec-amount"
            label={`Amount (${baseCurrency})`}
            inputMode="decimal"
            autoComplete="off"
            value={form.amountText}
            onChange={(e) => patch({ amountText: e.target.value })}
            error={showQuietAmountError && !check.ok ? check.reason : undefined}
            placeholder="0.00"
          />

          <Select
            label="How was it paid?"
            options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))}
            value={form.method}
            onChange={(e) => patch({ method: e.target.value })}
          />
          {form.method === 'Other' && <Input id="rec-method" label="Method name" value={form.customMethod} maxLength={100} placeholder="e.g. Wise" onChange={(e) => patch({ customMethod: e.target.value })} />}

          <Input id="rec-date" label="Date paid" type="date" value={form.paidOn} max={todayLocal()} onChange={(e) => patch({ paidOn: e.target.value })} />

          <TextArea label="Note (optional)" value={form.note} maxLength={500} placeholder="e.g. Cash for the taxi" onChange={(e) => patch({ note: e.target.value })} />

          {form.otherUserId && <p className="text-meta text-[var(--text-muted)]">{recordHint(form.direction, name)}</p>}

          {form.direction === 'i_paid' && user && payees?.[form.otherUserId] && check.ok && (
            <PayOptions
              payee={payees[form.otherUserId] ?? EMPTY_PAYEE}
              payeeName={name}
              amountMinor={toMinorUnits(check.amountMajor, baseCurrency)}
              currency={baseCurrency}
              tripName={tripName}
              canPay
              onStart={(method) =>
                startPayment({ userId: user.id, tripId, settlementId: null, toUserId: form.otherUserId, toName: name, amountMinor: toMinorUnits(check.amountMajor, baseCurrency), currency: baseCurrency, method, clientId })
              }
            />
          )}
          <PayReturnPrompt tripId={tripId} userId={user?.id} onDone={onClose} />

          {warning && (
            <p className="text-body text-[var(--text-warn)]" role="alert">
              {warning}
            </p>
          )}
          {error && (
            <p className="text-body text-[var(--text-danger)]" role="alert">
              {error}
            </p>
          )}

          {duplicate ? (
            <DuplicatePaymentQuestion
              who={duplicate.who}
              busy={record.isPending || remove.isPending}
              onSame={sameOne}
              onAnyway={() => (duplicate.saved ? keep(duplicate.saved) : (setDuplicate(null), save(true)))}
            />
          ) : warning ? (
            <div className="space-y-2">
              <Button type="button" variant="primary" fullWidth onClick={() => save(true)} isLoading={record.isPending} disabled={record.isPending}>
                Record it anyway
              </Button>
              <Button type="button" variant="secondary" fullWidth onClick={() => setWarning(null)} disabled={record.isPending}>
                Change the amount
              </Button>
            </div>
          ) : (
            <Button
              type="submit"
              variant="primary"
              fullWidth
              isLoading={record.isPending}
              disabled={record.isPending}
              missing={check.ok ? null : { text: check.reason, field: `rec-${check.field}` }}
            >
              {recordButtonLabel(form, baseCurrency, name, check)}
            </Button>
          )}
        </form>
      )}
      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
