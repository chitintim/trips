import { describe, it, expect } from 'vitest'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { buildMoneyPositionView, visiblePairRows } from './moneyPositionView'
import { computeMoneyPosition } from './moneyPosition'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'

const USERS = ['me', 'a', 'b']
const NAMES = { me: 'Me', a: 'Sam', b: 'Raine' }
const expense = (id: string, amount: number, paidBy: string): ExpenseWithDetails =>
  ({
    id, trip_id: 't', description: id, amount, currency: 'GBP', fx_rate: null, paid_by: paidBy, status: null,
    option_id: null, booking_id: null, line_items: [], claims: [], payment_date: '2027-01-01',
    splits: USERS.map((u) => ({ user_id: u, amount: amount / 3 })),
  }) as unknown as ExpenseWithDetails
const settlement = (id: string, from: string, to: string, amount: number, status: string): Settlement =>
  ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, notes: null, payment_method: null, settled_at: null, created_at: '2027-01-02' }) as unknown as Settlement

const run = (expenses: ExpenseWithDetails[], settlements: Settlement[]) =>
  buildMoneyPositionView(explainMoneyPosition({ expenses, settlements, participantUserIds: USERS, currentUserId: 'me', baseCurrency: 'GBP', names: NAMES }))

describe('buildMoneyPositionView', () => {
  it('owing: headline says You owe and the rows add up', () => {
    const v = run([expense('e1', 300, 'a')], [])
    expect(v.headline).toBe('You owe £100.00')
    expect(v.tone).toBe('owe')
    expect(v.rows.map((r) => r.label)).toEqual(['Your share of everything', 'You owe'])
    expect(v.square).toBe(false)
  })

  it('already marked paid: never says You owe', () => {
    const v = run([expense('e1', 300, 'a')], [settlement('s1', 'me', 'a', 100, 'marked_paid')])
    expect(v.headline).toBe('£100.00 sent, waiting for Sam to confirm')
    expect(v.headline).not.toMatch(/You owe/)
    expect(v.tone).toBe('waiting')
    const [first, second] = v.sums
    expect(first!.rows.slice(-1)[0]).toMatchObject({ label: 'You owed', amount: '£100.00' })
    expect(second!.heading).toBe("With what's not confirmed yet")
    expect(second!.rows.map((r) => [r.sign, r.label, r.amount])).toEqual([['', 'You owed', '£100.00'], ['−', 'You sent Sam, not confirmed yet', '£100.00'], ['=', 'Nothing left to pay', '£0.00']])
  })

  it('part-sent: owe the rest, with the sent note', () => {
    const v = run([expense('e1', 300, 'a')], [settlement('s1', 'me', 'a', 40, 'marked_paid')])
    expect(v.headline).toBe('You owe £60.00')
    expect(v.why).toBe("That's the £100.00 you owed, less £40.00 you sent Sam.")
    expect(v.next).toBe("Sam hasn't confirmed the £40.00 yet. £60.00 is what's left once they do.")
    expect(v.sums[1]!.rows.slice(-1)[0]).toMatchObject({ label: 'You owe', amount: '£60.00' })
  })

  it('square only when truly settled', () => {
    const v = run([expense('e1', 300, 'a')], [settlement('s1', 'me', 'a', 100, 'confirmed'), settlement('s2', 'b', 'a', 100, 'confirmed')])
    expect(v.square).toBe(true)
    expect(v.headline).toBe('All square')
  })

  it("owed money with a payment waiting for you to confirm", () => {
    const v = run([expense('e1', 300, 'me')], [settlement('s1', 'a', 'me', 100, 'marked_paid')])
    expect(v.headline).toMatch(/You're owed £100.00|says they've paid you/)
    expect(v.square).toBe(false)
  })

  it('someone who left: their share and payments stay in the sums, the headline stays one clear line', () => {
    // 'b' left (not in participantUserIds) but still has a share of the dinner and owes 'a'.
    const v = buildMoneyPositionView(
      explainMoneyPosition({
        expenses: [expense('e1', 300, 'a')],
        settlements: [settlement('s1', 'b', 'a', 50, 'confirmed')],
        participantUserIds: ['me', 'a'],
        currentUserId: 'me',
        baseCurrency: 'GBP',
        names: NAMES,
      })
    )
    expect(v.headline).toMatch(/^You owe £/)
    expect(v.rows.length).toBeGreaterThan(0)
  })

  it('nothing recorded yet: square, no equation rows', () => {
    const v = run([], [])
    expect(v.square).toBe(true)
    expect(v.rows).toEqual([])
  })
})

