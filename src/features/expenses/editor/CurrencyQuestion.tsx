import { useId, useState } from 'react'
import { Banner, Button } from '../../../components/ui'
import { agreement, CURRENCY_ANSWER_ID, type Answer, type AnswerId, type Question } from './readCurrency'

export interface CurrencyQuestionProps {
  question: Question
  /** `agreed` names the roundings the person was shown, for an answer that rounds. */
  onAnswer: (id: AnswerId, agreed?: string) => void
}

/**
 * "The receipt was read as ¥2,000. You chose pounds." with the possible answers, each saying the amount it leaves. None is filled: neither a misread symbol
 * nor a person expecting a conversion is the likelier, and the sheet's one filled button is the one that waits for this answer. An answer that would round
 * anything lists what changes, and takes a second tap that names the result.
 */
export function CurrencyQuestion({ question, onAnswer }: CurrencyQuestionProps) {
  /** The list of roundings a confirm button is standing for: another list is asked about afresh. */
  const [confirming, setConfirming] = useState<string | null>(null)
  const why = useId()

  const answer = (a: Answer, index: number) => {
    const rounds = a.changes.length > 0 && !a.unavailable
    const list = agreement(a.changes)
    return (
      <div key={a.id} className="flex flex-col gap-1">
        <Button
          id={index === 0 ? CURRENCY_ANSWER_ID : undefined}
          variant="secondary"
          size="sm"
          fullWidth
          aria-disabled={a.unavailable ? true : undefined}
          aria-expanded={rounds ? confirming === list : undefined}
          aria-describedby={a.unavailable || rounds ? `${why}-${a.id}` : undefined}
          onClick={() => {
            if (a.unavailable) return
            if (rounds) setConfirming(list)
            else onAnswer(a.id)
          }}
        >
          {a.label}
        </Button>
        {a.unavailable && (
          <p id={`${why}-${a.id}`} className="text-meta">
            {a.unavailable}
          </p>
        )}
        {rounds && (
          <div id={`${why}-${a.id}`} className="text-meta">
            <p>Keeping the numbers would round these:</p>
            <ul className="tabular-nums">
              {a.changes.map((c, i) => (
                <li key={i} className="break-words">
                  {c.label}: {c.before} becomes {c.after}
                </li>
              ))}
            </ul>
          </div>
        )}
        {rounds && confirming === list && (
          <div className="flex flex-col gap-2">
            <Button variant="secondary" size="sm" fullWidth onClick={() => onAnswer(a.id, list)}>
              Yes, round them: {a.label.slice(a.label.lastIndexOf('— ') + 2)}
            </Button>
            <Button variant="quiet" size="sm" fullWidth onClick={() => setConfirming(null)}>
              Don't round
            </Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div role="group" aria-label="Which currency?">
      <Banner tone="warn">
        <p className="font-semibold" role="status">
          {question.text}
        </p>
        <p className="text-meta">No exchange rate is applied. Each answer is what would be saved.</p>
        <div className="mt-2 flex flex-col gap-2">{question.answers.map(answer)}</div>
      </Banner>
    </div>
  )
}
