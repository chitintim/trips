// The calendar feed and the Plan screen must show the same things: the same entries on the same days and times, and the same stays.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { addDays } from '../../lib/time'
import { composePlanItems } from '../plan/lib/planItems'
import { deriveMilestones } from '../plan/lib/derivedMilestones'
import { buildFeed } from '../../../supabase/functions/_shared/calendar/feed'
import { tokyo } from '../../../supabase/functions/_shared/calendar/testdata/fixture'

const data = tokyo()
const trip = data.trips[0]
const feed = buildFeed(data, 'https://trips.fontem.ai').replace(/\r\n /g, '')
const entries = feed.split('BEGIN:VEVENT').slice(1).map((block) => ({
  uid: /UID:(.*)\r\n/.exec(block)![1],
  start: /DTSTART[^:]*:(\d{8})(?:T(\d{4}))?/.exec(block)!,
  end: /DTEND[^:]*:(\d{8})/.exec(block)?.[1],
}))
const compact = (d: string) => d.replace(/-/g, '')

describe('calendar feed agrees with the Plan screen', () => {
  it('has every plan entry on the same day at the same time', () => {
    const { items } = composePlanItems({ events: trip.events as never, sections: [], votes: [], bookings: trip.bookings as never, confirmedCount: 1 })
    expect(items.length).toBe(trip.events.length)
    for (const item of items) {
      const entry = entries.find((e) => e.uid.startsWith(`event-${item.id}@`) || e.uid.startsWith(`travel-${item.id}-${data.user_id}@`))!
      expect(entry, item.title).toBeTruthy()
      expect([entry.start[1], entry.start[2] ?? null]).toEqual([compact(item.date!), item.allDay || !item.startTime ? null : item.startTime.slice(0, 5).replace(':', '')])
    }
  })

  it('has every stay banner over the same days', () => {
    const stays = deriveMilestones({ trip, bookings: trip.bookings as never, events: trip.events as never }).filter((m) => m.kind === 'accommodation_span')
    expect(stays.length).toBeGreaterThan(0)
    for (const stay of stays) {
      const entry = entries.find((e) => e.uid.startsWith(`booking-${stay.sourceBookingId}@`))!
      const dayAfter = addDays(stay.endDate, 1)
      expect([entry.start[1], entry.end]).toEqual([compact(stay.date), compact(dayAfter)])
    }
  })

  it('uses the same words to recognise a stay', () => {
    const lines = (path: string) => readFileSync(path, 'utf8').split('\n').map((l) => l.replace(/^export /, '')).filter((l) => /^const (ACCOMMODATION_STRONG|ACCOMMODATION_WEAK|DINING_OR_TICKET) =/.test(l))
    const original = lines('src/features/plan/lib/derivedMilestones.ts')
    expect(original).toHaveLength(3)
    expect(lines('supabase/functions/_shared/calendar/planRules.ts')).toEqual(original)
  })
})
