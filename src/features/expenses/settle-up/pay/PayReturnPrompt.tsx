/**
 * The question asked when someone comes back from paying. Only "Yes" writes anything, through the flows that already exist: a frozen payment is marked paid
 * (the payee still confirms), and anything else is recorded with record_payment (the payee still confirms).
 */
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Card, useToast } from '../../../../components/ui'
import { useSettlements, useUpdateSettlementStatus } from '../../../../lib/queries/useSettlements'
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

export function PayReturnPrompt({ tripId, userId, onDone }: { tripId: string; userId: string | undefined; onDone?: () => void }) {
  const pending = usePendingPayment(tripId, userId)
  return pending ? <Question key={`${pending.clientId}:${pending.startedAt}`} pending={pending} onDone={onDone} /> : null
}

function Question({ pending, onDone }: { pending: PendingPayment; onDone?: () => void }) {
  const { tripId, settlementId, toName, amountMinor, currency, method } = pending
  const { showToast } = useToast()
  const { data: settlements } = useSettlements(tripId)
  const updateStatus = useUpdateSettlementStatus(tripId)
  const record = useRecordPayment(tripId)
  const logTypedActivity = useTripActivityLog(tripId)
  const [warning, setWarning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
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
  const done = () => {
    clearPayment()
    showToast({ type: 'success', message: `Marked as paid — waiting for ${toName} to confirm.` })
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

  const yes = (confirmOver = false) => {
    if (busy.current) return
    busy.current = true
    setError(null)
    if (settlementId) {
      updateStatus.mutate(
        { settlementId, status: 'marked_paid', ...buildPayReturnDetails(method) },
        {
          onSuccess: () => {
            logTypedActivity({ verb: 'settlement_marked_paid', entity: { type: 'settlement', id: settlementId, label: `You → ${toName}` } })
            done()
          },
          onError: (err) => {
            busy.current = false
            setError(err instanceof Error ? err.message : "Couldn't mark as paid")
          },
        }
      )
    } else {
      record.mutate(
        { toUserId: pending.toUserId, amountMajor: fromMinorUnits(amountMinor, currency), note: null, method, clientId: anywayId.current ?? pending.clientId, confirmOver, askDuplicate: !anywayId.current },
        { onSuccess: done, onError: (err) => failed(err, confirmOver) }
      )
    }
  }

  const working = updateStatus.isPending || record.isPending || checking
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
    clearPayment()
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
    <Card noPadding className="p-4 space-y-2" role="region" aria-label="Did you pay?">
      <p className="text-sm font-semibold text-[var(--text-primary)]">
        Did you pay {toName} {money}?
      </p>
      <p className="text-xs text-[var(--text-muted)]">Only say yes once the money has gone. {toName} is then asked to confirm it arrived.</p>
      {warning && (
        <p className="text-sm text-warn-700 dark:text-warn-300" role="alert">
          {warning}
        </p>
      )}
      {error && (
        <p className="text-sm text-danger-700 dark:text-danger-300" role="alert">
          {error}
        </p>
      )}
      {duplicate && <DuplicatePaymentQuestion existing={duplicate.existing} viewerId={pending.userId} receiverName={toName} busy={working} onSame={() => void sameOne()} onAnyway={duplicate.existing.gone ? recordIt : anyway} onNotNow={clearPayment} />}
      <div className={duplicate ? 'hidden' : 'flex flex-wrap gap-2'}>
        <Button type="button" variant="primary" size="sm" isLoading={working} disabled={working} onClick={() => yes(!!warning)}>
          {warning ? 'Record it anyway' : 'Yes, mark as paid'}
        </Button>
        <Button type="button" variant="secondary" size="sm" disabled={working} onClick={clearPayment}>
          Not yet
        </Button>
      </div>
    </Card>
  )
}
