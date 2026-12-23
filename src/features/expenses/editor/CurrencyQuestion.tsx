import { useEffect, useRef, useState } from 'react'
import { Banner, Button } from '../../../components/ui'
import { agreement, currencyWords, decimalsWords, CURRENCY_ANSWER_ID, type Answer, type AnswerId, type Question } from './readCurrency'
import { ChoiceCard } from './ChoiceCard'

export interface CurrencyQuestionProps {
  question: Question
  /** `agreed` names the roundings the person was shown, for an answer that rounds. */
  onAnswer: (id: AnswerId, agreed?: string) => void
}

/** A rounding of the amount alone says both figures on the card, so the card is the agreement. */
const oneFigure = (a: Answer) => a.changes.length === 1 && a.changes[0].label === 'Amount'

/**
 * Each answer is the amount the form will have, with when that is the right one under it. None is filled. An answer that rounds more than the amount lists
 * every figure first, and takes a second tap that names the result.
 */
export function CurrencyQuestion({ question, onAnswer }: CurrencyQuestionProps) {
  /** The list of roundings on screen: another list is asked about afresh. */
  const [listed, setListed] = useState<string | null>(null)
  const rounding = question.answers.find((a) => !a.unavailable && a.changes.length > 0 && agreement(a.changes) === listed)
  const top = useRef<HTMLParagraphElement>(null)
  const returned = useRef(false)
  useEffect(() => {
    if (rounding) top.current?.focus()
    else if (returned.current) document.getElementById(CURRENCY_ANSWER_ID)?.focus()
    returned.current = !!rounding
  }, [rounding])

  if (rounding) {
    const one = rounding.changes.length === 1
    // design-ok: "rounded" here is the word in a sentence, not a corner
    const heading = one ? 'This amount is rounded' : 'These amounts are rounded'
    return (
      <div role="group" aria-label={heading}>
        <Banner tone="warn">
          <p ref={top} tabIndex={-1} className="font-semibold">
            {heading}
          </p>
          <p>
            Amounts in {currencyWords(question.to)} have {decimalsWords(question.to)}.
          </p>
          <ul className="mt-2 divide-y divide-[var(--border-default)] tabular-nums">
            {rounding.changes.map((c, i) => (
              <li key={i} className="flex min-h-11 items-center justify-between gap-3 py-1">
                <span className="min-w-0 break-words">{c.label === 'Rounding' ? 'Rounding line' : c.label}</span>{' '}
                <span className="shrink-0 text-right">
                  was {c.before}, now {c.after}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-col gap-2">
            <Button variant="secondary" fullWidth onClick={() => onAnswer(rounding.id, agreement(rounding.changes))}>
              {one ? 'Round it' : 'Round them'} and use {rounding.shown}
            </Button>
            <Button variant="quiet" fullWidth onClick={() => setListed(null)}>
              Back to the choices
            </Button>
          </div>
        </Banner>
      </div>
    )
  }

  return (
    <div role="group" aria-label={question.heading}>
      <Banner tone="warn">
        <p className="font-semibold">{question.heading}</p>
        <p role="status">{question.text}</p>
        <p>{question.hint}</p>
        <div className="mt-2 flex flex-col gap-2">
          {question.answers.map((a, i) => (
            <ChoiceCard
              key={a.id}
              id={i === 0 ? CURRENCY_ANSWER_ID : undefined}
              title={a.label}
              note={a.unavailable ?? a.note}
              unavailable={!!a.unavailable}
              onClick={() => {
                if (a.changes.length === 0) onAnswer(a.id)
                else if (oneFigure(a)) onAnswer(a.id, agreement(a.changes))
                else setListed(agreement(a.changes))
              }}
            />
          ))}
        </div>
      </Banner>
    </div>
  )
}
