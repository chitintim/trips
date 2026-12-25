import { describe, it, expect } from 'vitest'
import { explainMoneyPosition } from './moneyEquation'
import { computeMoneyPosition } from '../../features/expenses/money-space/moneyPosition'
import type { ExpenseWithDetails } from '../queries/useExpenses'
import type { Settlement } from '../queries/useSettlements'
import type { SettlementCarryover } from '../queries/useSettlements'

// Sicily-shaped fixture: I fronted the villa and cars (£11,563.80), my share of the
// trip is £5,719.28, and others have already paid me back £10,543.13 -> I owe £4,698.61.
const ME = 'me'
const ALEX = 'alex'
const BEN = 'ben'
const NAMES = { [ME]: 'Tim', [ALEX]: 'Alex', [BEN]: 'Ben' }
const PEOPLE = [ME, ALEX, BEN]

const villa = {
  id: 'villa',
  trip_id: 't',
  description: 'Villa and cars',
  amount: 11563.8,
  currency: 'GBP',
  fx_rate: null,
  paid_by: ME,
  payment_date: '2026-09-01',
  ai_parsed: false,
  status: null,
  line_items: [],
  claims: [],
  splits: [
    { user_id: ME, amount: 5719.28 },
    { user_id: ALEX, amount: 3000 },
    { user_id: BEN, amount: 2844.52 },
  ],
} as unknown as ExpenseWithDetails

function pay(id: string, from: string, to: string, amount: number, status: string): Settlement {
  return { id, trip_id: 't', from_user_id: from, to_user_id: to, amount, status, currency: 'GBP', settled_at: '2026-09-10T00:00:00Z', created_at: '2026-09-10T00:00:00Z', notes: null, payment_method: null, created_by: from } as unknown as Settlement
}

const confirmedBack = [pay('r1', ALEX, ME, 5000, 'confirmed'), pay('r2', BEN, ME, 5543.13, 'confirmed')]

function explain(settlements: Settlement[]) {
  return explainMoneyPosition({ expenses: [villa], settlements, participantUserIds: PEOPLE, currentUserId: ME, baseCurrency: 'GBP', names: NAMES })
}

