// The per-trip collectors, one by one, with the clock pinned and the trip's own calendar in play.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import { collectCheckin, collectMissingTravel, collectNoTransport, collectRsvp, collectUnclaimed, daysToStart, isSelfMadeClaim, sectionTypesForOptions } from './collectChase.ts'
import { collectDecisions } from './collectDecisions.ts'
import { loadTrips } from './loaders.ts'
import { baseTrip, KAI, MIA, person, SAM, TRIP } from './scenario.ts'
import { FakeDb, newId, type Row } from './testing.ts'
import type { ParticipantRow } from './types.ts'

const BASE = 'https://trips.example'

async function ctx(now: string, trip: Row, seed: Record<string, Row[]> = {}, people: Row[] = [person(TRIP, SAM, { role: 'organizer' }), person(TRIP, KAI), person(TRIP, MIA)]) {
  const db = new FakeDb({ trips: [trip], ...seed })
  const [t] = await loadTrips(db, new Date(now))
  return { db, now: new Date(now), appBaseUrl: BASE, trip: t, participants: people as ParticipantRow[] }
}

Deno.test('days to the start are calendar days on the TRIP\'s clock: the eve is 1 whatever the hour (the old job counted hours from 09:00 UTC and sent "tomorrow" two days early)', async () => {
  for (const [now, start, zone, days] of [
    ['2026-12-31T09:00:00Z', '2027-01-02', null, 2], ['2027-01-01T09:00:00Z', '2027-01-02', null, 1], ['2027-01-01T23:30:00Z', '2027-01-02', null, 1],
    ['2027-01-01T17:00:00Z', '2027-01-02', 'Asia/Hong_Kong', 0], // already the 2nd in Hong Kong
    ['2027-01-01T15:00:00Z', '2027-01-02', 'Asia/Hong_Kong', 1],
  ] as const) {
    const c = await ctx(now, baseTrip({ start_date: start, time_zone: zone }))
    assertEquals(daysToStart(c.trip), days, `${now} ${zone}`)
  }
})

Deno.test('t30: organisers only, 30 down to 1 day out, real number and plural in the words, not when something for getting there exists', async () => {
  for (const [now, expect] of [['2027-01-30T09:00:00Z', 30], ['2027-01-31T09:00:00Z', 29], ['2027-03-01T09:00:00Z', 0], ['2027-01-29T09:00:00Z', -1]] as const) {
    const c = await ctx(now, baseTrip({ start_date: '2027-03-01' }))
    const items = await collectNoTransport(c)
    if (expect === 30 || expect === 29) {
      assertEquals(items.map((i) => i.userId), [SAM])
      assertStringIncludes(items[0].description, `starts in ${expect} days`)
    } else assertEquals(items.length, 0, now)
  }
  const eve = await ctx('2027-02-28T09:00:00Z', baseTrip({ start_date: '2027-03-01' }))
  assertStringIncludes((await collectNoTransport(eve))[0].description, 'starts tomorrow')
  const withFlight = await ctx('2027-02-20T09:00:00Z', baseTrip({ start_date: '2027-03-01' }), { trip_timeline_events: [{ id: newId(), trip_id: TRIP, category: 'flight' }] })
  assertEquals((await collectNoTransport(withFlight)).length, 0)
})

Deno.test('t30: a booking whose plan section is "flights" counts (the old job asked options for a column that does not exist, so it never saw one)', async () => {
  const sec = newId(); const opt = newId()
  const seed = { planning_sections: [{ id: sec, section_type: 'flights' }], options: [{ id: opt, section_id: sec }], bookings: [{ id: newId(), trip_id: TRIP, option_id: opt, title: 'BA 117' }] }
  const c = await ctx('2027-02-20T09:00:00Z', baseTrip({ start_date: '2027-03-01' }), seed)
  assertEquals((await collectNoTransport(c)).length, 0)
  assertEquals((await sectionTypesForOptions(c.db, [opt])).get(opt), 'flights')
})

