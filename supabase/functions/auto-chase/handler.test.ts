// The engine, end to end against a fake database and a fake sender: no network, no real email. Clock pinned in every test.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import { EmailSendError } from '../_shared/emailSender.ts'
import { authorise, handleRequest, safeEqual } from './handler.ts'
import { ACTION, baseTrip, dueTomorrow, KAI, MIA, notifications, person, SAM, TRIP, user, world } from './scenario.ts'
import { newId } from './testing.ts'

const quiet = () => { const w = console.warn; console.warn = () => {}; return () => { console.warn = w } }

Deno.test('live: each person due gets ONE email with their own to-do, claimed before it is sent, and a second run the same hour sends nothing', async () => {
  const w = world()
  const first = await w.run()
  assertEquals(first.mode, 'live')
  assertEquals(w.sender.sent.length, 1) // only Sam has anything open
  const mail = w.sender.sent[0]
  assertEquals(mail.toEmail, 'sam@example.invalid')
  assertEquals(mail.subject, 'Japow: a to-do is due tomorrow')
  assertStringIncludes(mail.text, 'Book flights')
  assertStringIncludes(mail.text, 'https://trips.example/' + TRIP + '?open=todo:' + ACTION)
  assertStringIncludes(mail.text, 'Stop all reminder emails')
  assert(mail.unsubscribeUrl?.startsWith('https://proj.example/functions/v1/email-unsubscribe?t='))
  assert(mail.idempotencyKey?.startsWith(`digest:${SAM}:2026-12-22:`))
  const rows = notifications(w.db)
  assertEquals(rows.map((r) => [r.kind, r.status, r.channel]).sort(), [['action_due_1d', 'sent', 'email'], ['digest', 'sent', 'email']])
  assertEquals(rows.find((r) => r.kind === 'action_due_1d')?.title, 'Due tomorrow: Book flights')
  assertEquals(w.db.rows('trip_action_reminders').length, 1)
  await w.run()
  assertEquals(w.sender.sent.length, 1)
})

Deno.test('live: a later hour the same day, and a repeat of the whole run, send nothing more (one email a day)', async () => {
  const w = world()
  await w.run()
  w.at('2026-12-22T15:00:00Z')
  await w.run()
  assertEquals(w.sender.sent.length, 1)
})

Deno.test('time of day is the RECIPIENT\'s: 08:30 in Hong Kong is 00:30 UTC; London is not due until 08:00 its time', async () => {
  const w = world({ trip_actions: [dueTomorrow({ assigned_to: KAI }), dueTomorrow({ id: ACTION.replace(/1$/, '2'), assigned_to: SAM, title: 'Pack' })] })
  w.at('2026-12-22T00:30:00Z')
  const r = await w.run()
  assertEquals(w.sender.sent.map((m) => m.toEmail), ['kai@example.invalid'])
  assertEquals((r as { reminders: Record<string, number> }).reminders.users_not_due, 1)
  w.at('2026-12-22T08:00:00Z')
  await w.run()
  assertEquals(w.sender.sent.map((m) => m.toEmail), ['kai@example.invalid', 'sam@example.invalid'])
})

Deno.test('not before 08:00 and not after 20:00 on the recipient\'s clock', async () => {
  const w = world()
  w.at('2026-12-22T07:59:00Z')
  await w.run()
  w.at('2026-12-22T20:00:00Z')
  await w.run()
  assertEquals(w.sender.sent.length, 0)
  w.at('2026-12-22T19:59:00Z')
  await w.run()
  assertEquals(w.sender.sent.length, 1)
})

