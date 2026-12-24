// Review 132 N5: an over-claimed receipt is never worded as "your part is -¥1".
import { describe, expect, it } from 'vitest'
import { positionSentence } from './positionSentence'

const base = { currency: 'JPY', paid: 5000, share: -1, sentWaiting: 0, receivedWaiting: 0, receivedConfirmed: 0, sentConfirmed: 0, carriedOver: [], position: 5001, net: 5001, stale: false }

describe('a part below nothing', () => {
  it.each([
    [base, 'You paid ¥5,000, and ¥1 more than that is counted as claimed back.'],
    [{ ...base, paid: 0, position: 1, net: 1 }, '¥1 is counted to you from receipts claimed over their total.'],
  ])('is said in words', (eq, words) => {
    expect(positionSentence(eq as never)).toBe(words)
  })
})
