import { Banner, Button } from '../../../components/ui'
import { currencyQuestionText, CURRENCY_ANSWER_ID } from './readCurrency'
import type { ExpenseWizardDraft } from './wizardState'

export interface CurrencyQuestionProps {
  figures: NonNullable<ExpenseWizardDraft['figures']>
  chosen: string
  onKeepNumbers: () => void
  onKeepCurrency: () => void
}

/** "The receipt was read as ¥2,000. You chose pounds." with the two possible answers. */
export function CurrencyQuestion({ figures, chosen, onKeepNumbers, onKeepCurrency }: CurrencyQuestionProps) {
  const text = currencyQuestionText(figures, chosen)
  return (
    <div role="group" aria-label="Which currency?">
      <Banner tone="warn" role="status">
        <p className="font-semibold">{text.question}</p>
        <div className="mt-2 flex flex-col gap-2">
          <Button id={CURRENCY_ANSWER_ID} variant="secondary" size="sm" fullWidth onClick={onKeepNumbers}>
            {text.keepNumbers}
          </Button>
          <Button variant="secondary" size="sm" fullWidth onClick={onKeepCurrency}>
            {text.keepCurrency}
          </Button>
        </div>
      </Banner>
    </div>
  )
}
