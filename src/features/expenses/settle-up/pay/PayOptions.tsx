/**
 * The pay buttons for one payment you owe: the payee's saved methods that take this currency, each either opening the provider or copying the details.
 * These only open another app or copy text. They never move money and never mark anything paid.
 */
import { formatMoneyMinor } from '../../lib/formatMoney'
import { formatPaymentDetailsForCopy } from '../paymentDetails'
import { CopyButton } from './CopyButton'
import { amountText, paymentReference, payOptions, unusableProviders, type PayOption } from './providers'
import type { Payee } from './usePayees'
import { handleChangeLine, TRUST_LINE } from './changeLine'

export interface PayOptionsProps {
  payee: Payee
  payeeName: string
  amountMinor: number
  currency: string
  tripName: string
  /** False once it has been marked paid: the details stay, the pay buttons go. */
  canPay: boolean
  /** The person set out to pay this way (tapped a link or copied details). */
  onStart: (method: string) => void
}

/** A link that looks and sizes like the small secondary button (44 px hit area). */
const LINK_CLASS =
  "inline-flex items-center justify-center font-medium text-sm px-3 h-10 relative before:absolute before:-inset-0.5 before:content-[''] rounded-[var(--radius-md)] text-[var(--text-primary)] bg-[var(--surface-raised)] border border-[var(--border-default)] hover:bg-[var(--surface-sunken)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"

const COPY_LABEL: Record<string, string> = { wise: 'Copy Wise email', fps: 'Copy FPS ID', uk_bank: 'Copy bank details' }

export function PayOptions({ payee, payeeName, amountMinor, currency, tripName, canPay, onStart }: PayOptionsProps) {
  if (amountMinor <= 0) return null
  const reference = paymentReference(tripName)
  const all = payOptions(payee.handles, amountMinor, currency, reference)
  const options = canPay ? all : all.filter((o) => o.kind === 'copy')
  const cannot = canPay ? unusableProviders(payee.handles, currency) : []
  const { rails, notes } = payee.other
  const hasOther = rails.length > 0 || !!notes
  const change = handleChangeLine(payee, payeeName)
  const money = formatMoneyMinor(amountMinor, currency)

  if (all.length === 0 && !hasOther) {
    if (!canPay) return change ? <p className="text-xs text-[var(--text-muted)]">{change.text}</p> : null
    return (
      <p className="text-xs text-[var(--text-muted)]">
        {cannot.length > 0
          ? `${payeeName}'s saved ways to be paid (${cannot.join(', ')}) don't take ${currency}. Ask them how to pay.`
          : `${payeeName} hasn't added a way to be paid yet. Ask them how to pay.`}
      </p>
    )
  }

  return (
    <div className="space-y-2" data-testid="pay-options">
      {change?.recent && (
        <p className="text-sm text-warn-700 dark:text-warn-300" role="alert">
          ⚠️ This changed in the last 24 hours. Check with {payeeName} another way before you pay.
        </p>
      )}
      {change && <p className="text-xs text-[var(--text-muted)]">{change.text}</p>}

      {options.map((o) => (
        <Option key={o.id} option={o} money={money} onStart={canPay ? onStart : undefined} />
      ))}

      {hasOther && (
        <div className="flex flex-wrap items-center gap-2">
          {rails.map((r, i) => (
            <span key={i} className="text-xs text-[var(--text-secondary)] bg-[var(--surface-sunken)] rounded-[var(--radius-full)] px-2 py-1 break-all">
              {r.label}: {r.value}
            </span>
          ))}
          {notes && <span className="text-xs text-[var(--text-secondary)] break-words">{notes}</span>}
          <CopyButton label="Copy" text={formatPaymentDetailsForCopy(payee.other)} />
        </div>
      )}

      {cannot.length > 0 && (
        <p className="text-xs text-[var(--text-muted)]">
          Not shown for {currency}: {cannot.join(', ')}.
        </p>
      )}

      {canPay && (
        <>
          <div className="flex flex-wrap gap-2">
            <CopyButton label={`Copy amount ${money}`} text={amountText(amountMinor, currency)} />
            <CopyButton label={`Copy reference "${reference}"`} text={reference} />
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            These open another app or copy details. {TRUST_LINE}
          </p>
        </>
      )}
    </div>
  )
}

function Option({ option, money, onStart }: { option: PayOption; money: string; onStart?: (method: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {option.kind === 'link' ? (
        <a
          className={LINK_CLASS}
          href={option.url}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
          title={`Opens ${option.name}. ${TRUST_LINE}`}
          onClick={() => onStart?.(option.name)}
        >
          {option.amountInLink ? `Pay ${money} with ${option.name}` : `Pay with ${option.name}`}
        </a>
      ) : (
        <CopyButton label={COPY_LABEL[option.id] ?? 'Copy'} text={option.copyText ?? ''} onCopy={() => onStart?.(option.name)} />
      )}
      <span className="text-xs text-[var(--text-secondary)] break-all">
        {option.details.join(' · ')}
        {option.kind === 'link' && !option.amountInLink && ` · type ${money} yourself`}
      </span>
    </div>
  )
}