Deno.test('a failed send is recorded as failed, counts for nothing, and is retried by the next hourly run, which sends exactly once', async () => {
  const restore = quiet()
  const w = world()
  w.sender.failNext = 1
  const r = await w.run()
  assertEquals((r as { reminders: Record<string, number> }).reminders.emails_failed, 1)
  assertEquals(w.sender.sent.length, 0)
  assertEquals(notifications(w.db).map((x) => x.status).sort(), ['failed', 'failed'])
  assert(notifications(w.db).every((x) => x.channel === 'skipped'), 'an unsent mail must not look sent to an older Emails panel')
  assertEquals(w.db.rows('trip_action_reminders').length, 0)
  w.at('2026-12-22T09:30:00Z')
  await w.run()
  assertEquals(w.sender.sent.length, 1)
  assertEquals(notifications(w.db).map((x) => x.status).sort(), ['sent', 'sent'])
  assertEquals(notifications(w.db).length, 2, 'the retry reuses the same rows')
  w.at('2026-12-22T10:30:00Z')
  await w.run()
  assertEquals(w.sender.sent.length, 1)
  restore()
})

Deno.test('a permanent refusal (the address was refused) is not retried', async () => {
  const restore = quiet()
  const w = world()
  w.sender.failNext = 5
  w.sender.failure = new EmailSendError('resend', 422, false)
  await w.run()
  assertEquals(notifications(w.db, { kind: 'digest' })[0].detail, 'permanent:422')
  w.at('2026-12-22T09:30:00Z')
  await w.run()
  assertEquals(w.sender.attempts, 1)
  restore()
})

Deno.test('caps: an item already emailed max_reminders times is escalated, not emailed; failed and skipped rows do NOT count', async () => {
  const sentRow = (n: number) => ({ id: newId(), trip_id: TRIP, user_id: SAM, kind: 'action_due_1d', entity_type: 'trip_action', entity_id: ACTION, dedupe_key: `chase:action_due_1d:${ACTION}:${SAM}:${n}`, channel: 'email', status: 'sent', sent_at: '2026-12-10T08:00:00Z' })
  const w = world({ notifications: [sentRow(1), sentRow(2), sentRow(3)] })
  const r = await w.run() as { escalations: unknown[] }
  assertEquals(w.sender.sent.length, 0)
  assertEquals(r.escalations.length, 1)

  const failed = (n: number, status: string, channel: string) => ({ ...sentRow(n), status, channel, detail: 'send_failed' })
  const w2 = world({ notifications: [failed(1, 'failed', 'skipped'), failed(2, 'skipped', 'skipped'), failed(3, 'failed', 'skipped')] })
  await w2.run()
  assertEquals(w2.sender.sent.length, 1)
  // old rows written by the previous engine (no status): sent unless logged as skipped
  const w3 = world({ notifications: [{ ...sentRow(1), status: null }, { ...sentRow(2), status: null }, { ...sentRow(3), status: null, channel: 'skipped' }] })
  await w3.run()
  assertEquals(w3.sender.sent.length, 1)
  assertEquals(notifications(w3.db, { kind: 'action_due_1d', status: 'sent' }).length, 1)
  assertEquals(notifications(w3.db, { kind: 'action_due_1d' }).length, 3, 'the old skipped row is taken over, not duplicated')
})

