/**
 * "What you paid and owe" says where the person stands in Money's words, and the lines under the headline come to it
 * (review 169 MF1, triage F2).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ me: 'priya', expenses: [] as unknown[], settlements: [] as unknown[] }))
const people = vi.hoisted(() => ['olivia', 'priya', 'cal'].map((id) => ({ user_id: id, role: 'participant', active: true, user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } })))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.me } }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useParticipants: () => ({ data: people }), useAllParticipants: () => ({ data: people }), useTrips: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: { expenses: state.expenses, settlements: state.settlements }, refetch: () => undefined, isSuccess: true, isError: false, isPending: false }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({ useSettlementCarryovers: () => ({ data: [] }) }))

import { MySpendingTab } from './MySpendingTab'

const trip = { id: 't', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', settlement_snapshot: null }
const room = [{ id: 'e', trip_id: 't', description: 'Room', amount: 200, currency: 'GBP', fx_rate: null, paid_by: 'olivia', status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: [{ user_id: 'olivia', amount: 100 }, { user_id: 'priya', amount: 100 }] }]
const pay = (id: string, from: string, to: string, amount: number, status = 'marked_paid', over: Record<string, unknown> = {}) => ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: '2027-03-03T10:00:00Z', settled_at: '2027-03-03T10:00:00Z', receipt_disputed_at: null, notes: null, payment_method: null, ...over })

/** The words at the top of the screen, down to the first chart, and the signed figures of the sum. */
function top(me: string, settlements: unknown[]) {
  state.me = me
  state.expenses = room
  state.settlements = settlements
  const html = renderToStaticMarkup(<MySpendingTab trip={trip as never} />)
  const cut = html.slice(0, html.indexOf('Spending by category'))
  const text = cut.replace(/<\/(p|h2|h3|div|li)>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&middot;/g, '·').replace(/\s+/g, ' ')
  const rows = [...cut.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map((m) => {
    const spoken = /class="sr-only">([^<]*)</.exec(m[1]!)?.[1] ?? ''
    const amounts = [...m[1]!.matchAll(/£([\d,]+\.\d\d)/g)]
    return { spoken, pence: Math.round(Number(amounts[amounts.length - 1]![1]!.replace(/,/g, '')) * 100) }
  })
  const lines = rows.slice(0, -1)
  const total = lines.reduce((s, r) => s + (r.spoken === 'less' ? -r.pence : r.pence), 0)
  return { text, total, result: rows[rows.length - 1]!.pence }
}

describe('What you paid and owe', () => {
  it('sent more than owed, not confirmed: says so, and never "owed to you"', () => {
    const t = top('priya', [pay('a', 'priya', 'olivia', 150)])
    expect(t.text).toContain("You've sent £50.00 more than you owe")
    expect(t.text).not.toContain('owed to you')
    expect(t.text).toContain('You sent Olivia, not confirmed yet')
    expect(t.text).toContain('£150.00')
    expect(t.total).toBe(t.result)
    expect(t.result).toBe(5000)
  })

  it('held: who says they sent it, and would go back', () => {
    const t = top('olivia', [pay('a', 'priya', 'olivia', 150)])
    expect(t.text).toContain('Priya says they sent you £150.00')
    expect(t.text).toContain('Priya says they sent you, not confirmed yet')
    expect(t.text).toContain('Would go back')
    expect(t.text).not.toContain('you owe')
    expect(t.total).toBe(t.result)
    expect(t.result).toBe(5000)
  })

  it('confirmed and unconfirmed payments are each named', () => {
    const t = top('priya', [pay('a', 'priya', 'olivia', 30, 'confirmed'), pay('b', 'priya', 'olivia', 20)])
    expect(t.text).toContain('You owe £50.00')
    expect(t.text).toContain('You paid Olivia')
    expect(t.text).toContain('You sent Olivia, not confirmed yet')
    expect(t.total).toBe(t.result)
  })

  it('money coming in that is not confirmed is in the sum and named', () => {
    const t = top('priya', [pay('a', 'olivia', 'priya', 40)])
    expect(t.text).toContain('You owe £140.00')
    expect(t.text).toContain('Olivia says they sent you, not confirmed yet')
    expect(t.total).toBe(t.result)
  })

  it('what was paid to them and confirmed is named', () => {
    const t = top('olivia', [pay('a', 'priya', 'olivia', 30, 'confirmed')])
    expect(t.text).toContain("You're owed £70.00")
    expect(t.text).toContain('Priya paid you')
    expect(t.total).toBe(t.result)
  })

  it('nothing owed either way reads All square', () => {
    const t = top('priya', [pay('a', 'priya', 'olivia', 100, 'confirmed')])
    expect(t.text).toContain('All square')
    expect(t.result).toBe(0)
  })
})