describe('explainMoneyPosition: Sicily', () => {
  it('spells the arithmetic out', () => {
    const eq = explain(confirmedBack)
    expect(eq.paid).toBe(11563.8)
    expect(eq.share).toBe(5719.28)
    expect(eq.receivedConfirmed).toBe(10543.13)
    expect(eq.sentConfirmed).toBe(0)
    expect(eq.net).toBe(-4698.61)
    expect(eq.kind).toBe('owe')
    expect(eq.terms.map((t) => [t.key, t.sign, t.amount])).toEqual([
      ['paid', '+', 11563.8],
      ['share', '−', 5719.28],
      ['received', '−', 10543.13],
    ])
    expect(eq.equationText).toBe('You paid £11,563.80 − your share £5,719.28 − paid back to you £10,543.13 = you owe £4,698.61')
    expect(eq.headline).toEqual({ kind: 'owe', amount: 4698.61, text: 'You owe £4,698.61', why: null, next: null })
  })

  it('agrees with the existing money position headline', () => {
    const pos = computeMoneyPosition([villa], confirmedBack, PEOPLE, ME, 'GBP')
    const eq = explain(confirmedBack)
    expect(eq.kind).toBe(pos.kind)
    expect(eq.ledgerAmount).toBe(pos.amount)
  })

  it('money already marked paid is NOT in the "You owe" headline', () => {
    const eq = explain([...confirmedBack, pay('p1', ME, ALEX, 2000, 'marked_paid'), pay('p2', ME, BEN, 1000, 'marked_paid')])
    expect(eq.ledgerAmount).toBe(4698.61)
    expect(eq.sentWaiting).toBe(3000)
    expect(eq.remainingToPay).toBe(1698.61)
    expect(eq.headline.kind).toBe('owe')
    expect(eq.headline.text).toBe('You owe £1,698.61')
    expect(eq.headline.why).toBe('Before these, you owed £4,698.61. You sent Alex £2,000.00, not confirmed yet. You sent Ben £1,000.00, not confirmed yet.')
    // the confirmed arithmetic is unchanged
    expect(eq.net).toBe(-4698.61)
  })

  it('everything sent: "£X sent — waiting for <name> to confirm"', () => {
    const eq = explain([...confirmedBack, pay('p1', ME, ALEX, 4698.61, 'marked_paid')])
    expect(eq.remainingToPay).toBe(0)
    expect(eq.headline).toEqual({
      kind: 'sent_waiting',
      amount: 4698.61,
      text: '£4,698.61 sent to Alex, not confirmed yet',
      why: "That's everything you owed.",
      next: null,
    })
    expect(eq.headline.text).not.toMatch(/You owe/)
  })

  it('splits payments by status', () => {
    const eq = explain([...confirmedBack, pay('p1', ME, ALEX, 2000, 'marked_paid'), pay('p2', ME, BEN, 500, 'suggested'), pay('p3', BEN, ME, 100, 'suggested')])
    expect(eq.sentPayments.map((p) => [p.counterpartyName, p.status, p.amount])).toEqual([
      ['Alex', 'marked_paid', 2000],
      ['Ben', 'suggested', 500],
    ])
    expect(eq.receivedPayments.filter((p) => p.status === 'confirmed').map((p) => p.counterpartyName)).toEqual(['Alex', 'Ben'])
    expect(eq.sentSuggested).toBe(500)
    expect(eq.receivedSuggested).toBe(100)
    // suggested rows are not money: balance unchanged
    expect(eq.net).toBe(-4698.61)
  })

  it('a confirmed payment I sent is a "+" term and shrinks the debt', () => {
    const eq = explain([...confirmedBack, pay('p1', ME, ALEX, 1000, 'confirmed')])
    expect(eq.terms.find((t) => t.key === 'sent')).toMatchObject({ sign: '+', amount: 1000 })
    expect(eq.net).toBe(-3698.61)
    expect(eq.headline.text).toBe('You owe £3,698.61')
    expect(eq.equationText).toBe('You paid £11,563.80 − your share £5,719.28 + you paid back £1,000.00 − paid back to you £10,543.13 = you owe £3,698.61')
  })
})

describe('explainMoneyPosition: being owed', () => {
  // Alex's view: Alex owes me, so from Alex's side Alex owes. From MY side before anyone paid back I'm owed.
  it('"owed" with someone saying they paid you: confirm receipt', () => {
    const eq = explain([pay('r', ALEX, ME, 3000, 'marked_paid')])
    expect(eq.kind).toBe('owed')
    expect(eq.ledgerAmount).toBe(5844.52)
    expect(eq.receivedWaiting).toBe(3000)
    expect(eq.remainingToReceive).toBe(2844.52)
    expect(eq.headline.text).toBe("You're owed £2,844.52")
    expect(eq.headline.why).toBe("That's the £5,844.52 you were owed, less £3,000.00 Alex says they sent you.")
  })
  it('all of it reported paid: confirm receipt headline', () => {
    const eq = explain([pay('r', ALEX, ME, 3000, 'marked_paid'), pay('r2', BEN, ME, 2844.52, 'marked_paid')])
    expect(eq.headline.kind).toBe('confirm_receipt')
    expect(eq.headline.text).toBe('Alex and Ben say they sent you £5,844.52')
  })
  it('settled', () => {
    const eq = explain([pay('r', ALEX, ME, 3000, 'confirmed'), pay('r2', BEN, ME, 2844.52, 'confirmed')])
    expect(eq.kind).toBe('settled')
    // the ledger: paid 11563.80 - share 5719.28 - received 5844.52 = 0
    expect(eq.net).toBe(0)
    expect(eq.headline).toEqual({ kind: 'settled', amount: 0, text: 'All square', why: null, next: null })
  })
})

// ---------------------------------------------------------------------------
// Phase 3 review regressions
// ---------------------------------------------------------------------------

