// The to-do deadline ladder: an open to-do earns one reminder per person per stage, 2 to 7 days before its date (d7), the day before or the day itself
// (d1), and once the day has passed (overdue). "Once per stage" is kept in trip_action_reminders (written only after a real send), on top of the
// per-item cap. Everything is read on the trip's own calendar (trip.today). Governed by chase_settings.action_reminders (on unless switched off) and
// `paused`, NOT by `enabled`: giving a to-do a date is itself the opt-in.
//
// A to-do for "anyone" that nobody has claimed is nobody's to-do, so it is never mailed to everybody (NOTIFY-10); within 2 days of its date or past it, the
// ORGANISERS are told once instead (kind unclaimed_todo). A to-do assigned to somebody who has left is not mailed to anyone; it shows on the Waiting-on board.
import { actionDueChipLabel, actionReminderStage, type ActionReminderStage, daysUntilDue, effectiveActionDueDate } from './actionDueDate.ts'
import { actionDescription } from './chaseCopy.ts'
import { DEEP_LINKS, emailLink } from './chaseEngine.ts'
import { chaseScopes, isChaseableParticipant, isSectionClosed, joinedAfterDueDate } from './chaseScope.ts'
import { makeItem, type CollectCtx } from './collectChase.ts'
import { readInWithFallback, readWithFallback } from './loaders.ts'
import { outstandingTargets } from './outstandingTargets.ts'
import type { SectionVoterIds } from '../_shared/actionCompletion/sectionVoters.ts'
import { fetchAllIn } from '../_shared/fetchAll.ts'
import { formatDay } from '../_shared/time/format.ts'
import { buildAnsweredSectionVoters, type AnswerPass } from '../_shared/answers/answers.ts'
import type { Json } from '../_shared/todos/deps/json.ts'
import type { StatusChipTone } from '../_shared/emailTemplate.ts'
import type { ChaseItem, Db } from './types.ts'

/** "Fri 1 Aug"; a to-do due before the trip says so: "Trip start (Sat 29 Aug)". */
export function dueDateLabel(dueDate: string, deadlineKind: 'fixed' | 'before_trip'): string {
  const label = formatDay(dueDate)
  return deadlineKind === 'before_trip' ? `Trip start (${label})` : label
}

export function stageChipTone(stage: ActionReminderStage | null): StatusChipTone {
  // a date that has gone by is named, in the same neutral colour as one still to come
  if (stage === 'd1') return 'due-soon'
  return 'upcoming'
}

export function stageKind(stage: ActionReminderStage): 'action_due_7d' | 'action_due_1d' | 'overdue_action' {
  if (stage === 'overdue') return 'overdue_action'
  return stage === 'd1' ? 'action_due_1d' : 'action_due_7d'
}

/** An unclaimed to-do is worth an organiser's email from 2 days before its date. */
export const UNCLAIMED_TODO_LEAD_DAYS = 2

interface ActionRow {
  id: string
  title: string
  assigned_to: string | null
  deadline_kind: 'fixed' | 'before_trip'
  due_date: string | null
  section_id: string | null
  who_mode?: string | null
}

/** Who has answered each question (votes, picks and passes), for the to-dos that are linked to a question. Paged; a failed read throws. */
export async function readSectionVoters(db: Db, sectionIds: string[]): Promise<SectionVoterIds> {
  if (sectionIds.length === 0) return new Map()
  // an option that was cancelled is gone: a vote or pick left on it is not an answer
  const options = (await readInWithFallback<{ id: string; section_id: string; status?: string | null }>(db, 'options', 'id, section_id, status', null, 'section_id', sectionIds)).filter((o) => o.status !== 'cancelled')
  const optionIds = options.map((o) => o.id)
  const [votes, selections] = await Promise.all([
    readInWithFallback<{ option_id: string; user_id: string }>(db, 'option_votes', 'option_id, user_id', null, 'option_id', optionIds, (q) => q, 'option_id'),
    readInWithFallback<{ option_id: string; user_id: string }>(db, 'selections', 'option_id, user_id', null, 'option_id', optionIds, (q) => q, 'option_id'),
  ])
  let passes: AnswerPass[] = []
  try {
    passes = await fetchAllIn<AnswerPass>(sectionIds, (ids, from, to) => db.from('question_passes').select('section_id, user_id, kind').in('section_id', ids).order('section_id').range(from, to))
  } catch (e) {
    if (!/42P01|PGRST205|does not exist|schema cache/i.test(e instanceof Error ? e.message : String(e))) throw e
  }
  // the app's one definition of "answered" (what kind of question it is decides which votes, picks and passes count)
  const secs = await readInWithFallback<{ id: string; metadata: Json | null; voting_method?: string | null }>(db, 'planning_sections', 'id, metadata, voting_method', 'id, metadata', 'id', sectionIds)
  const byId = new Map(secs.map((r) => [r.id, r]))
  return buildAnsweredSectionVoters(
    sectionIds.map((id) => ({ ...byId.get(id), id, options: options.filter((o) => o.section_id === id) })),
    { votes, selections, passes },
  )
}

/** Ids among `sectionIds` whose question is closed (nothing left to vote on). */
export async function readClosedSectionIds(db: Db, sectionIds: string[]): Promise<Set<string>> {
  if (sectionIds.length === 0) return new Set()
  const rows = await readInWithFallback<{ id: string; status: string }>(db, 'planning_sections', 'id, status', null, 'id', sectionIds)
  return new Set(rows.filter((s) => isSectionClosed(s)).map((s) => s.id))
}

