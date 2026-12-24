/**
 * The words the People screen puts in its headline and second lines. Pure: the rules about places, replies and the waitlist are elsewhere
 * (rsvpStanding, capacityRule, waitlist); this only says them.
 */
import { diffDays, formatDay, replyByDate, tripToday, tripZone, type TripZoneSource } from '../../../lib/time'
import { isArchived } from '../../trip-lifecycle/lib/lifecycle'
import { placeIsHeld, rsvpStandingLine, rsvpStandingTag, type RsvpStanding, type TripPlaces } from './rsvpStanding'

/**
 * The ONE wording for places, on every screen: "8 of 12 places taken · 2 on the waitlist". Taken means people who said yes; a full trip starts "Full · ".
 * '' when there is nothing to add to the headline.
 */
export function placesLine(places: TripPlaces): string {
  const { capacity, going, waitlisted } = places
  const parts: string[] = []
  if (capacity !== null) {
    if (going >= capacity) parts.push('Full')
    const noun = capacity === 1 ? 'place' : 'places'
    parts.push(going > capacity ? `${capacity} ${noun} for ${going} going` : `${going} of ${capacity} ${noun} taken`)
  }
  if (waitlisted > 0) parts.push(`${waitlisted} on the waitlist`)
  if (placeIsHeld(places)) parts.push('a free place is held for the waitlist')
  return parts.join(' · ')
}

/** A trip's row in the admin table: the same words as everywhere, or "8 going" without a limit. */
export function placesCell(going: number, capacity: number | null): string {
  if (!capacity) return `${going} going`
  return placesLine({ capacity, going, waitlisted: 0, free: capacity - going })
}

/** "12 invited for 8 places", or '' when there is room for everybody who is still in the picture. */
export function invitedLine(invited: number, capacity: number | null): string {
  if (capacity === null || invited <= capacity) return ''
  return `${invited} invited for ${capacity} ${capacity === 1 ? 'place' : 'places'}`
}

/**
 * "Reply by Wed 13 Jan". Once that day has passed on the trip's clock the app still takes replies, so it says so; "closed" is said only of an archived
 * trip, where a reply really is refused. null without a date.
 */
export function replyByWords(deadline: string | null | undefined, trip: TripZoneSource, now: Date = new Date()): string | null {
  const date = replyByDate(deadline, tripZone(trip))
  if (!date) return null
  if (date >= tripToday(trip as Parameters<typeof tripToday>[0], now)) return `Reply by ${formatDay(date)}`
  return isArchived(trip) ? `Replies closed on ${formatDay(date)}` : `Reply-by date was ${formatDay(date)}. You can still reply.`
}

export interface ReplyByLine {
  /** "Reply by Wed 13 Jan · 5 days left", "Reply by Fri 8 Jan · today", "Reply-by date was Wed 13 Jan. You can still reply." */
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

/** "offer ends in 2 days" / "in 36 hours" / "in 20 minutes": hours under 48 of them. Whole units, rounded down, never "0". */
export function offerEndsWords(expiresAt: string, now: number = Date.now()): string {
  const ms = new Date(expiresAt).getTime() - now
  if (ms <= 0) return 'offer has ended'
  const days = Math.floor(ms / 86_400_000)
  const hours = Math.floor(ms / 3_600_000)
  const [n, unit] = days >= 2 ? [days, 'day'] : hours >= 1 ? [hours, 'hour'] : [Math.max(1, Math.floor(ms / 60_000)), 'minute']
  return `offer ends in ${n} ${unit}${n === 1 ? '' : 's'}`
}

/** Two days or less left on a live offer: it is said in amber. */
export function offerEndsSoon(expiresAt: string, now: number = Date.now()): boolean {
  const ms = new Date(expiresAt).getTime() - now
  return ms > 0 && ms <= 2 * 86_400_000
}

// The shared rule's words (rsvpStanding.ts, mirrored in the edge functions) call a passed reply-by date and a booked trip "replies closed". The app still
// takes a reply then, so its screens say what is true instead.

export function standingLineWords(s: RsvpStanding, tripName: string): { text: string; detail: string | null } | null {
  const line = rsvpStandingLine({ ...s, repliesClosed: false }, tripName)
  if (!line || s.kind !== 'closed') return line
  const maybe = s.status === 'interested' || s.status === 'conditional'
  return { ...line, text: maybe ? `${tripName} is booked. You're down as not sure.` : `${tripName} is booked. You didn't reply.` }
}

export function standingTagWords(s: RsvpStanding): string | null {
  if (s.kind === 'late') return 'Reply-by passed'
  if (s.kind === 'closed') return 'Trip booked'
  return rsvpStandingTag(s)
}
