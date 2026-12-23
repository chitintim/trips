// Stopping reminders never costs a person their place or their money (P14): every email kind × both switches × the trip mute × paused, the second
// switch's absence, messages to the group, to-dos for people who may not come, and the subjects. Fake database, fake sender, .invalid addresses.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import { digestLead, SUBJECT_MAX, type SubjectItem } from '../_shared/emailTemplateSubject.ts'
import { decideReceiptNotice } from '../_shared/receiptNoticeCore.ts'
import { recipientDecision } from '../_shared/paymentNoticeCore.ts'
import { verifyUnsubscribeToken } from '../_shared/unsubscribeToken.ts'
import { CHASE_KINDS } from './chaseKinds.ts'
import { dueTomorrow, ACTION, baseTrip, KAI, MIA, notifications, person, SAM, TRIP, user, world } from './scenario.ts'
import { REMINDER_SCHEDULE } from './schedule.ts'
import { newId } from './testing.ts'

// ---- nothing can reach a person: the sender is a fake, and any request that is not to this machine throws
const realFetch = globalThis.fetch
globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
  const host = new URL(input instanceof Request ? input.url : String(input)).hostname
  if (host !== '127.0.0.1') throw new Error(`network blocked in tests: ${host}`)
  return realFetch(input, init)
}) as typeof fetch

Deno.test('the network is blocked: a real provider cannot be reached from these tests', () => {
  let message = ''
  try { fetch('https://api.resend.com/emails') } catch (e) { message = (e as Error).message }
  assertEquals(message, 'network blocked in tests: api.resend.com')
})

// ---- the table ---------------------------------------------------------------------------------------------------------------------------------
type Choices = { reminders: boolean; personal: boolean | undefined; deleted?: boolean }
const CHOICES: Choices[] = [true, false].flatMap((reminders) => [true, false, undefined].map((personal) => ({ reminders, personal })))
  .concat([{ reminders: true, personal: true, deleted: true } as Choices])

/** Which switch each email kind answers to. Every kind the engine or the notice functions can send is here. */
const DIGEST_KINDS = REMINDER_SCHEDULE.filter((r) => r.channel === 'daily_email').map((r) => r.kind)
const REMINDER_EMAILS = [...DIGEST_KINDS, 'receipt_reminder']
const PERSONAL_EMAILS = [
  'waitlist_offer', 'payment_paid_notice', 'payment_confirmed_notice', 'payment_reask_notice', 'payment_retracted_notice', 'payment_disputed_notice', 'receipt_table', 'receipt_result',
]

Deno.test('the table covers every kind of email there is', () => {
  assertEquals([...DIGEST_KINDS, 'waitlist_offer'].sort(), [...CHASE_KINDS].sort())
})

const factsFor = (kind: string, c: Choices) => ({
  email: 'kai@example.invalid',
  emailNotificationsEnabled: c.reminders,
  personalEmailsEnabled: REMINDER_EMAILS.includes(kind) ? undefined : c.personal,
  deletedAt: c.deleted ? '2026-12-01T00:00:00Z' : null,
  channelAvailable: true,
})
const expected = (kind: string, c: Choices, muted = false, paused = false): boolean => {
  if (c.deleted) return false
  if (PERSONAL_EMAILS.includes(kind)) return c.personal ?? c.reminders // one switch: today's rule; trip mute and pause never stop these
  return c.reminders && !muted && !paused
}

Deno.test('table: payment and receipt notices × both switches (the gate every sender uses)', () => {
  const now = new Date('2026-12-22T09:00:00Z')
  const receipt = { noticesEnabled: true, frozen: false, claimsSentAt: '2026-12-21T00:00:00Z', claimsClosedAt: null, claimDeadline: '2026-12-23T00:00:00Z' }
  for (const c of CHOICES) {
    for (const kind of PERSONAL_EMAILS.filter((k) => k.startsWith('payment_'))) assertEquals(recipientDecision(factsFor(kind, c)).send, expected(kind, c), `${kind} ${JSON.stringify(c)}`)
    for (const type of ['table', 'reminder', 'result'] as const) {
      const kind = `receipt_${type}`
      const r = type === 'result' ? { ...receipt, claimsClosedAt: '2026-12-22T00:00:00Z' } : receipt
      assertEquals(decideReceiptNotice({ type, receipt: r, recipient: factsFor(kind, c), recipientId: KAI, actorId: null, now }).send, expected(kind, c), `${kind} ${JSON.stringify(c)}`)
    }
  }
})

