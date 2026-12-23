import { Button } from '../../../components/ui'
import { formatMoneyMinor, fromMinorUnits } from '../../../lib/money'
import { askedOf, readHeld, moveHeld, type Held } from './heldMoney'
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
 * by the new currency's rules. (In its own currency the amount box asks this itself.) Each choice says what the box will hold: the number in the box's
 * currency, or, where that currency cannot hold it, that a second question follows.
 */
export function WhichAmount({ text, held, currency, onPick }: WhichAmountProps) {
  const asked = askedOf(text, held, currency)
  if (!asked) return null
  const choices = asked.choices.map((c) => {
    const minor = readHeld(c.text, asked.from).minor ?? 0
    const value = fromMinorUnits(minor, asked.from)
    // The number as said aloud, with no currency: "12,505", "12.51".
    const number = value.toLocaleString('en-GB', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 4 })
    const moved = moveHeld(c.text, readHeld(c.text, asked.from), asked.from, currency)
    return {
      text: c.text,
      number,
      label: moved?.minor != null ? formatMoneyMinor(moved.minor, currency) : `${number} (${currencyWords(currency)} can't hold this: you choose what to save next)`,
    }
  })
  return (
    <div role="group" aria-label="Which amount did you mean?" className="space-y-2">
      <p className="text-body font-medium text-[var(--text-primary)]">
        Did you mean {choices[0].number} or {choices[1].number}?
      </p>
      <p className="text-meta text-[var(--text-secondary)]">
        You typed {text} when this was in {currencyWords(asked.from)}. It is in {currencyWords(currency)} now.
      </p>
      <div className="flex flex-col gap-2">
        {choices.map((c) => (
          <Button key={c.text} variant="secondary" fullWidth onClick={() => onPick(c.text)}>
            {c.label}
          </Button>
        ))}
      </div>
    </div>
  )
}
