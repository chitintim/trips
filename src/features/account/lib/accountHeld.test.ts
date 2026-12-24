/** Account: a held person (owes only because of money not yet confirmed) is not told they owe when they ask to delete their account. */
import { describe, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/callRpc', () => ({ callRpc: rpc }))
vi.mock('../../../lib/supabase', () => ({ supabase: {} }))

import { blockerText, checkAccountDeletion } from './accountApi'

const balance = { kind: 'balance', trip_id: 't', trip_name: 'Sicily', amount_minor: -4000, currency: 'GBP' }
const answer = (held: boolean) => (fn: string) => Promise.resolve(fn === 'my_pay_held' ? { data: held, error: null } : { data: { deleted: false, blockers: [{ ...balance }] }, error: null })

describe('what stops the account being deleted', () => {
  it('says a held person has a payment waiting, not that they owe', async () => {
    rpc.mockImplementation(answer(true))
    const [b] = (await checkAccountDeletion()).blockers
    expect(blockerText(b!)).toBe('A payment to you on Sicily is waiting to be confirmed. It has to be settled before you can delete your account.')
  })

  it('keeps its words for somebody who really owes, also where it cannot be told', async () => {
    rpc.mockImplementation(answer(false))
    const [b] = (await checkAccountDeletion()).blockers
    expect(blockerText(b!)).toBe('You still owe £40.00 on Sicily. Settle up first, or ask an organiser.')
    rpc.mockImplementation((fn: string) => (fn === 'my_pay_held' ? Promise.resolve({ data: null, error: { message: 'missing' } }) : answer(false)(fn)))
    expect(blockerText((await checkAccountDeletion()).blockers[0]!)).toContain('You still owe')
  })
})
