// Security review 117, M2: somebody who was only ADDED to a trip (trip_joins has no row for them: emails_held_back) gets no email arising from it. Fake database, fake sender, .invalid addresses.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { sendPaidNotice, type SupabaseClient as PaymentDb } from '../_shared/paymentNoticeSend.ts'
import { sendReceiptResultNotice, sendReceiptTableNotice, type SupabaseClient as ReceiptDb } from '../_shared/receiptNoticeSend.ts'
import { loadHeldBack } from '../_shared/heldBack.ts'
import { baseTrip, KAI, MIA, notifications, person, SAM, TRIP, user, world } from './scenario.ts'
import { FakeDb, FakeSender } from './testing.ts'

const heldBack = (db: FakeDb, ...people: string[]) => {
  db.rpcs.emails_held_back = (args) => {
    const trips = args.p_trip_ids as string[]
    return people.filter(() => trips.includes(TRIP)).map((u) => `${TRIP}:${u}`)
  }
}

Deno.test('who is held back: the pairs the database names; nobody on a database without the function; any other failure stops the send', async () => {
  const db = new FakeDb()
  assertEquals((await loadHeldBack(db, [TRIP]))(TRIP, KAI), false)
  heldBack(db, KAI)
  const held = await loadHeldBack(db, [TRIP])
  assertEquals([held(TRIP, KAI), held(TRIP, MIA), held('other', KAI)], [true, false, false])
  for (const rpc of [() => Promise.resolve({ data: null, error: { code: '57014', message: 'timeout' } }), () => Promise.resolve({ data: { not: 'a list' }, error: null })]) {
    let failed = false
    try { await loadHeldBack({ rpc }, [TRIP]) } catch { failed = true }
    assert(failed)
  }
})

Deno.test('the daily email (reminders and a message to the group) does not go to somebody only added to the trip', async () => {
  const update = { id: '40000000-0000-4000-8000-000000000001', trip_id: TRIP, author: SAM, kind: 'note', body: 'Dinner at eight', created_at: '2026-12-22T07:00:00Z' }
  const w = world({ trip_updates: [update] })
  heldBack(w.db, KAI)
  w.at('2026-12-22T01:00:00Z')
  await w.run()
  w.at('2026-12-22T14:00:00Z') // morning in New York, evening in Hong Kong
  await w.run()
  assert(!w.sender.sent.some((m) => m.toEmail === 'kai@example.invalid'), 'the held-back person')
  assert(w.sender.sent.some((m) => m.toEmail === 'mia@example.invalid' && m.text.includes('Dinner at eight')), 'the control: somebody who joined')
  assertEquals(notifications(w.db, { user_id: KAI }).filter((n) => n.status === 'sent'), [])
})

Deno.test('a place offered to somebody only added: the turn is kept, no email, recorded as skipped', async () => {
  const w = world({
    trips: [baseTrip({ capacity_limit: 2, confirmation_enabled: true, chase_settings: { enabled: false, action_reminders: false } })], trip_actions: [],
    users: [user(SAM, 'Sam'), user(KAI, 'Kai')],
    trip_participants: [person(TRIP, SAM, { role: 'organizer' }), person(TRIP, KAI, { confirmation_status: 'waitlist', waitlisted_at: '2026-12-01T10:00:00Z' })],
  })
  heldBack(w.db, KAI)
  w.at('2026-12-22T09:00:00Z')
  await w.run()
  assert(!!w.db.rows('trip_participants').find((p) => p.user_id === KAI)!.waitlist_offer_expires_at)
  assertEquals(w.sender.sent, [])
  assertEquals(notifications(w.db, { user_id: KAI, kind: 'waitlist_offer' }).map((n) => [n.status, n.detail]), [['skipped', 'not_joined']])
})

const APP = 'https://trips.example'

Deno.test('payment notices: none to somebody only added', async () => {
  const db = new FakeDb({
    trips: [baseTrip()], users: [user(SAM, 'Sam'), user(KAI, 'Kai')], trip_participants: [person(TRIP, SAM), person(TRIP, KAI)],
    settlements: [{ id: 's1', trip_id: TRIP, from_user_id: SAM, to_user_id: KAI, amount: 10, currency: 'GBP', status: 'marked_paid', notes: null }],
  })
  db.rpcs.issue_payment_confirm_token = () => ({ result: 'issued' })
  heldBack(db, KAI)
  const sender = new FakeSender()
  assertEquals(await sendPaidNotice(db as unknown as PaymentDb, sender, { settlementId: 's1', actorId: SAM, appBaseUrl: APP }), { sent: false, reason: 'not_joined' })
  assertEquals([sender.sent.length, db.rows('notifications').length], [0, 0])
})

Deno.test('receipt notices: none to somebody only added', async () => {
  const soon = new Date(Date.now() + 3 * 864e5).toISOString()
  const seed = (closed: string | null) => new FakeDb({
    trips: [baseTrip()], users: [user(SAM, 'Sam'), user(KAI, 'Kai')], trip_participants: [person(TRIP, SAM), person(TRIP, KAI)],
    expenses: [{ id: 'e1', trip_id: TRIP, description: 'Dinner', currency: 'GBP', amount: 20, paid_by: SAM, claim_deadline: soon, claims_sent_at: new Date(Date.now() - 6e5).toISOString(), claims_closed_at: closed }],
  })
  for (const [send, closed] of [[sendReceiptTableNotice, null], [sendReceiptResultNotice, new Date().toISOString()]] as const) {
    const db = seed(closed)
    heldBack(db, KAI)
    const sender = new FakeSender()
    const out = await (send as unknown as (a: ReceiptDb, s: FakeSender, o: Record<string, unknown>) => Promise<{ sent: boolean; reason: string | null }>)(
      db as unknown as ReceiptDb, sender, { expenseId: 'e1', userId: KAI, actorId: SAM, appBaseUrl: APP, leftoverAmountMinor: 100, totalMinor: 1000, amount: 1, totalAfter: 10, currency: 'GBP' })
    assertEquals([out, sender.sent.length], [{ sent: false, reason: 'not_joined' }, 0])
  }
})
