import { describe, expect, it } from 'vitest'
import { noTravelLine, sameDayLine, travelByDay, travelMessage, type TravelPerson } from './arrivals'
import type { TimelineEvent } from '../../../types'

const leg = (user: string, direction: string, date: string, time: string | null, extra: Record<string, string> = {}) =>
  ({ id: `${user}-${direction}`, event_date: date, start_time: time, participant_ids: [user], metadata: { travel_details: true, direction, ...extra } }) as unknown as TimelineEvent
const people: TravelPerson[] = [
  { userId: 'm', name: 'Marcus', coming: true },
  { userId: 'e', name: 'Elif', coming: true },
  { userId: 't', name: 'Tom', coming: true },
  { userId: 'u', name: 'Una', coming: false },
]
const events = [leg('m', 'arrival', '2027-01-23', '09:15:00', { airport_code: 'NRT', flight_ref: 'BA 5' }), leg('m', 'departure', '2027-01-31', null)]

describe('arrivals', () => {
  it('lists by day, and names only people coming who have said nothing', () => {
    const list = travelByDay(events, people)
    expect(list.days.map((d) => [d.date, d.rows.map((r) => r.name)])).toEqual([['2027-01-23', ['Marcus']], ['2027-01-31', ['Marcus']]])
    expect(list.notSaid).toEqual(['Elif', 'Tom'])
    expect(travelMessage('Japow', list, 'https://example.test/t')).toBe(
      "Japow: who arrives and leaves when\n\nSat 23 Jan\n09:15 Marcus arrives, BA 5, NRT\n\nSun 31 Jan\nMarcus leaves\n\nNot on here yet? Add yours and it'll show up:\nhttps://example.test/t"
    )
    expect(noTravelLine(list.notSaid)).toBe('No travel added yet: Elif and Tom')
    expect(travelMessage('Japow', { ...list, notSaid: [] }, 'https://example.test/t').endsWith('\n\nPlans changed? You can update yours here:\nhttps://example.test/t')).toBe(true)
  })

  it('says who lands the same day', () => {
    expect(sameDayLine(events, people, 'e', '2027-01-23', 'nrt')).toBe('Marcus lands at 09:15 the same day, also at NRT.')
    expect(sameDayLine(events, people, 'e', '2027-01-23', 'HND')).toBe('Marcus lands at 09:15 the same day, at NRT.')
    expect(sameDayLine(events, people, 'm', '2027-01-23', 'NRT')).toBeNull()
    expect(sameDayLine(events, people, 'e', '2027-01-24', 'NRT')).toBeNull()
  })
})
