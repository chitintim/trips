import { describe, it, expect } from 'vitest'
import { isMissingRatesError, isStaleLedgerError, missingRatesCountFromError, missingRatesMessage, carryoverSentence, carryoverCandidateLine } from './freezeRefusals'
import { buildFreezeSuggestions, cleanAmount } from './settlementFreeze'

describe('freeze refusals', () => {
  it('words the missing-rate message in singular and plural', () => {
    expect(missingRatesMessage(1)).toBe('1 expense has no exchange rate yet. Open it and add one.')
    expect(missingRatesMessage(3)).toBe('3 expenses have no exchange rate yet. Open them and add one.')
  })
  it('detects the server hints', () => {
    expect(isMissingRatesError({ hint: 'missing_rates' })).toBe(true)
    expect(isMissingRatesError({ message: 'x' })).toBe(false)
    expect(isStaleLedgerError({ hint: 'stale_ledger' })).toBe(true)
    expect(isStaleLedgerError(null)).toBe(false)
  })
  it('reads the count from DETAIL', () => {
    expect(missingRatesCountFromError({ details: '[{"id":"a"},{"id":"b"}]' })).toBe(2)
    expect(missingRatesCountFromError({ details: 'nope' })).toBeNull()
  })
})

describe('carryover wording from the viewer\'s case', () => {
  const name = (id: string) => ({ a: 'Ana', b: 'Ben', c: 'Cy' })[id] ?? 'Someone'
  it('speaks to the viewer only when they are in the pair', () => {
    expect(carryoverSentence('a', 'a', 'b', name)).toBe('You owe Ben')
    expect(carryoverSentence('b', 'a', 'b', name)).toBe('Ana owes you')
    expect(carryoverSentence('c', 'a', 'b', name)).toBe('Ana owes Ben')
    expect(carryoverSentence(undefined, 'a', 'b', name)).toBe('Ana owes Ben')
  })
  it('words the candidate line', () => {
    expect(carryoverCandidateLine('Rome', 5, '£5.00', 'Marcus')).toBe('Marcus owes you £5.00 from Rome')
    expect(carryoverCandidateLine('Rome', -5, '£5.00', 'Marcus')).toBe('You owe Marcus £5.00 from Rome')
  })
})

describe('payload amounts are exact', () => {
  it('snaps float noise to the base minor unit', () => {
    expect(cleanAmount(0.09999999999999998, 'GBP')).toBe(0.1)
    expect(cleanAmount(1.0049999999999999, 'KWD')).toBe(1.005)
    expect(cleanAmount(1234.4, 'JPY')).toBe(1234)
    const p = buildFreezeSuggestions([{ from: 'a', to: 'b', fromName: 'A', toName: 'B', amount: 0.30000000000000004 }], 'GBP')
    expect(p[0].amount).toBe(0.3)
  })
})
