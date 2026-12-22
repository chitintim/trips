/**
 * The words the People screen puts in its headline and second lines. Pure: the rules about places, replies and the waitlist are elsewhere
 * (rsvpStanding, capacityRule, waitlist); this only says them.
 */
import { diffDays, formatDay, replyByDate, tripToday, tripZone, type TripZoneSource } from '../../../lib/time'
import { placeIsHeld, type TripPlaces } from './rsvpStanding'

/** "8 of 8 places taken · 2 on the waitlist". '' when there is nothing to add to the headline. */
export function placesLine(places: TripPlaces): string {
  const { capacity, going, waitlisted } = places
  const parts: string[] = []
  if (capacity !== null) {
    const noun = capacity === 1 ? 'place' : 'places'
    parts.push(going > capacity ? `${capacity} ${noun} for ${going} going` : `${going} of ${capacity} ${noun} taken`)
  }
  if (waitlisted > 0) parts.push(`${waitlisted} on the waitlist`)
  if (placeIsHeld(places)) parts.push('a free place is held for the waitlist')
  return parts.join(' · ')
}

/** "12 invited for 8 places", or '' when there is room for everybody who is still in the picture. */
export function invitedLine(invited: number, capacity: number | null): string {
  if (capacity === null || invited <= capacity) return ''
  return `${invited} invited for ${capacity} ${capacity === 1 ? 'place' : 'places'}`
}

/** "Reply by Wed 13 Jan", or "Replies closed on Wed 13 Jan" once that day has passed on the trip's clock. null without a date. */
export function replyByWords(deadline: string | null | undefined, trip: TripZoneSource, now: Date = new Date()): string | null {
  const date = replyByDate(deadline, tripZone(trip))
  if (!date) return null
  return date < tripToday(trip as Parameters<typeof tripToday>[0], now) ? `Replies closed on ${formatDay(date)}` : `Reply by ${formatDay(date)}`
}

export interface ReplyByLine {
  /** "Reply by Wed 13 Jan · 5 days left", "Reply by Fri 8 Jan · today", "Replies closed on Wed 13 Jan". */
  text: string
  /** warn from two days before; muted otherwise. */
  tone: 'muted' | 'warn'
}

/** The reply-by date with how long is left, both on the trip's calendar. null without a date. */
export function replyByLine(deadline: string | null | undefined, trip: TripZoneSource, now: Date = new Date()): ReplyByLine | null {
  const words = replyByWords(deadline, trip, now)
  const date = replyByDate(deadline, tripZone(trip))
  if (!words || !date) return null
  const days = diffDays(tripToday(trip as Parameters<typeof tripToday>[0], now), date)
  if (days === null || days < 0) return { text: words, tone: 'muted' }
  return { text: `${words} · ${days === 0 ? 'today' : `${days}\u00a0${days === 1 ? 'day' : 'days'} left`}`, tone: days <= 2 ? 'warn' : 'muted' }
}

const ORDINALS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth']

/** "First in line", "Second in line", ... "11th in line". */
export function queueWords(position: number): string {
  const word = ORDINALS[position - 1]
  if (word) return `${word} in line`
  const tens = position % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][position % 10] ?? 'th')
  return `${position}${suffix} in line`
}

/** "offer ends in 1 day" / "in 5 hours" / "in 20 minutes". Whole units, rounded down, never "0". */
export function offerEndsWords(expiresAt: string, now: number = Date.now()): string {
  const ms = new Date(expiresAt).getTime() - now
  if (ms <= 0) return 'offer has ended'
  const days = Math.floor(ms / 86_400_000)
  const hours = Math.floor(ms / 3_600_000)
  const [n, unit] = days >= 1 ? [days, 'day'] : hours >= 1 ? [hours, 'hour'] : [Math.max(1, Math.floor(ms / 60_000)), 'minute']
  return `offer ends in ${n} ${unit}${n === 1 ? '' : 's'}`
}

/** Two days or less left on a live offer: it is said in amber. */
export function offerEndsSoon(expiresAt: string, now: number = Date.now()): boolean {
  const ms = new Date(expiresAt).getTime() - now
  return ms > 0 && ms <= 2 * 86_400_000
}
