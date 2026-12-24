import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { computeBalances, withMoneyParticipants } from '../../lib/balances'
import type { ExpenseWithDetails } from '../../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../../lib/queries/useSettlements'
import { buildStatement } from './buildStatement'
import { buildStatementCsv, conversionLine, minorToDecimal, statementFilename } from './statementCsv'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any
const corpus = JSON.parse(readFileSync(resolve(__dirname, '../../../../../supabase/functions/_shared/money/ledgerParityCases.json'), 'utf8')) as { cases: Any[] }

function toExpenses(c: Any): ExpenseWithDetails[] {
  return c.expenses.map((e: Any) => {
    const itemised = !!e.itemised
    return {
      id: e.id, description: e.description, amount: Number(e.amount), currency: e.currency, fx_rate: e.fx_rate == null ? null : Number(e.fx_rate), paid_by: e.paid_by, payment_date: '2026-08-01',
      ai_parsed: itemised, status: itemised ? 'pending_allocation' : null,
      splits: (e.splits ?? []).map((s: Any) => ({ user_id: s.user_id, amount: Number(s.amount) })),
      line_items: itemised ? e.itemised.lines.map((l: Any, i: number) => ({ id: l.id, expense_id: e.id, line_number: i + 1, name_original: 'x', name_english: null, quantity: 1, unit_price: Number(l.total), subtotal: Number(l.total), total_amount: Number(l.total) })) : [],
      claims: itemised ? e.itemised.claims.map((k: Any) => ({ expense_id: e.id, line_item_id: k.line_id, user_id: k.user_id, quantity_claimed: 1, amount_owed: Number(k.amount_owed) })) : [],
      allocation_link: null,
    } as unknown as ExpenseWithDetails
  })
}
const toSettlements = (c: Any) =>
  c.settlements.map((s: Any, i: number) => ({ id: `s${i}`, trip_id: 't', from_user_id: s.from, to_user_id: s.to, amount: Number(s.amount), currency: s.currency, status: s.status, created_by: s.from, settled_at: '', created_at: '', notes: null, payment_method: null })) as Settlement[]
const toCarryovers = (c: Any) =>
  c.carryovers.map((k: Any, i: number) => ({ id: `c${i}`, trip_id: 't', from_user_id: k.from, to_user_id: k.to, amount: Number(k.amount), currency: k.currency, created_by: k.from, created_at: '', source_trip_id: 's' })) as SettlementCarryover[]

describe('statement vs the ledger parity corpus', () => {
  for (const c of corpus.cases) {
    it(`${c.name}: every person's statement equals their balance`, () => {
      const expenses = toExpenses(c)
      const settlements = toSettlements(c)
      const carryovers = toCarryovers(c)
      const ids = withMoneyParticipants(c.people, expenses, settlements, c.base, carryovers)
      const balances = computeBalances(expenses, settlements, ids, c.base, carryovers).balances
      let sum = 0
      for (const b of balances) {
        const st = buildStatement({ userId: b.userId, expenses, settlements, carryovers, participantIds: c.people, baseCurrency: c.base, nameOf: (x) => x })
        expect(st.netMinor).toBe(b.netBalanceMinor)
        expect(st.netMinor).toBe(c.expected.net[b.userId])
        expect(st.totalPaidMinor).toBe(b.totalPaidMinor)
        expect(st.totalShareMinor).toBe(b.totalOwedMinor)
        expect(st.matchesBalance).toBe(true)
        sum += st.netMinor
      }
      expect(sum).toBe(0)
    })
  }
})

const exp = (over: Partial<Any>): ExpenseWithDetails =>
  ({ id: 'e1', description: 'Dinner', amount: 30, currency: 'GBP', fx_rate: null, paid_by: 'a', payment_date: '2026-08-01', ai_parsed: false, status: null, splits: [{ user_id: 'a', amount: 15 }, { user_id: 'b', amount: 15 }], line_items: [], claims: [], allocation_link: null, ...over }) as unknown as ExpenseWithDetails
