import { describe, expect, it } from 'vitest'
import { invitedLine, offerEndsSoon, offerEndsWords, placesCell, placesLine, queueWords, replyByLine, replyByWords, standingLineWords, standingTagWords } from './peopleWords'
import type { RsvpStanding } from './rsvpStanding'

describe('people words', () => {
  it('says how full the trip is', () => {
    expect(placesLine({ capacity: 8, going: 8, waitlisted: 2, free: -2 })).toBe('Full · 8 of 8 places taken · 2 on the waitlist')
    expect(placesLine({ capacity: 1, going: 1, waitlisted: 0, free: 0 })).toBe('Full · 1 of 1 place taken')
    expect(placesLine({ capacity: 8, going: 6, waitlisted: 0, free: 2 })).toBe('6 of 8 places taken')
    expect(placesLine({ capacity: 8, going: 7, waitlisted: 1, free: 0 })).toBe('7 of 8 places taken · 1 on the waitlist · a free place is held for the waitlist')
    expect(placesLine({ capacity: null, going: 3, waitlisted: 0, free: null })).toBe('')
    expect(placesLine({ capacity: 8, going: 9, waitlisted: 0, free: -1 })).toBe('Full · 8 places for 9 going')
  })
  it('tells an organiser when more are invited than fit', () => {
    expect(placesCell(8, 12)).toBe('8 of 12 places taken')
    expect(placesCell(2, null)).toBe('2 going')
    expect(invitedLine(12, 8)).toBe('12 invited for 8 places')
    expect(invitedLine(8, 8)).toBe('')
    expect(invitedLine(12, null)).toBe('')
  })
  it('calls an offer soon within two days', () => {
    const now = Date.parse('2027-01-01T00:00:00Z')
    expect(offerEndsSoon('2027-01-03T00:00:00Z', now)).toBe(true)
    expect(offerEndsSoon('2027-01-03T00:00:01Z', now)).toBe(false)
    expect(offerEndsSoon('2026-12-31T00:00:00Z', now)).toBe(false)
  })
  it('adds how long is left to the reply-by date, amber from two days before', () => {
    const trip = { time_zone: 'Asia/Tokyo' }
    const now = new Date('2027-01-08T09:30:00Z')
    expect(replyByLine('2027-01-13T09:00:00.000Z', trip, now)).toEqual({ text: 'Reply by Wed 13 Jan · 5\u00a0days left', tone: 'muted' })
    expect(replyByLine('2027-01-09T09:00:00.000Z', trip, now)).toEqual({ text: 'Reply by Sat 9 Jan · 1\u00a0day left', tone: 'warn' })
    expect(replyByLine('2027-01-08T09:00:00.000Z', trip, now)).toEqual({ text: 'Reply by Fri 8 Jan · today', tone: 'warn' })
    expect(replyByLine('2027-01-07T09:00:00.000Z', trip, now)).toEqual({ text: 'Reply-by date was Thu 7 Jan. You can still reply.', tone: 'muted' })
    expect(replyByLine(null, trip, now)).toBeNull()
  })
  it('gives the reply-by date, and says when it has passed on the trip\'s clock', () => {
    const trip = { time_zone: 'Asia/Tokyo' }
    expect(replyByWords('2027-01-13T14:59:59.999Z', trip, new Date('2027-01-13T12:00:00Z'))).toBe('Reply by Wed 13 Jan')
    expect(replyByWords('2027-01-13T14:59:59.999Z', trip, new Date('2027-01-13T16:00:00Z'))).toBe('Reply-by date was Wed 13 Jan. You can still reply.')
    expect(replyByWords(null, trip)).toBeNull()
  })
  it('counts the queue in words', () => {
    expect([1, 2, 11, 21].map(queueWords)).toEqual(['First in line', 'Second in line', '11th in line', '21st in line'])
  })
  it('says how long an offer has left', () => {
    const now = Date.parse('2027-01-01T00:00:00Z')
    // under 48 hours the hours are counted: "1 day" would hide most of a second one
    expect(offerEndsWords('2027-01-02T12:00:00Z', now)).toBe('offer ends in 36 hours')
    expect(offerEndsWords('2027-01-03T00:00:00Z', now)).toBe('offer ends in 2 days')
    expect(offerEndsWords('2027-01-01T05:30:00Z', now)).toBe('offer ends in 5 hours')
    expect(offerEndsWords('2027-01-01T00:00:10Z', now)).toBe('offer ends in 1 minute')
  })
})

describe('closed is said only when a reply is really refused', () => {
  const trip = { time_zone: 'Asia/Tokyo' }
  const now = new Date('2027-01-08T03:00:00Z')
  it.each([
    ['the day itself', '2027-01-08T09:00:00.000Z', null, 'Reply by Fri 8 Jan · today'],
    ['the day after', '2027-01-07T09:00:00.000Z', null, 'Reply-by date was Thu 7 Jan. You can still reply.'],
    ['an archived trip', '2027-01-07T09:00:00.000Z', '2027-01-08T00:00:00Z', 'Replies closed on Thu 7 Jan'],
  ])('%s', (_name, deadline, archived_at, words) => {
    expect(replyByLine(deadline, { ...trip, archived_at } as typeof trip, now)?.text).toBe(words)
  })

  const standing = (kind: string) => ({ kind, status: 'pending', repliesClosed: true, underway: false, placeHeld: false, blocksBooking: false }) as unknown as RsvpStanding
  it.each([
    ['late', 'Reply-by passed', null],
    ['closed', 'Trip booked', "Japow is booked. You didn't reply."],
    ['no_place', 'Trip full', "Japow is full, so there's nothing you need to do."],
  ])('a %s person is not told replies have closed', (kind, tag, line) => {
    expect(standingTagWords(standing(kind))).toBe(tag)
    expect(standingLineWords(standing(kind), 'Japow')?.text ?? null).toBe(line)
  })
})
