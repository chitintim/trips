import { addDays, deviceZone, diffDays, formatOffset, isValidZone, zoneName, zoneOffsetMinutes } from '../../../lib/time'
import { effectiveTripStage, tripStageRank } from '../../../lib/tripStage'
import type { TripStatus } from '../../../types'

/**
 * Pure rules for the create / edit trip wizard (W2-E): why "Next" is off, which stage names are offered, whether a stage change goes backwards, the time zone list,
 * and which columns an edit actually changed. Kept out of the component so they can be tested without rendering it.
 */

// ---- stages: the five names used everywhere (docs/GLOSSARY.md). "Who's coming" covers the two earliest database stages. ----------------------------------

export const STAGE_CHOICES: Array<{ value: TripStatus; label: string; hint: string }> = [
  { value: 'gathering_interest', label: "Who's coming", hint: 'Finding out who is interested and who can make it' },
  { value: 'booking_details', label: 'Planning', hint: 'Flights, places to stay, transport' },
  { value: 'booked_awaiting_departure', label: 'Ready to go', hint: 'All booked, waiting to leave' },
  { value: 'trip_ongoing', label: 'On the trip', hint: 'Happening now' },
  { value: 'trip_completed', label: 'Finished', hint: 'All done' },
]

/** The stage a stored status shows as in the list: "Getting replies" is still "Who's coming". */
export function stageChoiceFor(status: TripStatus): TripStatus {
  return status === 'confirming_participants' ? 'gathering_interest' : status
}

/** What to write for the stage a person picked, or null to write nothing (their pick is the stage the trip already shows as, so "Getting replies" is not flattened). */
export function statusToWrite(picked: TripStatus, stored: TripStatus): TripStatus | null {
  return stageChoiceFor(stored) === picked ? null : picked
}

/**
 * Does picking this stage move the trip BACK past where the app already treats it as being? `effectiveTripStage` is the stored stage pushed forward by the dates
 * (on the trip, finished), so choosing "Planning" for a trip whose dates are past is a step back that the daily dates logic would undo or that hides real state.
 * The wizard asks for a tick before it allows that.
 */
export function movesBackwards(picked: TripStatus, trip: { status: TripStatus; start_date: string; end_date: string }, today: string): boolean {
  if (statusToWrite(picked, trip.status) === null) return false
  return tripStageRank(picked) < tripStageRank(stageChoiceFor(effectiveTripStage(trip, today)))
}

export function stageLabel(status: TripStatus): string {
  return STAGE_CHOICES.find((c) => c.value === stageChoiceFor(status))?.label ?? ''
}

// ---- why "Next" is off -------------------------------------------------------------------------------------------------------------------------------------

export interface DatesState {
  /** 'fixed' | 'vote' on create; an edit is always fixed. */
  mode: 'fixed' | 'vote'
  start: string
  end: string
  candidates: Array<{ start: string; end: string }>
}

export function basicsBlockedReason(name: string, location: string): string | null {
  if (!name.trim() && !location.trim()) return 'Give the trip a name and say where it is.'
  if (!name.trim()) return 'Give the trip a name.'
  if (!location.trim()) return 'Say where the trip is.'
  return null
}

export function datesBlockedReason(d: DatesState): string | null {
  if (d.mode === 'vote') {
    const complete = d.candidates.filter((c) => c.start && c.end && c.end >= c.start)
    if (d.candidates.some((c) => (c.start || c.end) && !(c.start && c.end && c.end >= c.start))) return 'One of the date choices is not finished, or ends before it starts.'
    return complete.length >= 2 ? null : 'Add at least two date choices for the group to pick from.'
  }
  if (!d.start && !d.end) return 'Pick the first and last day of the trip.'
  if (!d.start) return 'Pick the first day of the trip.'
  if (!d.end) return 'Pick the last day of the trip.'
  if (d.end < d.start) return 'The last day is before the first day.'
  return null
}

// ---- time zones --------------------------------------------------------------------------------------------------------------------------------------------