Deno.test('caps hold at any history size: more than 1,000 earlier rows for the same to-do (the old unpaged read missed the rest)', async () => {
  const rows = Array.from({ length: 1500 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(100000 + i).padStart(12, '0')}`, trip_id: TRIP, user_id: i < 1497 ? newId() : SAM, kind: 'action_due_1d', entity_type: 'trip_action', entity_id: ACTION,
    dedupe_key: `chase:action_due_1d:${ACTION}:${i}`, channel: 'email', status: 'sent', sent_at: '2026-12-10T08:00:00Z',
  }))
  const w = world({ notifications: rows })
  const r = await w.run() as { escalations: unknown[] }
  assertEquals(w.sender.sent.length, 0)
  assertEquals(r.escalations.length, 1) // Sam's three rows sit past row 1,000
})

Deno.test('opt-out: nothing is sent, nothing counts, and one "skipped" line explains it to the organiser', async () => {
  const w = world({ users: [user(SAM, 'Sam', { email_notifications_enabled: false }), user(KAI, 'Kai'), user(MIA, 'Mia')] })
  await w.run()
  assertEquals(w.sender.sent.length, 0)
  const rows = notifications(w.db)
  assertEquals(rows.length, 1)
  assertEquals([rows[0].kind, rows[0].status, rows[0].detail], ['digest', 'skipped', 'opted_out'])
  await w.run()
  assertEquals(notifications(w.db).length, 1)
})

Deno.test('per-trip mute: a person who muted this trip gets nothing from it', async () => {
  const w = world({ trip_participants: [person(TRIP, SAM, { role: 'organizer', reminders_muted: true }), person(TRIP, KAI), person(TRIP, MIA)] })
  const r = await w.run() as { reminders: Record<string, number> }
  assertEquals(w.sender.sent.length, 0)
  assertEquals(r.reminders.items_muted, 1)
})

Deno.test('the pause switch stops the to-do ladder and the summary; a trip with the summary off still gets to-do reminders', async () => {
  const paused = world({ trips: [baseTrip({ chase_settings: { enabled: true, paused: true } })] })
  await paused.run()
  assertEquals(paused.sender.sent.length, 0)
  const summaryOff = world({ trips: [baseTrip({ chase_settings: { enabled: false } })] })
  await summaryOff.run()
  assertEquals(summaryOff.sender.sent.length, 1) // the to-do ladder is opt-out, independent of `enabled`
  const nullSettings = world({ trips: [baseTrip({ chase_settings: null })] })
  await nullSettings.run()
  assertEquals(nullSettings.sender.sent.length, 1)
  const ladderOff = world({ trips: [baseTrip({ chase_settings: { enabled: true, action_reminders: false } })] })
  await ladderOff.run()
  assertEquals(ladderOff.sender.sent.length, 0)
})

Deno.test('chase-off trips: payment reminders only go out when the trip\'s reminder summary is on', async () => {
  const stale = { id: newId(), trip_id: TRIP, from_user_id: KAI, to_user_id: SAM, amount: 42.5, currency: 'GBP', status: 'marked_paid', created_at: '2026-12-10T10:00:00Z', receipt_disputed_at: null }
  const off = world({ trips: [baseTrip({ chase_settings: { enabled: false } })], trip_actions: [], settlements: [stale] })
  await off.run()
  assertEquals(off.sender.sent.length, 0)
  const on = world({ trip_actions: [], settlements: [stale] })
  await on.run()
  assertEquals(on.sender.sent.map((m) => m.toEmail), ['sam@example.invalid'])
  assertStringIncludes(on.sender.sent[0].text, 'Did £42.50 from Kai arrive?')
})

Deno.test('frozen-only payments: a stale SUGGESTED payment is chased only while balances are frozen; a marked-paid one always', async () => {
  const suggested = { id: newId(), trip_id: TRIP, from_user_id: KAI, to_user_id: SAM, amount: 120, currency: 'GBP', status: 'suggested', created_at: '2026-12-10T10:00:00Z' }
  const unfrozen = world({ trip_actions: [], settlements: [suggested] })
  await unfrozen.run()
  assertEquals(unfrozen.sender.sent.length, 0)
  const frozen = world({ trips: [baseTrip({ settlement_snapshot: { frozen_at: '2026-12-01' } })], trip_actions: [], settlements: [suggested] })
  frozen.at('2026-12-22T00:30:00Z') // Kai in Hong Kong: 08:30
  await frozen.run()
  assertEquals(frozen.sender.sent.map((m) => m.toEmail), ['kai@example.invalid'])
  assertStringIncludes(frozen.sender.sent[0].text, '£120.00 to send Sam for')
})

Deno.test('payments that look like the same one are one line, asked as the to-do asks it; days apart they are two', async () => {
  const paid = (at: string) => ({ id: newId(), trip_id: TRIP, from_user_id: KAI, to_user_id: SAM, amount: 30, currency: 'GBP', status: 'marked_paid', created_at: at, receipt_disputed_at: null })
  const twice = world({ trip_actions: [], settlements: [paid('2026-12-10T10:00:00Z'), paid('2026-12-10T11:00:00Z')] })
  await twice.run()
  const text = twice.sender.sent[0].text
  assertStringIncludes(text, 'Did you get one £30.00 from Kai, or two? (Japow)')
  assertEquals(text.includes('arrive?'), false)
  const thrice = world({ trip_actions: [], settlements: [paid('2026-12-10T10:00:00Z'), paid('2026-12-10T11:00:00Z'), paid('2026-12-10T12:00:00Z')] })
  await thrice.run()
  assertStringIncludes(thrice.sender.sent[0].text, 'Did you get one £30.00 from Kai, or three? (Japow)')
  const apart = world({ trip_actions: [], settlements: [paid('2026-12-08T10:00:00Z'), paid('2026-12-10T11:00:00Z')] })
  await apart.run()
  assertEquals(apart.sender.sent[0].text.match(/Did £30\.00 from Kai arrive\?/g)?.length, 2)
})

Deno.test('quiet hours are read on the recipient\'s clock', async () => {
  const trips = [baseTrip({ chase_settings: { enabled: true, quiet_hours: { start: 9, end: 12 } } })]
  const seed = { trips, trip_actions: [dueTomorrow({ assigned_to: KAI }), dueTomorrow({ id: ACTION.replace(/1$/, '2'), assigned_to: MIA, title: 'Pack' })] }
  const w = world(seed)
  w.at('2026-12-22T01:30:00Z') // 09:30 in Hong Kong (quiet), 20:30 the evening before in New York (outside the window)
  const r = await w.run() as { reminders: Record<string, number> }
  assertEquals(w.sender.sent.length, 0)
  assertEquals(r.reminders.items_held_quiet_hours, 1)
  w.at('2026-12-22T05:00:00Z') // 13:00 in Hong Kong: no longer quiet; Kai gets it
  await w.run()
  assertEquals(w.sender.sent.map((m) => m.toEmail), ['kai@example.invalid'])
})

Deno.test('dry run (the default until the table says live): nothing is sent or claimed, the plan lists who WOULD get what, and a run log row records it', async () => {
  const w = world({}, { mode: null }) // no config table at all
  const r = await w.run() as { mode: string; mode_source: string; planned: Array<{ user_id: string; subject: string; local_time: string }> }
  assertEquals([r.mode, r.mode_source], ['dry_run', 'default'])
  assertEquals(w.sender.attempts, 0)
  assertEquals(w.db.rows('notifications').length, 0)
  assertEquals(w.db.rows('trip_action_reminders').length, 0)
  assertEquals(r.planned.length, 1)
  assertEquals(r.planned[0].user_id, SAM)
  assertEquals(r.planned[0].subject, 'Japow: a to-do is due tomorrow')
  assertEquals(r.planned[0].local_time, '08:30')
  const log = w.db.rows('reminder_run_log')
  assertEquals(log.length, 1)
  assertEquals(log[0].mode, 'dry_run')
  assertEquals(log[0].plan.length, 1)
  assert(!JSON.stringify(log[0]).includes('@'), 'the log never holds an address')
})

Deno.test('a request body {"dry_run": true} forces a dry run even when the engine is live', async () => {
  const w = world()
  const r = await w.run({ dry_run: true }) as { mode: string; mode_source: string }
  assertEquals([r.mode, r.mode_source], ['dry_run', 'request'])
  assertEquals(w.sender.attempts, 0)
})

Deno.test('mode off: nothing runs at all', async () => {
  const w = world({}, { mode: 'off' })
  const r = await w.run({ dry_run: true })
  assertEquals(r, { success: true, mode: 'off' })
  assertEquals(w.sender.attempts, 0)
  assertEquals(w.db.writes.length, 0)
})

Deno.test('no email provider: nothing is claimed or logged as sent', async () => {
  const w = world()
  w.sender.available = false
  const r = await w.run() as { reminders: Record<string, number> }
  assertEquals(r.reminders.users_no_provider, 1)
  assertEquals(w.db.rows('notifications').length, 0)
})

Deno.test('overlapping runs (a retry, a manual call) cannot double-send: the claim is the lock', async () => {
  const w = world()
  w.sender.delayMs = 5
  await Promise.all([w.run(), w.run(), w.run()])
  assertEquals(w.sender.sent.length, 1)
})

Deno.test('a failed read of one trip skips THAT trip for this run; the other trip is still served', async () => {
  const restore = quiet()
  const other = '10000000-0000-4000-8000-000000000002'
  const w = world({
    trips: [baseTrip(), baseTrip({ id: other, name: 'Other' })],
    trip_participants: [person(TRIP, SAM, { role: 'organizer' }), person(other, KAI)],
    trip_actions: [dueTomorrow(), dueTomorrow({ id: ACTION.replace(/1$/, '3'), trip_id: other, assigned_to: KAI })],
  })
  w.db.failOnce('trip_actions', 'select', { code: '57014', message: 'canceling statement due to timeout' }, 1)
  await w.run()
  assertEquals(w.sender.sent.length, 1)
  restore()
})

Deno.test('an unclaimed "anyone" to-do is never mailed to everybody; close to its date the ORGANISERS are told, once', async () => {
  const anyone = dueTomorrow({ id: ACTION.replace(/1$/, '4'), assigned_to: null, who_mode: 'anyone', title: 'Book the ferry' })
  const w = world({ trip_actions: [anyone] })
  w.at('2026-12-22T00:30:00Z')
  await w.run()
  assertEquals(w.sender.sent.length, 0) // Sam is the organiser, London 00:30: not due yet
  w.at('2026-12-22T08:30:00Z')
  await w.run()
  assertEquals(w.sender.sent.map((m) => m.toEmail), ['sam@example.invalid'])
  assertStringIncludes(w.sender.sent[0].text, 'Nobody has picked up "Book the ferry"')
  w.at('2026-12-23T08:30:00Z')
  await w.run()
  assertEquals(w.sender.sent.length, 1, 'organisers are told once')
  const far = world({ trip_actions: [{ ...anyone, due_date: '2026-12-29' }] })
  await far.run()
  assertEquals(far.sender.sent.length, 0)
})

Deno.test('the to-do ladder is stage by stage on the trip\'s calendar, once per stage', async () => {
  const w = world({ trip_actions: [dueTomorrow({ due_date: '2026-12-28' })] })
  await w.run() // 6 days out: d7
  assertEquals(w.sender.sent.length, 1)
  assertStringIncludes(w.sender.sent[0].text, 'Due in 6 days')
  w.at('2026-12-23T08:30:00Z')
  await w.run() // 5 days out: the same stage is not sent again
  assertEquals(w.sender.sent.length, 1)
  w.at('2026-12-27T08:30:00Z') // tomorrow: d1
  await w.run()
  assertEquals(w.sender.sent.length, 2)
  assertStringIncludes(w.sender.sent[1].text, 'Due tomorrow')
})

Deno.test('a forged status_changed row by a participant does not stop a trip\'s stage following its dates; an organiser\'s does', async () => {
  const ended = { ...baseTrip({ status: 'trip_ongoing', start_date: '2026-12-01', end_date: '2026-12-10' }) }
  const forged = { trip_id: TRIP, actor: KAI, verb: 'status_changed', created_at: '2026-12-15T00:00:00Z', metadata: {} }
  const w = world({ trips: [ended], trip_actions: [], activity_feed: [forged] })
  await w.run()
  assertEquals(w.db.rows('trips')[0].status, 'trip_completed')
  const real = world({ trips: [ended], trip_actions: [], activity_feed: [{ ...forged, actor: SAM }] })
  await real.run()
  assertEquals(real.db.rows('trips')[0].status, 'trip_ongoing')
})

Deno.test('cron auth: the service key or the cron secret; anything else is refused, and the secret is compared safely', async () => {
  const w = world()
  const call = (headers: Record<string, string>) => handleRequest(new Request('https://x.test/auto-chase', { method: 'POST', headers, body: '{}' }), w.deps)
  assertEquals((await call({})).status, 401)
  assertEquals((await call({ Authorization: 'Bearer nope' })).status, 401)
  assertEquals((await call({ 'x-cron-secret': 'wrong' })).status, 401)
  assertEquals(w.sender.attempts, 0)
  assertEquals((await call({ 'x-cron-secret': 'cron-secret-value' })).status, 200)
  assertEquals((await call({ Authorization: 'Bearer service-key' })).status, 200)
  assert(safeEqual('abc', 'abc') && !safeEqual('abc', 'abd') && !safeEqual('abc', 'abcd') && !safeEqual('', 'a'))
  await authorise(new Request('https://x.test', { headers: { 'x-cron-secret': 'cron-secret-value' } }), w.deps)
})

Deno.test('the unsubscribe links are left out when the secret is not set, and nothing else changes', async () => {
  const w = world()
  w.deps.options.unsubscribeSecret = null
  await w.run()
  assertEquals(w.sender.sent.length, 1)
  assertEquals(w.sender.sent[0].unsubscribeUrl, undefined)
  assert(!w.sender.sent[0].text.includes('Stop all reminder emails'))
})

const ENDED = () => baseTrip({ status: 'trip_ongoing', start_date: '2026-12-01', end_date: '2026-12-10' })

Deno.test('a dry run asked for in the request changes nothing a person could notice; only the run log is written', async () => {
  for (const mode of ['live', 'digest_preview', 'dry_run'] as const) {
    const w = world({ trips: [ENDED()] }, { mode })
    const r = await w.run({ dry_run: true }) as { stages_moved: unknown[]; receipt_passes: unknown }
    assertEquals(w.sender.attempts, 0)
    assertEquals(r.stages_moved.length, 1, 'it still says what it would move')
    assertEquals(r.receipt_passes, { skipped_reason: 'dry_run_requested' })
    assertEquals(w.db.rows('trips')[0].status, 'trip_ongoing')
    assertEquals([...new Set(w.db.writes.map((x) => JSON.stringify(x).includes('reminder_run_log')))], [true], 'no other table is written')
  }
})

Deno.test('dry_run mode still does the housekeeping the once-a-day job did (stage sync), and sends nothing', async () => {
  const w = world({ trips: [ENDED()] }, { mode: 'dry_run' })
  await w.run()
  assertEquals(w.db.rows('trips')[0].status, 'trip_completed')
  assertEquals(w.sender.attempts, 0)
})

Deno.test('digest_preview: the daily email is only planned, but "We have an answer" and waitlist offers are sent', async () => {
  const held = world({}, { mode: 'digest_preview' })
  const r = await held.run() as { mode: string; planned: unknown[] }
  assertEquals([r.mode, r.planned.length, held.sender.attempts], ['digest_preview', 1, 0])
  assertEquals(held.db.rows('notifications').length, 0)
  assertEquals(held.db.rows('reminder_run_log')[0].plan.length, 1)

  // A full trip with a free place: the offer is written and emailed as in live.
  const offer = world({
    trips: [baseTrip({ confirmation_enabled: true, capacity_limit: 2 })], trip_actions: [],
    trip_participants: [person(TRIP, SAM, { role: 'organizer' }), person(TRIP, KAI, { confirmation_status: 'waitlist' })],
  }, { mode: 'digest_preview' })
  await offer.run()
  assertEquals(offer.sender.sent.map((m) => m.toEmail), ['kai@example.invalid'])
  assert(offer.db.rows('trip_participants').find((p) => p.user_id === KAI)!.waitlist_offer_expires_at)
})

Deno.test('a retried email whose content is unchanged carries the same Idempotency-Key and body; changed content gets a new key', async () => {
  const restore = quiet()
  const attempt = async (hour: string, change?: (w: ReturnType<typeof world>) => void) => {
    const w = world()
    change?.(w)
    w.at(`2026-12-22T${hour}:00Z`)
    await w.run()
    return w.sender.sent[0]
  }
  const a = await attempt('08:30')
  const b = await attempt('09:45')
  assertEquals([b.idempotencyKey, b.html, b.unsubscribeUrl], [a.idempotencyKey, a.html, a.unsubscribeUrl])
  const c = await attempt('09:45', (w) => { w.db.rows('trip_actions')[0].title = 'Book the flights' })
  assert(c.idempotencyKey !== a.idempotencyKey)
  assert(a.idempotencyKey!.length <= 256)
  assertStringIncludes(a.text, 'https://trips.example/unsubscribe#t=')
  assert(!a.html!.includes('functions/v1/email-unsubscribe'), 'people are never sent to the function: it cannot show a page')
  restore()
})
