import { describe, expect, it } from 'vitest'
import { offerEndsWords, placesLine, queueWords, replyByWords } from './peopleWords'

describe('people words', () => {
  it('says how full the trip is', () => {
    expect(placesLine({ capacity: 8, going: 8, waitlisted: 2, free: -2 })).toBe('All 8 places taken · 2 on the waitlist')
    expect(placesLine({ capacity: 8, going: 6, waitlisted: 0, free: 2 })).toBe('6 of 8 places taken')
    expect(placesLine({ capacity: 8, going: 7, waitlisted: 1, free: 0 })).toBe('7 of 8 places taken · 1 on the waitlist · a free place is held for the waitlist')
    expect(placesLine({ capacity: null, going: 3, waitlisted: 0, free: null })).toBe('')
    expect(placesLine({ capacity: 8, going: 9, waitlisted: 0, free: -1 })).toBe('8 places for 9 going')
  })
  it('gives the reply-by date, and says when it has passed on the trip\'s clock', () => {
    const trip = { time_zone: 'Asia/Tokyo' }
    expect(replyByWords('2027-01-13T14:59:59.999Z', trip, new Date('2027-01-13T12:00:00Z'))).toBe('Reply by Wed 13 Jan')
    expect(replyByWords('2027-01-13T14:59:59.999Z', trip, new Date('2027-01-13T16:00:00Z'))).toBe('Replies closed on Wed 13 Jan')
    expect(replyByWords(null, trip)).toBeNull()
  })
  it('counts the queue in words', () => {
    expect([1, 2, 11, 21].map(queueWords)).toEqual(['First in line', 'Second in line', '11th in line', '21st in line'])
  })
  it('says how long an offer has left', () => {
    const now = Date.parse('2027-01-01T00:00:00Z')
    expect(offerEndsWords('2027-01-02T05:00:00Z', now)).toBe('offer ends in 1 day')
    expect(offerEndsWords('2027-01-01T05:30:00Z', now)).toBe('offer ends in 5 hours')
    expect(offerEndsWords('2027-01-01T00:00:10Z', now)).toBe('offer ends in 1 minute')
  })
})
