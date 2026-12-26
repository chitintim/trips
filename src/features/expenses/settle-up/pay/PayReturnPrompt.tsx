/**
 * The question asked when someone comes back from paying. Only "Yes" writes anything, through the flows that already exist: a frozen payment is marked paid
 * (the payee still confirms), and anything else is recorded with record_payment (the payee still confirms).
 */
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Banner, Button, useToast } from '../../../../components/ui'
import { useSettlements, useUpdateSettlementStatus } from '../../../../lib/queries/useSettlements'
import { usePayGate } from '../../../../lib/queries/useHeld'
import { mayRecord, type MayRecord } from '../../../../lib/money/payGate'
import { RecordSentButton } from './PayButton'
import { SAVING_PAYMENT, useSavingPayment } from '../../../../lib/queries/moneySaving'
import { duplicateOf, isOnRecord, overDebtFigures, readPaymentsNow, useRecordPayment, type AskedDuplicate } from '../../../../lib/queries/useRecordPayment'
import { newExpenseClientId } from '../../editor/clientId'
import { DuplicatePaymentQuestion } from '../DuplicatePaymentQuestion'
import { useTripActivityLog } from '../../../organizer/lib/activity'
import { fromMinorUnits, toMinorUnits } from '../../../../lib/money/minorUnits'
import { formatMoneyMinor } from '../../lib/formatMoney'
import { overDebtWarning, PAYMENT_CHECK_FAILED, recordPaymentErrorMessage } from '../recordPaymentLogic'
import { refusedAnyway } from '../recordRefusal'
import { clearPayment, usePendingPayment, type PendingPayment } from './pendingPayment'
import { buildPayReturnDetails } from '../paymentPayloads'
import { amountText } from './providers'
import { RecordPaymentSheet } from '../RecordPaymentSheet'
import { settleUnavailable } from '../../../../lib/money/settleSupport'
import { focusOn, useHoldFocus } from '../../lib/focus'
import { friendlyMessage } from '../../../../lib/errors/friendlyError'

export interface PayReturnPromptProps {
  tripId: string
  userId: string | undefined
  onDone?: () => void
  /** "Yes" is the screen's one filled button (false inside a sheet that has its own, or while something waits to be confirmed). */
  primary?: boolean
  /** What is suggested to this person now (minor units; 0 = nothing), or null when the screen cannot tell. */
  suggestedNowMinor?: (toUserId: string) => number | null
  /** "Change the details" is offered for a payment that would be recorded new (false inside the sheet it opens). */
  changeable?: boolean
}

export function PayReturnPrompt({ tripId, userId, onDone, primary = false, suggestedNowMinor, changeable = true }: PayReturnPromptProps) {
  const pending = usePendingPayment(tripId, userId)
  // "Yes, mark as paid" waits while the gate cannot tell, or has them held or on hold. The question is kept, and the screen around it says why it waits.
  const gate = usePayGate(tripId, userId)
  const may = mayRecord(gate) ? gate : null
  // held here, not in the question: copying something inside the sheet starts the question afresh and must not close it
  const [changing, setChanging] = useState<PendingPayment | null>(null)
  return (
    <>
      {pending && may && (!pending.settlementId || may.kind === 'pay') && !settleUnavailable(pending.currency) && (
        <Question
          key={`${pending.clientId}:${pending.startedAt}`}
          may={may}
          pending={pending}
          onDone={onDone}
          primary={primary}
          now={pending.settlementId ? null : (suggestedNowMinor?.(pending.toUserId) ?? null)}
          onChange={changeable && !pending.settlementId ? () => setChanging(pending) : undefined}
        />
      )}
      {changing && (
        <RecordPaymentSheet
          isOpen
          fromQuestion
          onClose={() => setChanging(null)}
          tripId={tripId}
          baseCurrency={changing.currency}
          frozen={false}
          presetOtherUserId={changing.toUserId}
          presetAmountText={amountText(changing.amountMinor, changing.currency)}
        />
      )}
    </>
  )
}

