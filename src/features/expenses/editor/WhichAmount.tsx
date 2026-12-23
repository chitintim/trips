import { useId } from 'react'
import { askedOf, type Held } from './heldMoney'
import { amountChoices, readingsSentence, type AmountChoice } from './amountChoices'
import { currencyWords, type Question } from './readCurrency'
import { ChoiceCard } from './ChoiceCard'

export interface WhichAmountProps {
  text: string
  held: Held | undefined
  /** The currency the box is in now. */
  currency: string
  heading?: string
  place?: 'amount' | 'share' | 'items'
  /** Ask also where the box was typed in the currency it is still in (elsewhere the box's own field asks that). */
  same?: boolean
  after?: (read: string) => Question | null
  /** A choice tapped. */
  onPick: (choice: AmountChoice) => void
  disabled?: boolean
  id?: string
}

/** The two readings of a box that can mean two amounts, directly under it. */
export function WhichAmount({ text, held, currency, heading = 'Which amount did you mean?', place = 'amount', same = false, after, onPick, disabled, id }: WhichAmountProps) {
  const own = useId()
  const at = id ?? own
  const from = askedOf(text, held, currency)?.from ?? (same && (!held || held.text !== text || held.minor === null) ? (held && held.text === text ? held.currency : currency) : null)
  // A rounding box keeps its minus sign; the readings are those of the number.
  const signed = !from && /^\s*[-−–]/.test(text) && held ? held.currency : null
  const asked = from ?? signed
  if (!asked || (!same && asked === currency)) return null
  const ask = amountChoices({ text, from: asked, to: currency, place, after })
  if (!ask) return null
  return (
    <div id={at} role="group" aria-label={heading} className="space-y-2">
      <p className="text-body font-semibold text-[var(--text-primary)]">{heading}</p>
      <p className="text-meta text-[var(--text-secondary)]">
        {readingsSentence(text, ask.choices.length)}{asked !== currency && ` You typed it in ${currencyWords(asked)}, and this is now in ${currencyWords(currency)}.`}
      </p>
      <div className="flex flex-col gap-2">
        {ask.choices.map((c) => (
          <ChoiceCard key={c.key} title={c.title} note={c.note} disabled={disabled} onClick={() => onPick(c)} />
        ))}
      </div>
    </div>
  )
}