const pay = (over: Partial<Any>): Settlement =>
  ({ id: 'p1', trip_id: 't', from_user_id: 'b', to_user_id: 'a', amount: 5, currency: 'GBP', status: 'confirmed', created_by: 'b', settled_at: '2026-08-02', created_at: '', notes: null, payment_method: null, ...over }) as Settlement
const base = { participantIds: ['a', 'b'], baseCurrency: 'GBP', nameOf: (x: string) => (x === 'a' ? 'Ann' : 'Ben') }

describe('statement hand cases', () => {
  it('lists a marked-paid payment as waiting and does not count it', () => {
    const st = buildStatement({ ...base, userId: 'b', expenses: [exp({})], settlements: [pay({ status: 'marked_paid' })] })
    expect(st.payments).toHaveLength(0)
    expect(st.waitingForConfirmation).toEqual([expect.objectContaining({ direction: 'sent', amountMinor: 500, otherName: 'Ann' })])
    expect(st.netMinor).toBe(-1500)
    expect(st.matchesBalance).toBe(true)
  })
  it('counts a confirmed payment', () => {
    const st = buildStatement({ ...base, userId: 'b', expenses: [exp({})], settlements: [pay({})] })
    expect(st.paymentsSentMinor).toBe(500)
    expect(st.netMinor).toBe(-1000)
    expect(st.matchesBalance).toBe(true)
  })
  it('leaves out an expense with no rate and lists it', () => {
    const st = buildStatement({ ...base, userId: 'a', expenses: [exp({}), exp({ id: 'e2', description: 'Taxi', currency: 'EUR', fx_rate: null })], settlements: [] })
    expect(st.missingRate).toEqual([expect.objectContaining({ expenseId: 'e2', currency: 'EUR' })])
    expect(st.expenses).toHaveLength(1)
    expect(st.matchesBalance).toBe(true)
  })
  it('guards formulas and writes plain decimals in the CSV', () => {
    const st = buildStatement({ ...base, userId: 'a', expenses: [exp({ description: '=HYPERLINK("x")' })], settlements: [] })
    const csv = buildStatementCsv(st, { tripName: 'Trip, "one"', personName: '+Ann' })
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
    expect(csv).toContain(`'+Ann`)
    expect(csv).toContain('"Trip, ""one"""')
    expect(csv).toContain('30.00,15.00')
    expect(csv).toContain('Total with the unconfirmed payments (minus means you owe),15.00')
  })
  it('uses the currency decimals', () => {
    expect(minorToDecimal(5000, 'JPY')).toBe('5000')
    expect(minorToDecimal(-1234, 'KWD')).toBe('-1.234')
    expect(minorToDecimal(5, 'GBP')).toBe('0.05')
    expect(minorToDecimal(-5, 'GBP')).toBe('-0.05')
  })
  it('makes a safe file name', () => {
    expect(statementFilename('Café / Rome 2026!', 'Zoë O\'Neil')).toBe('statement-Cafe-Rome-2026-Zoe-O-Neil.csv')
    expect(statementFilename('', '')).toBe('statement-trip.csv')
  })
})

describe('an expense in another currency', () => {
  it('shows what was paid, the rate and what it came to, on the statement and in its CSV', () => {
    const e = { id: 'x', description: 'Ramen', amount: 5500, currency: 'JPY', fx_rate: 0.0052, paid_by: 'a', payment_date: '2027-01-05', ai_parsed: false, line_items: [], claims: [], splits: [{ user_id: 'a', amount: 5500 }] } as never
    const statement = buildStatement({ userId: 'a', expenses: [e], settlements: [], participantIds: ['a'], baseCurrency: 'GBP', nameOf: () => 'Ada' })
    expect(conversionLine(statement.expenses[0], 'GBP')).toBe('¥5,500 at 0.0052 = £28.60')
    expect(buildStatementCsv(statement, { tripName: 'Japow', personName: 'Ada' })).toContain('"¥5,500 at 0.0052 = £28.60"')
  })
})
