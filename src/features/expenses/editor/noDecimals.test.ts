/** A dot before three digits in a currency with no decimals is asked about like any other amount that could be two, wherever the editor reads one. */
import { describe, expect, it } from 'vitest'
import { validatePricing, moneyBoxProblem, emptyPricing } from '../../decisions/lib/optionPricingForm'
import { amountChoices } from './amountChoices'
import { validateForm, primaryButtonLabel } from './expenseFormLogic'
import { heldNumber, isAmbiguous } from './heldMoney'
import { emptyWizardDraft } from './wizardState'

const draft = (amount: string, currency: string) => ({ ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: currency, currentUserId: 'a', allParticipantIds: ['a', 'b'] }), currency, amount, description: 'x' })

describe('yen typed with a dot', () => {
  it('is not saved until the person says which amount', () => {
    const v = validateForm(draft('500.125', 'JPY'), { title: true, amount: true })
    expect(v.canSubmit).toBe(false)
    expect(v.errors.amount).toBe('Choose which amount you meant.')
  })
  it('offers both, and says which was rounded', () => {
    const ask = amountChoices({ text: '500.125', from: 'JPY', to: 'JPY', place: 'amount' })!
    expect(ask.choices.map((c) => [c.title, c.note])).toEqual([
      ['¥500,125', 'If the dot separates thousands.'],
      ['¥500', 'If the dot is a decimal point. Rounded to 500.'],
    ])
    expect(amountChoices({ text: '500.000', from: 'JPY', to: 'JPY', place: 'amount' })!.choices[1].note).toBe('If the dot is a decimal point.')
  })
  it('a number off a receipt with three decimals is never offered as thousands', () => {
    const held = heldNumber(12.505, 'JPY')
    expect(held.minor).toBeNull()
    expect(isAmbiguous(held)).toBe(false)
  })
  it('the button states the amount in full', () => {
    expect(primaryButtonLabel(draft('500', 'JPY'), true)).toBe('Save changes · ¥500')
    expect(primaryButtonLabel(draft('6', 'GBP'), true)).toBe('Save changes · £6.00')
  })
})

describe('an option price the box could not read', () => {
  const priced = (price: string, currency: string) => ({ ...emptyPricing('each'), price, currency })
  it.each([
    ['500.125', 'JPY', 'Did you mean ¥500,125 or ¥500?'],
    ['1.000', 'GBP', 'Did you mean £1,000.00 or £1.00?'],
    ['500.5', 'JPY', 'JPY has no decimal places.'],
  ])('%s in %s is refused in words, not read as a number', (price, currency, words) => {
    expect(validatePricing(priced(price, currency))).toBe(words)
    expect(validatePricing({ ...priced('', currency), basis: 'by_group_size', tiers: [{ maxPeople: '6', total: price }] })).toBe(words)
    expect(moneyBoxProblem(price, currency)).toBe(words)
  })
  it('takes a plain price or none', () => {
    for (const price of ['', '12', '12.5']) expect(validatePricing(priced(price, 'GBP')), price).toBeNull()
    expect(moneyBoxProblem('', 'JPY')).toBeNull()
  })
})
