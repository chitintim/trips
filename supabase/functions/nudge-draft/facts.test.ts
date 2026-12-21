// A nudge may only claim what is true: the person is on the trip, and the thing is really waiting on them. Fake reader, no network.
import { assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { ValidationError } from '../_shared/errors.ts'
import { verifyNudge, type NudgeReader } from './facts.ts'

const TRIP = '10000000-0000-4000-8000-000000000001'
const OTHER = '10000000-0000-4000-8000-000000000002'
const ME = 'aaaaaaaa-0000-4000-8000-000000000001'
const ANA = 'aaaaaaaa-0000-4000-8000-000000000002'
const ENT = 'eeeeeeee-0000-4000-8000-000000000001'

function reader(over: Partial<NudgeReader> = {}): NudgeReader {
  return {
    participant: (_t, u) => Promise.resolve(u === ANA ? { active: true, confirmation_status: 'pending' } : u === 'gone' ? { active: false, confirmation_status: null } : null),
    settlement: () => Promise.resolve({ trip_id: TRIP, from_user_id: ANA, amount: 12.5, currency: 'EUR', status: 'suggested' }),
    expense: () => Promise.resolve({ trip_id: TRIP, participant_ids: null, description: 'Dinner', amount: 80, currency: 'EUR', status: 'unallocated' }),
    section: () => Promise.resolve({ trip_id: TRIP, title: 'Where to eat?', status: 'in_progress', vote_deadline: '2026-12-05' }),
    answersBy: () => Promise.resolve(0),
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
  assertEquals((await ask('unpaid_settlement', reader())).detail, 'They have an unpaid settlement of EUR 12.5.')
  await refuses(ask('unpaid_settlement', reader({ settlement: () => Promise.resolve({ trip_id: OTHER, from_user_id: ANA, amount: 1, currency: 'EUR', status: 'suggested' }) })))     // another trip
  await refuses(ask('unpaid_settlement', reader({ settlement: () => Promise.resolve({ trip_id: TRIP, from_user_id: ME, amount: 1, currency: 'EUR', status: 'suggested' }) })))        // someone else owes it
  await refuses(ask('unpaid_settlement', reader({ settlement: () => Promise.resolve({ trip_id: TRIP, from_user_id: ANA, amount: 1, currency: 'EUR', status: 'confirmed' }) })))      // already paid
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
  assertEquals((await ask('unvoted_poll', reader())).detail, 'Poll "Where to eat?" needs their vote before 2026-12-05.')
  await refuses(ask('unvoted_poll', reader({ answersBy: () => Promise.resolve(1) })))
  await refuses(ask('unvoted_poll', reader({ section: () => Promise.resolve({ trip_id: TRIP, title: 'x', status: 'completed', vote_deadline: null }) })))
  await refuses(ask('unvoted_poll', reader({ section: () => Promise.resolve({ trip_id: OTHER, title: 'x', status: 'in_progress', vote_deadline: null }) })))
  assertEquals((await ask('unvoted_poll', reader({ section: () => Promise.resolve({ trip_id: TRIP, title: 'Q', status: 'in_progress', vote_deadline: null }) }))).detail, 'Poll "Q" needs their vote.')
})

Deno.test('booking and won-poll nudges: an id, when given, must belong to this trip', async () => {
  assertEquals((await ask('expiring_cancellation_window', reader())).detail.includes('free-cancellation'), true)
  await refuses(ask('expiring_cancellation_window', reader({ booking: () => Promise.resolve({ trip_id: OTHER }) })))
  await refuses(ask('unbooked_won_poll', reader({ section: () => Promise.resolve({ trip_id: OTHER, title: 'x', status: null, vote_deadline: null }) })))
  assertEquals((await ask('unbooked_won_poll', reader(), null)).detail.includes('needs booking'), true)
})
