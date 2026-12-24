/**
 * WHAT IS ON THE PLAN: the one derivation behind the Plan screen and the assistant's `get_plan`.
 *
 * Mirrored at supabase/functions/_shared/plan/planList.ts (scripts/check-contract-drift.mjs keeps the two identical).
 * It answers: which timeline events and options make the plan, at what stage, on which day, which are decided but not
 * scheduled yet, and which reminder rows (arrival day, check-in, flight) are derived from the trip and its bookings.
 * The screen (planItems.ts) adds prices and answer tallies on top; the tool only words the result. Pure and deterministic.
 */
import type { TimelineEvent } from '../../../types'
import type { Json } from '../../../types/database.types'
import { isPersonalOrderSection } from '../../decisions/lib/decisionShapes'
import { resolveWinner, type ResolverSection, type ResolverVote } from '../../decisions/lib/resolveDecision'
import { isTravelDetailsEvent } from '../../people/lib/travelDetails'
import { addDays } from '../../../lib/time/ymd'

export type PlanItemStage = 'idea' | 'proposal' | 'decided' | 'booked'

/** The metadata key written onto a materialized event so the derived row that spawned it can dedupe against it forever (survives edits to title/date). */
export const MATERIALIZE_METADATA_FIELD = 'derived_key'

export type DerivedMilestoneKind =
  | 'arrival_day'
  | 'departure_day'
  | 'accommodation_span'
  | 'flight_day'

export interface DerivedMilestone {
  /** Stable id: `${kind}:${sourceId}` — used as the React key and as the materialize dedupe key. */
  derivedKey: string
  kind: DerivedMilestoneKind
  title: string
  /** Short muted-style subtitle, e.g. "Staying here" or "Arrival day". */
  subtitle: string | null
  /** Start date this row is anchored to (for single-day rows, the only date). */
  date: string
  /** Inclusive end date for span banners (accommodation). Equal to `date` for single-day rows. */
  endDate: string
  /** True for multi-day span banners (accommodation) that should render once, not once per day. */
  isSpan: boolean
  /** The booking this row was derived from, if any — materialize can prefill from it. */
  sourceBookingId: string | null
  emoji: string
}

/** Reads `trip_timeline_events.metadata.derived_key` (additive, optional field — untyped Json column). */
export function readDerivedKey(metadata: Json | null | undefined): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const key = (metadata as Record<string, unknown>)[MATERIALIZE_METADATA_FIELD]
  return typeof key === 'string' ? key : null
}

/** Every derived_key already materialized as a real event — these derived rows must not render. */
export function materializedDerivedKeys(events: Pick<TimelineEvent, 'metadata'>[]): Set<string> {
  const keys = new Set<string>()
  for (const event of events) {
    const key = readDerivedKey(event.metadata)
    if (key) keys.add(key)
  }
  return keys
}

/** A booking row as the plan reads it. `end_date` is the check-out / last day (20261222120000_plan_apply.sql); the generated types do not list it until they are regenerated. */
export interface PlanBooking {
  id: string
  status: string
  title: string
  vendor: string | null
  notes?: string | null
  option_id?: string | null
  timeline_event_id?: string | null
  booking_date: string | null
  end_date?: string | null
  created_at?: string | null
}

/** A cancelled booking is no longer a stay or a journey: it must not drive a banner, a day marker or a "add a transfer" prompt. */
export function isLiveBooking(booking: Pick<PlanBooking, 'status'>): boolean {
  return booking.status !== 'cancelled'
}

/**
 * Heuristic: does this booking look like accommodation? Bookings carry no
 * category column (see `bookings` schema) — only a title/vendor/notes. Words
 * match on word boundaries. Clear words ("hotel", "airbnb", "villa" ...) count
 * anywhere; ambiguous ones ("inn", "room", "stay") only in the title or vendor,
 * never in free-text notes; and a title that is plainly a meal or a table
 * ("Dinner at The Inn") is never accommodation. A false negative just means the
 * booking doesn't get a span banner; a false positive is an over-eager banner
 * the organizer can ignore or materialize away.
 */
