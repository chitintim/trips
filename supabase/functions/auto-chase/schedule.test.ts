// The reminder schedule is data; these tests make sure the data is complete and honest. Table-driven: one assertion block per row.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { CHASE_KINDS } from './chaseKinds.ts'
import { digestLockKey, itemDedupeKey, MAX_OFFERS_PER_STINT, offerKey, REMINDER_SCHEDULE, scheduleFor, unscheduledKinds } from './schedule.ts'

Deno.test('every kind the engine can email about is in the schedule exactly once, and nothing else is', () => {
  assertEquals(unscheduledKinds(), [])
  const kinds = REMINDER_SCHEDULE.map((r) => r.kind)
  assertEquals(new Set(kinds).size, kinds.length, 'a kind is listed twice')
  for (const k of kinds) assert((CHASE_KINDS as readonly string[]).includes(k), `${k} is in the schedule but is not a known kind`)
})

Deno.test('every row says who, when, how it is de-duplicated, how often, and what switches it off', () => {
  for (const r of REMINDER_SCHEDULE) {
    for (const field of ['trigger', 'recipient', 'timing', 'dedupe'] as const) assert(r[field].length >= 8, `${r.kind}.${field} is empty`)
    assert(['summary', 'action', 'receipt', 'group', 'transactional'].includes(r.switch), r.kind)
    assert(Array.isArray(r.conditions), r.kind)
  }
})

Deno.test('the dedupe template of each row matches the key the engine really builds', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const user = '22222222-2222-4222-8222-222222222222'
  for (const r of REMINDER_SCHEDULE.filter((x) => x.channel === 'daily_email')) {
    if (r.cap === 'once_ever') continue // those carry their own key (decision, unclaimed_todo): built where the item is built
    const built = itemDedupeKey({ kind: r.kind, entityId: id, userId: user }, 2)
    const shape = r.dedupe.replace(/<[a-z ]+>/g, '*').split(':')
    const parts = built.split(':')
    assertEquals(parts.length, shape.length, `${r.kind}: ${r.dedupe} vs ${built}`)
    assertEquals(parts[0], shape[0])
    assertEquals(parts[1], shape[1])
  }
  assertEquals(itemDedupeKey({ kind: 'decision', entityId: id, userId: user, dedupeKey: 'chase:decision:a:b:c:1' }, 5), 'chase:decision:a:b:c:1')
})

Deno.test('the daily email and the waitlist offer are in different places: digest kinds respect the daily cap, an offer is its own email', () => {
  assertEquals(scheduleFor('waitlist_offer')?.channel, 'own_email')
  assertEquals(scheduleFor('waitlist_offer')?.switch, 'transactional')
  assertEquals(scheduleFor('waitlist_offer')?.cap, 'offers')
  for (const r of REMINDER_SCHEDULE.filter((x) => x.kind !== 'waitlist_offer')) assertEquals(r.channel, 'daily_email', r.kind)
})

Deno.test('the to-do ladder is governed by the to-do switch, the rest of the summary by the summary switch', () => {
  for (const k of ['action_due_7d', 'action_due_1d', 'overdue_action', 'unclaimed_todo']) assertEquals(scheduleFor(k)?.switch, 'action', k)
  for (const k of ['unclaimed_items', 'unvoted_poll', 'unfilled_order', 'pending_rsvp', 'conditional_date_arrived', 'unpaid_settlement', 'unconfirmed_settlement', 't30_no_transport', 't14_missing_arrival', 't1_checkin', 'decision']) {
    assertEquals(scheduleFor(k)?.switch, 'summary', k)
  }
})

Deno.test('a message to the group has its own switch and rides in the daily email', () => {
  assertEquals([scheduleFor('group_update')?.switch, scheduleFor('group_update')?.channel, scheduleFor('group_update')?.cap], ['group', 'daily_email', 'once_ever'])
})

Deno.test('keys: one day lock per person per local day; an offer is a new key when its expiry changes', () => {
  assertEquals(digestLockKey('u1', '2026-12-22'), 'digest:u1:2026-12-22')
  assert(offerKey('t', 'u', '2026-12-22T10:00:00Z') !== offerKey('t', 'u', '2026-12-24T10:00:00Z'))
  assertEquals(offerKey('t', 'u', '2026-12-22T10:00:00.000Z'), offerKey('t', 'u', '2026-12-22T10:00:00Z'))
  assertEquals(MAX_OFFERS_PER_STINT, 3)
})
