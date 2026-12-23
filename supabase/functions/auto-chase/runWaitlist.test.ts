import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import { EmailSendError } from '../_shared/emailSender.ts'
import { hasExpiredOffer, hasLiveOffer, pickNextForOffer, type QueueEntry, queuedAt, sortQueue } from './runWaitlist.ts'
import { baseTrip, KAI, MIA, notifications, person, SAM, TRIP, user, world } from './scenario.ts'
import { offerKey } from './schedule.ts'
import { newId } from './testing.ts'

const NOW = new Date('2026-12-22T09:00:00Z')
const q = (user_id: string, waitlisted_at: string, offer: string | null = null): QueueEntry => ({ user_id, created_at: '2026-11-01T00:00:00Z', waitlisted_at, waitlist_offer_expires_at: offer })

Deno.test('queue order is the order people JOINED the waitlist (waitlisted_at), not when they joined the trip', () => {
  const a = { ...q('a', '2026-12-05T00:00:00Z'), created_at: '2026-11-20T00:00:00Z' }
  const b = { ...q('b', '2026-12-01T00:00:00Z'), created_at: '2026-11-25T00:00:00Z' }
  assertEquals(sortQueue([a, b]).map((x) => x.user_id), ['b', 'a'])
  assertEquals(queuedAt({ user_id: 'x', created_at: '2026-11-01T00:00:00Z', waitlist_offer_expires_at: null }), '2026-11-01T00:00:00Z') // before the column exists
})

Deno.test('live and expired offers', () => {
  assert(hasLiveOffer(q('a', '2026-12-01T00:00:00Z', '2026-12-23T00:00:00Z'), NOW))
  assert(hasExpiredOffer(q('a', '2026-12-01T00:00:00Z', '2026-12-21T00:00:00Z'), NOW))
  assert(!hasLiveOffer(q('a', '2026-12-01T00:00:00Z'), NOW) && !hasExpiredOffer(q('a', '2026-12-01T00:00:00Z'), NOW))
})

Deno.test('pickNextForOffer: the first in line who has not been offered; an offered person is skipped until the queue cycles; max 3 offers; only people who can be emailed', () => {
  const queue = [q('a', '2026-12-01T00:00:00Z'), q('b', '2026-12-02T00:00:00Z'), q('c', '2026-12-03T00:00:00Z')]
  const none = new Map()
  assertEquals(pickNextForOffer(queue, NOW, none, () => true)?.user_id, 'a')
  const aOffered = new Map([['a', { count: 1, lastAt: '2026-12-10T00:00:00Z' }]])
  assertEquals(pickNextForOffer(queue, NOW, aOffered, () => true)?.user_id, 'b')
  const allOffered = new Map([['a', { count: 1, lastAt: '2026-12-12T00:00:00Z' }], ['b', { count: 1, lastAt: '2026-12-10T00:00:00Z' }], ['c', { count: 1, lastAt: '2026-12-14T00:00:00Z' }]])
  assertEquals(pickNextForOffer(queue, NOW, allOffered, () => true)?.user_id, 'b', 'the queue cycles to whoever was offered longest ago')
  const maxed = new Map([['a', { count: 3, lastAt: '2026-12-01T00:00:00Z' }], ['b', { count: 3, lastAt: '2026-12-01T00:00:00Z' }], ['c', { count: 3, lastAt: '2026-12-01T00:00:00Z' }]])
  assertEquals(pickNextForOffer(queue, NOW, maxed, () => true), null)
  assertEquals(pickNextForOffer(queue, NOW, none, (u) => u !== 'a')?.user_id, 'b')
  const withLive = [q('a', '2026-12-01T00:00:00Z', '2026-12-23T00:00:00Z'), q('b', '2026-12-02T00:00:00Z')]
  assertEquals(pickNextForOffer(withLive, NOW, none, () => true)?.user_id, 'b')
})

const waitTrip = (extra = {}) => baseTrip({ capacity_limit: 2, confirmation_enabled: true, chase_settings: { enabled: false, action_reminders: false }, ...extra })
const waitSeed = (extra: Record<string, unknown[]> = {}) => ({
  trips: [waitTrip()],
  trip_actions: [],
  users: [user(SAM, 'Sam'), user(KAI, 'Kai'), user(MIA, 'Mia')],
  trip_participants: [
    person(TRIP, SAM, { role: 'organizer' }),
    person(TRIP, KAI, { confirmation_status: 'waitlist', waitlisted_at: '2026-12-01T10:00:00Z', waitlist_offer_expires_at: '2026-12-20T10:00:00Z' }),
    person(TRIP, MIA, { confirmation_status: 'waitlist', waitlisted_at: '2026-12-02T10:00:00Z' }),
  ],
  notifications: [{ id: newId(), trip_id: TRIP, user_id: KAI, kind: 'waitlist_offer', entity_type: 'trip_participant', entity_id: TRIP, dedupe_key: `chase:waitlist_offer:${TRIP}:${KAI}:1`, channel: 'email', status: null, sent_at: '2026-12-18T10:00:00Z' }],
  ...extra,
})
const participant = (db: ReturnType<typeof world>['db'], id: string) => db.rows('trip_participants').find((p) => p.user_id === id)!