const ACCOMMODATION_STRONG = /\b(hotel|hostel|airbnb|apartment|chalet|resort|lodge|villa|guesthouse|guest house|b&b|bnb|accommodation)\b/i
const ACCOMMODATION_WEAK = /\b(inn|room|rooms|stay|stays)\b/i
const DINING_OR_TICKET = /\b(dinner|lunch|breakfast|brunch|restaurant|cafe|café|bar|pub|table|reservation|tickets?|tour|lesson|class|spa|massage)\b/i
const FLIGHT_STRONG = /\b(flight|flights|airline|airlines|airways|air lines|boarding|departure gate)\b/i
const FLIGHT_WEAK = /\b(terminal)\b/i

type BookingText = Pick<PlanBooking, 'title' | 'vendor' | 'notes'>

export function bookingLooksLikeAccommodation(booking: BookingText): boolean {
  const head = `${booking.title} ${booking.vendor ?? ''}`
  if (DINING_OR_TICKET.test(booking.title) && !ACCOMMODATION_STRONG.test(booking.title)) return false
  return ACCOMMODATION_STRONG.test(`${head} ${booking.notes ?? ''}`) || ACCOMMODATION_WEAK.test(head)
}

export function bookingLooksLikeFlight(booking: BookingText): boolean {
  const head = `${booking.title} ${booking.vendor ?? ''}`
  return FLIGHT_STRONG.test(`${head} ${booking.notes ?? ''}`) || FLIGHT_WEAK.test(head)
}

/**
 * The last day of a stay: the booking's own check-out date when it has a usable one, otherwise ONE NIGHT after the start date (never the end of the
 * trip: a 3-night stay in a 10-day trip is not a 10-day banner). Null when the booking has no start date.
 */
export function bookingStayEnd(booking: Pick<PlanBooking, 'booking_date' | 'end_date'>): string | null {
  const start = booking.booking_date
  if (!start) return null
  const end = booking.end_date
  if (end && end >= start) return end
  return addDays(start, 1)
}

export interface DeriveMilestonesInput {
  trip: { start_date: string; end_date: string }
  bookings: PlanBooking[]
  events: Pick<TimelineEvent, 'metadata'>[]
}

/**
 * Computes every derived milestone row for the trip, already filtered to
 * exclude anything materialized. Callers group by `date` the same way
 * `groupPlanItemsByDate` does for real PlanItems (or use `date`/`endDate`
 * directly to render span banners once across their covered days).
 */
export function deriveMilestones(input: DeriveMilestonesInput): DerivedMilestone[] {
  const { trip, bookings, events } = input
  const materialized = materializedDerivedKeys(events)
  const out: DerivedMilestone[] = []

  // ---- Arrival / departure day markers (always present, one each) ----
  const arrivalKey = 'arrival_day:trip'
  if (!materialized.has(arrivalKey)) {
    out.push({
      derivedKey: arrivalKey,
      kind: 'arrival_day',
      title: 'Arrival day',
      subtitle: 'Trip begins',
      date: trip.start_date,
      endDate: trip.start_date,
      isSpan: false,
      sourceBookingId: null,
      emoji: '🛬',
    })
  }
  const departureKey = 'departure_day:trip'
  if (!materialized.has(departureKey) && trip.end_date !== trip.start_date) {
    out.push({
      derivedKey: departureKey,
      kind: 'departure_day',
      title: 'Departure day',
      subtitle: 'Trip ends',
      date: trip.end_date,
      endDate: trip.end_date,
      isSpan: false,
      sourceBookingId: null,
      emoji: '🛫',
    })
  }

  // ---- Accommodation check-in/check-out span banners, from bookings ----
  for (const booking of bookings) {
    if (!isLiveBooking(booking)) continue
    if (!bookingLooksLikeAccommodation(booking)) continue
    if (!booking.booking_date) continue
    const key = `accommodation_span:${booking.id}`
    if (materialized.has(key)) continue
    // The span runs from the booking's date to its check-out date (bookings.end_date); when that is not filled in it is one night, never the rest of
    // the trip. It is shown once, as a banner, not once per covered day.
    const start = booking.booking_date
    const end = bookingStayEnd(booking) ?? start
    out.push({
      derivedKey: key,
      kind: 'accommodation_span',
      title: booking.title,
      subtitle: 'Staying here',
      date: start,
      endDate: end,
      isSpan: end !== start,
      sourceBookingId: booking.id,
      emoji: '🏨',
    })
  }

  // ---- Flight/airport-day markers, from bookings ----
  for (const booking of bookings) {
    if (!isLiveBooking(booking)) continue
    if (!bookingLooksLikeFlight(booking)) continue
    if (!booking.booking_date) continue
    const key = `flight_day:${booking.id}`
    if (materialized.has(key)) continue
    out.push({
      derivedKey: key,
      kind: 'flight_day',
      title: booking.title,
      subtitle: 'Flight',
      date: booking.booking_date,
      endDate: booking.booking_date,
      isSpan: false,
      sourceBookingId: booking.id,
      emoji: '✈️',
    })
  }

  return out
}