Deno.test('t14: confirmed people with no travel details of their own, 14 down to 1 day out; an event for everybody does not count as theirs', async () => {
  const people = [person(TRIP, SAM, { role: 'organizer' }), person(TRIP, KAI), person(TRIP, MIA, { confirmation_status: 'declined' })]
  const trip = baseTrip({ start_date: '2027-03-01', confirmation_enabled: true })
  const c = await ctx('2027-02-20T09:00:00Z', trip, {}, people)
  const items = await collectMissingTravel(c)
  assertEquals(items.map((i) => i.userId).sort(), [KAI, SAM].sort())
  assertStringIncludes(items[0].description, 'starts in 9 days')
  assert(!/2 weeks/.test(items[0].description))
  assertEquals((await collectMissingTravel(await ctx('2027-02-10T09:00:00Z', trip, {}, people))).length, 0) // 19 days out
  assertEquals((await collectMissingTravel(await ctx('2027-03-01T09:00:00Z', trip, {}, people))).length, 0) // the day itself
})

Deno.test('t1 check-in: the eve only, whoever made a flight booking with a reference, found through the plan section', async () => {
  const sec = newId(); const opt = newId(); const b1 = newId()
  const seed = {
    planning_sections: [{ id: sec, section_type: 'flights' }], options: [{ id: opt, section_id: sec }],
    bookings: [{ id: b1, trip_id: TRIP, option_id: opt, title: 'Tokyo trip', booked_by: KAI, confirmation_ref: 'XYZ789', status: 'confirmed' }, { id: newId(), trip_id: TRIP, option_id: null, title: 'Hotel Kumo', booked_by: SAM, confirmation_ref: 'H1', status: 'confirmed' }],
  }
  const eve = await collectCheckin(await ctx('2027-02-28T09:00:00Z', baseTrip({ start_date: '2027-03-01' }), seed))
  assertEquals(eve.map((i) => [i.userId, i.entityId]), [[KAI, b1]])
  assertStringIncludes(eve[0].description, 'The trip starts tomorrow.')
  assertEquals((await collectCheckin(await ctx('2027-02-27T09:00:00Z', baseTrip({ start_date: '2027-03-01' }), seed))).length, 0)
  assertEquals((await collectCheckin(await ctx('2027-03-01T09:00:00Z', baseTrip({ start_date: '2027-03-01' }), seed))).length, 0)
})

Deno.test('RSVP window ends with the reply-by DAY on the trip\'s clock', async () => {
  const trip = baseTrip({ confirmation_enabled: true, capacity_limit: 10, confirmation_deadline: '2026-12-24T00:00:00Z' })
  const people = [person(TRIP, SAM, { role: 'organizer' }), person(TRIP, KAI, { confirmation_status: 'pending' })]
  assertEquals(collectRsvp(await ctx('2026-12-22T09:00:00Z', trip, {}, people)).map((i) => i.userId), [KAI])
  assertStringIncludes(collectRsvp(await ctx('2026-12-22T09:00:00Z', trip, {}, people))[0].description, 'Please reply by Thu 24 Dec.')
  assertEquals(collectRsvp(await ctx('2026-12-20T09:00:00Z', trip, {}, people)).length, 0) // more than 72 hours before the end of the 24th
  assertEquals(collectRsvp(await ctx('2026-12-25T09:00:00Z', trip, {}, people)).length, 0)
})