const dinner = {
  id: 'dinner',
  trip_id: 't',
  description: 'Dinner',
  amount: 300,
  currency: 'GBP',
  fx_rate: null,
  paid_by: ALEX,
  payment_date: '2026-09-01',
  ai_parsed: false,
  status: null,
  line_items: [],
  claims: [],
  splits: PEOPLE.map((u) => ({ user_id: u, amount: 100 })),
} as unknown as ExpenseWithDetails

function carry(id: string, from: string, to: string, amount: number): SettlementCarryover {
  return { id, trip_id: 't', source_trip_id: 'sicily', from_user_id: from, to_user_id: to, amount, currency: 'GBP', created_by: from, created_at: '2026-09-01T00:00:00Z' } as unknown as SettlementCarryover
}

describe('D1: carryovers are described as carryovers, never as payments', () => {
  it('a debt carried in is a "from <trip>" term, not "paid back to you"', () => {
    const eq = explainMoneyPosition({
      expenses: [], settlements: [], participantUserIds: PEOPLE, currentUserId: ME, baseCurrency: 'GBP', names: NAMES,
      carryovers: [carry('c1', ME, ALEX, 20)], carryoverTripNames: { sicily: 'Sicily' },
    })
    expect(eq.net).toBe(-20)
    expect(eq.receivedConfirmed).toBe(0)
    expect(eq.sentConfirmed).toBe(0)
    expect(eq.carriedOver).toEqual([{ id: 'c1', tripLabel: 'Sicily', amount: 20, direction: 'owed_by_you', otherPartyName: 'Alex' }])
    expect(eq.terms.map((t) => [t.key, t.label, t.sign, t.amount])).toContainEqual(['carried', 'from Sicily', '−', 20])
    expect(eq.equationText).toContain('− from Sicily £20.00')
    expect(eq.equationText).not.toContain('paid back to you')
    expect(eq.headline.text).toBe('You owe £20.00')
  })
  it('a credit carried in is a plus term; the identity still holds with real payments alongside', () => {
    const eq = explainMoneyPosition({
      expenses: [dinner], settlements: [pay('p', ME, ALEX, 30, 'confirmed')], participantUserIds: PEOPLE, currentUserId: ME, baseCurrency: 'GBP', names: NAMES,
      carryovers: [carry('c2', ALEX, ME, 15)],
    })
    expect(eq.carriedOver[0]).toMatchObject({ direction: 'owed_to_you', tripLabel: 'another trip', amount: 15 })
    expect(eq.sentConfirmed).toBe(30)
    const signed = eq.terms.reduce((acc, t) => acc + (t.sign === '+' ? t.amount : -t.amount), 0)
    expect(Math.round(signed * 100) / 100).toBe(eq.net)
  })
})