// ---------------------------------------------------------------------------
// Bookings, options and events
// ---------------------------------------------------------------------------

/** For each option and event: the NEWEST live booking, failing that the newest cancelled one. `unlinked` = bookings that point at neither. */
export function chooseBookings<B extends PlanBooking>(bookings: ReadonlyArray<B>): { byOption: Map<string, B>; byEvent: Map<string, B>; unlinked: B[] } {
  const byOption = new Map<string, B>()
  const byEvent = new Map<string, B>()
  const unlinked: B[] = []
  const better = (candidate: B, current: B | undefined): boolean => {
    if (!current) return true
    const candidateLive = isLiveBooking(candidate)
    if (candidateLive !== isLiveBooking(current)) return candidateLive
    return (candidate.created_at ?? '') > (current.created_at ?? '')
  }
  for (const booking of bookings) {
    if (booking.option_id && better(booking, byOption.get(booking.option_id))) byOption.set(booking.option_id, booking)
    if (booking.timeline_event_id && better(booking, byEvent.get(booking.timeline_event_id))) byEvent.set(booking.timeline_event_id, booking)
    if (!booking.option_id && !booking.timeline_event_id) unlinked.push(booking)
  }
  return { byOption, byEvent, unlinked }
}

export interface PlanOptionInput {
  id: string
  status: string
  metadata: Json | null
  order_index?: number | null
  created_at?: string | null
}

export interface PlanSectionInput<O extends PlanOptionInput> {
  id: string
  status: string
  metadata: Json | null
  voting_method: string | null
  options: O[]
}

export interface PlanOptionState {
  stage: PlanItemStage
  /** The option's proposed day and times (metadata), or null. */
  date: string | null
  startTime: string | null
  endTime: string | null
  /** A question not started, with no answers yet: a parked idea (a booked one can be both). */
  isIdea: boolean
  /** The question's winner, with no plan event yet. */
  isUnscheduledWinner: boolean
}

function proposedText(metadata: Json | null, key: 'proposed_date' | 'proposed_start_time' | 'proposed_end_time'): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const v = (metadata as Record<string, unknown>)[key]
  return typeof v === 'string' ? v : null
}

/**
 * The options that are plan items (not cancelled, not already on the plan as an event), each with its state.
 * `countedVotes` are the votes of people who count; `allVotes` decides whether a not-started question is still only an idea.
 */
