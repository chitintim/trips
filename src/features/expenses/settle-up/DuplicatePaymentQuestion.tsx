/**
 * "Somebody already recorded this payment": asked BEFORE anything is written (record_payment refuses with 'possible_duplicate').
 * "It's the same one" writes nothing (or, for the receiver, confirms the one on record); "Record anyway" records a second one (two equal payments are normal).
 */
import { Button } from '../../../components/ui'
import type { AskedDuplicate } from '../../../lib/queries/useRecordPayment'
import { duplicateStatusLine, duplicateTitle, GONE_LINE, GONE_TITLE } from './recordPaymentLogic'

export interface DuplicatePaymentQuestionProps {
  existing: AskedDuplicate
  viewerId: string | undefined
  /** Who the money went to; null when that is the viewer. */
  receiverName: string | null
  busy: boolean
  error?: string | null
  onSame: () => void
  /** "Record anyway"; "Record it" once the other payment has been removed. */
  onAnyway: () => void
  /** Leave it unrecorded (offered once the other payment has been removed). */
  onNotNow: () => void
}

export function DuplicatePaymentQuestion({ existing, viewerId, receiverName, busy, error, onSame, onAnyway, onNotNow }: DuplicatePaymentQuestionProps) {
  return (
    <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] p-3" role="group" aria-label="Already recorded">
      <div role="alert" className="text-sm text-[var(--text-warn-on-soft)]">
        <p className="font-medium">{existing.gone ? GONE_TITLE : duplicateTitle(existing.recorded_by_name, existing.recorded_by === viewerId)}</p>
        <p>{existing.gone ? GONE_LINE : duplicateStatusLine(existing.status, receiverName)}</p>
      </div>
      {error && (
        <p className="text-sm text-danger-700 dark:text-danger-300" role="alert">
          {error}
        </p>
      )}
      <Button type="button" variant="primary" fullWidth onClick={existing.gone ? onAnyway : onSame} disabled={busy}>
        {existing.gone ? 'Record it' : 'It’s the same one'}
      </Button>
      <Button type="button" variant="secondary" fullWidth onClick={existing.gone ? onNotNow : onAnyway} disabled={busy}>
        {existing.gone ? 'Not now' : 'Record anyway'}
      </Button>
    </div>
  )
}
