import { useEffect, useRef } from 'react'
import { Button, Modal } from '../../../components/ui'
import { keepFocus } from '../../people/lib/keepFocus'
import { formatMoney } from '../lib/formatMoney'
import { SETTLE_ALL_WARNING, STATUS_PHRASE, settleAllConfirmLabel, settleAllOwnLine, settleAllNotAskedLine, settleAllDisputedLine, type SettleAllList, type SettleAllRow, type BatchOutcome } from './settleOnBehalf'

interface SettleAllDialogProps {
  isOpen: boolean
  onClose: () => void
  list: SettleAllList
  /** There is an organiser who is neither side of any of the viewer's own payments. */
  anotherOrganiser: boolean
  /** One of those is to somebody who has left the trip or deleted their account. */
  receiverGone?: boolean
  isWorking: boolean
  /** After a run: the rows that failed or were left, with why. Successes drop out of `list` by themselves. */
  outcome: BatchOutcome | null
  /** With the rows that were on screen when the button was pressed: those are recorded and no others. */
  onConfirm: (shown: SettleAllRow[]) => void
}

/** "Mark everything as settled…": lists every unfinished payment before anything is recorded. */
export function SettleAllDialog({ isOpen, onClose, list, anotherOrganiser, receiverGone = false, isWorking, outcome, onConfirm }: SettleAllDialogProps) {
  const failedById = new Map((outcome?.failed ?? []).map((f) => [f.id, f.message]))
  const close = useRef<HTMLButtonElement>(null)
  // After a run that leaves nothing to record, the button that was used has gone.
  useEffect(() => {
    if (outcome && list.count === 0) keepFocus(() => close.current)
  }, [outcome, list.count])
  const total = list.totals.map((t) => formatMoney(t.amount, t.currency)).join(' + ')
  return (
    <Modal isOpen={isOpen} onClose={isWorking ? () => undefined : onClose} title="Mark everything as settled" size="md">
      <div className="space-y-3">
        {list.count === 0 ? (
          <p className="text-body text-[var(--text-secondary)]">{list.own + list.notAsked + list.disputed.length > 0 ? 'Nothing here can be recorded now.' : 'Nothing is left to settle.'}</p>
        ) : (
          <>
            <p className="text-body text-[var(--text-secondary)]">
              {list.count} {list.count === 1 ? 'payment' : 'payments'}, {total} in total:
            </p>
            <ul className="max-h-64 space-y-2 overflow-y-auto">
              {list.rows.map((r) => (
                <li key={r.id} className="text-body">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[var(--text-primary)]">
                      {r.fromName} pays {r.toName}
                    </span>
                    <span className="tabular-nums font-medium">{formatMoney(r.amount, r.currency)}</span>
                  </div>
                  <p className="text-meta text-[var(--text-muted)]">{STATUS_PHRASE[r.status]}</p>
                  {failedById.has(r.id) && (
                    <p className="text-meta text-[var(--text-danger)]" role="alert">
                      Failed: {failedById.get(r.id)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-body font-medium text-[var(--text-primary)]">{SETTLE_ALL_WARNING}</p>
          </>
        )}
        <div role="status" className="space-y-3 empty:hidden">
        {(outcome?.skipped ?? []).map((k) => (
          <p key={k.row.id} className="text-meta text-[var(--text-secondary)]">
            Not recorded: {k.row.fromName} pays {k.row.toName} {formatMoney(k.row.amount, k.row.currency)}. {k.reason}
          </p>
        ))}
        </div>
        {list.disputed.length > 0 && (
          <div className="space-y-1">
            <p className="text-meta text-[var(--text-secondary)]">{settleAllDisputedLine(list.disputed.length)}</p>
            <ul className="space-y-1">
              {list.disputed.map((r) => (
                <li key={r.id} className="flex items-baseline justify-between gap-3 text-meta text-[var(--text-secondary)]">
                  <span>
                    {r.fromName} pays {r.toName}
                  </span>
                  <span className="tabular-nums">{formatMoney(r.amount, r.currency)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {list.notAsked > 0 && <p className="text-meta text-[var(--text-secondary)]">{settleAllNotAskedLine(list.notAsked)}</p>}
        {list.own > 0 && <p className="text-meta text-[var(--text-secondary)]">{settleAllOwnLine(list.own, anotherOrganiser, receiverGone)}</p>}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button ref={close} variant="secondary" onClick={onClose} disabled={isWorking}>
            {list.count === 0 ? 'Close' : 'Not now'}
          </Button>
          {list.count > 0 && (
            <Button variant="primary" onClick={() => onConfirm(list.rows)} isLoading={isWorking} disabled={isWorking}>
              {settleAllConfirmLabel(list.count)}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}
