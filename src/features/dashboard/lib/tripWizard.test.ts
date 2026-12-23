import { describe, expect, it } from 'vitest'
import { basicsBlockedReason, changedTripColumns, COMMON_ZONES, datesBlockedReason, movesBackwards, stageChoiceFor, STAGE_CHOICES, statusToWrite, zoneOptions, offeredReplyBy, repliesProblem } from './tripWizard'
import { isValidZone } from '../../../lib/time'

describe('stages', () => {
  it('offers exactly the five names, with no duplicate "Who\'s coming"', () => {
    expect(STAGE_CHOICES.map((c) => c.label)).toEqual(["Who's coming", 'Planning', 'Ready to go', 'On the trip', 'Finished'])
    expect(new Set(STAGE_CHOICES.map((c) => c.label)).size).toBe(5)
  })

  it('"Getting replies" shows as "Who\'s coming" and is not flattened when that is left alone', () => {
    expect(stageChoiceFor('confirming_participants')).toBe('gathering_interest')
    expect(statusToWrite('gathering_interest', 'confirming_participants')).toBeNull()
    expect(statusToWrite('booking_details', 'confirming_participants')).toBe('booking_details')
    expect(statusToWrite('booking_details', 'booking_details')).toBeNull()
  })

  it('moving back past what the dates say needs the tick; moving forward, or staying, does not', () => {
    const trip = { status: 'booking_details' as const, start_date: '2027-01-10', end_date: '2027-01-17' }
    // the trip is under way (dates are today): "Planning" is a step back
    expect(movesBackwards('booking_details', trip, '2027-01-12')).toBe(false) // unchanged from what is stored
    expect(movesBackwards('gathering_interest', trip, '2027-01-12')).toBe(true)
    expect(movesBackwards('trip_completed', trip, '2027-01-12')).toBe(false)
    // before the dates the stored stage is the stage: going earlier than the stored one is still a step back
    expect(movesBackwards('gathering_interest', trip, '2026-12-01')).toBe(true)
    // the dates are over: the effective stage is Finished, so anything earlier is a step back
    expect(movesBackwards('booked_awaiting_departure', trip, '2027-02-01')).toBe(true)
    expect(movesBackwards('trip_completed', trip, '2027-02-01')).toBe(false)
  })
})

describe('why "Next" is off', () => {
  it('says what is missing, in plain words', () => {
    expect(basicsBlockedReason('', '')).toMatch(/name/)
    expect(basicsBlockedReason('Chamonix', '')).toBe('Say where the trip is.')
    expect(basicsBlockedReason(' ', 'France')).toBe('Give the trip a name.')
    expect(basicsBlockedReason('Chamonix', 'France')).toBeNull()
  })

  it('fixed dates: first day, last day, and order', () => {
    const d = { mode: 'fixed' as const, start: '', end: '', candidates: [] }
    expect(datesBlockedReason(d)).toMatch(/first and last day/)
    expect(datesBlockedReason({ ...d, start: '2027-03-01' })).toBe('Pick the last day of the trip.')
    expect(datesBlockedReason({ ...d, end: '2027-03-01' })).toBe('Pick the first day of the trip.')
    expect(datesBlockedReason({ ...d, start: '2027-03-05', end: '2027-03-01' })).toMatch(/before the first day/)
    expect(datesBlockedReason({ ...d, start: '2027-03-01', end: '2027-03-05' })).toBeNull()
  })

  it('"let the group choose": two finished choices, and nothing half-filled', () => {
    const c = (start: string, end: string) => ({ start, end })
    const d = { mode: 'vote' as const, start: '', end: '', candidates: [c('', ''), c('', '')] }
    expect(datesBlockedReason(d)).toMatch(/at least two/)
    expect(datesBlockedReason({ ...d, candidates: [c('2027-03-01', '2027-03-05'), c('2027-04-01', '')] })).toMatch(/not finished/)
    expect(datesBlockedReason({ ...d, candidates: [c('2027-03-01', '2027-03-05'), c('2027-04-01', '2027-04-05')] })).toBeNull()
  })
})

