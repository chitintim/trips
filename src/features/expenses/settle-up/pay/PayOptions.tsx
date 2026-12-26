/**
 * The pay buttons for one payment you owe: the payee's saved methods that take this currency, each either opening the provider or copying the details.
 * These only open another app or copy text. They never move money and never mark anything paid.
 */
import { formatMoneyMinor } from '../../lib/formatMoney'
import { formatPaymentDetailsForCopy } from '../paymentDetails'
import { Banner } from '../../../../components/ui'
import { CopyButton } from './CopyButton'
import { PayLine, PayText } from './PayText'
import { amountText, paymentReference, payOptions, unusableProviders, type PayOption } from './providers'
import type { Payee } from './usePayees'
import { handleChangeLine, hiddenDetailsLine, TRUST_LINE } from './changeLine'
import type { PayPermit } from '../../../../lib/money/payGate'
import { OUTLINED_LINK } from '../../../../components/ui/Button/linkStyles'

export type PayOptionsProps = PayOptionsBase &
  // pay buttons need the gate's "yes" (`payGate`); without them the saved details are only read and copied
  (
    | { canPay: true; permit: PayPermit; ownAmount?: undefined }
    /** "Record a payment", for an amount the person typed themselves where nothing is owed. Somebody held or on hold has neither of the two. */
    | { canPay: true; ownAmount: { kind: 'nothing' }; permit?: undefined }
    /** False once it has been marked paid: the details stay, the pay buttons go. */
    | { canPay: false; permit?: undefined; ownAmount?: undefined }
  )

interface PayOptionsBase {
  payee: Payee
  payeeName: string
  /** What the buttons call them ("Pay Priya with Monzo"); the first name when not given. */
  payeeShort?: string
  amountMinor: number
  currency: string
  tripName: string
  /** The person set out to pay this way (tapped a link or copied details). */
  onStart: (method: string) => void
  /** They copied the amount, the reference or the details: remember the payment. */
  onRemember?: () => void
  /** Whose first name the reference starts with. */
  payerName?: string
  /** The viewer organises the trip: with details they still may not see, there is no organiser to send them to. */
  viewerOrganises?: boolean
}

/** A link drawn as an outlined button. */
const LINK_CLASS = `${OUTLINED_LINK} w-full`

const COPY_LABEL: Record<string, string> = { wise: 'Copy Wise email', fps: 'Copy FPS ID', uk_bank: 'Copy bank details' }

export function PayOptions({ payee, payeeName, payeeShort, amountMinor, currency, tripName, canPay, onStart, onRemember, payerName, viewerOrganises }: PayOptionsProps) {
  if (amountMinor <= 0) return null
  const reference = paymentReference(tripName, payerName)
  const all = payOptions(payee.handles, amountMinor, currency, reference)
  const options = canPay ? all : all.filter((o) => o.kind === 'copy')
  const cannot = canPay ? unusableProviders(payee.handles, currency) : []
  const { rails, notes } = payee.other
  const hasOther = rails.length > 0 || !!notes
  const change = handleChangeLine(payee, payeeName)
  const money = formatMoneyMinor(amountMinor, currency)
  const short = payeeShort || payeeName.split(' ')[0]

  const copies = (
    <div className="space-y-2">
      <p className="break-words text-meta text-[var(--text-secondary)]">
        <PayLine label="Reference" value={reference} />
      </p>
      <CopyButton label={`Copy amount ${money}`} text={amountText(amountMinor, currency)} onCopy={onRemember} />
      <CopyButton label="Copy reference" text={reference} onCopy={onRemember} />
    </div>
  )

  if (payee.visible === false) {
    if (!canPay) return null
    return (
      <div className="space-y-2" data-testid="pay-options">
        <p className="text-meta text-[var(--text-muted)]">{hiddenDetailsLine(short, viewerOrganises)}</p>
        {copies}
        <p className="text-meta text-[var(--text-muted)]">{TRUST_LINE}</p>
      </div>
    )
  }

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
            <p key={i} className="break-words text-meta text-[var(--text-secondary)]">
              <PayLine label={r.label} value={r.value} />
            </p>
          ))}
          {notes && (
            <p className="break-words text-meta text-[var(--text-secondary)]">
              <PayText text={notes} />
            </p>
          )}
          <CopyButton label="Copy details" text={formatPaymentDetailsForCopy(payee.other)} onCopy={canPay ? onRemember : undefined} />
        </div>
      )}

      {cannot.length > 0 && (
        <p className="text-meta text-[var(--text-muted)]">
          Not shown for {currency}: {cannot.join(', ')}.
        </p>
      )}

      {canPay && (
        <>
          {copies}
          <p className="text-meta text-[var(--text-muted)]">These open another app or copy the details. The money goes straight to {short}, never through this app.</p>
        </>
      )}
    </div>
  )
}

function Option({ option, money, payee, onStart }: { option: PayOption; money: string; payee: string; onStart?: (method: string) => void }) {
  const details = (
    <p className="break-words text-meta text-[var(--text-secondary)]">
      <PayText text={`${option.details.join(' · ')}${option.kind === 'link' && !option.amountInLink ? ` · type ${money} yourself` : ''}`} />
    </p>
  )
  if (option.kind === 'copy') {
    // the button sits under the details it copies
    return (
      <div className="space-y-1">
        {details}
        <CopyButton label={COPY_LABEL[option.id] ?? 'Copy details'} text={option.copyText ?? ''} onCopy={() => onStart?.(option.name)} />
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <a
        className={LINK_CLASS}
        href={option.url}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        title={`Opens ${option.name}`}
        onClick={() => onStart?.(option.name)}
      >
        {option.amountInLink ? `Pay ${payee} ${money} with ${option.name}` : `Pay ${payee} with ${option.name}`}
      </a>
      {details}
    </div>
  )
}
