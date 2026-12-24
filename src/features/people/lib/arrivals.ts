/** Who gets there when, from the travel each person has added. Pure. */
import { formatDay } from '../../../lib/time'
import { formatTime } from '../../../lib/time/format'
import type { TimelineEvent } from '../../../types'
import { getMyTravelEvents, travelEventAirportCode, travelEventFlightRef } from './travelDetails'
import type { TravelDirection } from './travelDetails'

export interface TravelPerson {
  userId: string
  name: string
  /** Coming on the trip: named under "No travel added yet" when they have added nothing. */
  coming: boolean
}

export interface TravelRow {
  userId: string
  name: string
  direction: TravelDirection
  time: string | null
  flight: string | null
  airport: string | null
}

export interface TravelDay {
  date: string
  rows: TravelRow[]
}

const clock = (t: string | null | undefined) => (t ? t.slice(0, 5) : null)

export function travelByDay(events: TimelineEvent[], people: ReadonlyArray<TravelPerson>): { days: TravelDay[]; notSaid: string[] } {
  const byDate = new Map<string, TravelRow[]>()
  const notSaid: string[] = []
  for (const person of people) {
    const mine = getMyTravelEvents(events, person.userId)
    let said = false
    for (const [direction, e] of [['arrival', mine.arrival], ['departure', mine.departure]] as const) {
      if (!e?.event_date) continue
      said = true
      const row = { userId: person.userId, name: person.name, direction, time: clock(e.start_time), flight: travelEventFlightRef(e), airport: travelEventAirportCode(e) }
      byDate.set(e.event_date, [...(byDate.get(e.event_date) ?? []), row])
    }
    if (!said && person.coming) notSaid.push(person.name)
  }
  const days = [...byDate]
    .sort(([a], [b]) => a.localeCompare(b))
    // By time, those with none last.
    .map(([date, rows]) => ({ date, rows: rows.sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99') || a.name.localeCompare(b.name)) }))
  return { days, notSaid: notSaid.sort((a, b) => a.localeCompare(b)) }
}

const verb = (d: TravelDirection) => (d === 'arrival' ? 'Arrives' : 'Leaves')

/** "Arrives · BA 5 · NRT" */
export const travelRowMeta = (r: TravelRow): string => [verb(r.direction), r.flight, r.airport].filter(Boolean).join(' · ')

/** For the sheet only: the message names nobody for not having done something. */
export const noTravelLine = (names: ReadonlyArray<string>): string =>
  names.length === 0 ? '' : `No travel added yet: ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`}`

/** The list as a message. Flights and airports only: no booking reference is ever in it. */
export function travelMessage(tripName: string, list: ReturnType<typeof travelByDay>, url: string): string {
  const days = list.days.map((d) =>
    [formatDay(d.date), ...d.rows.map((r) => [`${r.time ? `${formatTime(r.time)} ` : ''}${r.name} ${verb(r.direction).toLowerCase()}`, r.flight, r.airport].filter(Boolean).join(', '))].join('\n')
  )
  const last = list.notSaid.length > 0 ? "Not on here yet? Add yours and it'll show up:" : 'Plans changed? You can update yours here:'
  return [`${tripName}: who arrives and leaves when`, ...days, `${last}\n${url}`].join('\n\n')
}

/**
 * Somebody else landing the same day as you: "Marcus lands at 09:15 the same day, also at NRT." The one at your airport first, then the earliest.
 * Null when nobody else arrives that day.
 */
export function sameDayLine(events: TimelineEvent[], people: ReadonlyArray<TravelPerson>, myId: string, date: string, airport: string): string | null {
  if (!date) return null
  const code = airport.trim().toUpperCase()
  const day = travelByDay(events, people.filter((p) => p.userId !== myId)).days.find((d) => d.date === date)
  const arriving = (day?.rows ?? []).filter((r) => r.direction === 'arrival')
  const first = arriving.find((r) => code && r.airport === code) ?? arriving[0]
  if (!first) return null
  const lands = first.flight || first.airport ? 'lands' : 'arrives'
  const where = !first.airport ? '' : first.airport === code ? `, also at ${first.airport}` : `, at ${first.airport}`
  const more = arriving.length - 1
  return `${first.name} ${lands}${first.time ? ` at ${formatTime(first.time)}` : ''} the same day${where}.${more ? ` ${more} more ${more === 1 ? 'arrives' : 'arrive'} that day.` : ''}`
}
