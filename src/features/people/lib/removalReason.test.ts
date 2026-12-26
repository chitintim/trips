import { PERMIT } from '../../../test/payPermit'
import { describe, expect, it } from 'vitest'
import { removalReason } from './removalReason'
import type { RemovalGuardResult } from './removalGuard'

const clear: RemovalGuardResult = { loading: false, netBalanceMinor: 0, hasBalance: false, hasOpenSettlement: false, hasUnconvertedExpenses: false, blocked: false, held: false, heldDisputed: false, gate: PERMIT }
const why = (guard: Partial<Omit<RemovalGuardResult, 'loading'>> & { loading?: boolean }, over: { isSoleOrganizer?: boolean; firstName?: string; rows?: Array<{ name: string; minor: number }> } = {}) =>
  removalReason({ isSoleOrganizer: false, firstName: 'Elif', currency: 'GBP', rows: [], guard: { ...clear, ...guard } as RemovalGuardResult, ...over })

describe('why "Remove from trip" cannot be done', () => {
  it('says nothing when it can', () => {
    expect(why({})).toBeNull()
  })
  it('asks for another organiser before anything about money', () => {
    expect(why({ hasBalance: true, loading: true }, { isSoleOrganizer: true })).toBe('Make someone else an organiser first.')
  })
  it('waits for the balance', () => {
    expect(why({ loading: true, blocked: true })).toBe('Checking the balance…')
  })
  it('says what is still to pay, to whom (P53)', () => {
    expect(why({ hasBalance: true, netBalanceMinor: -103374 }, { rows: [{ name: 'Olivia', minor: 90000 }, { name: 'Marcus', minor: 13374 }] })).toBe(
      "Elif still has £1,033.74 to pay: £900.00 to Olivia and £133.74 to Marcus. Once that's settled you can remove them."
    )
    expect(why({ hasBalance: true, netBalanceMinor: 103374 }, { rows: [{ name: 'Priya', minor: 103374 }] })).toBe(
      "Elif is still due £1,033.74 from Priya. Once that's settled you can remove them."
    )
  })
  it('drops the list when Settle up has no row for them', () => {
    expect(why({ hasBalance: true, netBalanceMinor: -500 })).toBe("Elif still has £5.00 to pay. Once that's settled you can remove them.")
  })
  it('says a payment is not finished (P54)', () => {
    expect(why({ hasOpenSettlement: true })).toBe("Elif has a payment that isn't finished yet. Once it's confirmed you can remove them. If the list is out of date, unfreeze and freeze again in Settle up.")
  })
  it('keeps the short line for yourself', () => {
    expect(why({ hasBalance: true, netBalanceMinor: -500 }, { firstName: '' })).toBe('Settle up first.')
  })
  it('asks for the exchange rate when the balance cannot be worked out', () => {
    expect(why({ hasUnconvertedExpenses: true, hasOpenSettlement: true })).toBe('Add the missing exchange rates first.')
  })
})
