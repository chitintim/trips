import { useEffect, useId, useRef } from 'react'
import { announceFrom } from '../../../lib/a11y/announceFrom'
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
  /** The id of the box asked about, where the box just above with the same text might be another one. */
  boxId?: string
}

const BOXES = 'input:not([type]), input[type="text"], input[type="number"]'

/** The box the readings are about: the nearest one above them holding that text, else the nearest one above. */
function boxAbove(group: HTMLElement, text: string): HTMLInputElement | undefined {
  const scope = group.closest('[role="dialog"]') ?? document.body
  const above = [...scope.querySelectorAll<HTMLInputElement>(BOXES)].filter((i) => i.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).reverse()
  return above.find((i) => i.value === text) ?? above[0]
}

/** The two readings of a box that can mean two amounts, directly under it. */
export function WhichAmount({ text, held, currency, heading = 'Which amount did you mean?', place = 'amount', same = false, after, onPick, disabled, id, boxId }: WhichAmountProps) {
  const group = useRef<HTMLDivElement>(null)
  const own = useId()
  const at = id ?? own
  const from = askedOf(text, held, currency)?.from ?? (same && (!held || held.text !== text || held.minor === null) ? (held && held.text === text ? held.currency : currency) : null)
  // A rounding box keeps its minus sign; the readings are those of the number.
  const signed = !from && /^\s*[-−–]/.test(text) && held ? held.currency : null
  const asked = from ?? signed
  const ask = !asked || (!same && asked === currency) ? null : amountChoices({ text, from: asked, to: currency, place, after })
  // The question turns up while the person is still typing, under the box: said aloud, or a screen reader learns of it only when a save is refused.
  const spoken = ask ? `${heading} ${ask.choices.map((c) => c.title).join(', or ')}.` : ''
  useEffect(() => {
    if (spoken && group.current) return announceFrom(group.current, spoken)
  }, [spoken])
  if (!asked || !ask) return null
  return (
    <div ref={group} id={at} role="group" aria-label={heading} className="space-y-2">
      <p className="text-body font-semibold text-[var(--text-primary)]">{heading}</p>
      <p className="text-meta text-[var(--text-secondary)]">
        {readingsSentence(text, ask.choices.length)}{asked !== currency && ` You typed it in ${currencyWords(asked)}, and this is now in ${currencyWords(currency)}.`}
      </p>
      <div className="flex flex-col gap-2">
        {ask.choices.map((c) => (
          <ChoiceCard
            key={c.key}
            title={c.title}
            note={c.note}
            disabled={disabled}
            onClick={() => {
              // The readings go away with the focus on them: it goes to their box first.
              const box = boxId ? document.getElementById(boxId) : group.current && boxAbove(group.current, text)
              box?.focus({ preventScroll: true })
              onPick(c)
            }}
          />
        ))}
      </div>
    </div>
  )
}
