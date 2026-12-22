/**
 * The pay buttons for one payment you owe: the payee's saved methods that take this currency, each either opening the provider or copying the details.
 * These only open another app or copy text. They never move money and never mark anything paid.
 */
import { formatMoneyMinor } from '../../lib/formatMoney'
import { formatPaymentDetailsForCopy } from '../paymentDetails'
import { Banner } from '../../../../components/ui'
import { CopyButton } from './CopyButton'
import { amountText, paymentReference, payOptions, unusableProviders, type PayOption } from './providers'
import type { Payee } from './usePayees'
import { handleChangeLine, TRUST_LINE } from './changeLine'

export interface PayOptionsProps {
  payee: Payee
  payeeName: string
  /** What the buttons call them ("Pay Priya with Monzo"); the first name when not given. */
  payeeShort?: string
  amountMinor: number
  currency: string
  tripName: string
  /** False once it has been marked paid: the details stay, the pay buttons go. */
  canPay: boolean
  /** The person set out to pay this way (tapped a link or copied details). */
  onStart: (method: string) => void
}

/** A link drawn as an outlined button. */
const LINK_CLASS =
  'inline-flex min-h-11 w-full items-center justify-center rounded-control border border-[var(--border-control)] px-3 py-2 text-center text-body font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-sunken)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]'

const COPY_LABEL: Record<string, string> = { wise: 'Copy Wise email', fps: 'Copy FPS ID', uk_bank: 'Copy bank details' }

export function PayOptions({ payee, payeeName, payeeShort, amountMinor, currency, tripName, canPay, onStart }: PayOptionsProps) {
  if (amountMinor <= 0) return null
  const reference = paymentReference(tripName)
  const all = payOptions(payee.handles, amountMinor, currency, reference)
  const options = canPay ? all : all.filter((o) => o.kind === 'copy')
  const cannot = canPay ? unusableProviders(payee.handles, currency) : []
  const { rails, notes } = payee.other
  const hasOther = rails.length > 0 || !!notes
  const change = handleChangeLine(payee, payeeName)
  const money = formatMoneyMinor(amountMinor, currency)
  const short = payeeShort || payeeName.split(' ')[0]

  if (all.length === 0 && !hasOther) {
    if (!canPay) return change ? <p className="text-meta text-[var(--text-muted)]">{change.text}</p> : null
    return (
      <p className="text-meta text-[var(--text-muted)]">
        {cannot.length > 0
          ? `${payeeName}'s saved ways to be paid (${cannot.join(', ')}) don't take ${currency}. Ask them how to pay.`
          : `${payeeName} hasn't added a way to be paid yet. Ask them how to pay.`}
      </p>
    )
  }

  return (
    <div className="space-y-2" data-testid="pay-options">
      {change?.recent && (
        <Banner tone="warn" role="alert">
          This changed in the last 24 hours. Check with {payeeName} another way before you pay.
        </Banner>
      )}
      {change && <p className="text-meta text-[var(--text-muted)]">{change.text}</p>}

      {options.map((o) => (
        <Option key={o.id} option={o} money={money} payee={short} onStart={canPay ? onStart : undefined} />
      ))}

      {hasOther && (
        <div className="space-y-2">
          {rails.map((r, i) => (
            <p key={i} className="break-all text-meta text-[var(--text-secondary)]">
              {r.label}: {r.value}
            </p>
          ))}
          {notes && <p className="break-words text-meta text-[var(--text-secondary)]">{notes}</p>}
          <CopyButton label="Copy" text={formatPaymentDetailsForCopy(payee.other)} />
        </div>
      )}

      {cannot.length > 0 && (
        <p className="text-meta text-[var(--text-muted)]">
          Not shown for {currency}: {cannot.join(', ')}.
        </p>
      )}

      {canPay && (
        <>
          <div className="flex flex-wrap gap-2">
            <CopyButton label={`Copy amount ${money}`} text={amountText(amountMinor, currency)} />
            <CopyButton label={`Copy reference "${reference}"`} text={reference} />
          </div>
          <p className="text-meta text-[var(--text-muted)]">These open another app or copy details. {TRUST_LINE}</p>
        </>
      )}
    </div>
  )
}

function Option({ option, money, payee, onStart }: { option: PayOption; money: string; payee: string; onStart?: (method: string) => void }) {
  return (
    <div className="space-y-1">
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
          {option.amountInLink ? `Pay ${payee} ${money} with ${option.name}` : `Pay ${payee} with ${option.name}`}
        </a>
      ) : (
        <CopyButton label={COPY_LABEL[option.id] ?? 'Copy'} text={option.copyText ?? ''} onCopy={() => onStart?.(option.name)} />
      )}
      <p className="break-all text-meta text-[var(--text-secondary)]">
        {option.details.join(' · ')}
        {option.kind === 'link' && !option.amountInLink && ` · type ${money} yourself`}
      </p>
    </div>
  )
}
