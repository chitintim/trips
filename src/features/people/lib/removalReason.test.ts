import { describe, expect, it } from 'vitest'
import { removalReason } from './removalReason'
import type { RemovalGuardResult } from './removalGuard'

const clear: RemovalGuardResult = { loading: false, netBalanceMinor: 0, hasBalance: false, hasOpenSettlement: false, hasUnconvertedExpenses: false, blocked: false }
const why = (guard: Partial<RemovalGuardResult>, over: { isSoleOrganizer?: boolean; firstName?: string } = {}) =>
  removalReason({ isSoleOrganizer: false, firstName: 'Alexander', guard: { ...clear, ...guard }, ...over })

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
  it('names who to settle up with, for a balance or a payment in progress', () => {
    expect(why({ hasBalance: true })).toBe('Settle up with Alexander first.')
    expect(why({ hasOpenSettlement: true })).toBe('Settle up with Alexander first.')
    expect(why({ hasBalance: true }, { firstName: '' })).toBe('Settle up first.')
  })
  it('asks for the exchange rate when the balance cannot be worked out', () => {
    expect(why({ hasUnconvertedExpenses: true, hasOpenSettlement: true })).toBe('Add the missing exchange rates first.')
  })
})
