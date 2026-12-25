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
  it('speaks of the group, not of one row, where several payments look the same (triage A5)', () => {
    const three = { ...base, paid: 30, group: { count: 3, counted: 1, received: false } }
    expect(pendingDifference({ ...three, suggested: 100 })).toEqual({ text: 'Jun owed Olivia £100.00. Only one of these three £30.00 payments is counted, so £70.00 is left.', partOnly: true })
    expect(pendingDifference({ ...three, suggested: 30 }).text).toBe('Jun owed Olivia £30.00. Only one of these three £30.00 payments is counted, and it covers that.')
    expect(pendingDifference({ ...three, suggested: 20 }).text).toBe('Jun owed Olivia £20.00. Only one of these three £30.00 payments is counted, and that is £10.00 more than needed.')
    expect(pendingDifference({ ...three, group: { count: 2, counted: 1, received: true }, suggested: 70 }).text).toBe('Only one of these two £30.00 payments is counted, and Jun still owes Olivia £70.00.')
    expect(pendingDifference({ ...three, suggested: 0 }).text).toBe("Settle up wasn't expecting a payment from Jun to Olivia. Worth asking them before anyone confirms one.")
  })
  it('says how many are counted, whatever the number (review 171 M3)', () => {
    const three = { ...base, paid: 30, group: { count: 3, counted: 2, received: true } }
    expect(pendingDifference({ ...three, suggested: 40 }).text).toBe('Only two of these three £30.00 payments are counted, and Jun still owes Olivia £40.00.')
    expect(pendingDifference({ ...three, group: { count: 4, counted: 3, received: true }, suggested: 10 }).text).toBe('Only three of these four £30.00 payments are counted, and Jun still owes Olivia £10.00.')
  })
  it('never claims that expenses changed', () => {
    for (const suggested of [0, 100, 1181.34]) expect(pendingDifference({ ...base, suggested }).text).not.toMatch(/changed/i)
  })
})