describe('review D1/D2/D3/E1 in the view', () => {
  it('D2: frozen with a stale suggested row is not "square" and prints no suggested footnote beside it', () => {
    const v = buildMoneyPositionView(
      explainMoneyPosition({
        expenses: [expense('e1', 300, 'a')],
        settlements: [settlement('d', 'me', 'a', 100, 'confirmed'), settlement('s', 'me', 'a', 100, 'suggested')],
        participantUserIds: USERS, currentUserId: 'me', baseCurrency: 'GBP', names: NAMES, frozen: true,
      })
    )
    expect(v.square).toBe(false)
    expect(v.headline).toBe('The amounts have changed since they were frozen. Ask an organiser to bring them up to date.')
    expect(v.headline).not.toMatch(/square/)
    expect(v.footnote).toBeNull()
  })

  it('D2: square and not frozen never carries the suggested footnote', () => {
    const v = buildMoneyPositionView(
      explainMoneyPosition({
        expenses: [expense('e1', 300, 'a')],
        settlements: [settlement('d', 'me', 'a', 100, 'confirmed'), settlement('d2', 'b', 'a', 100, 'confirmed'), settlement('s', 'me', 'a', 100, 'suggested')],
        participantUserIds: USERS, currentUserId: 'me', baseCurrency: 'GBP', names: NAMES,
      })
    )
    expect(v.square).toBe(true)
    expect(v.footnote).toBeNull()
  })

  it('D1: a carried-over debt reads "From {trip}", not "Payments you received"', () => {
    const v = buildMoneyPositionView(
      explainMoneyPosition({
        expenses: [], settlements: [], participantUserIds: USERS, currentUserId: 'me', baseCurrency: 'GBP', names: NAMES,
        carryovers: [{ id: 'c', trip_id: 't', source_trip_id: 'x', from_user_id: 'me', to_user_id: 'a', amount: 20, currency: 'GBP', created_by: 'me', created_at: '2027-01-01' } as never],
        carryoverTripNames: { x: 'Sicily' },
      })
    )
    expect(v.rows.map((r) => r.label)).toContain('From Sicily: you owed Sam')
    expect(v.rows.map((r) => r.label)).not.toContain('Paid back to you')
    expect(v.headline).toBe('You owe £20.00')
  })

  it('D3: a foreign-currency marked-paid payment is listed separately with a note', () => {
    const v = buildMoneyPositionView(
      explainMoneyPosition({
        expenses: [expense('e1', 300, 'a')],
        settlements: [{ ...settlement('y', 'me', 'a', 5000, 'marked_paid'), currency: 'JPY' } as Settlement],
        participantUserIds: USERS, currentUserId: 'me', baseCurrency: 'GBP', names: NAMES,
      })
    )
    expect(v.headline).toBe('You owe £100.00')
    expect(v.foreignNote).toBe("¥5,000 sent to Sam isn't in this sum, because it's in another currency.")
  })

  it('E1: the Today chip text (this headline) never says "You owe" for money already marked paid', () => {
    const v = run([expense('e1', 300, 'a')], [settlement('s1', 'me', 'a', 100, 'marked_paid')])
    expect(v.headline).not.toMatch(/You owe/)
  })

  it('Sicily: the same payment recorded twice is counted once, warned about, and points at Settle up', () => {
    const dup = (id: string) => settlement(id, 'me', 'a', 100, 'marked_paid')
    const v = run([expense('e1', 300, 'a')], [dup('s1'), dup('s2')])
    expect(v.headline).toBe('£100.00 sent, waiting for Sam to confirm')
    expect(v.why).toBe("That's everything you owed. Two payments of £100.00 look the same, so it's counted once until that's sorted out.")
    expect(v.sums[1]!.rows.slice(-1)[0]).toMatchObject({ label: 'Nothing left to pay', amount: '£0.00' })
    expect(v.sums[0]!.rows.slice(-1)[0]).toMatchObject({ label: 'You owed', amount: '£100.00' })
    // the why line says it, so the hint row is not drawn too (141 1.3 rule 5)
    expect(v.settleHint).toBeNull()
    expect(v.settleHintLink).toBe('?open=settle')
    expect(v.tone).toBe('waiting')
  })

  it('sent exactly what is owed: unchanged, no duplicate hint', () => {
    const v = run([expense('e1', 300, 'a')], [settlement('s1', 'me', 'a', 100, 'marked_paid')])
    expect(v.headline).toBe('£100.00 sent, waiting for Sam to confirm')
    expect(v.settleHint).toBeNull()
  })

  it('overpaid with different (not duplicate) payments gets no duplicate hint', () => {
    const v = run([expense('e1', 300, 'a')], [settlement('s1', 'me', 'a', 100, 'marked_paid'), settlement('s2', 'me', 'a', 30, 'marked_paid')])
    expect(v.headline).toBe("You've sent £30.00 more than you owe")
    expect(v.settleHint).toBeNull()
  })
})

