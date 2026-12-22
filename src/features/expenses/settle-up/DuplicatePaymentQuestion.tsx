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
  /** False where the screen's one filled button is something else. */
  primary?: boolean
}

export function DuplicatePaymentQuestion({ existing, viewerId, receiverName, busy, error, onSame, onAnyway, onNotNow, primary = true }: DuplicatePaymentQuestionProps) {
  return (
    <div className="space-y-2 rounded-control bg-[var(--surface-warn-soft)] p-3" role="group" aria-label="Already recorded">
      <div role="alert" className="text-body text-[var(--text-warn)]">
        <p className="font-medium">{existing.gone ? GONE_TITLE : duplicateTitle(existing.recorded_by_name, existing.recorded_by === viewerId)}</p>
        <p>{existing.gone ? GONE_LINE : duplicateStatusLine(existing.status, receiverName)}</p>
      </div>
      {error && (
        <p className="text-body text-[var(--text-danger)]" role="alert">
          {error}
        </p>
      )}
      <Button type="button" variant={primary ? 'primary' : 'secondary'} fullWidth onClick={existing.gone ? onAnyway : onSame} disabled={busy}>
        {existing.gone ? 'Record it' : 'It’s the same one'}
      </Button>
      <Button type="button" variant="secondary" fullWidth onClick={existing.gone ? onNotNow : onAnyway} disabled={busy}>
        {existing.gone ? 'Not now' : 'Record anyway'}
      </Button>
    </div>
  )
}