export function planOptions<S extends PlanSectionInput<PlanOptionInput>>(input: {
  sections: ReadonlyArray<S>
  allVotes: ReadonlyArray<ResolverVote>
  countedVotes: ReadonlyArray<ResolverVote>
  events: ReadonlyArray<{ source_option_id?: string | null }>
  bookingsByOption: ReadonlyMap<string, PlanBooking>
}): Array<{ section: S; option: S['options'][number]; state: PlanOptionState }> {
  const onPlan = new Set<string>()
  for (const e of input.events) if (e.source_option_id) onPlan.add(e.source_option_id)
  const out: Array<{ section: S; option: S['options'][number]; state: PlanOptionState }> = []
  for (const section of input.sections) {
    const ids = new Set(section.options.map((o) => o.id))
    const hasAnyVotes = input.allVotes.some((v) => ids.has(v.option_id))
    const winnerId = resolveWinner(section as unknown as ResolverSection, input.countedVotes as ResolverVote[]).optionId
    const isIdea = !isPersonalOrderSection(section.metadata) && section.status === 'not_started' && !hasAnyVotes
    for (const option of section.options) {
      if (onPlan.has(option.id) || option.status === 'cancelled') continue
      const booking = input.bookingsByOption.get(option.id)
      const booked = booking ? isLiveBooking(booking) : option.status === 'booked'
      out.push({
        section,
        option,
        state: {
          stage: booked ? 'booked' : isIdea ? 'idea' : 'proposal',
          date: proposedText(option.metadata, 'proposed_date'),
          startTime: proposedText(option.metadata, 'proposed_start_time'),
          endTime: proposedText(option.metadata, 'proposed_end_time'),
          isIdea,
          isUnscheduledWinner: winnerId === option.id,
        },
      })
    }
  }
  return out
}

const RAIL_OR_ROAD = /\b(shinkansen|train|rail|bus|coach|ferry|tram|metro|taxi|uber)\b/i
const AIR = /\b(flight|flights|fly|plane|airport)\b/i

/**
 * The kind to show for an event. A travel journey is stored as a flight whenever its "Flight or train" box was filled in, so a journey
 * whose title plainly says rail or road ("Shinkansen to Nagano") is shown as transport.
 */
export function shownEventCategory(event: { category?: string | null; title: string; metadata: Json | null }): string | null {
  const category = event.category ?? null
  if (category !== 'flight' || !isTravelDetailsEvent(event)) return category
  return RAIL_OR_ROAD.test(event.title) && !AIR.test(event.title) ? 'transport' : category
}

// ---------------------------------------------------------------------------
// What the Days list shows
// ---------------------------------------------------------------------------

export interface DaysCandidate {
  idKind: 'option' | 'event'
  stage: PlanItemStage
  date: string | null
  sectionId: string | null
  isUnscheduledWinner: boolean
}

/**
 * The Days list shows what is happening, not what is being asked. Options of open (or losing) questions never appear; they live in
 * Questions. An option appears only when its question is decided and it is the winner, or when it is booked. A decided winner with no
 * event yet is "not scheduled", whatever date the option proposes.
 */
export function selectDaysItems<T extends DaysCandidate>(items: ReadonlyArray<T>, decidedSectionIds: ReadonlySet<string>): { scheduled: T[]; notScheduled: T[] } {
  const scheduled: T[] = []
  const notScheduled: T[] = []
  for (const item of items) {
    if (item.idKind === 'event') {
      scheduled.push(item)
      continue
    }
    const decidedWinner = item.isUnscheduledWinner && !!item.sectionId && decidedSectionIds.has(item.sectionId)
    const booked = item.stage === 'booked'
    if (!decidedWinner && !booked) continue
    if (decidedWinner && !booked) notScheduled.push(item)
    else if (item.date) scheduled.push(item)
    else notScheduled.push(item)
  }
  return { scheduled, notScheduled }
}

/** People who are not coming: removed, declined or cancelled. */
export function outUserIds(participants: ReadonlyArray<{ user_id: string; active?: boolean | null; confirmation_status?: string | null }>): Set<string> {
  const out = new Set<string>()
  for (const p of participants) {
    if (p.active === false || p.confirmation_status === 'declined' || p.confirmation_status === 'cancelled') out.add(p.user_id)
  }
  return out
}

