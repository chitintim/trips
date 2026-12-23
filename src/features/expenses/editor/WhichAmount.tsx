import { Button } from '../../../components/ui'
import { askedOf, type Held } from './heldMoney'
import { currencyWords } from './readCurrency'

export interface WhichAmountProps {
  text: string
  held: Held | undefined
  /** The currency the box is in now. */
  currency: string
  /** The reading picked, written so that it reads one way in the currency it was typed in. */
  onPick: (text: string) => void
}

/**
 * A box typed in one currency that could mean two amounts there, under another currency now: it stays unread until the person says which, never read again
 * by the new currency's rules. (In its own currency the amount box asks this itself.)
 */
export function WhichAmount({ text, held, currency, onPick }: WhichAmountProps) {
  const asked = askedOf(text, held, currency)
  if (!asked) return null
  return (
    <div role="group" aria-label="Which amount did you mean?" className="space-y-2">
      <p className="text-meta text-[var(--text-danger)]">Which did you mean by {text}?</p>
      <p className="text-meta text-[var(--text-muted)]">You typed it in {currencyWords(asked.from)}.</p>
      <div className="flex flex-wrap gap-2">
        {asked.choices.map((c) => (
          <Button key={c.text} variant="secondary" size="sm" onClick={() => onPick(c.text)}>
            {c.label}
          </Button>
        ))}
      </div>
    </div>
  )
}
