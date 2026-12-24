/** The states of the one-answer check (e2e/design/one-answer.pw.ts): the design trip, or Priya owing Olivia £100.00 and something on top. */
import type { MockBackend } from './mock'
import { D, NOW, P, at } from './fixtures/design/db'
import type { Db, Row } from './fixtures'

export interface Case {
  id: string
  what: string
  arrange: (db: Db) => void
}

/** One chalet deposit of £200.00 that Olivia paid for herself and Priya; nothing else on the trip. */
function chalet(db: Db) {
  const expense = db.expenses.find((e) => e.id === D.expVilla)!
  db.expenses = [...db.expenses.filter((e) => e.trip_id !== D.japow), Object.assign(expense, { paid_by: P.olivia, amount: 200, base_currency_amount: 200, description: 'Chalet deposit', receipt_url: null })]
  db.expense_splits = [
    ...db.expense_splits.filter((s) => db.expenses.some((e) => e.id === s.expense_id && e.trip_id !== D.japow)),
    ...[P.olivia, P.priya].map((user_id, i) => ({ id: `split-${i}`, expense_id: expense.id, user_id, amount: 100, base_currency_amount: 100, percentage: null, shares: null, split_type: 'equal', created_at: at(-2) })),
  ]
  db.expense_line_items = []
  db.expense_item_claims = []
  db.expense_allocation_links = []
  db.settlement_carryovers = []
  db.settlements = db.settlements.filter((s) => s.trip_id !== D.japow)
  db.bookings = db.bookings.map((b) => ({ ...b, expense_id: null }))
}
const payment = (id: string, from: string, to: string, amount: number, status = 'marked_paid'): Row => ({
  id, trip_id: D.japow, from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, notes: null, payment_method: 'bank', recorded_adhoc: true,
  receipt_disputed_at: null, last_retracted_at: null, settled_at: at(-0.1), created_at: at(-0.1), created_by: from,
})
const simple = (more: (db: Db) => void = () => {}) => (db: Db) => {
  chalet(db)
  more(db)
}

export const CASES: Case[] = [
  { id: 'design-trip', what: 'the design trip: Priya owes, Olivia is owed, and somebody else has a payment waiting', arrange: () => {} },
  { id: 'square', what: 'square: Priya paid £100.00 and Olivia confirmed it', arrange: simple((db) => db.settlements.push(payment('w-done', P.priya, P.olivia, 100, 'confirmed'))) },
  {
    id: 'frozen',
    what: 'balances frozen, one payment of £100.00 listed',
    arrange: simple((db) => {
      const list = [{ from: P.priya, to: P.olivia, amount: 100 }]
      Object.assign(db.trips.find((t) => t.id === D.japow)!, { settlement_snapshot: { transactions: list, balances: [], created_at: at(-0.2) }, settlement_snapshot_at: at(-0.2), settlement_snapshot_by: P.olivia })
      db.settlements.push({ ...payment('w-frozen', P.priya, P.olivia, 100, 'suggested'), recorded_adhoc: false, settled_at: null })
    }),
  },
  { id: 'waiting', what: 'Priya says she sent £40.00, not confirmed yet', arrange: simple((db) => db.settlements.push(payment('w-part', P.priya, P.olivia, 40))) },
  { id: 'reverse', what: 'Olivia says she sent Priya £40.00, not confirmed yet', arrange: simple((db) => db.settlements.push(payment('w-reverse', P.olivia, P.priya, 40))) },
  { id: 'too-much', what: 'Priya says she sent £150.00, more than the £100.00', arrange: simple((db) => db.settlements.push(payment('w-much', P.priya, P.olivia, 150))) },
  { id: 'look-alike', what: "Priya's £30.00 is written down twice", arrange: simple((db) => db.settlements.push(payment('w-one', P.priya, P.olivia, 30), payment('w-two', P.priya, P.olivia, 30))) },
]

/** The trip under way, or finished, so Today has its money card. */
export function japow(mock: MockBackend, c: Case, when: 'during' | 'after') {
  const day = (n: number) => new Date(Date.parse(NOW) + n * 86_400_000).toISOString().slice(0, 10)
  Object.assign(
    mock.db.trips.find((t) => t.id === D.japow)!,
    when === 'during' ? { status: 'trip_ongoing', start_date: day(-2), end_date: day(5) } : { status: 'trip_completed', start_date: day(-12), end_date: day(-5) }
  )
  c.arrange(mock.db)
}