/** On the waitlist or not sure, on a trip that asks and has not started: a to-do for everyone is not theirs yet (the app holds it too). */
export function waitsToBeSure(
  trip: { confirmation_enabled?: boolean | null; start_date?: string | null; today: string },
  p: { confirmation_status?: string | null },
): boolean {
  if (trip.confirmation_enabled !== true || (trip.start_date && trip.start_date.slice(0, 10) <= trip.today)) return false
  return ['waitlist', 'interested', 'conditional'].includes(p.confirmation_status ?? '')
}

export async function collectActions({ db, now, appBaseUrl, trip, participants }: CollectCtx): Promise<ChaseItem[]> {
  if (!chaseScopes(trip, now).planning) return []
  const actions = await readWithFallback<ActionRow>(
    db, 'trip_actions', 'id, title, assigned_to, deadline_kind, due_date, section_id, who_mode', 'id, title, assigned_to, deadline_kind, due_date, section_id',
    (q) => q.eq('trip_id', trip.id).is('completed_at', null).order('id'),
  )
  const staged = actions.flatMap((a) => {
    const dueDate = effectiveActionDueDate({ deadline_kind: a.deadline_kind, due_date: a.due_date, tripStartDate: trip.start_date })
    if (!dueDate) return []
    const stage = actionReminderStage(dueDate, trip.today)
    return stage ? [{ action: a, dueDate, stage }] : []
  })
  if (staged.length === 0) return []
  const actionIds = staged.map((s) => s.action.id)
  const completions = await readInWithFallback<{ action_id: string; user_id: string }>(db, 'trip_action_completions', 'action_id, user_id', null, 'action_id', actionIds, (q) => q, 'action_id')
  const completedByAction = new Map<string, Set<string>>()
  for (const c of completions) completedByAction.set(c.action_id, (completedByAction.get(c.action_id) ?? new Set()).add(c.user_id))
  const sent = await readInWithFallback<{ action_id: string; user_id: string; stage: string }>(db, 'trip_action_reminders', 'action_id, user_id, stage', null, 'action_id', actionIds, (q) => q, 'action_id')
  const alreadySent = new Set(sent.map((r) => `${r.action_id}:${r.user_id}:${r.stage}`))

  const sectionIds = [...new Set(staged.map((s) => s.action.section_id).filter((id): id is string => !!id))]
  const sectionVoters = await readSectionVoters(db, sectionIds)
  const closedSectionIds = await readClosedSectionIds(db, sectionIds)

  const chaseable = participants.filter(isChaseableParticipant)
  const chaseableIds = chaseable.map((p) => p.user_id)
  const joinedAt = new Map(chaseable.map((p) => [p.user_id, p.created_at ?? null]))
  const organisers = participants.filter((p) => p.role === 'organizer').map((p) => p.user_id)
  // As in the app: a to-do for everyone waits for somebody who may not come (their own to-dos do not).
  const everyoneIds = chaseable.filter((p) => !waitsToBeSure(trip, p)).map((p) => p.user_id)

  const out: ChaseItem[] = []
  for (const { action: a, dueDate, stage } of staged) {
    const chip = actionDueChipLabel(dueDate, trip.today)
    const deadlineLabel = dueDateLabel(dueDate, a.deadline_kind)
    if (a.who_mode === 'anyone' && !a.assigned_to) {
      const days = daysUntilDue(dueDate, trip.today)
      if (days !== null && days <= UNCLAIMED_TODO_LEAD_DAYS) {
        for (const uid of organisers) {
          out.push(makeItem(trip, uid, 'unclaimed_todo', 'trip_action', a.id, `Nobody has picked up "${a.title}" yet (${chip.charAt(0).toLowerCase()}${chip.slice(1)}${chip.startsWith('Was due') ? '' : `, ${deadlineLabel}`})`, emailLink(appBaseUrl, trip.id, DEEP_LINKS.todo(a.id)), {
            dedupeKey: `chase:unclaimed_todo:${a.id}:${uid}:1`,
            title: `Nobody has picked up "${a.title}"`,
          }))
        }
      }
      continue
    }
    if (a.assigned_to && !chaseableIds.includes(a.assigned_to)) continue
    const targets = a.assigned_to ? [a.assigned_to] : everyoneIds
    const completedBy = completedByAction.get(a.id) ?? new Set<string>()
    for (const uid of outstandingTargets(targets, a.section_id, completedBy, sectionVoters, closedSectionIds)) {
      if (alreadySent.has(`${a.id}:${uid}:${stage}`)) continue
      // Late joiners: no "Overdue" email for a deadline that had already passed before they were on the trip.
      if (stage === 'overdue' && joinedAfterDueDate(joinedAt.get(uid), dueDate, trip.zone)) continue
      out.push(makeItem(trip, uid, stageKind(stage), 'trip_action', a.id, actionDescription(chip, a.title, trip.name, deadlineLabel), emailLink(appBaseUrl, trip.id, DEEP_LINKS.todo(a.id)), {
        title: `${chip}: ${a.title}`,
        day: dueDate,
        actionReminder: { actionId: a.id, stage, title: a.title, deadlineLabel, chipLabel: chip, chipTone: stageChipTone(stage) },
      }))
    }
  }
  return out
}