Deno.test('waitlist offers CASCADE: an expired offer is cleared and the place goes to the next person, who is emailed (waitlist offers were never reaching anyone)', async () => {
  const w = world(waitSeed())
  w.at('2026-12-22T03:15:00Z') // the middle of the night in London: an offer is not held for 08:00
  await w.run()
  assertEquals(participant(w.db, KAI).waitlist_offer_expires_at, null)
  assertEquals(participant(w.db, MIA).waitlist_offer_expires_at, '2026-12-24T03:15:00.000Z')
  assertEquals(w.sender.sent.map((m) => m.toEmail), ['mia@example.invalid'])
  assertStringIncludes(w.sender.sent[0].subject, 'A place has opened up on Japow')
  assertStringIncludes(w.sender.sent[0].text, 'Thu 24 Dec, 03:15 (UK time)')
  assert(w.sender.sent[0].unsubscribeUrl)
  const offerRow = notifications(w.db, { kind: 'waitlist_offer', user_id: MIA })[0]
  assertEquals([offerRow.status, offerRow.dedupe_key], ['sent', offerKey(TRIP, MIA, '2026-12-24T03:15:00.000Z')])
  await w.run()
  assertEquals(w.sender.sent.length, 1, 'the same offer is emailed once')
})

Deno.test('waitlist: when Mia\'s offer runs out too, the queue cycles back to whoever was offered longest ago', async () => {
  const w = world(waitSeed())
  w.at('2026-12-22T03:15:00Z')
  await w.run()
  w.at('2026-12-25T03:15:00Z')
  await w.run()
  assertEquals(participant(w.db, MIA).waitlist_offer_expires_at, null)
  assertStringIncludes(String(participant(w.db, KAI).waitlist_offer_expires_at), '2026-12-27')
  assertEquals(w.sender.sent.map((m) => m.toEmail), ['mia@example.invalid', 'kai@example.invalid'])
})

Deno.test('waitlist: an offer an organiser made by hand is emailed on the next run (it never was), once, and not blocked by the reminder switches', async () => {
  const w = world(waitSeed({
    trip_participants: [
      person(TRIP, SAM, { role: 'organizer' }),
      person(TRIP, KAI, { confirmation_status: 'waitlist', waitlisted_at: '2026-12-01T10:00:00Z', waitlist_offer_expires_at: '2026-12-23T10:00:00Z' }),
      person(TRIP, MIA, { confirmation_status: 'waitlist', waitlisted_at: '2026-12-02T10:00:00Z' }),
    ],
    notifications: [],
  }))
  await w.run()
  assertEquals(w.sender.sent.map((m) => m.toEmail), ['kai@example.invalid'])
  assertEquals(participant(w.db, MIA).waitlist_offer_expires_at, null, 'only one place is free and Kai holds it')
  await w.run()
  assertEquals(w.sender.sent.length, 1)
})

Deno.test('waitlist: a failed offer email is tried again next run, then sent once', async () => {
  const w = world(waitSeed({ notifications: [] }))
  const warn = console.warn; console.warn = () => {}
  w.sender.failNext = 1
  await w.run()
  assertEquals(notifications(w.db, { kind: 'waitlist_offer' }).map((r) => r.status), ['failed'])
  w.at('2026-12-22T10:00:00Z')
  await w.run()
  assertEquals(w.sender.sent.length, 1)
  assertEquals(notifications(w.db, { kind: 'waitlist_offer' }).map((r) => r.status), ['sent'])
  console.warn = warn
})

Deno.test('waitlist: a person who cannot be emailed still gets their turn, and never holds up the line longer than the offer lasts', async () => {
  for (const [kai, detail] of [
    [user(KAI, 'Kai', { email_notifications_enabled: false }), 'opted_out'], // one switch (before the second exists)
    [user(KAI, 'Kai', { personal_emails_enabled: false }), 'personal_off'],
    [user(KAI, 'Kai', { email: null }), 'no_email'],
  ] as const) {
    const w = world(waitSeed({ users: [user(SAM, 'Sam'), kai, user(MIA, 'Mia')], notifications: [] }))
    w.at('2026-12-22T09:00:00Z')
    await w.run()
    assertEquals(participant(w.db, KAI).waitlist_offer_expires_at, '2026-12-24T09:00:00.000Z', detail)
    assertEquals(notifications(w.db, { kind: 'waitlist_offer' }).map((r) => [r.user_id, r.status, r.detail]), [[KAI, 'skipped', detail]])
    assertEquals(w.sender.attempts, 0)
    w.at('2026-12-24T10:00:00Z')
    await w.run()
    assertEquals([participant(w.db, KAI).waitlist_offer_expires_at, w.sender.sent.map((m) => m.toEmail)], [null, ['mia@example.invalid']], detail)
  }
})