/** Places people go. One name per clock is enough; a person whose place is missing can still use the nearest city. */
export const COMMON_ZONES: string[] = [
  'Europe/London', 'Europe/Dublin', 'Europe/Lisbon', 'Europe/Paris', 'Europe/Madrid', 'Europe/Rome', 'Europe/Berlin', 'Europe/Amsterdam', 'Europe/Zurich', 'Europe/Vienna', 'Europe/Prague',
  'Europe/Stockholm', 'Europe/Athens', 'Europe/Helsinki', 'Europe/Istanbul', 'Atlantic/Reykjavik', 'Atlantic/Azores', 'Atlantic/Canary',
  'Africa/Casablanca', 'Africa/Cairo', 'Africa/Lagos', 'Africa/Nairobi', 'Africa/Johannesburg',
  'Asia/Dubai', 'Asia/Tbilisi', 'Asia/Kolkata', 'Asia/Colombo', 'Asia/Kathmandu', 'Asia/Bangkok', 'Asia/Ho_Chi_Minh', 'Asia/Singapore', 'Asia/Kuala_Lumpur', 'Asia/Hong_Kong', 'Asia/Shanghai', 'Asia/Taipei',
  'Asia/Seoul', 'Asia/Tokyo', 'Asia/Manila', 'Asia/Jakarta',
  'Australia/Perth', 'Australia/Sydney', 'Australia/Brisbane', 'Pacific/Auckland', 'Pacific/Fiji', 'Pacific/Honolulu',
  'America/Anchorage', 'America/Los_Angeles', 'America/Denver', 'America/Phoenix', 'America/Chicago', 'America/Mexico_City', 'America/New_York', 'America/Toronto', 'America/Halifax',
  'America/Bogota', 'America/Lima', 'America/Santiago', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires', 'America/St_Johns',
]

export interface ZoneOption {
  value: string
  label: string
}

/**
 * The zone list for a Select, each shown as "Tokyo (UTC+9)": the `first` ones (the trip's zone, the phone's) at the top, then the rest west to east.
 * The device's own zone and the trip's current zone are always in it.
 */
export function zoneOptions(now: Date, extra: Array<string | null | undefined> = [], first: Array<string | null | undefined> = []): ZoneOption[] {
  const names = new Set<string>(COMMON_ZONES)
  for (const z of [deviceZone(), ...extra, ...first]) if (z && isValidZone(z)) names.add(z)
  const top = [...new Set(first.filter((z): z is string => !!z && isValidZone(z)))]
  const rest = [...names]
    .filter((z) => isValidZone(z) && !top.includes(z))
    .map((z) => ({ z, off: zoneOffsetMinutes(now, z) }))
    .sort((a, b) => a.off - b.off || zoneName(a.z).localeCompare(zoneName(b.z)))
    .map((x) => x.z)
  return [...top, ...rest].map((z) => ({ value: z, label: `${zoneName(z)} (${formatOffset(zoneOffsetMinutes(now, z))})` }))
}

// ---- replies, asked for as the trip is made ----------------------------------------------------------------------------------------------------------------

/** A reply-by date to offer, two weeks from today, when the trip is more than six weeks off; null otherwise. Offered with a button, never filled in. */
export function offeredReplyBy(today: string, start: string): string | null {
  return start && diffDays(today, start)! > 42 ? addDays(today, 14) : null
}

/** What is wrong with the places or the reply-by date typed, or null. */
export function repliesProblem(places: string, replyBy: string, today: string): { text: string; field: 'trip-places' | 'trip-reply-by' } | null {
  if (places && !(Number.isInteger(Number(places)) && Number(places) >= 1)) return { text: 'Places must be a whole number, 1 or more.', field: 'trip-places' }
  if (replyBy && replyBy < today) return { text: 'That reply-by date has passed.', field: 'trip-reply-by' }
  return null
}

// ---- what an edit changed ----------------------------------------------------------------------------------------------------------------------------------

export interface TripEditValues {
  name: string
  location: string
  startDate: string
  endDate: string
  status: TripStatus
  isPublic: boolean
  timeZone: string
}

interface StoredTrip {
  name: string
  location: string
  start_date: string
  end_date: string
  status: TripStatus
  is_public: boolean
  time_zone?: string | null
}

/**
 * Only the columns the person changed. Sending the whole form back overwrote the stage the daily job had moved on, and the dates of someone else's edit made a minute
 * earlier. An empty result means there is nothing to save.
 */
export function changedTripColumns(trip: StoredTrip, v: TripEditValues): Record<string, string | boolean | null> {
  const out: Record<string, string | boolean | null> = {}
  if (v.name.trim() !== trip.name) out.name = v.name.trim()
  if (v.location.trim() !== trip.location) out.location = v.location.trim()
  if (v.startDate !== trip.start_date) out.start_date = v.startDate
  if (v.endDate !== trip.end_date) out.end_date = v.endDate
  const status = statusToWrite(v.status, trip.status)
  if (status) out.status = status
  if (v.isPublic !== trip.is_public) out.is_public = v.isPublic
  if (v.timeZone !== (trip.time_zone ?? '')) out.time_zone = v.timeZone || null
  return out
}
