// Every message Settle up writes, in full, and none of them carries anybody's bank details or email address.
import { describe, expect, it } from 'vitest'
import { freezeRequestMessage, reminderMessage, whoFreezesLine, whoPaysWhomMessage } from './messages'
import { otherTripsLine } from './view/OtherTrips'

const link = 'https://example.test/t1?open=settle'
const all = [
  reminderMessage({ name: 'Jun', amount: '£150.00', trip: 'Japow 2027', link, day: '11 Jan' }),
  freezeRequestMessage({ trip: 'Japow 2027', link }),
  whoPaysWhomMessage({ trip: 'Japow 2027', day: '11 Jan', link, payments: [{ from: 'Priya', to: 'Olivia', amount: '£1,205.45' }, { from: 'Jun', to: 'Olivia', amount: '£150.00' }] }),
]

describe('the messages', () => {
  it('reads as written', () => {
    expect(all).toEqual([
      'Hi Jun, when you get a moment, could you send me £150.00 for Japow 2027? How to pay me is here: https://example.test/t1?open=settle (as of 11 Jan)',
      'Is everything in for Japow 2027? If so, can you freeze balances so we all pay the final amounts? https://example.test/t1?open=settle',
      'Who pays whom for Japow 2027 (as of 11 Jan):\nPriya pays Olivia £1,205.45\nJun pays Olivia £150.00\nhttps://example.test/t1?open=settle',
    ])
  })

  it('holds no account number, sort code or email address', () => {
    for (const m of all) expect(m).not.toMatch(/\d{8}|\b\d{2}-\d{2}-\d{2}\b|\S+@\S+/)
  })

  it('names who freezes', () => {
    expect(whoFreezesLine(['Olivia', 'Marcus'])).toBe('Olivia or Marcus freezes balances once everything is in.')
    expect(whoFreezesLine([''])).toBe('An organiser freezes balances once everything is in.')
  })

  it('adds up what other trips left, each way', () => {
    const c = (netAmount: number) => ({ netAmount, currency: 'GBP' })
    expect(otherTripsLine([c(200), c(65)])).toBe('£265.00 owed to you from other trips')
    expect(otherTripsLine([c(200), c(-5.1)])).toBe('£200.00 owed to you, £5.10 you owe from other trips')
    expect(otherTripsLine([c(-12)])).toBe('£12.00 you owe from other trips')
  })
})