function Question({ may, pending, onDone, primary, now, onChange }: { may: MayRecord; pending: PendingPayment; onDone?: () => void; primary: boolean; now: number | null; onChange?: () => void }) {
  const { tripId, settlementId, toName, amountMinor, currency, method } = pending
  const { showToast } = useToast()
  const { data: settlements } = useSettlements(tripId)
  const updateStatus = useUpdateSettlementStatus(tripId)
  const record = useRecordPayment(tripId)
  const logTypedActivity = useTripActivityLog(tripId)
  const savingElsewhere = useSavingPayment(tripId)
  const [warning, setWarning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const holdFocus = useHoldFocus()
  const [duplicate, setDuplicate] = useState<{ existing: AskedDuplicate; confirmOver: boolean } | null>(null)
  const [checking, setChecking] = useState(false)
  const queryClient = useQueryClient()
  // set by "Record anyway": the new id it is saved under, kept so that a retry records it once
  const anywayId = useRef<string | null>(null)

  const row = settlementId ? settlements?.find((s) => s.id === settlementId) : undefined
  // Marked from elsewhere, removed, or its amount changed by a new freeze: the question is out of date.
  const stale = !!settlementId && !!settlements && (!row || row.status !== 'suggested' || toMinorUnits(Number(row.amount), currency) !== amountMinor)
  useEffect(() => {
    if (stale && !busy.current) clearPayment()
  }, [stale])
  if (stale) return null

  const money = formatMoneyMinor(amountMinor, currency)
  /** The question goes: the keyboard moves to the figure it changed (the sheet's, or the page's). */
  const leave = () => {
    const holdsFocus = !!document.activeElement?.closest('[aria-label="Did you pay?"]')
    const scope = document.activeElement?.closest('[role="dialog"]') ?? document.querySelector('main')
    clearPayment()
    if (holdsFocus || document.activeElement === document.body) setTimeout(() => focusOn(scope?.querySelector<HTMLElement>('[data-focus-next]')), 50)
  }
  const done = () => {
    leave()
    showToast({ type: 'success', message: `Recorded, not confirmed yet. ${toName} is asked to confirm it.` })
    onDone?.()
  }
  const failed = (err: unknown, confirmOver: boolean) => {
    busy.current = false
    const existing = duplicateOf(err)
    if (existing) {
      setWarning(null)
      // no question when the answer could only be refused
      const refused = refusedAnyway(queryClient, tripId, { from: pending.userId, to: pending.toUserId, amountMajor: fromMinorUnits(amountMinor, currency) })
      if (refused) return setError(refused)
      return setDuplicate({ existing, confirmOver })
    }
    const figures = overDebtFigures(err)
    if (figures) setWarning(overDebtWarning(figures.owesMinor, currency, 'i_paid', toName))
    else setError(recordPaymentErrorMessage(err))
  }

  // a payment on the frozen list is marked only on the gate's yes
  const permit = may.kind === 'pay' ? may : null
  const yes = (confirmOver = false) => {
    if (busy.current || waiting || (settlementId && !permit)) return
    busy.current = true
    setError(null)
    if (settlementId && permit) {
      updateStatus.mutate(
        { settlementId, status: 'marked_paid', permit, ...buildPayReturnDetails(method) },
        {
          onSuccess: () => {
            logTypedActivity({ verb: 'settlement_marked_paid', entity: { type: 'settlement', id: settlementId, label: `You → ${toName}` } }) // design-ok: the activity log's wording
            done()
          },
          onError: (err) => {
            busy.current = false
            setError(friendlyMessage(err))
          },
        }
      )
    } else {
      record.mutate(
        { toUserId: pending.toUserId, gate: may, amountMajor: fromMinorUnits(amountMinor, currency), note: null, method, clientId: anywayId.current ?? pending.clientId, confirmOver, askDuplicate: !anywayId.current },
        { onSuccess: done, onError: (err) => failed(err, confirmOver) }
      )
    }
  }

  const working = updateStatus.isPending || record.isPending || checking
  // another record still on its way
  const waiting = savingElsewhere && !working
  // I am the payer here, so "the same one" has nothing to confirm and writes nothing
  const sameOne = async () => {
    if (!duplicate || busy.current) return
    busy.current = true
    setChecking(true)
    setError(null)
    // it may have been removed since the question was asked
    const found = await readPaymentsNow(queryClient, tripId).then(
      (rows) => ({ there: rows.some((s) => s.id === duplicate.existing.id && isOnRecord(s)) }),
      () => null
    )
    busy.current = false
    setChecking(false)
    if (!found) return setError(PAYMENT_CHECK_FAILED)
    if (!found.there) return setDuplicate({ ...duplicate, existing: { ...duplicate.existing, gone: true } })
    leave()
    showToast({ type: 'success', message: 'Nothing new was recorded' })
    onDone?.()
  }
  const anyway = () => {
    if (!duplicate) return
    anywayId.current = newExpenseClientId()
    setDuplicate(null)
    yes(duplicate.confirmOver)
  }
  // the payment on file was removed: record this one after all, under the id that was refused and never stored
  const recordIt = () => {
    if (!duplicate) return
    setDuplicate(null)
    yes(duplicate.confirmOver)
  }
  return (
    <div ref={holdFocus} role="region" aria-label="Did you pay?" tabIndex={-1} className="space-y-2">
      <Banner title={`Did you pay ${toName} ${money}?`}>
        <p className="text-meta text-[var(--text-secondary)]">Only say yes once the money has gone. {toName} is then asked to confirm it arrived.</p>
        {!working && now !== null && now !== amountMinor && (
          <p className="pt-2 text-[var(--text-warn)]" role="status">
            {now > 0 ? `The amount has changed to ${formatMoneyMinor(now, currency)} since.` : `Nothing is suggested to ${toName} any more. Check before you say yes.`}
          </p>
        )}
        {warning && (
          <p className="pt-2 text-[var(--text-warn)]" role="alert">
            {warning}
          </p>
        )}
        {error && (
          <p className="pt-2 text-[var(--text-danger)]" role="alert">
            {error}
          </p>
        )}
        {duplicate && <DuplicatePaymentQuestion existing={duplicate.existing} viewerId={pending.userId} receiverName={toName} busy={working} primary={primary} onSame={() => void sameOne()} onAnyway={duplicate.existing.gone ? recordIt : anyway} onNotNow={leave} />}
        <div className={duplicate ? 'hidden' : 'flex flex-wrap gap-2 pt-2'}>
          <RecordSentButton may={may} write type="button" variant={primary ? 'primary' : 'secondary'} isLoading={working || waiting} disabled={working} onClick={() => yes(!!warning)}>
            {warning ? 'Record it anyway' : 'Yes, mark as paid'}
            {waiting && <span className="sr-only"> {SAVING_PAYMENT}</span>}
          </RecordSentButton>
          <Button type="button" variant="quiet" disabled={working} onClick={leave}>
            Not yet
          </Button>
          {onChange && !warning && (
            <Button type="button" variant="quiet" disabled={working} onClick={onChange}>
              Change the details
            </Button>
          )}
        </div>
      </Banner>
    </div>
  )
}
