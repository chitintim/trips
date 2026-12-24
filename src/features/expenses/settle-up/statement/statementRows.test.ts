/** Statement (141, 2.5): the printed rows add up to the printed total, and the total is Money's figure for that person. */
import { describe, expect, it } from 'vitest'
import { buildStatement, type BuildStatementInput } from './buildStatement'
import { buildStatementCsv, statementRows } from './statementCsv'
import { positions } from '../../../../lib/money/position'
import { formatMoneyMinor } from '../../../../lib/money/format'
import type { ExpenseWithDetails } from '../../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../../lib/queries/useSettlements'

const people = ['a', 'b', 'c']
let seed = 7
const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n

function world(currency: string): Omit<BuildStatementInput, 'userId' | 'nameOf'> {
  const unit = currency === 'JPY' ? 1 : 100
  const amount = () => (1 + rand(30000)) / unit
  const expenses = Array.from({ length: 1 + rand(4) }, (_, i) => {
    const total = amount()
    const half = Math.round((total * unit) / 2) / unit
    return { id: `e${i}`, description: 'x', amount: total, currency, fx_rate: null, paid_by: people[rand(3)], payment_date: '2026-08-01', ai_parsed: false, status: null, line_items: [], claims: [], splits: [{ user_id: people[rand(3)], amount: half }, { user_id: people[rand(3)], amount: Math.round((total - half) * unit) / unit }] } as unknown as ExpenseWithDetails
  }).filter((e) => e.splits[0].user_id !== e.splits[1].user_id)
  const pair = () => {
    const from = rand(3)
    return { from_user_id: people[from], to_user_id: people[(from + 1 + rand(2)) % 3] }
  }
  const settlements = Array.from({ length: rand(5) }, (_, i) => ({ id: `p${i}`, trip_id: 't', ...pair(), amount: amount(), currency, status: rand(2) ? 'confirmed' : 'marked_paid', created_by: 'a', settled_at: '2026-08-02', created_at: '', notes: null, payment_method: null }) as Settlement)
  const carryovers = Array.from({ length: rand(3) }, (_, i) => ({ id: `c${i}`, trip_id: 't', ...pair(), amount: amount(), currency, created_by: 'a', created_at: '', source_trip_id: 's' }) as unknown as SettlementCarryover)
  return { expenses, settlements, carryovers, participantIds: people, baseCurrency: currency }
}

describe("the statement's printed rows", () => {
  it.each(['GBP', 'JPY'])('add up to the last one, which is where the person stands (%s)', (currency) => {
    for (let n = 0; n < 300; n++) {
      const w = world(currency)
      const stands = positions({ ...w, carryovers: w.carryovers ?? [] })
      for (const userId of people) {
        const st = buildStatement({ ...w, userId, nameOf: (id) => id })
        for (const other of [null, 'Priya']) {
          const rows = statementRows(st, other)
          const last = rows[rows.length - 1]
          const sum = rows.slice(0, -1).reduce((s, r) => s + (r.sign === '−' ? -r.minor : r.minor), 0)
          expect(sum, `${n} ${userId}`).toBe(last.minor)
          const stood = stands.get(userId) ?? 0
          expect(last.amount).toBe(formatMoneyMinor(Math.abs(stood), currency))
          // somebody held reads the same figure as what would go back, never as owing
          // money sent past a debt is worded as Money words it (wording review 164, M5)
          const tooMuch = stood > 0 && st.sentWaitingMinor > 0 && stood - st.sentWaitingMinor + st.receivedWaitingMinor <= 0
          const you = stood < 0 ? (st.held ? 'Would go back' : 'You owe') : stood > 0 ? (tooMuch ? 'More than you owed' : "You're owed") : 'All square'
          const them = stood < 0 ? (st.held ? 'Would go back' : 'Priya owes') : stood > 0 ? (tooMuch ? 'More than they owed' : 'Priya is owed') : 'All square'
          expect(last.label).toBe(other ? them : you)
          expect([last.sign, last.spoken]).toEqual(['=', 'comes to'])
          for (const r of rows) expect(r.minor).toBeGreaterThanOrEqual(0)
        }
      }
    }
  })
})

describe("the statement's words", () => {
  const expense = { id: 'e1', description: 'Dinner', amount: 200, currency: 'GBP', fx_rate: null, paid_by: 'o', payment_date: '2026-08-01', ai_parsed: false, status: null, line_items: [], claims: [], splits: [{ user_id: 'o', amount: 100 }, { user_id: 'p', amount: 100 }] } as unknown as ExpenseWithDetails
  const sent = { id: 's', trip_id: 't', from_user_id: 'o', to_user_id: 'p', amount: 40, currency: 'GBP', status: 'marked_paid', created_by: 'o', settled_at: '2026-08-02', created_at: '', notes: null, payment_method: null } as Settlement
  const st = buildStatement({ userId: 'p', expenses: [expense], settlements: [sent], participantIds: ['o', 'p'], baseCurrency: 'GBP', nameOf: (id) => (id === 'o' ? 'Olivia' : 'Priya') })
  const said = (other: string | null) => statementRows(st, other).map((r) => [r.sign, r.label, r.amount].join(' ').trim())

  it('the worked case: a payment sent the wrong way', () => {
    expect(said(null)).toEqual(['Your share of everything £100.00', '+ Sent to you, not confirmed yet £40.00', '= You owe £140.00'])
    expect(said('Priya')).toEqual(['Their share of everything £100.00', '+ Sent to them, not confirmed yet £40.00', '= Priya owes £140.00'])
  })
  it('the CSV carries the same labels', () => {
    const csv = buildStatementCsv(st, { tripName: 'Trip', personName: 'Priya' })
    for (const line of ['Your share of everything,100.00', '"Sent to you, not confirmed yet",40.00', 'Total without the unconfirmed payments (minus means you owe),\'-100.00', 'Total with the unconfirmed payments (minus means you owe),\'-140.00', '"Not confirmed yet, and already in the total"'])
      expect(csv).toContain(line)
  })
})