describe('D2: a frozen trip cannot be square while suggested payments from you exist', () => {
  // Alex paid £300 dinner, I owe £100; a direct payment of £100 landed AFTER the freeze, so the live ledger is square,
  // yet the frozen suggested row ("Pay Alex £100") is still there and so is the pay to-do.
  const settlements = [pay('direct', ME, ALEX, 100, 'confirmed'), pay('sug', ME, ALEX, 100, 'suggested')]
  const input = { expenses: [dinner], settlements, participantUserIds: PEOPLE, currentUserId: ME, baseCurrency: 'GBP', names: NAMES }
  it('says the balances changed instead of square', () => {
    const eq = explainMoneyPosition({ ...input, frozen: true })
    expect(eq.kind).toBe('settled')
    expect(eq.stale).toBe(true)
    expect(eq.headline.kind).toBe('stale')
    expect(eq.headline.text).toBe('The amounts have changed since they were frozen. Ask an organiser to bring them up to date.')
  })
  it('who reads it decides what it says (141 M106, M107)', () => {
    const read = (frozenReader: { organiser: boolean; byViewer: boolean; ask: string | null }) => explainMoneyPosition({ ...input, frozen: true, frozenReader }).headline.text
    expect(read({ organiser: true, byViewer: true, ask: null })).toBe('The amounts have changed since you froze them. Unfreeze, then freeze again to bring them up to date.')
    expect(read({ organiser: true, byViewer: false, ask: 'Olivia' })).toBe('The amounts have changed since they were frozen. Unfreeze, then freeze again to bring them up to date.')
    expect(read({ organiser: false, byViewer: false, ask: 'Olivia' })).toBe('The amounts have changed since they were frozen. Ask Olivia to bring them up to date.')
  })
  it('inputs still loading or refetching: no stale claim, and the headline falls back to the plain ledger', () => {
    const loading = explainMoneyPosition({ ...input, frozen: true, inputsSettled: false })
    expect(loading.stale).toBe(false)
    expect(loading.headline.kind).toBe('settled')
    expect(loading.headline.text).not.toContain('changed since they were frozen')
    const partial = explainMoneyPosition({ ...input, settlements: [pay('part', ME, ALEX, 40, 'confirmed'), pay('sug', ME, ALEX, 100, 'suggested')], frozen: true, inputsSettled: false })
    expect(partial.headline.stale ?? null).toBeNull()
  })
  it('the same inputs once everything has loaded do show it', () => {
    expect(explainMoneyPosition({ ...input, frozen: true, inputsSettled: true }).stale).toBe(true)
  })
  it('not frozen: the suggested rows mean nothing and nothing is stale', () => {
    const eq = explainMoneyPosition({ ...input, frozen: false })
    expect(eq.stale).toBe(false)
    expect(eq.headline.kind).toBe('settled')
  })
  it('frozen and consistent (the suggested row is exactly what you owe): the normal owe headline', () => {
    const eq = explainMoneyPosition({ ...input, settlements: [pay('sug', ME, ALEX, 100, 'suggested')], frozen: true })
    expect(eq.stale).toBe(false)
    expect(eq.headline).toMatchObject({ kind: 'owe', text: 'You owe £100.00' })
  })
  it('frozen, you owe less than the suggested row: the owe headline carries the stale note', () => {
    const eq = explainMoneyPosition({ ...input, settlements: [pay('part', ME, ALEX, 40, 'confirmed'), pay('sug', ME, ALEX, 100, 'suggested')], frozen: true })
    expect(eq.headline.text).toBe('You owe £60.00')
    expect(eq.headline.stale).toBe('The amounts have changed since they were frozen. Ask an organiser to bring them up to date.')
  })
})

describe('D3/E3: money in another currency is never read 1:1', () => {
  const yen = { ...pay('yen', ME, ALEX, 5000, 'marked_paid'), currency: 'JPY' } as Settlement
  const base = { expenses: [dinner], settlements: [yen], participantUserIds: PEOPLE, currentUserId: ME, baseCurrency: 'GBP', names: NAMES }
  it('without a rate it is excluded from the arithmetic and listed (as the to-dos engine does)', () => {
    const eq = explainMoneyPosition(base)
    expect(eq.sentWaiting).toBe(0)
    expect(eq.remainingToPay).toBe(100)
    expect(eq.headline.text).toBe('You owe £100.00')
    expect(eq.headline.why).toBeNull()
    expect(eq.excludedForeign.map((p) => p.id)).toEqual(['yen'])
  })
  it('is in no figure, only listed (review 115 section 1.2: the trip’s currency only)', () => {
    const eq = explainMoneyPosition(base)
    expect([eq.position, eq.remainingToPay, eq.receivedWaiting]).toEqual([-100, 100, 0])
  })

  // Changed on purpose by review 115: two payments that look like the same one count once, so this is no longer an overpayment.
  it('Sicily: the same payment sent twice is counted once, and warned about', () => {
    const rows = [pay('d1', ME, ALEX, 2349.3, 'marked_paid'), pay('d2', ME, ALEX, 2349.3, 'marked_paid')]
    const eq = explainMoneyPosition({ expenses: [villa], settlements: [...confirmedBack, ...rows], participantUserIds: PEOPLE, currentUserId: ME, baseCurrency: 'GBP', names: NAMES })
    expect(eq.ledgerAmount).toBeCloseTo(4698.61, 2)
    expect(eq.sentWaiting).toBe(2349.3)
    expect(eq.hasDuplicatePayments).toBe(true)
    expect(eq.headline).toEqual({ kind: 'owe', amount: 2349.31, text: 'You owe £2,349.31', why: "That's the £4,698.61 you owed, less £2,349.30 you sent Alex. Two payments of £2,349.30 look the same, so only one is counted until that's sorted out.", next: "If you sent both, £0.01 is left once Alex confirms them. If you sent one, take the other back in Settle up." })
  })

  it('sent beyond the debt by payments that are not look-alikes is an overpayment', () => {
    const rows = [pay('d1', ME, ALEX, 4698.61, 'marked_paid'), pay('d2', ME, BEN, 100, 'marked_paid')]
    const eq = explainMoneyPosition({ expenses: [villa], settlements: [...confirmedBack, ...rows], participantUserIds: PEOPLE, currentUserId: ME, baseCurrency: 'GBP', names: NAMES })
    expect(eq.headline).toMatchObject({ kind: 'overpaid', amount: 100, text: "You've sent £100.00 more than you owe" })
    expect(eq.hasDuplicatePayments).toBe(false)
  })
})