describe('buildMoneyPositionView: unclaimed receipt value', () => {
  const dinner = {
    id: 'din', trip_id: 't', description: 'Dinner at Le Bistrot', amount: 120, currency: 'GBP', fx_rate: null, paid_by: 'me',
    payment_date: '2027-01-01', ai_parsed: true, status: 'pending_allocation', option_id: null, booking_id: null, splits: [],
    allocation_link: { code: 'abc123' },
    line_items: [
      { id: 'a', quantity: 1, total_amount: 72 },
      { id: 'b', quantity: 1, total_amount: 48 },
    ],
    claims: [{ id: 'c1', line_item_id: 'a', user_id: 'a', quantity_claimed: 1, amount_owed: 72 }],
  } as unknown as ExpenseWithDetails

  it('the payer gets the notice with a link per receipt and a memo row inside the share', () => {
    const v = run([dinner], [])
    expect(v.unclaimedNotice?.text).toBe('Nobody has picked £48.00 of what you paid for. It counts as yours until somebody does.')
    expect(v.unclaimedNotice?.receipts).toEqual([{ key: 'din', label: 'Dinner at Le Bistrot', amount: '£48.00', claimCode: 'abc123' }])
    expect(v.rows.find((r) => r.key === 'share')?.note).toBe('£48.00 of that is receipts nobody has picked from yet. They count as yours for now.')
    expect(v.headline).toBe("You're owed £72.00")
  })

  it('someone else on the receipt sees no notice', () => {
    const v = buildMoneyPositionView(explainMoneyPosition({ expenses: [dinner], settlements: [], participantUserIds: USERS, currentUserId: 'a', baseCurrency: 'GBP', names: NAMES }))
    expect(v.unclaimedNotice).toBeNull()
    expect(v.rows.find((r) => r.key === 'share')?.note).toBeUndefined()
  })
})

describe('visiblePairRows (frozen, all square)', () => {
  // a paid 30 for b, b paid 30 for c, c paid 30 for a: everyone nets to 0, but the direct pairs are 30 each way.
  const mkE = (id: string, paidBy: string, forUser: string) =>
    ({ id, trip_id: 't', description: id, amount: 30, currency: 'GBP', fx_rate: null, paid_by: paidBy, payment_date: '2026-09-01', ai_parsed: false, status: null, line_items: [], claims: [], splits: [{ user_id: forUser, amount: 30 }] }) as unknown as ExpenseWithDetails
  const EXPENSES = [mkE('e1', 'a', 'b'), mkE('e2', 'b', 'c'), mkE('e3', 'c', 'a')]
  const IDS = ['a', 'b', 'c']
  const position = computeMoneyPosition(EXPENSES, [], IDS, 'a', 'GBP')

  it('the fixture really has big pair rows under a zero balance', () => {
    expect(position.kind).toBe('settled')
    expect(position.perPerson.some((r) => Math.abs(r.netMinor) === 3000)).toBe(true)
  })
  it('a frozen, square trip lists none of them', () => {
    expect(visiblePairRows(position.perPerson, { frozen: true, square: true, toleranceMinor: 0 })).toEqual([])
  })
  it('an unfrozen trip, or one that is not square, still lists them', () => {
    expect(visiblePairRows(position.perPerson, { frozen: false, square: true, toleranceMinor: 0 })).toEqual(position.perPerson)
    expect(visiblePairRows(position.perPerson, { frozen: true, square: false, toleranceMinor: 0 })).toEqual(position.perPerson)
  })
})

describe('who has said they paid: the verb agrees', () => {
  const why = (from: string[]) => run([expense('e1', 300, 'me')], from.map((f, i) => settlement(`s${i}`, f, 'me', 50 + i, 'marked_paid'))).why

  it('one person says', () => expect(why(['a'])).toBe("That's the £200.00 you were owed, less £50.00 Sam says they sent you."))
  it('several payments are said one by one', () => expect(why(['a', 'b'])).toBe('Before these, you were owed £200.00. Sam says they sent you £50.00, not confirmed yet. Raine says they sent you £51.00, not confirmed yet.'))
  it('several people who have not received say', () => {
    const disputed = (id: string, to: string) => ({ ...settlement(id, 'me', to, 20, 'marked_paid'), receipt_disputed_at: '2027-01-03' }) as unknown as Settlement
    const v = run([expense('e1', 300, 'a')], [disputed('s1', 'a'), disputed('s2', 'b')])
    expect(v.note).toContain("Sam says it hasn't arrived.")
    expect(v.note).toContain("Raine says it hasn't arrived.")
  })
})
