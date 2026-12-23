import { useMemo } from 'react'
import { useBookings } from '../../../lib/queries/useBookings'
import { useEssentials } from '../../../lib/queries/useEssentials'
import { usePlaces } from '../../../lib/queries/usePlaces'
import { useSections } from '../../../lib/queries/usePlanning'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { useAllParticipants } from '../../../lib/queries/useTrip'
import { tripLink } from '../../../lib/share/tripLinks'
import { bookingViews } from '../../essentials/lib/essentialsModel'
import { deriveMilestones } from './derivedMilestones'
import { outUserIds, withoutOutTravel } from './travelGrouping'
import { selectDaysItems } from './questionsModel'
import { dayMessage, isJustOnePerson, planMessage, type ShareLine } from './planShare'
import type { PlanItem } from './planItems'
import type { Trip } from '../../../types'

/** What Days shows that may be sent to the group, ready as messages. */
export function usePlanShare(trip: Trip, items: PlanItem[]) {
  const { data: bookings } = useBookings(trip.id)
  const { data: events } = useTimeline(trip.id)
  const { data: places } = usePlaces(trip.id)
  const { data: sections } = useSections(trip.id)
  const { data: people } = useAllParticipants(trip.id)
  const essentials = useEssentials(trip.id)

  return useMemo(() => {
    const eventsById = new Map((events ?? []).map((e) => [e.id, e]))
    const placeById = new Map((places ?? []).map((p) => [p.id, p]))
    const secrets = [...(bookings ?? []).map((b) => b.confirmation_ref), ...essentials.items.map((e) => e.value)]
    const decided = new Set((sections ?? []).filter((s) => s.status === 'completed').map((s) => s.id))

    const lineOf = (item: PlanItem, date: string | null): ShareLine | null => {
      const event = item.eventId ? eventsById.get(item.eventId) : undefined
      if ((item.stage !== 'decided' && item.stage !== 'booked') || isJustOnePerson(event)) return null
      const place = item.placeId ? placeById.get(item.placeId) : undefined
      return { date, time: item.allDay ? null : item.startTime, title: item.title, placeName: place?.name ?? event?.location, address: place?.address }
    }

    const scheduled = selectDaysItems(withoutOutTravel(items, eventsById, outUserIds(people ?? [])), decided).scheduled
    const lines: ShareLine[] = scheduled.flatMap((item) => lineOf(item, item.date) ?? [])

    // What Days shows from the bookings themselves: stays, flights, and bookings on no plan entry.
    const milestones = deriveMilestones({ trip, bookings: bookings ?? [], events: events ?? [] }).filter((m) => m.kind === 'accommodation_span' || m.kind === 'flight_day')
    const views = bookingViews({ bookings: bookings ?? [], events: events ?? [], places: places ?? [], sections: sections ?? [] })
    for (const v of views) {
      if (!v.date || v.eventId || v.optionId) continue
      lines.push({ date: v.date, time: null, title: v.title, placeName: v.place?.name, address: v.place?.address })
    }
    // A stay or flight tied to a question's option is already one of the items above.
    for (const m of milestones) {
      const v = views.find((x) => x.id === m.sourceBookingId)
      if (v && (v.optionId || v.eventId)) continue
      if (!v?.date) lines.push({ date: m.date, time: null, title: m.title })
    }

    const planLink = `${tripLink(trip.id)}/plan`
    return {
      hasAny: lines.some((l) => l.date),
      hasDay: (date: string) => lines.some((l) => l.date === date),
      day: (date: string) => dayMessage(trip.name, lines.filter((l) => l.date === date), planLink, secrets),
      plan: () => planMessage(trip.name, lines, planLink, secrets),
      /** Null for an entry that is one person's own, or still being decided. */
      item: (item: PlanItem) => {
        const line = lineOf(item, item.date)
        return line && dayMessage(trip.name, [line], tripLink(trip.id, `item:${item.id}`), secrets)
      },
      secrets,
    }
  }, [trip, items, bookings, events, places, sections, people, essentials.items])
}