describe('explainMoneyPosition: a payment the receiver says has not arrived', () => {
  const disputed = (p: Settlement): Settlement => ({ ...p, receipt_disputed_at: '2026-09-11T00:00:00Z' }) as Settlement
  it('still counts as sent and waiting, but the note says it has not arrived', () => {
    const eq = explain([...confirmedBack, disputed(pay('p1', ME, ALEX, 2000, 'marked_paid'))])
    expect(eq.sentWaiting).toBe(2000)
    expect(eq.remainingToPay).toBe(2698.61)
    expect(eq.headline.kind).toBe('owe')
    expect(eq.headline.why).toBe("That's the £4,698.61 you owed, less £2,000.00 you sent Alex. Alex says it hasn't arrived.")
  })
  it('receiver side reads "You said ... hasn\'t arrived"', () => {
    const eq = explain([disputed(pay('r', ALEX, ME, 3000, 'marked_paid'))])
    expect(eq.receivedWaiting).toBe(3000)
    expect(eq.headline.why).toBe("That's the £5,844.52 you were owed, less £3,000.00 you said hasn't arrived.")
  })
  it('mixed: undisputed and disputed notes are both shown', () => {
    const eq = explain([disputed(pay('r', ALEX, ME, 3000, 'marked_paid')), pay('r2', BEN, ME, 1000, 'marked_paid')])
    expect(eq.headline.why).toBe('Before these, you were owed £5,844.52. Alex says they sent you £3,000.00, not confirmed yet. Ben says they sent you £1,000.00, not confirmed yet.')
  })
  it('a stale flag on a confirmed or suggested row changes nothing', () => {
    const a = explain([...confirmedBack, pay('p1', ME, ALEX, 2000, 'marked_paid')])
    const b = explain([...confirmedBack, { ...pay('p1', ME, ALEX, 2000, 'marked_paid') }])
    expect(b.headline).toEqual(a.headline)
    const c = explain([...confirmedBack, disputed(pay('p1', ME, ALEX, 2000, 'suggested'))])
    expect(c.sentPayments[0].disputed).toBe(false)
  })
})