const kaiRow = (c: Choices) => user(KAI, 'Kai', {
  email_notifications_enabled: c.reminders,
  ...(c.personal === undefined ? {} : { personal_emails_enabled: c.personal }),
  ...(c.deleted ? { deleted_at: '2026-12-01T00:00:00Z' } : {}),
})

/** What a `muted`, `paused` trip does to the engine's own two kinds of send, run for real. */
Deno.test('table: the daily email and the place offer, through the engine × both switches × trip mute × paused', async () => {
  for (const c of CHOICES) {
    for (const muted of [false, true]) {
      for (const paused of [false, true]) {
        const at = `${JSON.stringify(c)} muted=${muted} paused=${paused}`
        const digest = world({
          users: [user(SAM, 'Sam'), kaiRow(c)], trip_participants: [person(TRIP, SAM), person(TRIP, KAI, { reminders_muted: muted })],
          trips: [baseTrip({ chase_settings: { enabled: true, action_reminders: true, paused } })], trip_actions: [dueTomorrow({ assigned_to: KAI })],
        })
        digest.at('2026-12-22T01:00:00Z') // 01:00 London, nobody is due
        await digest.run()
        digest.at('2026-12-22T09:00:00Z')
        await digest.run()
        assertEquals(digest.sender.sent.length === 1, expected('action_due_1d', c, muted, paused), `daily ${at}`)

        const offer = world({
          users: [user(SAM, 'Sam'), kaiRow(c)], trip_actions: [],
          trips: [baseTrip({ capacity_limit: 2, confirmation_enabled: true, chase_settings: { enabled: false, action_reminders: false, paused } })],
          trip_participants: [person(TRIP, SAM), person(TRIP, KAI, { confirmation_status: 'waitlist', reminders_muted: muted, waitlisted_at: '2026-12-01T10:00:00Z' })],
        })
        await offer.run()
        assertEquals(offer.sender.sent.length === 1, expected('waitlist_offer', c, muted, paused), `offer ${at}`)
        const offered = offer.db.rows('trip_participants').find((p) => p.user_id === KAI)!.waitlist_offer_expires_at !== null
        assertEquals(offered, !c.deleted, `the turn is kept whatever the switches say: ${at}`)
      }
    }
  }
})

Deno.test('dry run and a live run agree about who gets what, whatever the switches', async () => {
  for (const c of CHOICES) {
    const seed = () => ({ users: [user(SAM, 'Sam'), kaiRow(c)], trip_participants: [person(TRIP, SAM), person(TRIP, KAI)], trip_actions: [dueTomorrow({ assigned_to: KAI })] })
    const live = world(seed())
    await live.run()
    const dry = world(seed(), { mode: 'dry_run' })
    const r = await dry.run() as { planned: Array<{ subject: string }> }
    assertEquals([dry.sender.attempts, r.planned.map((p) => p.subject)], [0, live.sender.sent.map((m) => m.subject)], JSON.stringify(c))
  }
})

// ---- the links -----------------------------------------------------------------------------------------------------------------------------------
Deno.test('a place offer carries the personal link once there are two switches, and the old one before', async () => {
  for (const [extra, scope, label] of [
    [{ personal_emails_enabled: true }, 'personal', 'Stop emails about my money and my place'],
    [{}, 'all', 'Stop all reminder emails'],
  ] as const) {
    const w = world({
      users: [user(SAM, 'Sam'), user(KAI, 'Kai', extra)], trip_actions: [],
      trips: [baseTrip({ capacity_limit: 2, confirmation_enabled: true, chase_settings: { enabled: false, action_reminders: false } })],
      trip_participants: [person(TRIP, SAM), person(TRIP, KAI, { confirmation_status: 'waitlist' })],
    })
    await w.run()
    const mail = w.sender.sent[0]
    const token = mail.unsubscribeUrl!.split('?t=')[1]
    assertEquals((await verifyUnsubscribeToken(token, 'u'.repeat(32)))?.scope, scope)
    assertStringIncludes(mail.text, `${label}: https://trips.example/unsubscribe#t=${token}`)
    assertStringIncludes(mail.text, 'Change this in your profile: https://trips.example/?profile=emails')
  }
})

