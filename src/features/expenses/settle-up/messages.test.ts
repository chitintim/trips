// Every message Settle up writes, in full, and none of them carries anybody's bank details or email address.
import { PERMIT } from '../../../test/payPermit'
import { describe, expect, it } from 'vitest'
import { freezeRequestMessage, otherTripsLine, reminderMessage, whoFreezesLine, whoPaysWhomMessage } from './messages'

const link = 'https://example.test/t1?open=settle'
const base = { trip: 'Japow 2027', link, hasDetails: true }
const all = [
  reminderMessage(PERMIT, { ...base, name: 'Jun', amount: '£150.00' }),
  reminderMessage(PERMIT, { ...base, name: 'Jun', amount: '£150.00', hasDetails: false }),
  reminderMessage(PERMIT, { ...base, name: 'Priya', amount: '£140.00', lent: { owed: '£100.00', sent: '£40.00', day: '8 Jan' } }),
  reminderMessage(PERMIT, { ...base, name: 'Priya', amount: '£60.00', seen: '£40.00' }),
  freezeRequestMessage({ trip: 'Japow 2027', link, organisers: ['Olivia'] }),
  whoPaysWhomMessage({ trip: 'Japow 2027', day: '8 Jan', link, combined: false, payments: [{ from: 'Priya', to: 'Olivia', amount: '£1,205.45', permit: PERMIT }, { from: 'Jun', to: 'Olivia', amount: '£150.00', permit: PERMIT }] }),
  whoPaysWhomMessage({ trip: 'Japow 2027', day: '8 Jan', link, combined: true, payments: [{ from: 'Priya', to: 'Olivia', amount: '£1,205.45', permit: PERMIT }] }),
]

describe('the messages (141 P33 to P40)', () => {
  it('reads as written, with the link last and alone', () => {
    expect(all).toEqual([
      `Hi Jun, when you get a moment, could you send me £150.00 for Japow 2027? My payment details are in the app.\n${link}`,
      `Hi Jun, when you get a moment, could you send me £150.00 for Japow 2027? Tell me how you'd like to pay and I'll send my details.\n${link}`,
      `Hi Priya, when you get a moment, could you send me £140.00 for Japow 2027? That's the £100.00 from the trip plus the £40.00 I sent you on 8 Jan. If the £40.00 didn't reach you, just say so in the app. My payment details are there too.\n${link}`,
      `Hi Priya, when you get a moment, could you send me the other £60.00 for Japow 2027? I've seen the £40.00 you sent, thanks. My payment details are in the app.\n${link}`,
      `Hi Olivia, I think everything is in for Japow 2027. If you agree, could you tap Freeze balances in Settle up? Then the amounts stay put while we all pay.\n${link}`,
      `Japow 2027, who pays whom as of 8 Jan:\nPriya pays Olivia £1,205.45\nJun pays Olivia £150.00\nAlready paid? Mark it in the app and it drops off the list.\n${link}`,
      `Japow 2027, who pays whom as of 8 Jan:\nPriya pays Olivia £1,205.45\nSome are combined, so you may be paying somebody other than who paid for you.\nAlready paid? Mark it in the app and it drops off the list.\n${link}`,
    ])
    const hi = (organisers: string[]) => freezeRequestMessage({ trip: 't', link, organisers }).split(' I think')[0]
    expect([hi(['A', 'B']), hi(['A', 'B', 'C'])]).toEqual(['Hi both,', 'Hi all,'])
  })

  it('holds no account number, sort code or email address', () => {
    for (const m of all) expect(m).not.toMatch(/\d{8}|\b\d{2}-\d{2}-\d{2}\b|\S+@\S+/)
  })

  it('names who freezes', () => {
    expect(whoFreezesLine(['Olivia', 'Marcus'], PERMIT)).toBe('Once everything is in, Olivia or Marcus freezes balances, so the amounts stay put. You can pay before that.')
    expect(whoFreezesLine([''], PERMIT)).toBe('Once everything is in, an organiser freezes balances, so the amounts stay put. You can pay before that.')
  })

  it('adds up what other trips left, each way', () => {
    const c = (netAmount: number) => ({ netAmount, currency: 'GBP' })
    expect(otherTripsLine([c(200), c(65)])).toBe('£265.00 owed to you from other trips')
    expect(otherTripsLine([c(200), c(-5.1)])).toBe('£200.00 owed to you, £5.10 you owe from other trips')
    expect(otherTripsLine([c(-12)])).toBe('£12.00 you owe from other trips')
  })
})
