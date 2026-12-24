import { formatDayMonth } from '../../../lib/todos/copy'
import { tripToday } from '../../../lib/time/tripToday'
import { daysUntil, deadlineUrgency } from '../../../lib/dates'
import type { DeadlineUrgency } from '../../../lib/dates'
import type { Database } from '../../../types/database.types'
import {
  buildSectionVoters,
  hasVotedInSection as hasVotedInSectionId,
  type OptionForSectionVoters,
  type SectionVoterIds,
  type VoteForSectionVoters,
} from '../../../lib/actionCompletion/sectionVoters'

export { buildSectionVoters }
export type { OptionForSectionVoters, SectionVoterIds, VoteForSectionVoters }

export type ActionRow = Database['public']['Tables']['trip_actions']['Row']
export type ActionCompletionRow = Database['public']['Tables']['trip_action_completions']['Row']

/** Minimal completion shape needed for per-user/per-group completeness checks. */
export interface CompletionRef {
  user_id: string
  completed_at: string
}

/** An action row with its (optionally embedded) group-completion rows. */
export type ActionWithCompletions = ActionRow & {
  trip_action_completions?: CompletionRef[] | null
}

/** Minimal trip shape needed to resolve a "before_trip" deadline. */
export interface TripForActionStatus {
  start_date?: string | null
  time_zone?: string | null
}

/**
 * section_id -> the set of userIds who have cast an `option_votes` row for
 * any option under that section. The substrate for section-linked actions'
 * derived completion (see `buildSectionVoters`, `hasVotedInSection`).
 * Definitions live in ../../../lib/actionCompletion/sectionVoters -- a
 * dependency-free module mirrored into the auto-chase edge function so the
 * "who still owes this action" query agrees with this file's derived
 * completion (see scripts/check-contract-drift.mjs).
 */

/**
 * Whether a participant still counts toward group-action completion and
 * "N of M done" denominators: active, and not declined/cancelled (those
 * people are out of the trip, so they never block an action or get chased).
 */
export function countsTowardActions(p: { active?: boolean | null; confirmation_status?: string | null }): boolean {
  return p.active !== false && p.confirmation_status !== 'declined' && p.confirmation_status !== 'cancelled'
}

/**
 * Treat every vote-linked action whose question is CLOSED (section status
 * 'completed') as done for everyone: nobody can vote any more, so the action
 * is no longer required of anyone -- not open, not overdue, not chased.
 * Done in the status derivation (no completion rows are written): each closed
 * section's voter set is widened to include all `participantIds`, which every
 * downstream predicate (isActionCompleteForUser, groupCompletedUserIds,
 * isGroupComplete, ...) already reads. Returns a new map; the input is not
 * mutated. Mirrored server-side by auto-chase's closedSectionIds.
 */
export function withClosedSections(
  sectionVoters: SectionVoterIds,
  sections: ReadonlyArray<{ id: string; status?: string | null }>,
  participantIds: ReadonlyArray<string>
): SectionVoterIds {
  const result: SectionVoterIds = new Map()
  for (const [id, voters] of sectionVoters) result.set(id, new Set(voters))
  for (const section of sections) {
    if (section.status !== 'completed') continue
    const voters = result.get(section.id) ?? new Set<string>()
    for (const uid of participantIds) voters.add(uid)
    result.set(section.id, voters)
  }
  return result
}

/** Whether `userId` has cast a vote in the section an action is linked to (false when unlinked or no vote data was supplied). */
function hasVotedInSection(action: ActionRow, userId: string, sectionVoters: SectionVoterIds | undefined): boolean {
  return hasVotedInSectionId(action.section_id, userId, sectionVoters)
}

/**
 * The due date (a `YYYY-MM-DD` string) an action resolves to, or null when
 * it can't be resolved yet (e.g. a "before_trip" action on a trip whose
 * dates aren't set).
 */
export function resolveDueDate(action: ActionRow, trip: TripForActionStatus | null | undefined): string | null {
  if (action.deadline_kind === 'before_trip') {
    return trip?.start_date ?? null
  }
  return action.due_date ?? null
}

/** Whole days until the action's resolved due date, or null if unresolvable. */
export function daysUntilDue(action: ActionRow, trip: TripForActionStatus | null | undefined): number | null {
  const dueDate = resolveDueDate(action, trip)
  if (!dueDate) return null
  return daysUntil(dueDate, tripToday(trip))
}

/** True iff the action has a resolved due date strictly before today. Due today is not overdue. */
export function isOverdue(action: ActionRow, trip: TripForActionStatus | null | undefined): boolean {
  const days = daysUntilDue(action, trip)
  if (days === null) return false
  return days < 0
}

/**
 * Urgency bucket for the action's countdown chip (shared ≤2-days-red /
 * ≤7-days-amber thresholds from lib/dates), or null when the action has no
 * resolvable due date (no chip color to derive).
 */
