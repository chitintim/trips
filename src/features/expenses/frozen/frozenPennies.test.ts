import { describe, it, expect } from 'vitest'
import { EVERYBODY_ASKED } from '../../../test/payPermit'
import { computeBalances, frozenDriftToleranceMinor, settleFrozenDrift } from '../lib/balances'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { computePairwiseBreakdown } from '../money-space/moneyPosition'
import { computePersonalOverview } from '../my-spending/personalAnalytics'
import { computeTodos } from '../../../lib/todos/computeTodos'
import type { SnapshotParticipant, TripSnapshot } from '../../../lib/todos/types'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'

/**
 * A trip frozen BEFORE the one ledger rule, everyone paid exactly what the freeze asked for, and the exact ledger now says a, b and c are 1-3p
 * away from zero. No surface may print "owes" / "owed" / "you owe" for those pennies on a FROZEN trip; the same figures on an UNFROZEN trip stay exact.
 * (The assistant's money tool and the reminder snapshot are the Deno twins of this file: money.test.ts and snapshot.test.ts.)
 */
const mk = (id: string): ExpenseWithDetails =>
  ({
    id, trip_id: 't', description: 'Dinner ' + id, amount: 10, currency: 'EUR', fx_rate: 0.8333, paid_by: 'a', payment_date: '2026-09-01', ai_parsed: false, status: null, line_items: [], claims: [],
    splits: [{ user_id: 'a', amount: 3.34 }, { user_id: 'b', amount: 3.33 }, { user_id: 'c', amount: 3.33 }],
  }) as unknown as ExpenseWithDetails
const EXPENSES = [mk('e1'), mk('e2'), mk('e3')]
const pay = (id: string, from: string, to: string, amount: number, status = 'confirmed'): Settlement =>
  ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, status, currency: 'GBP', settled_at: '2026-09-10T00:00:00Z', created_at: '2026-09-10T00:00:00Z', notes: null, payment_method: null, created_by: from }) as unknown as Settlement
// what the old client froze: 2.77 per dinner each from b and c
const PAID = [pay('p1', 'b', 'a', 8.31), pay('p2', 'c', 'a', 8.31)]
const IDS = ['a', 'b', 'c']

describe('frozen, fully settled, 1-3p of old rounding: nothing says owes or owed', () => {
  const raw = computeBalances(EXPENSES, PAID, IDS, 'GBP').balances
  it('the fixture really has pennies on the exact ledger', () => {
    const nets = Object.fromEntries(raw.map((b) => [b.userId, b.netBalanceMinor]))
    expect(Object.values(nets).some((n) => n !== 0)).toBe(true)
    expect(Object.values(nets).every((n) => Math.abs(n) <= 3)).toBe(true)
    expect(frozenDriftToleranceMinor(EXPENSES, 'b', 'GBP')).toBe(3)
  })

  for (const who of IDS) {
    it(`Money header and Today card (explainMoneyPosition) for ${who}: all square when frozen, exact when not`, () => {
      const input = { expenses: EXPENSES, settlements: PAID, participantUserIds: IDS, currentUserId: who, baseCurrency: 'GBP' }
      const frozen = explainMoneyPosition({ ...input, frozen: true })
      expect(frozen.headline.text).toBe('All square')
      expect(frozen.equationText).toMatch(/all square$/)
      const exact = explainMoneyPosition({ ...input, frozen: false })
      if (raw.find((b) => b.userId === who)!.netBalanceMinor !== 0) expect(exact.headline.text).toMatch(/owe/i)
    })
  }

  it('Money header per-person list: the pair figures are the same pennies, so the header hides them (rule: |pair| <= tolerance)', () => {
    const pairs = computePairwiseBreakdown(EXPENSES, PAID, IDS, 'a', 'GBP')
    const tol = frozenDriftToleranceMinor(EXPENSES, 'a', 'GBP')
    expect(pairs.length).toBeGreaterThan(0)
    expect(pairs.filter((r) => Math.abs(r.netMinor) > tol)).toEqual([])
  })

  it('settleFrozenDrift (to-dos, reminders, assistant, My spending) sets those people to 0 and balanced', () => {
    const settled = settleFrozenDrift(raw, EXPENSES, PAID, 'GBP')
    expect(settled.every((b) => b.netBalanceMinor === 0 && b.isBalanced)).toBe(true)
  })

  it('a person who still has a suggested payment to make is NOT swept to zero', () => {
    const settled = settleFrozenDrift(raw, EXPENSES, [...PAID, pay('s', 'b', 'a', 0.03, 'suggested')], 'GBP')
    expect(settled.find((b) => b.userId === 'b')!.netBalanceMinor).toBe(raw.find((b) => b.userId === 'b')!.netBalanceMinor)
  })

  it('a same-currency trip has no tolerance: the pennies stay', () => {
    const gbp = { ...mk('g'), currency: 'GBP', fx_rate: null } as ExpenseWithDetails
    expect(frozenDriftToleranceMinor([gbp], 'b', 'GBP')).toBe(0)
  })

  it('My spending "Net balance": 0 on a frozen trip, the penny on an unfrozen one', () => {
    const me = (frozen: boolean) => computePersonalOverview(EXPENSES, PAID, IDS, 'b', 'GBP', '2026-08-30', '2026-09-02', [], frozen).netBalanceMajor
    expect(me(true)).toBe(0)
    expect(me(false)).not.toBe(0)
  })

  it('Today / to-dos / reminders: no "Settle up: you owe £0.0x" row for anyone', () => {
    const settled = Object.fromEntries(settleFrozenDrift(raw, EXPENSES, PAID, 'GBP').map((b) => [b.userId, b.netBalanceMinor / 100]))
    const unsettled = Object.fromEntries(raw.map((b) => [b.userId, b.netBalanceMinor / 100]))
    const person = (id: string): SnapshotParticipant => ({ user_id: id, role: id === 'a' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { full_name: id, first_name: id } })
    const snap = (balances: Record<string, number>): TripSnapshot =>
      ({
        trip: { id: 't', name: 'Sicily', status: 'trip_completed', start_date: '2026-08-30', end_date: '2026-09-02', confirmation_enabled: true, confirmation_deadline: null, base_currency: 'GBP', created_by: 'a', settlement_snapshot: { frozen: true } },
        participants: IDS.map(person), allParticipants: IDS.map(person), sections: [], votes: [], passes: [], passesAvailable: true, actions: [], checklists: [], expenses: [], settlements: [], balances, asks: EVERYBODY_ASKED, travelEvents: [], bookings: [],
      }) as unknown as TripSnapshot
    const NOW = new Date(2026, 10, 16, 12, 0, 0)
    for (const id of IDS) {
      expect(computeTodos(snap(settled), id, NOW).filter((t) => t.kind === 'pay')).toEqual([])
    }
    // control: the same pennies, uncorrected, WOULD have produced a pay row (this is what the correction prevents)
    expect(IDS.some((id) => computeTodos(snap(unsettled), id, NOW).some((t) => t.kind === 'pay'))).toBe(true)
  })
})
