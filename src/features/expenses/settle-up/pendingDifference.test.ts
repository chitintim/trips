import { describe, expect, it } from 'vitest'
import { pendingDifference } from './pendingDifference'

const base = { payerName: 'Jun', receiver: 'you', paid: 150, currency: 'GBP' }

describe('pendingDifference', () => {
  it('a payment in part is said as part, with what is left', () => {
    expect(pendingDifference({ ...base, suggested: 1181.34 })).toEqual({ text: 'Without this payment, Jun would pay you £1,181.34 to settle up. This £150.00 is part of that, so £1,031.34 would be left.', partOnly: true })
  })
  it('more than is due, or nothing due, asks for a check', () => {
    expect(pendingDifference({ ...base, suggested: 100 }).text).toBe('Without this payment, Jun would pay you only £100.00 to settle up, £50.00 less than this payment. Check the amount before it is confirmed.')
    expect(pendingDifference({ ...base, suggested: 0 })).toEqual({ text: 'Without this payment, Settle up would not ask Jun to pay you anything. Check it before it is confirmed.', partOnly: false })
  })
  it('never claims that expenses changed', () => {
    for (const suggested of [0, 100, 1181.34]) expect(pendingDifference({ ...base, suggested }).text).not.toMatch(/changed/i)
  })
})
