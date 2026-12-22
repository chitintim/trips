/**
 * "The same payment from both phones": record_payment points out that somebody else recorded the same payer, receiver and amount minutes ago.
 * "It's the same one" leaves only theirs; "Record anyway" keeps both (two equal payments are normal).
 */
import { Button } from '../../../components/ui'

export function DuplicatePaymentQuestion({ who, busy, error, onSame, onAnyway }: { who: string; busy: boolean; error?: string | null; onSame: () => void; onAnyway: () => void }) {
  return (
    <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] p-3" role="group" aria-label="Already recorded">
      <p className="text-sm font-medium text-[var(--text-warn-on-soft)]" role="alert">
        {who} already recorded this payment.
      </p>
      {error && (
        <p className="text-sm text-danger-700 dark:text-danger-300" role="alert">
          {error}
        </p>
      )}
      <Button type="button" variant="primary" fullWidth onClick={onSame} disabled={busy}>
        It’s the same one
      </Button>
      <Button type="button" variant="secondary" fullWidth onClick={onAnyway} disabled={busy}>
        Record anyway
      </Button>
    </div>
  )
}
