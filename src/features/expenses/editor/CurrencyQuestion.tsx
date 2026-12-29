import { useEffect, useRef } from 'react'
import { Button } from '../../../components/ui'
import { currencyQuestionText } from './readCurrency'
import type { ExpenseWizardDraft } from './wizardState'

export interface CurrencyQuestionProps {
  figures: NonNullable<ExpenseWizardDraft['figures']>
  chosen: string
  /** Counts the Save / Itemise taps made while unanswered: each one says what is missing and brings the question into view. */
  asked: number
  onKeepNumbers: () => void
  onKeepCurrency: () => void
}

/** "The receipt was read as ¥2,000. You chose pounds." with the two possible answers. */
export function CurrencyQuestion({ figures, chosen, asked, onKeepNumbers, onKeepCurrency }: CurrencyQuestionProps) {
  const text = currencyQuestionText(figures, chosen)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (asked > 0) ref.current?.querySelector('button')?.focus()
  }, [asked])
  return (
    <div
      ref={ref}
      role="group"
      aria-label="Which currency?"
      className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] dark:bg-warn-900 dark:border-warn-800 px-3 py-2.5 text-sm text-[var(--text-warn-on-soft)] dark:text-warn-300"
    >
      <p role="status" className="font-medium">{text.question}</p>
      <div className="flex flex-col gap-2">
        <Button type="button" variant="secondary" fullWidth className="!h-auto min-h-11 py-2" onClick={onKeepNumbers}>
          {text.keepNumbers}
        </Button>
        <Button type="button" variant="secondary" fullWidth className="!h-auto min-h-11 py-2" onClick={onKeepCurrency}>
          {text.keepCurrency}
        </Button>
      </div>
      {asked > 0 && <p role="alert">Choose one of these before you save or itemise.</p>}
    </div>
  )
}
