import { describe, expect, it } from 'vitest'
import { readMoneyBox } from './moneyBox'
import { applyEventCost, costFormFromEvent, validateEventCost } from '../../features/timeline/lib/eventCostForm'
import { buildEventInsert, buildQuestionOptionRows, emptyHappening, emptyQuestion, validateHappening, validateQuestion } from '../../features/plan/lib/addFlow'
import { buildPricing, emptyPricing, validatePricing } from '../../features/decisions/lib/optionPricingForm'

describe('readMoneyBox: what a money box holds', () => {
  it.each([
    ['', 'GBP', null, null],
    ['12,50', 'GBP', 12.5, null],
    ['1,234.50', 'GBP', 1234.5, null],
    ['1,234', 'JPY', 1234, null],
    ['1.000', 'KWD', 1, null],
    ['500.125', 'JPY', null, 'Did you mean ¥500,125 or ¥500?'],
    ['12.5', 'JPY', null, 'JPY has no decimal places.'],
    ['1.234', 'KWD', null, 'KWD amounts can be saved with at most 2 decimal places.'],
    ['1e3', 'GBP', null, 'Use numbers only.'],
    ['-5', 'GBP', null, 'Enter the amount without a minus sign.'],
    ['100000000', 'JPY', null, 'That amount is too large.'],
  ])('%s in %s', (text, currency, value, problem) => {
    expect(readMoneyBox(text as string, currency as string)).toEqual({ value, problem })
  })

  it('keeps a saved amount nobody touched, and reads it again when the currency or the text changes', () => {
    const stored = { text: '12.5', currency: 'JPY' }
    expect(readMoneyBox('12.5', 'JPY', stored)).toEqual({ value: 12.5, problem: null })
    expect(readMoneyBox('12.50', 'JPY', stored).problem).toBe('JPY has no decimal places.')
    expect(readMoneyBox('1.234', 'GBP', { text: '1.234', currency: 'KWD' }).problem).toMatch(/Did you mean/)
  })
})

describe('the sheets that hold the text as typed save the number it means', () => {
  it('a plan entry', () => {
    const happening = { ...emptyHappening('2027-01-10', 'GBP'), title: 'Dinner', costAmount: '1,234.50' }
    expect(validateHappening(happening)).toBeNull()
    expect(buildEventInsert(happening, 't', 'u').metadata).toMatchObject({ cost: { amount: 1234.5 } })
    expect(validateHappening({ ...happening, costAmount: '1,000' })).toBe('Did you mean £1,000.00 or £1.00?')
  })

  it('the event editor, which keeps a saved cost it could not have been given', () => {
    const cost = { costAmount: '12,50', costCurrency: 'EUR', costBasis: 'each' as const }
    expect(applyEventCost(null, cost)).toMatchObject({ cost: { amount: 12.5 } })
    const had = applyEventCost({ cost: { amount: 12.5, currency: 'JPY', basis: 'each' } }, { costAmount: '12.5', costCurrency: 'JPY', costBasis: 'each' })
    expect(had).toMatchObject({ cost: { amount: 12.5 } })
    const form = costFormFromEvent(had, 'JPY')
    expect(validateEventCost(form, { text: form.costAmount, currency: form.costCurrency })).toBeNull()
  })

  it('the prices typed with a new question, shared and own', () => {
    const question = { ...emptyQuestion('GBP'), title: 'Where?', optionsText: 'A\nB', prices: { a: '12,50', b: '1,250.00' } }
    expect(validateQuestion(question)).toBeNull()
    expect(buildQuestionOptionRows(question, 's').map((r) => r.price)).toEqual([12.5, 1250])
    const own = { ...question, shape: 'personal' as const }
    expect(buildQuestionOptionRows(own, 's').map((r) => r.metadata)).toEqual([{ pricing: { flat: 12.5 } }, { pricing: { flat: 1250 } }])
    expect(validateQuestion({ ...own, prices: { b: '1,000' } })).toBe('B: Did you mean £1,000.00 or £1.00?')
  })

  it('an option and its group sizes', () => {
    const priced = { ...emptyPricing('each'), price: '12,50' }
    expect(validatePricing(priced)).toBeNull()
    expect(buildPricing(priced, null).price).toBe(12.5)
    const tiers = { ...emptyPricing('by_group_size'), tiers: [{ maxPeople: '6', total: '1,234.50' }] }
    expect(validatePricing(tiers)).toBeNull()
    expect(buildPricing(tiers, null).metadata).toMatchObject({ price_tiers: [{ max_people: 6, total: 1234.5 }] })
  })
})