describe('explainMoneyPosition: unclaimed receipt value', () => {
  const lines = [
    { id: 'steak', quantity: 1, total_amount: 24 },
    { id: 'wine', quantity: 1, total_amount: 36 },
    { id: 'dessert', quantity: 1, total_amount: 12 },
    { id: 'mains', quantity: 1, total_amount: 48 },
  ]
  const dinner = {
    id: 'din', trip_id: 't', description: 'Dinner at Le Bistrot', amount: 120, currency: 'GBP', fx_rate: null, paid_by: ME,
    payment_date: '2026-09-01', ai_parsed: true, status: 'pending_allocation', line_items: lines, splits: [],
    allocation_link: { code: 'abc123' },
    claims: [
      { id: 'c1', line_item_id: 'steak', user_id: ALEX, quantity_claimed: 1, amount_owed: 24 },
      { id: 'c2', line_item_id: 'mains', user_id: ME, quantity_claimed: 1, amount_owed: 48 },
    ],
  } as unknown as ExpenseWithDetails
  const run = (who: string) => explainMoneyPosition({ expenses: [dinner], settlements: [], participantUserIds: PEOPLE, currentUserId: who, baseCurrency: 'GBP', names: NAMES })

  it('the payer sees the unclaimed value, counted inside their own share (never a second cost)', () => {
    const eq = run(ME)
    expect(eq.unclaimed).toMatchObject({ amount: 48, pendingInShare: 48 })
    expect(eq.unclaimed?.receipts).toEqual([{ expenseId: 'din', description: 'Dinner at Le Bistrot', amount: 48, currency: 'GBP', claimCode: 'abc123' }])
    expect(eq.paid).toBe(120)
    expect(eq.share).toBe(96) // 48 claimed + 48 pending: not 144
    expect(eq.net).toBe(24) // exactly what Alex owes
    expect(eq.kind).toBe('owed')
  })

  it('other people see nothing extra', () => {
    expect(run(ALEX).unclaimed).toBeNull()
    expect(run(BEN).unclaimed).toBeNull()
    expect(run(ALEX).net).toBe(-24)
  })
})

describe('a trip frozen before the one ledger rule (pennies of drift) is settled once the frozen payments are confirmed', () => {
  // EUR 10.00 at 0.8333 three ways: the old maths froze b and c at 2.77 each; the exact rule says b owes 2.78.
  const e = {
    id: 'e', trip_id: 't', description: 'Dinner', amount: 10, currency: 'EUR', fx_rate: 0.8333, paid_by: 'a', payment_date: '2026-09-01', ai_parsed: false, status: null, line_items: [], claims: [],
    splits: [{ user_id: 'a', amount: 3.34 }, { user_id: 'b', amount: 3.33 }, { user_id: 'c', amount: 3.33 }],
  } as unknown as ExpenseWithDetails
  const paid = [pay('p1', 'b', 'a', 2.77, 'confirmed'), pay('p2', 'c', 'a', 2.77, 'confirmed')]
  const input = { expenses: [e], settlements: paid, participantUserIds: ['a', 'b', 'c'], currentUserId: 'b', baseCurrency: 'GBP' }
  it('frozen: b paid 2.77 as frozen and is square, not "owes £0.01"', () => {
    const eq = explainMoneyPosition({ ...input, frozen: true })
    expect(eq.kind).toBe('settled')
    expect(eq.headline.text).toBe('All square')
  })
  it('not frozen: the exact rule applies and b still owes the penny', () => {
    expect(explainMoneyPosition({ ...input, frozen: false }).kind).toBe('owe')
  })
  it('frozen with a payment still to make is never square', () => {
    const eq = explainMoneyPosition({ ...input, settlements: [pay('p2', 'c', 'a', 2.77, 'confirmed'), pay('s1', 'b', 'a', 2.77, 'suggested')], frozen: true })
    expect(eq.kind).not.toBe('settled')
  })
})

describe('the headline carries the words of review 141', () => {
  it('headline, why and what next for a part sent', () => {
    const eq = explain([...confirmedBack, pay('p1', ME, ALEX, 2000, 'marked_paid')])
    expect(eq.headline.text).toBe('You owe £2,698.61')
    expect(eq.headline.why).toBe("That's the £4,698.61 you owed, less £2,000.00 you sent Alex.")
    expect(eq.headline.next).toBe("Alex hasn't confirmed the £2,000.00 yet. £2,698.61 is what's left once they do.")
  })
  it('nothing waiting: the figure alone', () => {
    expect(explain(confirmedBack).headline).toMatchObject({ text: 'You owe £4,698.61', why: null, next: null })
  })
  it('a payment to confirm is said as sent', () => {
    const eq = explain([pay('p1', ALEX, ME, 3000, 'marked_paid'), pay('p2', BEN, ME, 2844.52, 'marked_paid')])
    expect(eq.headline.text).toBe('Alex and Ben say they sent you £5,844.52')
    expect(eq.headline.why).toBe('Before these, you were owed £5,844.52. Alex says they sent you £3,000.00, not confirmed yet. Ben says they sent you £2,844.52, not confirmed yet.')
  })
})
