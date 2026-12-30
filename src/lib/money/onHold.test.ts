/**
 * On hold with two or more look-alike questions open at once (review 181 ruling 4): the fixed cases of
 * supabase/functions/_shared/money/onHoldCases.json, which the server reads too (onHold.test.ts beside it).
 */
import { describe, expect, it } from 'vitest'
import cases from '../../../supabase/functions/_shared/money/onHoldCases.json'
import { payGate } from './payGate'
import type { PositionInput } from './position'

type Case = (typeof cases.cases)[number] & { frozen?: boolean; listed?: (string | number)[][] }

function input({ expenses, payments, listed = [], frozen = false }: Case): PositionInput {
  const row = (id: string, from: string, to: string, amount: number, status: string, at: string) => ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: at, settled_at: null, receipt_disputed_at: null })
  return {
    participantIds: cases.people,
    baseCurrency: 'GBP',
    frozen,
    expenses: (expenses as [string, string, number][]).map(([payer, debtor, amount], i) => ({ id: `e${i}`, description: 'x', amount, currency: 'GBP', fx_rate: null, paid_by: payer, status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: [{ user_id: debtor, amount }] })) as never,
    settlements: [
      ...(payments as [string, string, number, number, number?][]).flatMap(([from, to, amount, n, confirmed = 0], g) =>
        Array.from({ length: n }, (_, i) => row(`p${g}-${i}`, from, to, amount, i < confirmed ? 'confirmed' : 'marked_paid', `2027-03-08T00:${String(i).padStart(2, '0')}:00.000Z`))
      ),
      ...(listed as [string, string, number][]).map(([from, to, amount], i) => row(`l${i}`, from, to, amount, 'suggested', '2027-03-09T00:00:00.000Z')),
    ] as never,
  }
}

const said = (c: Case, me: string): string => {
  const gate = payGate(input(c), me)
  if (gate.kind === 'onHold') return 'hold'
  return gate.kind === 'pay' ? `pay ${gate.rows.map((r) => `${r.to}:${r.minor}`).sort().join(' ')}` : gate.kind
}

describe('on hold with several questions open', () => {
  it.each(cases.cases as Case[])('$name', (c) => {
    for (const [me, want] of Object.entries(c.expect)) expect(said(c, me), me).toBe(want)
  })

  it('names a question that only together with another holds them', () => {
    const gate = payGate(input(cases.cases[0] as Case), 'd')
    expect(gate.kind === 'onHold' && [gate.hold.count, gate.hold.to, gate.answeredBy]).toEqual([2, 'a', 'a'])
  })
})
