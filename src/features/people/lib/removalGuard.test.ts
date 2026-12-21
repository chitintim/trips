import { describe, it, expect } from 'vitest'
import { evaluateRemovalGuard } from './removalGuard'
import { frozenDriftToleranceMinor } from '../../expenses/lib/balances'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'

function expense(o: Partial<ExpenseWithDetails> & { id: string }): ExpenseWithDetails {
  return { amount: 100, currency: 'GBP', paid_by: 'alice', fx_rate: null, ai_parsed: false, status: null, splits: [], line_items: [], claims: [], ...o } as unknown as ExpenseWithDetails
}
const split = (userId: string, amount: number) => ({ user_id: userId, amount }) as ExpenseWithDetails['splits'][number]
const settlement = (o: Partial<Settlement>) => ({ id: 's', status: 'confirmed', currency: 'GBP', amount: 1, ...o }) as Settlement

const base = { carryovers: [], activeUserIds: ['alice', 'bob'], baseCurrency: 'GBP' }

describe('evaluateRemovalGuard', () => {
  it('blocks while expenses have not loaded (no undefined-balance race)', () => {
    const r = evaluateRemovalGuard({ ...base, userId: 'bob', expenses: undefined, settlements: undefined })
    expect(r.loading).toBe(true)
    expect(r.blocked).toBe(true)
  })

  it('blocks a creditor with an open balance', () => {
    const e = expense({ id: 'e', paid_by: 'bob', amount: 600, splits: [split('alice', 300), split('bob', 300)] })
    const r = evaluateRemovalGuard({ ...base, userId: 'bob', expenses: [e], settlements: [] })
    expect(r.hasBalance).toBe(true)
    expect(r.netBalanceMinor).toBe(30000)
    expect(r.blocked).toBe(true)
  })

  it('allows removal once the balance is settled by a confirmed payment', () => {
    const e = expense({ id: 'e', paid_by: 'bob', amount: 600, splits: [split('alice', 300), split('bob', 300)] })
    const s = settlement({ from_user_id: 'alice', to_user_id: 'bob', amount: 300 })
    const r = evaluateRemovalGuard({ ...base, userId: 'bob', expenses: [e], settlements: [s] })
    expect(r.blocked).toBe(false)
  })

  it('blocks on an unconfirmed settlement even at zero balance', () => {
    const s = settlement({ from_user_id: 'alice', to_user_id: 'bob', status: 'marked_paid' })
    const r = evaluateRemovalGuard({ ...base, userId: 'bob', expenses: [], settlements: [s] })
    expect(r.hasOpenSettlement).toBe(true)
    expect(r.blocked).toBe(true)
  })

  it('blocks when the person paid an expense with no exchange rate', () => {
    const e = expense({ id: 'e', paid_by: 'bob', currency: 'EUR', fx_rate: null, splits: [split('alice', 50)] })
    const r = evaluateRemovalGuard({ ...base, userId: 'bob', expenses: [e], settlements: [] })
    expect(r.hasUnconvertedExpenses).toBe(true)
    expect(r.blocked).toBe(true)
  })

  it('allows someone with no money involvement', () => {
    const e = expense({ id: 'e', paid_by: 'alice', splits: [split('alice', 100)] })
    const r = evaluateRemovalGuard({ ...base, userId: 'bob', expenses: [e], settlements: [] })
    expect(r.blocked).toBe(false)
  })

  describe('frozen trip with a few pence of old rounding', () => {
    const IDS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']
    // Foreign-currency dinners with an odd rate, split seven ways, paid by different people; the settlements the old client froze are
    // everyone paying the payer the rounded share. The exact ledger is then 1-3p away from zero for several people.
    const dinners = IDS.map((payer, i) =>
      expense({ id: 'd' + i, amount: 10 + i, currency: 'EUR', fx_rate: 0.8333, paid_by: payer, splits: IDS.map((u, j) => split(u, j === 0 ? 1.5 + i / 100 : 1.4 + j / 100 )) })
    )
    it('the fixture really leaves pence on the exact ledger', () => {
      const raw = IDS.map((u) => evaluateRemovalGuard({ ...base, activeUserIds: IDS, userId: u, expenses: dinners, settlements: [], frozen: false }))
      expect(raw.some((r) => r.hasBalance)).toBe(true)
    })
    it('frozen: anyone whose balance is within the drift tolerance can be removed and the sheet shows no balance', () => {
      const exact = IDS.map((u) => evaluateRemovalGuard({ ...base, activeUserIds: IDS, userId: u, expenses: dinners, settlements: [], frozen: false }))
      const tol = IDS.map((u) => frozenDriftToleranceMinor(dinners, u, 'GBP'))
      IDS.forEach((u, i) => {
        const r = evaluateRemovalGuard({ ...base, activeUserIds: IDS, userId: u, expenses: dinners, settlements: [], frozen: true })
        const within = Math.abs(exact[i].netBalanceMinor ?? 0) <= tol[i]
        expect(r.hasBalance).toBe(!within)
        if (within) {
          expect(r.netBalanceMinor).toBe(0)
          expect(r.blocked).toBe(false)
        }
      })
    })
    it('frozen with the exact pence of the reviewer shape (1-3p): removable; unfrozen the same person is blocked', () => {
      const e = expense({ id: 'x', amount: 10, currency: 'EUR', fx_rate: 0.8333, paid_by: 'alice', splits: [split('alice', 3.34), split('bob', 3.33), split('carol', 3.33)] })
      const ids = ['alice', 'bob', 'carol']
      const common = { ...base, activeUserIds: ids, userId: 'bob', expenses: [e, e, e].map((x, i) => ({ ...x, id: 'x' + i })), settlements: [settlement({ from_user_id: 'bob', to_user_id: 'alice', amount: 8.31 })] }
      expect(evaluateRemovalGuard({ ...common, frozen: true }).blocked).toBe(false)
      expect(evaluateRemovalGuard({ ...common, frozen: false }).hasBalance).toBe(true)
    })
    it('frozen but a payment is still suggested: stays blocked', () => {
      const e = expense({ id: 'x', amount: 10, currency: 'EUR', fx_rate: 0.8333, paid_by: 'alice', splits: [split('alice', 3.34), split('bob', 3.33)] })
      const r = evaluateRemovalGuard({ ...base, userId: 'bob', expenses: [e], settlements: [settlement({ from_user_id: 'bob', to_user_id: 'alice', status: 'suggested' })], frozen: true })
      expect(r.blocked).toBe(true)
    })
  })
})
