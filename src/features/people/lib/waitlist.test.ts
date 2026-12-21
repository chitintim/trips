import { describe, it, expect } from 'vitest'
import { getWaitlistQueue, getNextWaitlistOffer, computeOfferExpiry, DEFAULT_WAITLIST_OFFER_HOURS } from './waitlist'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { WaitlistFields } from './waitlist'

function participant(overrides: Partial<ParticipantWithUser> & WaitlistFields & { user_id: string }): ParticipantWithUser & WaitlistFields {
  return {
    trip_id: 'trip-1',
    role: 'participant',
    active: true,
    confirmation_status: 'waitlist',
    confirmation_note: null,
    confirmed_at: null,
    conditional_type: 'none',
    conditional_date: null,
    conditional_user_ids: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    waitlist_offer_expires_at: null,
    user: { id: overrides.user_id, full_name: overrides.user_id, email: `${overrides.user_id}@example.com` } as ParticipantWithUser['user'],
    ...overrides,
  } as ParticipantWithUser
}

describe('getWaitlistQueue', () => {
  it('orders by when each person joined the WAITLIST (waitlisted_at), not by when they joined the trip', () => {
    const participants = [
      participant({ user_id: 'a', created_at: '2026-01-01T00:00:00Z', waitlisted_at: '2026-03-05T00:00:00Z' }),
      participant({ user_id: 'b', created_at: '2026-02-02T00:00:00Z', waitlisted_at: '2026-03-01T00:00:00Z' }),
    ]
    const queue = getWaitlistQueue(participants)
    expect(queue.map((e) => e.participant.user_id)).toEqual(['b', 'a'])
    expect(queue[0].position).toBe(1)
    expect(queue[1].position).toBe(2)
  })

  it('people the old rows never stamped fall back to their last update, then to when they were added', () => {
    const participants = [
      participant({ user_id: 'a', waitlisted_at: null, updated_at: '2026-03-05T00:00:00Z' }),
      participant({ user_id: 'b', waitlisted_at: null, updated_at: '2026-03-01T00:00:00Z' }),
    ]
    expect(getWaitlistQueue(participants).map((e) => e.participant.user_id)).toEqual(['b', 'a'])
  })

  it('a tie goes to the lower id, as in the database', () => {
    const t = '2026-03-01T00:00:00Z'
    const participants = [participant({ user_id: 'b', waitlisted_at: t }), participant({ user_id: 'a', waitlisted_at: t })]
    expect(getWaitlistQueue(participants).map((e) => e.participant.user_id)).toEqual(['a', 'b'])
  })

  it('leaves out removed people', () => {
    expect(getWaitlistQueue([participant({ user_id: 'a', active: false })])).toHaveLength(0)
  })

  it('an offer the system already cleared still shows as ran out', () => {
    const queue = getWaitlistQueue([participant({ user_id: 'a', waitlist_offer_expires_at: null, waitlist_offer_lapsed_at: '2026-03-01T00:00:00Z' })])
    expect(queue[0].offerExpired).toBe(true)
    expect(queue[0].hasActiveOffer).toBe(false)
  })

  it('excludes non-waitlisted participants', () => {
    const participants = [participant({ user_id: 'a', confirmation_status: 'confirmed' })]
    expect(getWaitlistQueue(participants)).toHaveLength(0)
  })

  it('flags an active offer when expiry is in the future', () => {
    const future = new Date(Date.now() + 60_000).toISOString()
    const participants = [participant({ user_id: 'a', waitlist_offer_expires_at: future })]
    const queue = getWaitlistQueue(participants)
    expect(queue[0].hasActiveOffer).toBe(true)
    expect(queue[0].offerExpired).toBe(false)
  })

  it('flags an expired offer when expiry is in the past', () => {
    const past = new Date(Date.now() - 60_000).toISOString()
    const participants = [participant({ user_id: 'a', waitlist_offer_expires_at: past })]
    const queue = getWaitlistQueue(participants)
    expect(queue[0].hasActiveOffer).toBe(false)
    expect(queue[0].offerExpired).toBe(true)
  })
})

describe('getNextWaitlistOffer', () => {
  it('returns the first person in queue when nobody has an active offer', () => {
    const queue = getWaitlistQueue([participant({ user_id: 'a', waitlisted_at: '2026-02-01T00:00:00Z' }), participant({ user_id: 'b', waitlisted_at: '2026-02-02T00:00:00Z' })])
    expect(getNextWaitlistOffer(queue)?.participant.user_id).toBe('a')
  })

  it('passes over someone who already holds a live offer (their place is taken)', () => {
    const future = new Date(Date.now() + 60_000).toISOString()
    const queue = getWaitlistQueue([
      participant({ user_id: 'a', waitlisted_at: '2026-02-01T00:00:00Z', waitlist_offer_expires_at: future }),
      participant({ user_id: 'b', waitlisted_at: '2026-02-02T00:00:00Z' }),
    ])
    expect(getNextWaitlistOffer(queue)?.participant.user_id).toBe('b')
  })

  it('returns null when everyone waiting already holds a live offer', () => {
    const future = new Date(Date.now() + 60_000).toISOString()
    const queue = getWaitlistQueue([participant({ user_id: 'a', waitlist_offer_expires_at: future })])
    expect(getNextWaitlistOffer(queue)).toBeNull()
  })

  it('skips past an expired offer to the next unresolved person (the database does the same)', () => {
    const past = new Date(Date.now() - 60_000).toISOString()
    const queue = getWaitlistQueue([
      participant({ user_id: 'a', waitlist_offer_expires_at: past, waitlisted_at: '2026-02-01T00:00:00Z' }),
      participant({ user_id: 'b', waitlisted_at: '2026-02-02T00:00:00Z' }),
    ])
    expect(getNextWaitlistOffer(queue)?.participant.user_id).toBe('b')
  })

  it('when everyone has had a turn the queue order applies again', () => {
    const past = new Date(Date.now() - 60_000).toISOString()
    const queue = getWaitlistQueue([
      participant({ user_id: 'a', waitlist_offer_expires_at: past, waitlisted_at: '2026-02-01T00:00:00Z' }),
      participant({ user_id: 'b', waitlist_offer_expires_at: past, waitlisted_at: '2026-02-02T00:00:00Z' }),
    ])
    expect(getNextWaitlistOffer(queue)?.participant.user_id).toBe('a')
  })
})

describe('computeOfferExpiry', () => {
  it('defaults to 48 hours out', () => {
    const now = Date.now()
    const expiry = new Date(computeOfferExpiry(now)).getTime()
    expect(expiry - now).toBe(DEFAULT_WAITLIST_OFFER_HOURS * 60 * 60 * 1000)
  })

  it('respects a custom hours window', () => {
    const now = Date.now()
    const expiry = new Date(computeOfferExpiry(now, 24)).getTime()
    expect(expiry - now).toBe(24 * 60 * 60 * 1000)
  })
})
