/**
 * The question asked when someone comes back from paying. Only "Yes" writes anything, through the flows that already exist: a frozen payment is marked paid
 * (the payee still confirms), and anything else is recorded with record_payment (the payee still confirms).
 */
import { useEffect, useRef, useState } from 'react'
import { Banner, Button, useToast } from '../../../../components/ui'
import { useSettlements, useUpdateSettlementStatus } from '../../../../lib/queries/useSettlements'
import { useQueryClient } from '@tanstack/react-query'
import { duplicateOf, notifyRecordedPayment, overDebtFigures, useRecordPayment, useRemoveRecordedPayment, type RecordPaymentResult } from '../../../../lib/queries/useRecordPayment'
import { DuplicatePaymentQuestion } from '../DuplicatePaymentQuestion'
import { useTripActivityLog } from '../../../organizer/lib/activity'
import { fromMinorUnits, toMinorUnits } from '../../../../lib/money/minorUnits'
import { formatMoneyMinor } from '../../lib/formatMoney'
import { overDebtWarning, recordPaymentErrorMessage } from '../recordPaymentLogic'
import { clearPayment, usePendingPayment, type PendingPayment } from './pendingPayment'

export function PayReturnPrompt({ tripId, userId, onDone, primary = false }: { tripId: string; userId: string | undefined; onDone?: () => void; primary?: boolean }) {
  // `primary`: "Yes" is the screen's one filled button (false inside a sheet that has its own, or while something waits to be confirmed).
  const pending = usePendingPayment(tripId, userId)
  return pending ? <Question key={`${pending.clientId}:${pending.startedAt}`} pending={pending} onDone={onDone} primary={primary} /> : null
}

function Question({ pending, onDone, primary }: { pending: PendingPayment; onDone?: () => void; primary: boolean }) {
  const { tripId, settlementId, toName, amountMinor, currency, method } = pending
  const { showToast } = useToast()
  const { data: settlements } = useSettlements(tripId)
  const updateStatus = useUpdateSettlementStatus(tripId)
  const record = useRecordPayment(tripId)
  const logTypedActivity = useTripActivityLog(tripId)
  const [warning, setWarning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const [duplicate, setDuplicate] = useState<{ who: string; saved: RecordPaymentResult | null } | null>(null)
  const remove = useRemoveRecordedPayment(tripId)
  const queryClient = useQueryClient()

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
  const failed = (err: unknown) => {
    busy.current = false
    const other = duplicateOf(err)
    if (other) return setDuplicate({ who: other.recorded_by_name, saved: null })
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
        { settlementId, status: 'marked_paid', payment_method: method, notes: null, settled_at: new Date().toISOString() },
        {
          onSuccess: () => {
            logTypedActivity({ verb: 'settlement_marked_paid', entity: { type: 'settlement', id: settlementId, label: `You → ${toName}` } }) // design-ok: the activity log's wording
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
        { toUserId: pending.toUserId, amountMajor: fromMinorUnits(amountMinor, currency), note: null, method, clientId: pending.clientId, confirmOver },
        {
          onSuccess: (res) => {
            if (!res.possible_duplicate || confirmOver) return done()
            busy.current = false
            setDuplicate({ who: res.possible_duplicate.recorded_by_name, saved: res })
          },
          onError: failed,
        }
      )
    }
  }

  const working = updateStatus.isPending || record.isPending
  const sameOne = () => {
    const finish = () => {
      clearPayment()
      showToast({ type: 'success', message: 'Kept as one payment' })
      onDone?.()
    }
    if (!duplicate?.saved) return finish()
    remove.mutate(duplicate.saved.id, { onSuccess: finish, onError: () => setError('Couldn’t take yours off. Remove it on Settle up, or try again.') })
  }
  const anyway = () => {
    if (!duplicate?.saved) {
      setDuplicate(null)
      return yes(true)
    }
    notifyRecordedPayment(queryClient, tripId, duplicate.saved)
    done()
  }
  return (
    <div role="region" aria-label="Did you pay?" className="space-y-2">
      <Banner title={`Did you pay ${toName} ${money}?`}>
        <p className="text-meta text-[var(--text-secondary)]">Only say yes once the money has gone. {toName} is then asked to confirm it arrived.</p>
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
        {duplicate && <DuplicatePaymentQuestion who={duplicate.who} busy={working || remove.isPending} onSame={sameOne} onAnyway={anyway} />}
        <div className={duplicate ? 'hidden' : 'flex flex-wrap gap-2 pt-2'}>
          <Button type="button" variant={primary ? 'primary' : 'secondary'} isLoading={working} disabled={working} onClick={() => yes(!!warning)}>
            {warning ? 'Record it anyway' : 'Yes, mark as paid'}
          </Button>
          <Button type="button" variant="quiet" disabled={working} onClick={clearPayment}>
            Not yet
          </Button>
        </div>
      </Banner>
    </div>
  )
}
