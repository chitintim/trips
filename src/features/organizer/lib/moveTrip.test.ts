import { describe, expect, it } from 'vitest'
import { moveImpact, movedMessage } from './moveTrip'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { TimelineEvent } from '../../../types'

const person = (id: string, name: string, confirmation_status: string) => ({ user_id: id, confirmation_status, user: { full_name: name, email: `${id}@example.test` } }) as unknown as ParticipantWithUser
const event = (title: string, event_date: string, extra: Record<string, unknown> = {}) => ({ title, event_date, participant_ids: null, metadata: null, ...extra }) as unknown as TimelineEvent
const next = { start: '2027-01-31', end: '2027-02-07' }

describe('moveImpact', () => {
  it('lists who said yes, who has entered travel, and what is left on other days', () => {
    const impact = moveImpact(
      next,
      [person('a', 'Ann Lee', 'confirmed'), person('b', 'Bo Ng', 'declined'), person('c', 'Cy Po', 'pending')],
      [
        { title: 'Villa', status: 'paid', booking_date: '2027-01-24', end_date: '2027-01-31' },
        { title: 'Old', status: 'cancelled', booking_date: '2027-01-24' },
        { title: 'Transfer', status: 'reserved', booking_date: '2027-02-01' },
      ],
      [event('Ski school', '2027-01-25'), event('Farewell', '2027-02-05'), event('Arrive', '2027-01-24', { participant_ids: ['a'], metadata: { travel_details: true } })]
    )
    expect(impact).toEqual({ anyReply: true, going: ['Ann'], replied: 2, bookings: ['Villa'], travellers: ['Ann'], planItems: ['Ski school'] })
  })
  it('nothing to warn about while nobody has answered', () => {
    expect(moveImpact(next, [person('c', 'Cy Po', 'pending')], [], []).anyReply).toBe(false)
  })
})

describe('movedMessage', () => {
  it('leaves the year out when both are in one year, and keeps it otherwise', () => {
    expect(movedMessage('Japow 2027', next, { start: '2027-01-24', end: '2027-01-31' }, 'L')).toBe(
      "Japow 2027 is now 31 Jan – 7 Feb instead of 24–31 Jan. If you've booked anything, have a look that it still works, and tell me if the new dates don't suit you.\nL"
    )
    expect(movedMessage('X', { start: '2027-01-02', end: '2027-01-05' }, { start: '2026-12-26', end: '2026-12-30' }, 'L')).toContain('2–5 Jan 2027 instead of 26–30 Dec 2026')
  })
  it('says everybody has been asked again when they have', () => {
    expect(movedMessage('Japow 2027', next, { start: '2027-01-24', end: '2027-01-31' }, 'L', true)).toBe(
      "Japow 2027 is now 31 Jan – 7 Feb instead of 24–31 Jan. If you've booked anything, have a look that it still works. I've asked everybody again, so could you say if you can still come?\nL"
    )
  })

})
