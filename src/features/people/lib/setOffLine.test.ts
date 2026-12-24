import { describe, expect, it } from 'vitest'
import { setOffLine, type SetOffInput } from './setOffLine'
import type { TimelineEvent } from '../../../types'

const arrival = (date: string, setOff?: string) =>
  ({ id: 'a', event_date: date, title: 'Arrive', participant_ids: ['me'], metadata: { travel_details: true, direction: 'arrival', ...(setOff ? { set_off_date: setOff } : {}) } }) as unknown as TimelineEvent

const base: SetOffInput = { events: [], userId: 'me', start: '2027-02-07', end: '2027-02-14', undecided: false, stage: 'booked_awaiting_departure', today: '2027-01-20' }
const line = (over: Partial<SetOffInput>) => setOffLine({ ...base, ...over })

describe('setOffLine (141 section 4.5, T43 to T47)', () => {
  it('T43: nothing while the dates are not decided', () => {
    expect(line({ events: [arrival('2027-02-07')], undecided: true, stage: 'trip_ongoing' })).toBeNull()
    expect(line({ events: [arrival('2027-02-07', '2027-01-20')], undecided: true, stage: 'booking_details' })).toBeNull()
  })

  it('T44: travel more than 14 days before the start, or after the end, is asked about and opens Your travel', () => {
    expect(line({ events: [arrival('2027-01-22')] })).toEqual({ text: 'Your travel is down for Fri 22 Jan, and the trip now starts Sun 7 Feb. Does it need changing?', change: true })
    expect(line({ events: [arrival('2027-02-20')] })?.change).toBe(true)
    expect(line({ events: [arrival('2027-01-22')], stage: 'booking_details' })?.change).toBe(true)
  })

  it('14 days before is not a moved trip', () => {
    expect(line({ events: [arrival('2027-01-24')] })?.change).toBeUndefined()
  })

  it('T45: a set-off day typed, today or tomorrow', () => {
    expect(line({ events: [arrival('2027-02-07', '2027-01-31')], today: '2027-01-31' })?.text).toBe('You set off today')
    expect(line({ events: [arrival('2027-02-07', '2027-01-31')], today: '2027-01-30' })?.text).toBe('You set off tomorrow')
  })

  it('T46: a set-off day typed, later', () => {
    expect(line({ events: [arrival('2027-02-07', '2027-02-05')] })?.text).toBe('You set off on Friday 5 February')
  })

  it('T47: only an arrival day is known', () => {
    expect(line({ events: [arrival('2027-02-05')] })?.text).toBe('You arrive on Friday 5 February')
    expect(line({ events: [arrival('2027-02-05')], today: '2027-02-05', stage: 'trip_ongoing' })?.text).toBe('You arrive today')
    expect(line({ events: [arrival('2027-02-05')], today: '2027-02-04' })?.text).toBe('You arrive tomorrow')
  })

  it('T46 and T47 only at Ready to go and On the trip', () => {
    for (const stage of ['gathering_interest', 'confirming_participants', 'booking_details'] as const) {
      expect(line({ events: [arrival('2027-02-05')], stage })).toBeNull()
      expect(line({ events: [arrival('2027-02-07', '2027-02-05')], stage })).toBeNull()
    }
  })

  it('nothing for a day gone by, a finished trip or no travel', () => {
    expect(line({ events: [arrival('2027-02-05')], today: '2027-02-08', stage: 'trip_ongoing' })).toBeNull()
    expect(line({ events: [arrival('2027-02-05')], stage: 'trip_completed' })).toBeNull()
    expect(line({})).toBeNull()
  })
})
