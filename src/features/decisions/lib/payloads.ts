/** Pure builders for what the question, plan and to-do sheets write. Kept out of the components so the contract tests run the same code. */
import type { Json } from '../../../types/database.types'
import { fromZonedInput } from '../../../lib/time'
import { mergeSectionMetadata } from './resolveDecision'
import { HIDE_OWN_CHOICE_ANSWERS_KEY, ownChoiceAnswersHidden } from './answerModel'
import type { DecisionShape } from './decisionShapes'
import type { VotingMethod } from './voting'

export interface QuestionSettingsValues {
  title: string
  description: string
  decisionShape: DecisionShape
  hideOwnChoiceAnswers: boolean
  votingMethod: VotingMethod
  hideVotesUntilClose: boolean
  voteDeadline: string
  quorum: string
}

/** The question columns the settings sheet sends to `save_question`. `writeDeadline`: a new question, or the person changed the deadline. */
export function buildQuestionSettings(values: QuestionSettingsValues, opts: { metadata: Json | null | undefined; writeDeadline: boolean; tripZone: string }) {
  return {
    title: values.title.trim(),
    description: values.description.trim() || null,
    // Merge, never replace: a decided question's decided_option_id / followup_action_id live here.
    // The own-choice hide key is written only when turned on (or to switch an existing one off); group choice leaves it alone.
    metadata: mergeSectionMetadata(opts.metadata, {
      decision_shape: values.decisionShape,
      ...(values.decisionShape === 'personal' && (values.hideOwnChoiceAnswers || ownChoiceAnswersHidden(opts.metadata))
        ? { [HIDE_OWN_CHOICE_ANSWERS_KEY]: values.hideOwnChoiceAnswers }
        : {}),
    }),
    voting_method: values.votingMethod,
    hide_votes_until_close: values.hideVotesUntilClose,
    // Written only when the person changed it (or on a new question): saving the sheet for another reason leaves the deadline exactly as it was.
    ...(opts.writeDeadline ? { vote_deadline: values.voteDeadline ? fromZonedInput(values.voteDeadline, opts.tripZone) : null } : {}),
    quorum: values.quorum ? parseInt(values.quorum, 10) : null,
  }
}

/** The rest of a question made from the settings sheet. */
export function buildNewQuestion<T extends Record<string, unknown>>(settings: T, tripId: string) {
  return { ...settings, trip_id: tripId, section_type: 'activities' as const, status: 'not_started' as const, allow_multiple_selections: false, order_index: 0 }
}

/** The plan entry "Put on the plan" sends to `put_on_plan`. */
export function buildPlanEvent(target: { title: string; description?: string | null; category?: string | null; placeId?: string | null }, date: string, startTime: string) {
  return {
    title: target.title,
    description: target.description ?? null,
    category: target.category || 'other',
    event_date: date,
    all_day: !startTime,
    start_time: startTime || null,
    place_id: target.placeId ?? null,
  }
}

/** The to-do added after deciding a question. */
export function buildDecisionTodo(o: { title: string; userId: string; assignedTo: string; dueDate: string; sectionTitle: string; winnerTitle: string }) {
  return {
    title: o.title.trim(),
    created_by: o.userId,
    assigned_to: o.assignedTo || null,
    due_date: o.dueDate || null,
    deadline_kind: 'fixed' as const,
    notes: `From the question "${o.sectionTitle}" — decided: ${o.winnerTitle}.`,
  }
}
