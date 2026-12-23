/*
 * The sentence adding up to the headline, on made-up trips with payments in both directions, is held by src/lib/cost/onePosition.test.ts
 * (review 115 section 1.8), with nine other places that must say the same figure.
 */
import { describe, expect, it } from 'vitest'
import { positionSentence } from './positionSentence'
import { paymentWords } from './myPayments'

describe('positionSentence', () => {
  it('reads as agreed, and leaves out what is zero', () => {
    const base = { currency: 'GBP', kind: 'owed', paid: 7655.22, share: 1335.43, receivedConfirmed: 400, sentConfirmed: 0, receivedWaiting: 150, sentWaiting: 0, overpaid: 0, carriedOver: [], net: 5919.79, position: 5769.79, stale: false }
    expect(positionSentence(base as never)).toBe('You paid £7,655.22 and your part is £1,335.43. £400.00 has been paid back to you. £150.00 more is waiting for you to confirm.')
    expect(
      positionSentence({ ...base, kind: 'owe', position: -625, paid: 0, share: 500, receivedConfirmed: 0, receivedWaiting: 0, sentConfirmed: 80, sentWaiting: 60, carriedOver: [{ id: 'c', tripLabel: 'Dolomites 2026', amount: 265, direction: 'owed_by_you' }] } as never)
    ).toBe('Your part is £500.00. You have paid back £80.00. £60.00 you sent is waiting to be confirmed. £265.00 you owe is carried over from Dolomites 2026.')
  })

  it('says both directions of waiting payment, whichever way the figure goes', () => {
    const eq = { currency: 'GBP', kind: 'owe', paid: 0, share: 100, receivedConfirmed: 0, sentConfirmed: 0, receivedWaiting: 40, sentWaiting: 30, overpaid: 0, carriedOver: [], net: -100, position: -110, stale: false }
    expect(positionSentence(eq as never)).toBe('Your part is £100.00. £40.00 is waiting for you to confirm. £30.00 you sent is waiting to be confirmed.')
  })

  it('names who to pay, or who pays me', () => {
    const name = (id: string) => (id === 'o' ? 'Olivia' : 'Priya')
    expect(paymentWords([{ from: 'me', to: 'o', amount: 1205.45, currency: 'GBP' }], 'me', name)).toBe('you pay Olivia £1,205.45')
    expect(paymentWords([{ from: 'p', to: 'me', amount: 5, currency: 'GBP' }], 'me', name)).toBe('Priya pays you £5.00')
    expect(paymentWords([], 'me', name)).toBeNull()
  })
})