Deno.test('unclaimed items: tagged people only, never the payer, a share of leftovers is not a claim, not once frozen, not for a receipt sent to the table', async () => {
  const e = newId(); const line = newId()
  const receipt = { id: e, trip_id: TRIP, description: 'Dinner at Kumo', amount: 86, currency: 'GBP', paid_by: SAM, participant_ids: [SAM, KAI, MIA], created_at: '2026-12-01T10:00:00Z', ai_parsed: true, status: 'pending_allocation', claims_sent_at: null }
  const seed = {
    expenses: [receipt], expense_line_items: [{ id: line, expense_id: e, quantity: 2, total_amount: 40 }],
    expense_item_claims: [
      { id: newId(), expense_id: e, line_item_id: line, user_id: KAI, quantity_claimed: 1, leftover_quantity: 0, source: 'self', created_by: KAI },
      { id: newId(), expense_id: e, line_item_id: line, user_id: MIA, quantity_claimed: 0.5, leftover_quantity: 0.5, source: 'leftover', created_by: null },
    ],
    expense_allocation_links: [{ expense_id: e, code: 'abc123' }],
  }
  const items = await collectUnclaimed(await ctx('2026-12-22T09:00:00Z', baseTrip(), seed))
  assertEquals(items.map((i) => i.userId), [MIA])
  assertEquals(items[0].deepLink, `${BASE}/claim/abc123`)
  assertEquals((await collectUnclaimed(await ctx('2026-12-22T09:00:00Z', baseTrip({ settlement_snapshot: { x: 1 } }), seed))).length, 0)
  assertEquals((await collectUnclaimed(await ctx('2026-12-22T09:00:00Z', baseTrip(), { ...seed, expenses: [{ ...receipt, claims_sent_at: '2026-12-02T00:00:00Z' }] }))).length, 0)
  assert(isSelfMadeClaim({ user_id: 'a', quantity_claimed: 1, source: 'self' }, 'a') && !isSelfMadeClaim({ user_id: 'a', quantity_claimed: 1, source: 'on_behalf', created_by: 'b' }, 'a'))
})

Deno.test('unclaimed items: a database without the newer columns still works (a migration not applied yet)', async () => {
  const e = newId()
  const c = await ctx('2026-12-22T09:00:00Z', baseTrip(), { expenses: [{ id: e, trip_id: TRIP, description: 'Lunch', amount: 10, currency: 'GBP', paid_by: SAM, participant_ids: null, created_at: '2026-12-01T10:00:00Z', ai_parsed: true, status: 'unallocated' }] })
  c.db.missingColumns.expenses = ['claims_sent_at']
  c.db.missingColumns.expense_item_claims = ['source']
  assertEquals((await collectUnclaimed(c)).length, 2) // KAI and MIA
})

Deno.test('"we have an answer" is announced again after a FAILED send, never after a sent one', async () => {
  const sec = newId(); const opt = newId(); const NOW = '2026-12-22T09:00:00Z'
  const seed = (rows: Row[]) => ({
    activity_feed: [{ trip_id: TRIP, actor: SAM, verb: 'poll_closed', created_at: '2026-12-22T01:00:00Z', entity: { type: 'planning_section', id: sec }, metadata: { decided_option_id: opt } }],
    planning_sections: [{ id: sec, trip_id: TRIP, title: 'Where to stay', status: 'completed', metadata: { decided_option_id: opt } }],
    options: [{ id: opt, section_id: sec, title: 'Hotel Kumo', status: 'selected', price: null, currency: null, price_type: null }],
    notifications: rows,
  })
  const key = `chase:decision:${sec}:${opt}:${KAI}:1`
  const failed = [{ id: newId(), trip_id: TRIP, user_id: KAI, kind: 'decision', dedupe_key: key, channel: 'skipped', status: 'failed', sent_at: '2026-12-22T08:00:00Z' }]
  const sent = [{ ...failed[0], channel: 'email', status: 'sent' }]
  const first = (await collectDecisions(await ctx(NOW, baseTrip(), seed([])))).map((i) => i.userId).sort()
  assertEquals(first, [KAI, MIA].sort()) // not Sam: they decided
  assertEquals((await collectDecisions(await ctx(NOW, baseTrip(), seed(failed)))).map((i) => i.userId).sort(), [KAI, MIA].sort())
  assertEquals((await collectDecisions(await ctx(NOW, baseTrip(), seed(sent)))).map((i) => i.userId), [MIA])
})