export function actionUrgency(action: ActionRow, trip: TripForActionStatus | null | undefined): DeadlineUrgency | null {
  const days = daysUntilDue(action, trip)
  if (days === null) return null
  return deadlineUrgency(days)
}

/**
 * Badge variant for the action's countdown chip: red (error) when overdue
 * or ≤2 days out, amber (warning) when ≤7 days out, neutral otherwise —
 * one mapping shared by ActionRow and Today's ActionsSection.
 */
export function countdownBadgeVariant(action: ActionRow, trip: TripForActionStatus | null | undefined): 'error' | 'warning' | 'neutral' {
  const urgency = actionUrgency(action, trip)
  if (urgency === 'overdue' || urgency === 'urgent') return 'error'
  if (urgency === 'soon') return 'warning'
  return 'neutral'
}

/**
 * Whether `userId` has completed this action.
 * - Individual actions (assigned_to set): the assignee's `completed_at`, OR
 *   (precedence: derived-vote OR manual-tick = complete) the assignee has
 *   voted in the action's linked section, when it has one.
 * - Group actions (assigned_to null): a matching completion row for
 *   `userId`, OR `userId` has voted in the linked section.
 * A vote retraction naturally reverts this to incomplete — there is no
 * separate "voted" flag stored anywhere, `sectionVoters` is rebuilt fresh
 * from the current `option_votes` rows every time.
 */
export function isActionCompleteForUser(action: ActionWithCompletions, userId: string, sectionVoters?: SectionVoterIds): boolean {
  if (action.assigned_to) {
    if (action.completed_at != null) return true
    return hasVotedInSection(action, action.assigned_to, sectionVoters)
  }
  const completions = action.trip_action_completions ?? []
  if (completions.some((c) => c.user_id === userId)) return true
  return hasVotedInSection(action, userId, sectionVoters)
}

/**
 * A group action's completed-user-ids set: an explicit completion row OR
 * (derived) a vote in the action's linked section — same precedence as
 * `isActionCompleteForUser`. Shared substrate for the "Completed by
 * (n/total)" count + avatar stack (ActionRow) and the organizer's
 * "Waiting on" outstanding stack (its complement, OrganizerActionsPanel).
 */
export function groupCompletedUserIds(action: ActionWithCompletions, sectionVoters?: SectionVoterIds): Set<string> {
  const ids = new Set((action.trip_action_completions ?? []).map((c) => c.user_id))
  if (action.section_id && sectionVoters) {
    for (const id of sectionVoters.get(action.section_id) ?? []) ids.add(id)
  }
  return ids
}

/**
 * Whether a group action is complete for the whole group — every currently
 * active participant has a completion row OR has voted in the action's
 * linked section (same derived-OR-manual precedence as
 * `isActionCompleteForUser`). Participants who are no longer active
 * (removed/left) never block completeness even without a row.
 */
export function isGroupComplete(action: ActionWithCompletions, activeParticipantIds: string[], sectionVoters?: SectionVoterIds): boolean {
  if (activeParticipantIds.length === 0) return false
  const completedIds = groupCompletedUserIds(action, sectionVoters)
  return activeParticipantIds.every((id) => completedIds.has(id))
}

/**
 * Human-readable countdown copy, matching the Today tab's due-soon/overdue
 * tone (e.g. CountdownHero's "N days to go" style, "Due today" for zero).
 */
export function countdownLabel(action: ActionRow, trip: TripForActionStatus | null | undefined): string {
  const days = daysUntilDue(action, trip)
  const prefix = action.deadline_kind === 'before_trip' ? 'Before trip · ' : ''

  if (days === null) return prefix ? 'Before trip' : 'No due date'
  if (days === 0) return `${prefix}Due today`
  if (days < 0) return `${prefix}Was due ${formatDayMonth(resolveDueDate(action, trip) as string)}`
  return `${prefix}${days} day${days === 1 ? '' : 's'} left`
}

/**
 * Whether this action is OPEN and relevant to `userId` — assigned to them
 * and not completed, or a whole-group action they haven't confirmed yet.
 * Actions assigned to someone else are never "theirs". This is the one
 * relevance predicate behind Today's ActionsSection list and every
 * user-facing open-action count (segment badges, section header).
 */
export function isActionOpenForUser(action: ActionWithCompletions, userId: string, sectionVoters?: SectionVoterIds): boolean {
  if (action.assigned_to) {
    return action.assigned_to === userId && !isActionCompleteForUser(action, userId, sectionVoters)
  }
  return !isActionCompleteForUser(action, userId, sectionVoters)
}

/** Count of open actions relevant to `userId` (see isActionOpenForUser). */
export function openActionCountForUser(
  actions: ActionWithCompletions[] | null | undefined,
  userId: string | undefined,
  sectionVoters?: SectionVoterIds
): number {
  if (!userId) return 0
  return (actions ?? []).filter((a) => isActionOpenForUser(a, userId, sectionVoters)).length
}
