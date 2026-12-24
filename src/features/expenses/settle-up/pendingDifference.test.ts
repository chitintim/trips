import { describe, expect, it } from 'vitest'
import { pendingDifference } from './pendingDifference'

const base = { payerName: 'Jun', receiverName: 'Olivia', paid: 150, currency: 'GBP' }

describe('pendingDifference, as somebody else reads it (141 M28 to M30)', () => {
  it('a payment in part is said as part, with what is left', () => {
    expect(pendingDifference({ ...base, suggested: 1181.34 })).toEqual({ text: 'Jun owed Olivia £1,181.34. This is part of it, and £1,031.34 is left.', partOnly: true })
  })
  it('more than is due, or nothing due, asks for a check', () => {
    expect(pendingDifference({ ...base, suggested: 100 }).text).toBe('Jun owed Olivia £100.00, so this is £50.00 more than needed.')
    expect(pendingDifference({ ...base, suggested: 0 })).toEqual({ text: "Settle up wasn't expecting a payment from Jun to Olivia. Worth asking them before anyone confirms it.", partOnly: false })
  })
  it('never claims that expenses changed', () => {
    for (const suggested of [0, 100, 1181.34]) expect(pendingDifference({ ...base, suggested }).text).not.toMatch(/changed/i)
  })
})
