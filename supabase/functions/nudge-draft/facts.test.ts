// A nudge may only claim what is true: the person is on the trip, and the thing is really waiting on them. Fake reader, no network.
import { assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { ValidationError } from '../_shared/errors.ts'
import { verifyNudge, type NudgeReader } from './facts.ts'

const TRIP = '10000000-0000-4000-8000-000000000001'
const OTHER = '10000000-0000-4000-8000-000000000002'
const ME = 'aaaaaaaa-0000-4000-8000-000000000001'
const ANA = 'aaaaaaaa-0000-4000-8000-000000000002'
const ENT = 'eeeeeeee-0000-4000-8000-000000000001'

type Settlement = NonNullable<Awaited<ReturnType<NudgeReader['settlement']>>>
const st = (over: Partial<Settlement>): Settlement => ({ trip_id: TRIP, from_user_id: ANA, to_user_id: ME, amount: 12.5, currency: 'EUR', status: 'suggested', receipt_disputed_at: null, ...over })

/** The gate's yes for the listed payment the cases name. */
const ASKABLE = { kind: 'pay', rows: [{ to: ME, minor: 1250, currency: 'EUR', listedId: ENT }] } as unknown as Awaited<ReturnType<NudgeReader['gate']>>

function reader(over: Partial<NudgeReader> = {}): NudgeReader {
  return {
    gate: () => Promise.resolve(ASKABLE),
    secrets: () => Promise.resolve([]),
    participant: (_t, u) => Promise.resolve(u === ANA ? { active: true, confirmation_status: 'pending' } : u === 'gone' ? { active: false, confirmation_status: null } : null),
    settlement: () => Promise.resolve(st({})),
    expense: () => Promise.resolve({ trip_id: TRIP, participant_ids: null, description: 'Dinner', amount: 80, currency: 'EUR', status: 'unallocated' }),
    section: () => Promise.resolve({ trip_id: TRIP, title: 'Where to eat?', status: 'in_progress', vote_deadline: '2026-12-05' }),
    hasAnswered: () => Promise.resolve(false),
    booking: () => Promise.resolve({ trip_id: TRIP }),
    ...over,
  }
}
const ask = (blockerType: Parameters<typeof verifyNudge>[1]['blockerType'], r: NudgeReader, entityId: string | null = ENT, targetUserId = ANA) => verifyNudge(r, { tripId: TRIP, targetUserId, blockerType, entityId })
const refuses = async (p: Promise<unknown>) => { await assertRejects(() => p, ValidationError) }

Deno.test('the target must be an active person on this trip', async () => {
  await refuses(ask('pending_rsvp', reader(), null, ME))      // not on the trip
  await refuses(ask('pending_rsvp', reader(), null, 'gone'))  // left the trip
})

Deno.test('rsvp: only someone who has not answered', async () => {
  assertEquals((await ask('pending_rsvp', reader(), null)).detail, 'They have not confirmed whether they are joining the trip yet.')
  for (const s of ['confirmed', 'declined']) await refuses(ask('pending_rsvp', reader({ participant: () => Promise.resolve({ active: true, confirmation_status: s }) }), null))
  assertEquals((await ask('pending_rsvp', reader({ participant: () => Promise.resolve({ active: true, confirmation_status: null }) }), null)).detail.length > 0, true)
})

Deno.test('settlement: it is on this trip, the target is the one who owes it, and it is unpaid; the detail comes from the row', async () => {
  assertEquals((await ask('unpaid_settlement', reader())).detail, 'They have an unpaid payment of EUR 12.5.')
  await refuses(ask('unpaid_settlement', reader({ settlement: () => Promise.resolve(st({ trip_id: OTHER })) })))     // another trip
  await refuses(ask('unpaid_settlement', reader({ settlement: () => Promise.resolve(st({ from_user_id: ME, to_user_id: ANA })) })))        // someone else owes it
  await refuses(ask('unpaid_settlement', reader({ settlement: () => Promise.resolve(st({ status: 'confirmed' })) })))      // already paid
  await refuses(ask('unpaid_settlement', reader({ settlement: () => Promise.resolve(null) })))
  assertEquals((await ask('unpaid_settlement', reader(), null)).detail, '') // no id: nothing specific is claimed
})

Deno.test('receipt: on this trip, the target is on it, and items are still unclaimed', async () => {
  assertEquals((await ask('unclaimed_items', reader())).detail, 'Receipt "Dinner" (EUR 80) has items awaiting their claim.')
  const e = (over: Record<string, unknown>) => reader({ expense: () => Promise.resolve({ trip_id: TRIP, participant_ids: null, description: 'D', amount: 1, currency: 'EUR', status: 'unallocated', ...over }) })
  assertEquals((await ask('unclaimed_items', e({ participant_ids: [ANA, ME] }))).detail.includes('awaiting'), true)
  await refuses(ask('unclaimed_items', e({ participant_ids: [ME] })))   // the receipt is not theirs
  await refuses(ask('unclaimed_items', e({ trip_id: OTHER })))
  await refuses(ask('unclaimed_items', e({ status: 'allocated' })))
  await refuses(ask('unclaimed_items', e({ status: 'confirmed' })))
})

Deno.test('poll: on this trip, still open, and the target has not voted, passed or picked', async () => {
  assertEquals((await ask('unvoted_poll', reader())).detail, 'Question "Where to eat?" needs their answer before 2026-12-05.')
  await refuses(ask('unvoted_poll', reader({ hasAnswered: () => Promise.resolve(true) })))
  await refuses(ask('unvoted_poll', reader({ section: () => Promise.resolve({ trip_id: TRIP, title: 'x', status: 'completed', vote_deadline: null }) })))
  await refuses(ask('unvoted_poll', reader({ section: () => Promise.resolve({ trip_id: OTHER, title: 'x', status: 'in_progress', vote_deadline: null }) })))
  assertEquals((await ask('unvoted_poll', reader({ section: () => Promise.resolve({ trip_id: TRIP, title: 'Q', status: 'in_progress', vote_deadline: null }) }))).detail, 'Question "Q" needs their answer.')
})

Deno.test('booking and won-poll nudges: an id, when given, must belong to this trip', async () => {
  assertEquals((await ask('expiring_cancellation_window', reader())).detail.includes('free-cancellation'), true)
  await refuses(ask('expiring_cancellation_window', reader({ booking: () => Promise.resolve({ trip_id: OTHER }) })))
  await refuses(ask('unbooked_won_poll', reader({ section: () => Promise.resolve({ trip_id: OTHER, title: 'x', status: null, vote_deadline: null }) })))
  assertEquals((await ask('unbooked_won_poll', reader(), null)).detail.includes('needs booking'), true)
})

// One row per way the organiser console can ask for a payment nudge (pay, confirm_payment, respond_payment), plus the ways it must not.
// ANA is the person being nudged; ME is the other party.
Deno.test('settlement nudges: the right party and status for each to-do kind, and nothing else', async () => {
  const cases: Array<{ name: string; row: Settlement; accepted: boolean; says?: string }> = [
    { name: 'pay: payer, suggested', row: st({ from_user_id: ANA, to_user_id: ME, status: 'suggested' }), accepted: true, says: 'unpaid payment' },
    { name: 'pay: the receiver is not the one to chase', row: st({ from_user_id: ME, to_user_id: ANA, status: 'suggested' }), accepted: false },
    { name: 'confirm_payment: receiver, marked paid', row: st({ from_user_id: ME, to_user_id: ANA, status: 'marked_paid' }), accepted: true, says: 'not yet confirmed' },
    { name: 'confirm_payment: the payer is not the one to confirm', row: st({ from_user_id: ANA, to_user_id: ME, status: 'marked_paid' }), accepted: false },
    { name: 'confirm_payment: not once the receiver has said it did not arrive', row: st({ from_user_id: ME, to_user_id: ANA, status: 'marked_paid', receipt_disputed_at: '2026-12-01T10:00:00Z' }), accepted: false },
    { name: 'respond_payment: payer, marked paid, disputed', row: st({ from_user_id: ANA, to_user_id: ME, status: 'marked_paid', receipt_disputed_at: '2026-12-01T10:00:00Z' }), accepted: true, says: 'has not arrived' },
    { name: 'respond_payment: the receiver is not the one to respond', row: st({ from_user_id: ME, to_user_id: ANA, status: 'marked_paid', receipt_disputed_at: '2026-12-01T10:00:00Z' }), accepted: false },
    { name: 'a payer whose payment is marked paid and not disputed has nothing to do', row: st({ from_user_id: ANA, to_user_id: ME, status: 'marked_paid' }), accepted: false },
    { name: 'confirmed is done', row: st({ from_user_id: ANA, status: 'confirmed' }), accepted: false },
    { name: 'confirmed is done for the receiver too', row: st({ from_user_id: ME, to_user_id: ANA, status: 'confirmed' }), accepted: false },
    { name: 'another trip', row: st({ trip_id: OTHER }), accepted: false },
  ]
  for (const c of cases) {
    const p = ask('unpaid_settlement', reader({ settlement: () => Promise.resolve(c.row) }))
    if (c.accepted) assertEquals((await p).detail.includes(c.says ?? ''), true, c.name)
    else await assertRejects(() => p, ValidationError, undefined, c.name)
  }
})

// Every blocker type the console can send, with one row that is accepted and one that is refused, so a new type cannot ship without a rule.
Deno.test('every blocker type has a rule: accepted when the thing is waiting on the person, refused when it is not', async () => {
  const BLOCKER_TYPES = ['pending_rsvp', 'unvoted_poll', 'unclaimed_items', 'unpaid_settlement', 'unbooked_won_poll', 'expiring_cancellation_window'] as const
  const table: Record<(typeof BLOCKER_TYPES)[number], { ok: NudgeReader; no: NudgeReader }> = {
    pending_rsvp: { ok: reader(), no: reader({ participant: () => Promise.resolve({ active: true, confirmation_status: 'confirmed' }) }) },
    unvoted_poll: { ok: reader(), no: reader({ hasAnswered: () => Promise.resolve(true) }) },
    unclaimed_items: { ok: reader(), no: reader({ expense: () => Promise.resolve({ trip_id: TRIP, participant_ids: [ME], description: 'D', amount: 1, currency: 'EUR', status: 'unallocated' }) }) },
    unpaid_settlement: { ok: reader(), no: reader({ settlement: () => Promise.resolve(st({ status: 'confirmed' })) }) },
    unbooked_won_poll: { ok: reader(), no: reader({ section: () => Promise.resolve({ trip_id: OTHER, title: 'x', status: null, vote_deadline: null }) }) },
    expiring_cancellation_window: { ok: reader(), no: reader({ booking: () => Promise.resolve({ trip_id: OTHER }) }) },
  }
  for (const t of BLOCKER_TYPES) {
    assertEquals((await ask(t, table[t].ok)).detail.length > 0, true, `${t} accepted`)
    await refuses(ask(t, table[t].no))
    assertEquals((await ask(t, table[t].ok, null)).detail.length >= 0, true, `${t} without an id`)
  }
})

Deno.test('a private title is not sent to the model: a question or a receipt about a personal detail', async () => {
  for (const title of ['Send me your passport number', 'Gate code 4471', 'Wi-Fi password']) {
    const poll = await ask('unvoted_poll', reader({ section: () => Promise.resolve({ trip_id: TRIP, title, status: 'in_progress', vote_deadline: '2026-12-05' }) }))
    const receipt = await ask('unclaimed_items', reader({ expense: () => Promise.resolve({ trip_id: TRIP, participant_ids: null, description: title, amount: 80, currency: 'EUR', status: 'unallocated' }) }))
    for (const d of [poll, receipt]) assertEquals(d.detail, 'They have something left on their list.')
  }
})


Deno.test('a title holding a booking reference of the trip is not sent to the model; nor when the references cannot be read', async () => {
  const section = () => Promise.resolve({ trip_id: TRIP, title: 'Is Blue Heron the right one?', status: 'in_progress', vote_deadline: null })
  const expense = () => Promise.resolve({ trip_id: TRIP, participant_ids: null, description: 'Blue Heron dinner', amount: 80, currency: 'EUR', status: 'unallocated' })
  for (const saved of [['Blue Heron'], null]) {
    const r = reader({ section, expense, secrets: () => Promise.resolve(saved) })
    for (const type of ['unvoted_poll', 'unclaimed_items'] as const) assertEquals((await ask(type, r)).detail, 'They have something left on their list.')
  }
  assertEquals((await ask('unvoted_poll', reader({ section }))).detail, 'Question "Is Blue Heron the right one?" needs their answer.')
})
