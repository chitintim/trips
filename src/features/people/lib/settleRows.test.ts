import { describe, expect, it } from 'vitest'
import { settleRows } from './settleRows'
import { myPayments } from '../../expenses/money-space/myPayments'

const who = (id: string, name: string, active = true) => ({ user_id: id, active, user: { id, full_name: name } }) as never
const expense = (id: string, paid_by: string, amount: number, among: string[]) =>
  ({ id, trip_id: 't', paid_by, amount, currency: 'GBP', fx_rate: null, splits: among.map((user_id) => ({ user_id, amount: amount / among.length })), line_items: [], claims: [], ai_parsed: false, status: 'confirmed' }) as never

describe('who pays whom, as Settle up lists it, with names', () => {
  const input = {
    expenses: [expense('e1', 'a', 30, ['a', 'b', 'c'])],
    settlements: [],
    carryovers: [],
    active: [who('a', 'Ann Able'), who('b', 'Bob Best')],
    all: [who('a', 'Ann Able'), who('b', 'Bob Best'), who('c', 'Cat Cole', false)],
    baseCurrency: 'GBP',
    frozen: false,
  }

  it('names somebody who has left by their name', () => {
    const rows = settleRows(input)
    expect(rows.map((r) => `${r.fromName} pays ${r.toName} ${r.minor}`).sort()).toEqual(['Bob pays Ann 1000', 'Cat pays Ann 1000'])
  })

  it('is each person’s own rows on Money', () => {
    for (const me of ['a', 'b', 'c']) {
      expect(settleRows(input).filter((r) => r.from === me || r.to === me).length).toBe(myPayments({ ...input, me }).length)
    }
  })

  it('is the listed rows once frozen', () => {
    const settlements = [{ id: 's', trip_id: 't', from_user_id: 'b', to_user_id: 'a', amount: 7, currency: 'GBP', status: 'suggested' }] as never
    expect(settleRows({ ...input, settlements, frozen: true }).map((r) => r.minor)).toEqual([700])
  })
})