// ---- messages to the group -----------------------------------------------------------------------------------------------------------------------
const update = (extra: Record<string, unknown> = {}) => ({ id: newId(), trip_id: TRIP, author: SAM, kind: 'plan', body: 'Team dinner is now 20:00', created_at: '2026-12-21T18:00:00Z', ...extra })
const quietTrip = (extra: Record<string, unknown> = {}) => baseTrip({ name: 'Japow 2027', chase_settings: { enabled: false, action_reminders: false }, ...extra })

Deno.test('"Tell the group": in the daily email with the reminders off, once ever, never to the author, never to people who are out', async () => {
  const w = world({
    trips: [quietTrip()], trip_actions: [], trip_updates: [update()],
    trip_participants: [person(TRIP, SAM, { role: 'organizer' }), person(TRIP, KAI, { confirmation_status: 'waitlist' }), person(TRIP, MIA, { confirmation_status: 'declined' })],
  })
  await w.run()
  assertEquals(w.sender.sent.map((m) => m.toEmail), ['kai@example.invalid'])
  const mail = w.sender.sent[0]
  assertEquals(mail.subject, 'Japow 2027: news from the group')
  assertStringIncludes(mail.text, 'From Sam: Team dinner is now 20:00')
  assertStringIncludes(mail.text, `Open the trip: https://trips.example/${TRIP}`)
  assertEquals(notifications(w.db, { kind: 'group_update' }).map((r) => [r.user_id, r.status, r.dedupe_key.endsWith(`:${KAI}:1`)]), [[KAI, 'sent', true]])
  w.at('2026-12-23T08:30:00Z')
  await w.run()
  assertEquals(w.sender.sent.length, 1, 'once per person ever')
})

Deno.test('"Tell the group": newest first, above the trip\'s other things, inside the one email of the day', async () => {
  const w = world({
    trips: [baseTrip()], users: [user(SAM, 'Sam'), user(KAI, 'Kai')], trip_participants: [person(TRIP, SAM), person(TRIP, KAI)],
    trip_actions: [dueTomorrow({ assigned_to: KAI })],
    trip_updates: [update({ body: 'Older news', created_at: '2026-12-21T10:00:00Z' }), update({ body: 'Newer\nnews', created_at: '2026-12-21T20:00:00Z' })],
  })
  await w.run()
  assertEquals(w.sender.sent.length, 1)
  const text = w.sender.sent[0].text
  assert(text.indexOf('From Sam: Newer news') < text.indexOf('From Sam: Older news') && text.indexOf('Older news') < text.indexOf('Book flights'), text)
  assertEquals(w.sender.sent[0].subject, 'Japow: a to-do is due tomorrow', 'something to do leads the subject')
})

Deno.test('"Tell the group": not when paused, muted, reminders off, older than 48 hours, or before the table exists; only planned outside live', async () => {
  const base = { trips: [quietTrip()], trip_actions: [], users: [user(SAM, 'Sam'), user(KAI, 'Kai')], trip_participants: [person(TRIP, SAM), person(TRIP, KAI)], trip_updates: [update()] }
  const none = async (seed: Parameters<typeof world>[0], why: string, mode?: 'digest_preview' | 'dry_run') => {
    const w = world(seed, mode ? { mode } : {})
    await w.run()
    assertEquals(w.sender.attempts, 0, why)
  }
  await none({ ...base, trips: [quietTrip({ chase_settings: { paused: true } })] }, 'paused')
  await none({ ...base, trip_participants: [person(TRIP, SAM), person(TRIP, KAI, { reminders_muted: true })] }, 'muted')
  const off = world({ ...base, users: [user(SAM, 'Sam'), user(KAI, 'Kai', { email_notifications_enabled: false })] })
  await off.run()
  assertEquals([off.sender.attempts, notifications(off.db).length], [0, 0], 'reminders off: nothing, and no log line either')
  await none({ ...base, trip_updates: [update({ created_at: '2026-12-20T08:00:00Z' })] }, 'older than 48 hours')
  await none({ ...base, trip_updates: [] }, 'nothing to tell')
  await none(base, 'preview only plans it', 'digest_preview')
  await none(base, 'dry run only plans it', 'dry_run')
  const w = world(base)
  w.db.failOnce('trip_updates', 'select', { code: 'PGRST205', message: "Could not find the table 'public.trip_updates' in the schema cache" })
  await w.run()
  assertEquals(w.sender.attempts, 0)
})

