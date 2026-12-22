import { describe, it, expect } from 'vitest'
import { areYouComing } from './areYouComing'
import { rsvpStanding, tripPlaces, type RsvpPersonInput } from '../../people/lib/rsvpStanding'

const NOW = new Date('2027-03-01T12:00:00Z')
function standingFor(person: RsvpPersonInput, others: RsvpPersonInput[] = [], trip = { confirmation_enabled: true, confirmation_deadline: null as string | null, capacity_limit: null as number | null }, stage: Parameters<typeof rsvpStanding>[0]['stage'] = 'confirming_participants', today = '2027-03-01') {
  return rsvpStanding({ trip, stage, person, places: tripPlaces(trip, [person, ...others]), today, now: NOW })
}
const me = { user_id: 'me', confirmation_status: 'pending' }

describe('areYouComing', () => {
  it('shows for someone who has not answered', () => {
    expect(areYouComing({ trackingOn: true, me, standing: standingFor(me) })).toEqual({ show: true, late: false })
  })
  it('shows as late once the reply-by day has passed', () => {
    const trip = { confirmation_enabled: true, confirmation_deadline: '2027-02-20T00:00:00Z', capacity_limit: null }
    expect(areYouComing({ trackingOn: true, me, standing: standingFor(me, [], trip) })).toEqual({ show: true, late: true })
  })
  it('does not show for someone who already answered, a maybe included (the maybe rule: not asked again)', () => {
    for (const s of ['confirmed', 'interested', 'conditional', 'declined', 'cancelled', 'waitlist']) {
      const p = { user_id: 'me', confirmation_status: s }
      expect(areYouComing({ trackingOn: true, me: p, standing: standingFor(p) })).toEqual({ show: false })
    }
  })
  it('does not show when the trip is full (nothing for them to do)', () => {
    const trip = { confirmation_enabled: true, confirmation_deadline: null, capacity_limit: 1 }
    const others = [{ user_id: 'x', confirmation_status: 'confirmed' }]
    expect(areYouComing({ trackingOn: true, me, standing: standingFor(me, others, trip) })).toEqual({ show: false })
  })
  it('does not show once the trip is booked (replies have closed)', () => {
    expect(areYouComing({ trackingOn: true, me, standing: standingFor(me, [], undefined, 'booked_awaiting_departure') })).toEqual({ show: false })
  })
  it('does not show when tracking is off, the person is not on the trip, or they were removed', () => {
    expect(areYouComing({ trackingOn: false, me, standing: standingFor(me) })).toEqual({ show: false })
    expect(areYouComing({ trackingOn: true, me: null, standing: null })).toEqual({ show: false })
    expect(areYouComing({ trackingOn: true, me: { ...me, active: false }, standing: standingFor(me) })).toEqual({ show: false })
  })
})
