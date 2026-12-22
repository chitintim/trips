// The calendar feed and the Plan screen must show the same things: the same entries on the same days and times, and the same stays.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { addDays } from '../../lib/time'
import { composePlanItems } from '../plan/lib/planItems'
import { deriveMilestones } from '../plan/lib/derivedMilestones'
import { planDays } from '../plan/lib/planList'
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

  // the screen, the assistant's get_plan and the feed share one module (planList.ts, mirrored); this holds the feed to its day list
  it('lists what planDays lists, and leaves off the travel of somebody who is not coming', () => {
    for (const status of ['pending', 'confirmed', 'declined']) {
      const d = tokyo()
      d.trips[0].my_status = status
      for (const e of d.trips[0].events) e.participant_ids = (e.metadata as { travel_details?: boolean })?.travel_details ? [d.user_id] : null
      const days = planDays({ events: d.trips[0].events as never, sections: [], votes: [], countedVotes: [], bookings: d.trips[0].bookings as never, participants: [{ user_id: d.user_id, confirmation_status: status }] })
      const uids = buildFeed(d, 'https://trips.fontem.ai').replace(/\r\n /g, '').match(/UID:(event|travel)-[0-9a-f-]{36}/g) ?? []
      expect(new Set(uids.map((u) => u.slice(-36)))).toEqual(new Set(days.scheduled.map((i) => i.id)))
    }
  })

  it('takes the stay rules from the shared plan module, not a copy', () => {
    expect(readFileSync('supabase/functions/_shared/calendar/feed.ts', 'utf8')).toContain("from '../plan/planList.ts'")
  })
})
