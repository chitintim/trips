/**
 * "The same payment from both phones": record_payment points out that somebody else recorded the same payer, receiver and amount minutes ago.
 * "It's the same one" leaves only theirs; "Record anyway" keeps both (two equal payments are normal).
 */
import { Button } from '../../../components/ui'

export function DuplicatePaymentQuestion({ who, busy, error, onSame, onAnyway }: { who: string; busy: boolean; error?: string | null; onSame: () => void; onAnyway: () => void }) {
  return (
    <div className="space-y-2 rounded-control bg-[var(--surface-warn-soft)] p-3" role="group" aria-label="Already recorded">
      <p className="text-body font-medium text-[var(--text-warn)]" role="alert">
        {who} already recorded this payment.
      </p>
      {error && (
        <p className="text-body text-[var(--text-danger)]" role="alert">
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