Deno.test('quiet hours hold a message like the rest of the trip\'s things', async () => {
  const w = world({
    trips: [quietTrip({ chase_settings: { quiet_hours: { start: 7, end: 12 } } })], trip_actions: [], users: [user(SAM, 'Sam'), user(KAI, 'Kai')],
    trip_participants: [person(TRIP, SAM), person(TRIP, KAI)], trip_updates: [update()],
  })
  await w.run()
  assertEquals(w.sender.attempts, 0)
  w.at('2026-12-22T12:30:00Z')
  await w.run()
  assertEquals(w.sender.sent.length, 1)
})

// ---- to-dos for everyone -------------------------------------------------------------------------------------------------------------------------
Deno.test('a to-do for everyone is not emailed to somebody on the waitlist or not sure; their own to-do is', async () => {
  for (const status of ['waitlist', 'interested', 'conditional']) {
    const seed = (assigned: string | null, trip: Record<string, unknown> = {}) => ({
      trips: [baseTrip({ confirmation_enabled: true, ...trip })], users: [user(KAI, 'Kai')], trip_participants: [person(TRIP, KAI, { confirmation_status: status })],
      trip_actions: [dueTomorrow({ id: ACTION, assigned_to: assigned, who_mode: assigned ? 'someone' : 'everyone' })],
    })
    const everyone = world(seed(null))
    await everyone.run()
    assertEquals(everyone.sender.attempts, 0, status)
    const mine = world(seed(KAI))
    await mine.run()
    assertEquals(mine.sender.sent.length, 1, status)
    const noAsking = world(seed(null, { confirmation_enabled: false }))
    await noAsking.run()
    assertEquals(noAsking.sender.sent.length, 1, 'a trip that does not ask who is coming holds nothing')
  }
})

// ---- subjects --------------------------------------------------------------------------------------------------------------------------------------
const TODAY = '2026-12-22' // a Tuesday
const item = (kind: string, extra: Partial<SubjectItem> = {}): SubjectItem => ({ kind, tripId: 't1', tripName: 'Japow 2027', link: `https://trips.example/${kind}`, ...extra })

Deno.test('subject: the most important thing and its day', () => {
  const s = (items: SubjectItem[]) => digestLead(items, TODAY).subject
  assertEquals(s([item('pending_rsvp', { day: '2026-12-25' })]), 'Japow 2027: reply by Friday')
  const q = item('unvoted_poll', { day: '2026-12-23' })
  assertEquals(s([q, q, { ...q, kind: 'unfilled_order' }, item('pending_rsvp', { day: '2026-12-25' })]), 'Japow 2027: 3 questions close tomorrow')
  assertEquals(s([item('unclaimed_items'), item('action_due_7d', { day: '2027-01-11' })]), 'Japow 2027: a to-do is due Mon 11 Jan')
  assertEquals(s([item('overdue_action', { day: '2026-12-01' }), item('pending_rsvp', { day: '2026-12-22' })]), 'Japow 2027: reply by today')
  assertEquals(s([item('pending_rsvp', { day: '2026-12-25' }), item('unclaimed_items', { tripId: 't2', tripName: 'Alps' })]), '2 trips need you: reply by Friday')
  assertEquals(s([item('decision'), item('group_update')]), 'Japow 2027: news from the group')
  assertEquals(s([item('decision'), item('decision', { tripId: 't2' })]), 'News from 2 trips')
  assertEquals(s([item('pending_rsvp', { day: '2026-12-25' }), item('decision', { tripId: 't2' })]), 'Japow 2027: reply by Friday', 'news alone does not make a trip "need you"')
})

Deno.test('subject: at most 60 characters, the trip\'s name cut at a word, and no ellipsis', () => {
  const long = item('unvoted_poll', { day: '2026-12-25', tripName: 'The annual February ski week in the French Alps with everybody' })
  const { subject } = digestLead([long, long], TODAY)
  assert(subject.length <= SUBJECT_MAX, subject)
  assertEquals(subject, 'The annual February ski week in: 2 questions close Friday')
  for (const kind of CHASE_KINDS) assert(digestLead([item(kind, { day: '2026-12-23', tripName: 'x'.repeat(90) })], TODAY).subject.length <= SUBJECT_MAX, kind)
})

Deno.test('the one button goes to the first thing', () => {
  assertEquals(digestLead([item('unclaimed_items'), item('pending_rsvp', { day: '2026-12-25' })], TODAY).button, { label: "Say if you're coming", url: 'https://trips.example/pending_rsvp' })
})