Deno.test('waitlist: a bounced address moves on after the usual offer time; a deleted account is not offered at all', async () => {
  const warn = console.warn; console.warn = () => {}
  const bounced = world(waitSeed({ users: [user(SAM, 'Sam'), user(KAI, 'Kai'), user(MIA, 'Mia')], notifications: [] }))
  bounced.sender.failNext = 1
  bounced.sender.failure = new EmailSendError('resend', 422, false)
  await bounced.run()
  bounced.at('2026-12-25T10:00:00Z')
  await bounced.run()
  assertEquals(bounced.sender.sent.map((m) => m.toEmail), ['mia@example.invalid'])
  console.warn = warn
  const gone = world(waitSeed({ users: [user(SAM, 'Sam'), user(KAI, 'Kai', { deleted_at: '2026-12-01T00:00:00Z' }), user(MIA, 'Mia')], notifications: [] }))
  await gone.run()
  assertEquals([participant(gone.db, KAI).waitlist_offer_expires_at, gone.sender.sent.map((m) => m.toEmail)], [null, ['mia@example.invalid']])
})

Deno.test('waitlist: a person who turned emails off but was offered by an organiser keeps the offer; the log says why no email went', async () => {
  const w = world(waitSeed({
    users: [user(SAM, 'Sam'), user(KAI, 'Kai', { email_notifications_enabled: false }), user(MIA, 'Mia')],
    trip_participants: [person(TRIP, SAM, { role: 'organizer' }), person(TRIP, KAI, { confirmation_status: 'waitlist', waitlisted_at: '2026-12-01T10:00:00Z', waitlist_offer_expires_at: '2026-12-23T10:00:00Z' })],
    notifications: [],
  }))
  await w.run()
  assertEquals(w.sender.attempts, 0)
  assertEquals(notifications(w.db, { kind: 'waitlist_offer' }).map((r) => [r.status, r.detail]), [['skipped', 'opted_out']])
  assertEquals(participant(w.db, KAI).waitlist_offer_expires_at, '2026-12-23T10:00:00Z')
})

Deno.test('waitlist: nothing when tracking is off, no capacity is set, or no place is free; a person offered 3 times in this stint is not offered again', async () => {
  const off = world(waitSeed({ trips: [waitTrip({ confirmation_enabled: false })], notifications: [] }))
  await off.run()
  assertEquals(off.sender.attempts, 0)
  const full = world(waitSeed({ trips: [waitTrip({ capacity_limit: 1 })], notifications: [] }))
  await full.run()
  assertEquals(full.sender.attempts, 0)
  const three = [1, 2, 3].map((n) => ({ id: newId(), trip_id: TRIP, user_id: MIA, kind: 'waitlist_offer', entity_id: TRIP, dedupe_key: `offer:${TRIP}:${MIA}:${n}`, channel: 'email', status: 'sent', sent_at: `2026-12-1${n}T10:00:00Z` }))
  const capped = world(waitSeed({ users: [user(SAM, 'Sam'), user(KAI, 'Kai', { email_notifications_enabled: false }), user(MIA, 'Mia')], notifications: three }))
  await capped.run()
  assertEquals(capped.sender.attempts, 0)
})

Deno.test('waitlist dry run: it writes nothing and says what it would do', async () => {
  const w = world(waitSeed({ notifications: [] }), { mode: 'dry_run' })
  const r = await w.run() as { planned: Array<{ kind: string; user_id: string }>; waitlist: Record<string, number> }
  assertEquals(w.sender.attempts, 0)
  assertEquals(w.db.writes.filter((x) => x.table !== 'reminder_run_log').length, 0)
  assertEquals(participant(w.db, KAI).waitlist_offer_expires_at, '2026-12-20T10:00:00Z')
  assertEquals(r.waitlist.offers_made, 1)
  assert(r.planned.some((p) => p.kind === 'waitlist_offer'))
})

Deno.test('waitlist: a live run lapses expired offers through the database rule (it records when), and a dry run does not call it', async () => {
  const calls: Array<[string, Record<string, unknown>]> = []
  const record = (fn: string, args: Record<string, unknown>) => { calls.push([fn, args]); return Promise.resolve({ data: fn === 'emails_held_back' ? [] : 0, error: null }) }
  const live = world(waitSeed())
  ;(live.db as unknown as { rpc: typeof record }).rpc = record
  await live.run()
  assertEquals(calls.filter((c) => c[0] === 'lapse_expired_waitlist_offers').map((c) => c[1].p_trip_id), [TRIP])
  calls.length = 0
  const dry = world(waitSeed(), { mode: 'dry_run' })
  ;(dry.db as unknown as { rpc: typeof record }).rpc = record
  await dry.run()
  assertEquals(calls.filter((c) => c[0] === 'lapse_expired_waitlist_offers'), [])
})