describe('time zones', () => {
  it('every zone offered is a real one, shown with its offset, sorted west to east', () => {
    expect(COMMON_ZONES.every((z) => isValidZone(z))).toBe(true)
    const opts = zoneOptions(new Date('2027-01-10T12:00:00Z'))
    expect(opts.find((o) => o.value === 'Asia/Tokyo')?.label).toBe('Tokyo (UTC+9)')
    expect(opts.find((o) => o.value === 'America/New_York')?.label).toBe('New York (UTC-5)')
    const idx = (z: string) => opts.findIndex((o) => o.value === z)
    expect(idx('America/Los_Angeles')).toBeLessThan(idx('Europe/London'))
    expect(idx('Europe/London')).toBeLessThan(idx('Asia/Tokyo'))
  })

  it('includes a zone that is not in the list (the trip\'s own), once', () => {
    const opts = zoneOptions(new Date('2027-01-10T12:00:00Z'), ['Pacific/Chatham', 'Pacific/Chatham', null])
    expect(opts.filter((o) => o.value === 'Pacific/Chatham')).toHaveLength(1)
  })
})

describe('changedTripColumns', () => {
  const trip = { name: 'Chamonix', location: 'France', start_date: '2027-03-01', end_date: '2027-03-05', status: 'confirming_participants' as const, is_public: false, time_zone: null }
  const same = { name: 'Chamonix', location: 'France', startDate: '2027-03-01', endDate: '2027-03-05', status: 'gathering_interest' as const, isPublic: false, timeZone: '' }

  it('sends nothing when nothing changed (and does not flatten "Getting replies")', () => {
    expect(changedTripColumns(trip, same)).toEqual({})
  })

  it('sends only the changed columns', () => {
    expect(changedTripColumns(trip, { ...same, name: ' Chamonix 2027 ', timeZone: 'Europe/Paris' })).toEqual({ name: 'Chamonix 2027', time_zone: 'Europe/Paris' })
    expect(changedTripColumns(trip, { ...same, status: 'booking_details', isPublic: true })).toEqual({ status: 'booking_details', is_public: true })
    expect(changedTripColumns({ ...trip, time_zone: 'Asia/Tokyo' }, { ...same, timeZone: '' })).toEqual({ time_zone: null })
  })
})

describe('replies asked for as a trip is made', () => {
  it('offers a date two weeks away only for a trip more than six weeks off', () => {
    expect(offeredReplyBy('2027-01-01', '2027-02-13')).toBe('2027-01-15')
    expect(offeredReplyBy('2027-01-01', '2027-02-12')).toBeNull()
    expect(offeredReplyBy('2027-01-01', '')).toBeNull()
  })
  it('refuses places below 1 and a reply-by date that has passed', () => {
    expect(repliesProblem('', '', '2027-01-01')).toBeNull()
    expect(repliesProblem('8', '2027-01-01', '2027-01-01')).toBeNull()
    expect(repliesProblem('0', '', '2027-01-01')?.field).toBe('trip-places')
    expect(repliesProblem('2.5', '', '2027-01-01')?.field).toBe('trip-places')
    expect(repliesProblem('', '2026-12-31', '2027-01-01')?.field).toBe('trip-reply-by')
  })
  it("puts the trip's zone and the phone's first in the zone list, once each", () => {
    const values = zoneOptions(new Date('2027-01-01T00:00:00Z'), [], ['Asia/Tokyo', 'Europe/Paris', 'Asia/Tokyo']).map((o) => o.value)
    expect(values.slice(0, 2)).toEqual(['Asia/Tokyo', 'Europe/Paris'])
    expect(values.filter((v) => v === 'Asia/Tokyo')).toHaveLength(1)
  })
})