/** A travel row that belongs to one person who is out is left off the plan; a row naming several people, or nobody, stays. */
export function isOutTravel(event: Pick<TimelineEvent, 'metadata' | 'participant_ids'>, out: ReadonlySet<string>): boolean {
  if (!isTravelDetailsEvent(event)) return false
  const who = event.participant_ids ?? []
  return who.length === 1 && out.has(who[0])
}

// ---------------------------------------------------------------------------
// The days list, for callers without the screen's priced items
// ---------------------------------------------------------------------------

export interface PlanDayItem {
  idKind: 'option' | 'event'
  id: string
  stage: PlanItemStage
  title: string
  date: string | null
  startTime: string | null
  endTime: string | null
  allDay: boolean
  sectionId: string | null
  isUnscheduledWinner: boolean
  /** The timeline row, for an event. */
  event: unknown
}

/** By day, then within a day all-day and untimed first, then by HH:MM, then title (the screen's groupPlanItemsByDate order). */
export function comparePlanDayItems(a: { date: string | null; allDay: boolean; startTime: string | null; title: string }, b: { date: string | null; allDay: boolean; startTime: string | null; title: string }): number {
  const dayA = a.date ?? ''
  const dayB = b.date ?? ''
  if (dayA !== dayB) return dayA < dayB ? -1 : 1
  const timeA = a.allDay ? '' : (a.startTime ?? '').slice(0, 5)
  const timeB = b.allDay ? '' : (b.startTime ?? '').slice(0, 5)
  if (timeA !== timeB) return timeA < timeB ? -1 : 1
  return a.title.localeCompare(b.title)
}

/**
 * What the Days list of the Plan screen shows: the same steps the screen takes (compose events and options, leave out the travel of people
 * who are out, then selectDaysItems). `planList.test.ts` checks the two agree on one fixture.
 */
export function planDays(input: {
  events: ReadonlyArray<Pick<TimelineEvent, 'id' | 'title' | 'event_date' | 'start_time' | 'metadata' | 'participant_ids'> & { end_time?: string | null; all_day?: boolean | null; source_option_id?: string | null }>
  sections: ReadonlyArray<PlanSectionInput<PlanOptionInput & { title: string }>>
  votes: ReadonlyArray<ResolverVote>
  countedVotes: ReadonlyArray<ResolverVote>
  bookings: ReadonlyArray<PlanBooking>
  participants: ReadonlyArray<{ user_id: string; active?: boolean | null; confirmation_status?: string | null }>
}): { scheduled: PlanDayItem[]; notScheduled: PlanDayItem[] } {
  const { byOption, byEvent } = chooseBookings(input.bookings)
  const out = outUserIds(input.participants)
  const items: PlanDayItem[] = []
  for (const e of input.events) {
    if (isOutTravel(e, out)) continue
    const booking = byEvent.get(e.id)
    items.push({
      idKind: 'event',
      id: e.id,
      stage: booking && isLiveBooking(booking) ? 'booked' : 'decided',
      title: e.title,
      date: e.event_date ?? null,
      startTime: e.start_time ?? null,
      endTime: e.end_time ?? null,
      allDay: e.all_day ?? false,
      sectionId: null,
      isUnscheduledWinner: false,
      event: e,
    })
  }
  for (const { section, option, state } of planOptions({ sections: input.sections, allVotes: input.votes, countedVotes: input.countedVotes, events: input.events, bookingsByOption: byOption })) {
    items.push({
      idKind: 'option',
      id: option.id,
      stage: state.stage,
      title: (option as { title?: string }).title ?? '',
      date: state.date,
      startTime: state.startTime,
      endTime: state.endTime,
      allDay: false,
      sectionId: section.id,
      isUnscheduledWinner: state.isUnscheduledWinner,
      event: null,
    })
  }
  const decided = new Set(input.sections.filter((s) => s.status === 'completed').map((s) => s.id))
  const days = selectDaysItems(items, decided)
  return { scheduled: [...days.scheduled].sort(comparePlanDayItems), notScheduled: days.notScheduled }
}
