/**
 * Account: what stops the deletion is said through the gate (`payGate`): "settle up first" only where the app would ask them to pay; somebody held is
 * asked to confirm, somebody on hold is told what is being checked, and where the trip cannot be read it says so (review 175 S1).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
const money = vi.hoisted(() => vi.fn())
/** The trip cannot be read. (Said outside the spy: a spy that rejects fails the test by itself, caught or not.) */
const down = vi.hoisted(() => ({ now: false }))
vi.mock('../../../lib/callRpc', () => ({ callRpc: rpc }))
vi.mock('../../../lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }) } } }))
vi.mock('../../../lib/queries/readTripMoney', () => ({ readTripMoney: (id: string) => (down.now ? Promise.reject(new Error('down')) : money(id)) }))

import { blockerText, checkAccountDeletion } from './accountApi'

const balance = { kind: 'balance', trip_id: 't', trip_name: 'Sicily', amount_minor: -4000, currency: 'GBP' }
const pay = (id: string, from: string, to: string, amount: number, over: Record<string, unknown> = {}) => ({ id, from_user_id: from, to_user_id: to, amount, currency: 'GBP', status: 'marked_paid', created_at: '2027-03-01T00:00:00Z', receipt_disputed_at: null, ...over })
const spent = (payer: string, shares: Array<[string, number]>) => ({ id: 'e', paid_by: payer, amount: shares.reduce((s, [, n]) => s + n, 0), currency: 'GBP', splits: shares.map(([user_id, amount]) => ({ user_id, amount })), claims: [], line_items: [], ai_parsed: false, status: null, fx_rate: null })
const world = (expenses: unknown[], settlements: unknown[]) => () =>
  Promise.resolve({ input: { expenses, settlements, participantIds: ['me', 'priya', 'tom'], baseCurrency: 'GBP', carryovers: [], frozen: false }, names: { priya: 'Priya', tom: 'Tom', me: 'Me' } })

const said = async (over: Record<string, unknown> = {}) => {
  rpc.mockResolvedValue({ data: { deleted: false, blockers: [{ ...balance, ...over }] }, error: null })
  return blockerText((await checkAccountDeletion()).blockers[0]!)
}

beforeEach(() => {
  money.mockReset()
  down.now = false
})

describe('what stops the account being deleted', () => {
  it('asks somebody who may be asked to settle up first', async () => {
    money.mockImplementation(world([spent('priya', [['me', 40]])], []))
    expect(await said()).toBe('You still owe £40.00 on Sicily. Settle up first, or ask an organiser.')
  })

  it('asks a held person to confirm the payment, by name', async () => {
    money.mockImplementation(world([spent('me', [['priya', 100]])], [pay('a', 'priya', 'me', 140)]))
    expect(await said()).toBe('Confirm the payment Priya says they sent you on Sicily first.')
  })

  it('tells somebody on hold what is being checked and who answers', async () => {
    money.mockImplementation(world([spent('priya', [['me', 100]])], [pay('a', 'me', 'priya', 10), pay('b', 'me', 'priya', 10)]))
    expect(await said()).toBe("On Sicily: Your two £10.00 payments to Priya look the same, so hold off paying. Priya sorts that out, and there's nothing for you to do until then.")
  })

  it('says it could not check, where the trip cannot be read', async () => {
    down.now = true
    expect(await said()).toBe("Couldn't check what you owe on Sicily. Try again in a moment.")
  })

  it('leaves somebody owed money as it was', async () => {
    expect(await said({ amount_minor: 4000 })).toBe('You are still owed £40.00 on Sicily. Settle up first, or ask an organiser.')
    expect(money).not.toHaveBeenCalled()
  })
})
