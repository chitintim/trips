/**
 * MANUAL MIRROR of src/lib/todos/counted.ts (Deno edge functions cannot import from src/).
 * Keep the code identical; only import specifiers and comments may differ.
 * Enforced by scripts/check-contract-drift.mjs.
 */
import { isAnswerer } from '../answers/answers.ts'
import { rsvpStanding, tripPlaces, type RsvpPersonInput, type RsvpTripInput } from './deps/rsvpStanding.ts'
import { effectiveTripStage } from './deps/tripStage.ts'
import { tripToday } from '../time/tripToday.ts'

/**
 * Who waits, and so who is counted. The one rule behind every "of N": the board, the to-dos sheet, the question card, Plan, "See everyone's
 * answers", Today and the organisers' "everyone answered" job all count the people the board names. Somebody held back from a thing is in
 * neither half of its count; what they answered or ticked is kept and still shows as theirs.
 *
 * MIRRORED into the edge functions (_shared/todos/counted.ts, `npm run check:contract-drift`).
 */

export type HoldTrip = Parameters<typeof effectiveTripStage>[0] & { confirmation_enabled?: boolean | null; confirmation_deadline?: string | null; capacity_limit?: number | null }
type HoldPerson = RsvpPersonInput & { user_id: string }

/**
 * True while this person's to-dos are held back: reply tracking is on, they are on the trip, they have never answered "Are you coming?", and the trip has
 * not started. "Not sure yet" IS an answer. A full trip or closed replies still hold: Today shows how to answer there too. Once the trip is under way nobody
 * is asked any more, so nothing is held.
 */
export function isHoldingTodos(snapshot: { trip: HoldTrip; participants: ReadonlyArray<HoldPerson> }, userId: string, now: Date = new Date()): boolean {
  const { trip, participants } = snapshot
  const person = participants.find((p) => p.user_id === userId)
  if (!person || person.active === false || person.confirmation_status !== 'pending') return false
  const asked: RsvpTripInput = { ...trip, confirmation_enabled: trip.confirmation_enabled ?? null, confirmation_deadline: trip.confirmation_deadline ?? null }
  const standing = rsvpStanding({ trip: asked, stage: effectiveTripStage(trip, now), person, places: tripPlaces(asked, participants), today: tripToday(trip, now), now })
  return !standing.underway && ['open', 'late', 'no_place', 'closed'].includes(standing.kind)
}

/**
 * Why to-dos wait: 'reply' = never answered; 'place' = on the waitlist; 'decide' = not sure yet. For the last two only the to-dos FOR EVERYONE wait:
 * their own to-dos, questions and money never do.
 */
export type HoldReason = 'reply' | 'place' | 'decide'

export function holdReason(snapshot: { trip: HoldTrip; participants: ReadonlyArray<HoldPerson> }, userId: string, now: Date = new Date()): HoldReason | null {
  if (isHoldingTodos(snapshot, userId, now)) return 'reply'
  const { trip, participants } = snapshot
  if (trip.confirmation_enabled !== true) return null
  const person = participants.find((p) => p.user_id === userId)
  if (!person || person.active === false) return null
  const status = person.confirmation_status
  const reason = status === 'waitlist' ? 'place' : status === 'interested' || status === 'conditional' ? 'decide' : null
  if (!reason) return null
  const stage = effectiveTripStage(trip, now)
  return stage === 'trip_ongoing' || stage === 'trip_completed' ? null : reason
}

/** What is counted: a question, or a to-do asked of everyone. */
export type CountedThing = 'question' | 'everyone'

/** The people in the "of N" of a thing: still in the trip, and not held back from it. */
export function countedPeople<P extends HoldPerson>(thing: CountedThing, trip: HoldTrip, participants: ReadonlyArray<P>, now: Date = new Date()): P[] {
  return participants.filter((p) => {
    if (!isAnswerer(p)) return false
    const reason = holdReason({ trip, participants }, p.user_id, now)
    return reason === null || (thing === 'question' && reason !== 'reply')
  })
}
