import { rsvpStanding, tripPlaces } from '../../features/people/lib/rsvpStanding'
import { effectiveTripStage } from '../tripStage'
import { tripToday } from '../time/tripToday'
import type { Todo, TodoKind, TripSnapshot } from './types'

/**
 * To-dos wait until the person has said whether they are coming. IN THE APP ONLY: this file is deliberately not part of the engine that is mirrored into
 * the edge functions (computeTodos.ts), so reminder emails and the organisers' "Waiting on" board are unchanged. It is read in one place, todoSurfaceCore,
 * which the Today tab's count, Today itself and Plan all use. The to-dos sheet, which
 * lists both tables rather than the engine's to-dos, asks isHoldingTodos directly, so it never has to wait for the whole snapshot.
 */

/** Kinds that only matter to somebody who is coming. Money, the reply itself and an organiser's jobs never wait. */
const WAITS_FOR_REPLY: ReadonlySet<TodoKind> = new Set<TodoKind>(['answer', 'task', 'travel'])

/**
 * True while this person's to-dos are held back: reply tracking is on, they are on the trip, they have never answered "Are you coming?", and the trip has
 * not started. "Not sure yet" IS an answer. A full trip or closed replies still hold: Today shows how to answer there too. Once the trip is under way nobody
 * is asked any more, so nothing is held.
 */
export function isHoldingTodos(snapshot: Pick<TripSnapshot, 'trip' | 'participants'>, userId: string, now: Date = new Date()): boolean {
  const { trip, participants } = snapshot
  const person = participants.find((p) => p.user_id === userId)
  if (!person || person.active === false || person.confirmation_status !== 'pending') return false
  const standing = rsvpStanding({ trip, stage: effectiveTripStage(trip, now), person, places: tripPlaces(trip, participants), today: tripToday(trip, now), now })
  return !standing.underway && ['open', 'late', 'no_place', 'closed'].includes(standing.kind)
}

/**
 * Why to-dos wait: 'reply' = never answered; 'place' = on the waitlist; 'decide' = not sure yet. For the last two only the to-dos FOR EVERYONE wait:
 * their own to-dos, questions and money never do.
 */
export type HoldReason = 'reply' | 'place' | 'decide'

export const HELD_HEADING: Record<HoldReason, string> = { reply: 'After you reply', place: 'If you get a place', decide: 'If you decide to come' }

export function holdReason(snapshot: Pick<TripSnapshot, 'trip' | 'participants'>, userId: string, now: Date = new Date()): HoldReason | null {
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

/** The ids of the to-dos that are asked of everyone (a checklist item always has a name on it). */
export function everyoneTodoIds(actions: TripSnapshot['actions']): Set<string> {
  return new Set(actions.filter((a) => !a.assigned_to).map((a) => `task:${a.id}`))
}

/** Split the engine's list into what is shown now and what waits. Order is kept. */
export function splitHeldTodos(todos: ReadonlyArray<Todo>, holding: boolean | HoldReason | null, everyone: ReadonlySet<string> = new Set()): { shown: Todo[]; held: Todo[] } {
  if (!holding) return { shown: [...todos], held: [] }
  const waits = (t: Todo) => t.group === 'personal' && (holding === true || holding === 'reply' ? WAITS_FOR_REPLY.has(t.kind) : everyone.has(t.id))
  return { shown: todos.filter((t) => !waits(t)), held: todos.filter(waits) }
}
