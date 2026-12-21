import { readFollowupActionId } from './closeDecision'
import type { Json } from '../../../types/database.types'

/**
 * "Tim is booking this": the line a participant sees under a decided question whose follow-up "Book: ..." to-do has a named person.
 * Null when there is no follow-up to-do, it belongs to nobody in particular, or the person is not on the trip any more.
 */
export function bookingNoteText(input: {
  sectionMetadata: Json | null | undefined
  actions: ReadonlyArray<{ id: string; assigned_to: string | null }> | undefined
  participants: ReadonlyArray<{ user_id: string; user?: { full_name?: string | null; first_name?: string | null } | null }> | undefined
  viewerId: string | null
}): string | null {
  const followupId = readFollowupActionId(input.sectionMetadata)
  if (!followupId) return null
  const action = input.actions?.find((a) => a.id === followupId)
  if (!action?.assigned_to) return null
  if (action.assigned_to === input.viewerId) return "You're booking this"
  const person = input.participants?.find((p) => p.user_id === action.assigned_to)
  if (!person) return null
  const first = person.user?.first_name?.trim() || person.user?.full_name?.trim().split(/\s+/)[0]
  return first ? `${first} is booking this` : null
}
