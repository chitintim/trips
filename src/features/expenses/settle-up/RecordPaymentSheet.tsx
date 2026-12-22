import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { offerable } from '../../../lib/deletedMember'
import { Modal, Button, Select, Input, TextArea, SegmentedControl, ConfirmDiscardSheet, useToast } from '../../../components/ui'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { useAuth } from '../../../hooks/useAuth'
import { useParticipants, useTrip } from '../../../lib/queries/useTrip'
import { useRecordPayment, overDebtFigures, duplicateOf, invalidateAfterPaymentChange, isOnRecord, readPaymentsNow, type RecordPaymentResult } from '../../../lib/queries/useRecordPayment'
import { confirmReceivedPayment } from '../../../lib/queries/useSettlements'
import { refusedAnyway } from './recordRefusal'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { draftKey, openState, recordPaymentState } from './recordPaymentState'
import { DuplicatePaymentQuestion } from './DuplicatePaymentQuestion'
import { newExpenseClientId } from '../editor/clientId'
import { todayLocal } from '../../../lib/localDate'
import {
  PAYMENT_METHODS,
  overDebtWarning,
  PAYMENT_CHECK_FAILED,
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
  const key = draftKey(form, baseCurrency)
  const [saving, dispatch] = useReducer(recordPaymentState, undefined, () => openState(key, newExpenseClientId()))
  const { clientId, duplicate } = saving
  const [warning, setWarning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const queryClient = useQueryClient()
  // "It's the same one" being checked against the server
  const [checking, setChecking] = useState(false)
  const latestKey = useRef(key)
  latestKey.current = key
  const logActivity = useTripActivityLog(tripId)
  // set synchronously so a double tap cannot start two saves before React re-renders the disabled button
  const submitting = useRef(false)
  const wasOpen = useRef(isOpen)

  useEffect(() => {
    if (isOpen && !wasOpen.current) {
      const seeded = blankForm(presetOtherUserId)
      initial.current = seeded
      setForm(seeded)
      dispatch({ type: 'open', key: draftKey(seeded, baseCurrency), clientId: newExpenseClientId() })
      setWarning(null)
      setError(null)
      setChecking(false)
      submitting.current = false
    }
    wasOpen.current = isOpen
  }, [isOpen, presetOtherUserId, baseCurrency])

  // a changed payment is a new one: the question goes and a new id is chosen (before the next tap can be handled)
  useLayoutEffect(() => {
    dispatch({ type: 'draft', key, clientId: newExpenseClientId() })
  }, [key])

  const isDirty = form.amountText !== '' || form.note !== '' || form.otherUserId !== initial.current.otherUserId
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  // nothing is written while the question shows, so closing then is like closing any other time
  const handleClose = () => confirmClose(onClose)

  const { data: payees } = usePayees(isOpen && !frozen && form.direction === 'i_paid' && form.otherUserId ? [form.otherUserId] : [])

  const others = offerable(participants).filter((p) => p.active && p.user_id !== user?.id)
  const otherName = (id: string) => {
    const u = others.find((p) => p.user_id === id)?.user
    return u?.full_name?.split(' ')[0] || u?.first_name || 'them'
  }
  const patch = (p: Partial<RecordPaymentForm>) => {
    setForm((f) => ({ ...f, ...p }))
    // a changed figure is a new question: the "more than you owe" warning belongs to the old one
    if ('amountText' in p || 'otherUserId' in p || 'direction' in p) setWarning(null)
    setError(null)
  }

  const check = validateRecordPayment(form, baseCurrency, todayLocal())
  const name = form.otherUserId ? otherName(form.otherUserId) : 'them'

  const save = (confirmOver: boolean, anywayId?: string) => {
    if (submitting.current || !check.ok || !user) return
    submitting.current = true
    setError(null)
    const iPaid = form.direction === 'i_paid'
    record.mutate(
      {
        toUserId: iPaid ? form.otherUserId : user.id,
        fromUserId: iPaid ? null : form.otherUserId,
        amountMajor: check.amountMajor,
        note: check.note,
        method: check.method,
        paidOn: form.paidOn,
        clientId: anywayId ?? clientId,
        confirmOver,
        askDuplicate: !anywayId && !saving.insisted,
      },
      {
        onSuccess: (res) => recorded(res),
        onError: (err) => {
          submitting.current = false
          const existing = duplicateOf(err)
          if (existing) {
            setWarning(null)
            // no question when the answer could only be refused
            const refused = refusedAnyway(queryClient, tripId, { from: iPaid ? user.id : form.otherUserId, to: iPaid ? form.otherUserId : user.id, amountMajor: check.amountMajor })
            if (refused) return setError(refused)
            dispatch({ type: 'refused', key, existing, confirmOver })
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
  const recordAnyway = () => {
    if (!duplicate) return
    const id = newExpenseClientId()
    dispatch({ type: 'anyway', clientId: id })
    save(duplicate.confirmOver, id)
  }
  const sameOne = async () => {
    if (!duplicate || !user || submitting.current) return
    const done = (message: string) => {
      clearPayment()
      showToast({ type: 'success', message })
      onClose()
    }
    const { id } = duplicate.existing
    submitting.current = true
    setChecking(true)
    setError(null)
    try {
      // it may have been removed since the question was asked
      const found = await readPaymentsNow(queryClient, tripId).then(
        (rows) => ({ row: rows.find((s) => s.id === id && isOnRecord(s)) }),
        () => null
      )
      if (latestKey.current !== key) return
      if (!found) return setError(PAYMENT_CHECK_FAILED)
      if (!found.row) return dispatch({ type: 'gone', id })
      // only the person receiving it can confirm it, so only they do anything here
      if (form.direction !== 'they_paid' || found.row.status !== 'marked_paid') return done('Nothing new was recorded')
      // design-ok: the activity log's stored wording
      if (await confirmReceivedPayment(queryClient, tripId, id)) logActivity({ verb: 'settlement_confirmed', entity: { type: 'settlement', id, label: `${name} → You` } })
      invalidateAfterPaymentChange(queryClient, tripId)
      done('Payment confirmed')
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't confirm the payment")
    } finally {
      submitting.current = false
      setChecking(false)
    }
  }
  const recordIt = () => {
    if (!duplicate) return
    dispatch({ type: 'record' })
    save(duplicate.confirmOver)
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
          // the button's `missing` line says what is wrong (validateRecordPayment), a later date included
          noValidate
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
              existing={duplicate.existing}
              viewerId={user?.id}
              receiverName={form.direction === 'i_paid' ? name : null}
              busy={record.isPending || checking}
              onSame={() => void sameOne()}
              onAnyway={duplicate.existing.gone ? recordIt : recordAnyway}
              onNotNow={onClose}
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
