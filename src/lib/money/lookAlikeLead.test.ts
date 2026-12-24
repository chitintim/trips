// A title about look-alike payments says how many there are, at two, three and four: in the app and in the email.
import { describe, expect, it } from 'vitest'
import { doubledRow, lookAlikeLead } from './lookAlikeLead'
import { freezeBlockedByLookAlikes, unfreezeBlockedByLookAlikes } from '../../features/expenses/settle-up/settlementFreeze'
import { duplicatePaymentsHint } from '../../features/expenses/money-space/moneyPositionView'
import { lookAlikePaymentDescription } from '../../../supabase/functions/auto-chase/chaseCopy'

describe.each([
  [2, 'Two', 'two'],
  [3, 'Three', 'three'],
  [4, 'Four', 'four'],
])('%i payments that look the same', (n, Word, word) => {
  it('are counted truly in every title', () => {
    for (const line of [lookAlikeLead(n), freezeBlockedByLookAlikes(n), unfreezeBlockedByLookAlikes(n), doubledRow(n), duplicatePaymentsHint(n)]) expect(line).toMatch(new RegExp(`^${Word} payments`))
  })
  it('and in the email line', () => {
    expect(lookAlikePaymentDescription('Japow', 30, 'GBP', 'Kai', n)).toContain(`or ${word}?`)
  })
})
