import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { supabase } from '../../../lib/supabase'
import { insertIdempotent } from '../../../lib/queries/insertIdempotent'
import { saveQuestion } from '../../../lib/queries/atomicSaves'
import { newClientId } from '../../../lib/submitGuard'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { throwIfError } from '../../../lib/queries/assertRowsAffected'
import { useSections, type SectionWithOptions } from '../../../lib/queries/usePlanning'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useParticipants } from '../../../lib/queries/useTrip'
import { isTripFinished } from '../../../lib/answers/answers'
import { isViewerOut } from '../../decisions/lib/answerModel'
import { useCanSuggestIdea } from './useCanSuggestIdea'
import type { Trip } from '../../../types'
import { suggestOption, invalidateAfterSuggestOption } from '../../../lib/queries/useSuggestions'
import { normalizeSuggestionLink } from '../../decisions/lib/suggestOption'
import {
  availableIntents, buildEventInsert, buildIdeaOptionRow, buildMyPlanItemInput, buildIdeasSectionInsert, buildQuestionOptionRows, buildSectionInsert, findIdeasQuestion,
  type AddIntent, type HappeningValues, type IdeaValues, type QuestionValues,
} from './addFlow'
import { saveMyPlanItem } from './myPlanItems'

/**
 * Create a happening (timeline event). Plain function; the hook adds the activity row and cache refresh.
 * `clientId` is the id the form made: the same call sent twice (a double tap, a retry) is one plan entry (W2-E).
 */
export async function createHappening(tripId: string, userId: string | undefined, v: HappeningValues, clientId: string = newClientId()): Promise<{ id: string }> {
  if (!userId) throw new Error('You need to be signed in.')
  const { id } = await insertIdempotent('trip_timeline_events', { ...buildEventInsert(v, tripId, userId), id: clientId })
  return { id }
}

/**
 * Create a question with its options (organizers), in ONE all-or-nothing call (`save_question`, W2-E): the question and every option are saved together, so
 * an empty question is never left behind and the same call sent twice (`clientId`, made by the form) is one question. Returns the new question's id. Plain
 * function shared by the Add flow and the trip chat; the activity row (`option_added`) and the cache refresh stay with the caller (`invalidateAfterCreateQuestion`).
 */
export async function createQuestionWithOptions(tripId: string, v: QuestionValues, clientId: string = newClientId(), zone?: string): Promise<{ id: string }> {
  const sectionId = clientId
  const options = buildQuestionOptionRows(v, sectionId).map((row) => {
    const { section_id: _sectionId, ...rest } = row
    void _sectionId
    return rest as Record<string, unknown>
  })
  const res = await saveQuestion({ clientId: sectionId, section: { ...buildSectionInsert(v, zone), trip_id: tripId }, options })
  return { id: res.id }
}

/**
 * Add an idea. A participant (not an organizer) goes through the `suggest_option` RPC, which writes the
 * activity row itself; an organizer finds or creates the Ideas question and inserts the option directly.
 * `knownSections` is only a fallback for finding the Ideas question when the fresh lookup returns nothing.
 */
export async function addIdea(
  tripId: string,
  v: IdeaValues,
  asParticipant: boolean,
  knownSections?: ReadonlyArray<Pick<SectionWithOptions, 'id' | 'status' | 'title' | 'metadata' | 'created_at'>>
): Promise<{ questionId: string }> {
  if (asParticipant) {
    // People who are not organizers cannot write options or questions; the RPC adds one safe option to the Ideas
    // question (creating it on first use) and writes the activity row itself.
    const res = await suggestOption(tripId, { sectionId: null, idea: true, title: v.title, link: normalizeSuggestionLink(v.link) ?? '' })
    return { questionId: res.section_id }
  }
  // Find-or-create defensively: re-query before inserting, and if two buckets ever exist always use the oldest.
  const { data: existing, error: lookupError } = await supabase
    .from('planning_sections')
    .select('id, status, title, metadata, created_at')
    .eq('trip_id', tripId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  throwIfError(lookupError)
  let sectionId = findIdeasQuestion(existing ?? knownSections)?.id
  if (!sectionId) {
    const { data, error } = await supabase
      .from('planning_sections')
      .insert({ ...buildIdeasSectionInsert(), trip_id: tripId })
      .select('id')
      .single()
    throwIfError(error)
    sectionId = data!.id
  }
  const { error } = await supabase.from('options').insert(buildIdeaOptionRow(v, sectionId))
  throwIfError(error)
  return { questionId: sectionId }
}

/** Refresh what the Add saves change: the timeline for a happening, the questions for the rest. Same calls the hook makes. */
export function invalidateAfterCreateHappening(queryClient: QueryClient, tripId: string): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: queryKeys.timeline(tripId) })
}
export function invalidateAfterCreateQuestion(queryClient: QueryClient, tripId: string): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: queryKeys.sections(tripId) })
}
export const invalidateAfterAddIdea = invalidateAfterCreateQuestion

const pending = new Map<string, { happening: string; question: string }>()
/** The ids of the next happening and the next question for a trip (a plain map, not a React ref, so the plain functions and the hook share one rule). */
function pendingIds(tripId: string): { happening: string; question: string } {
  let ids = pending.get(tripId)
  if (!ids) {
    ids = { happening: newClientId(), question: newClientId() }
    pending.set(tripId, ids)
  }
  return ids
}

/**
 * The three Add saves. New file (not usePlanning.ts) because the existing hooks do not hand back the new
 * row's id, which the toast's "View" link needs. Every failure is thrown to the caller, which shows it.
 */
export function useAddToPlanSave(tripId: string, userId: string | undefined, asParticipant = false, justMe = false, zone?: string) {
  const queryClient = useQueryClient()
  const logActivity = useTripActivityLog(tripId)
  const { data: sections } = useSections(tripId)

  // One id per form attempt (see insertIdempotent / save_question): kept until a save succeeds, so a retry after a failure or a lost reply cannot make a second one.
  const ids = pendingIds(tripId)
  const fresh = (k: 'happening' | 'question') => {
    ids[k] = newClientId()
  }

  const happening = useMutation({
    // Members add a "just me" plan through the RPC (RLS refuses their direct insert); organisers insert directly.
    mutationFn: async (v: HappeningValues): Promise<{ id: string }> => {
      if (!justMe) return createHappening(tripId, userId, v, ids.happening)
      const res = await saveMyPlanItem(tripId, null, buildMyPlanItemInput(v))
      return { id: res.id as string }
    },
    onSuccess: (_row, v) => {
      fresh('happening')
      // The RPC writes no activity row, so members' own plans are not logged here either.
      if (!justMe) logActivity({ verb: 'event_added', entity: { type: 'timeline_event', label: v.title.trim() } })
      return invalidateAfterCreateHappening(queryClient, tripId)
    },
  })

  const question = useMutation({
    mutationFn: (v: QuestionValues): Promise<{ id: string }> => createQuestionWithOptions(tripId, v, ids.question, zone),
    onSuccess: (row, v) => {
      fresh('question')
      logActivity({ verb: 'option_added', entity: { type: 'section', id: row.id, label: v.title.trim() }, metadata: { question: true } })
      return invalidateAfterCreateQuestion(queryClient, tripId)
    },
  })

  const idea = useMutation({
    mutationFn: (v: IdeaValues): Promise<{ questionId: string }> => addIdea(tripId, v, asParticipant, sections),
    onSuccess: (row, v) => {
      if (asParticipant) {
        // The suggestion went through suggest_option, whose own hook refreshes every decision key first.
        invalidateAfterSuggestOption(queryClient, tripId)
        return invalidateAfterAddIdea(queryClient, tripId)
      }
      logActivity({ verb: 'option_added', entity: { type: 'section', id: row.questionId, label: v.title.trim() } })
      return invalidateAfterAddIdea(queryClient, tripId)
    },
  })

  return { happening, question, idea, isSaving: happening.isPending || question.isPending || idea.isPending }
}

/**
 * What this viewer may add: the intents plus the facts the Add sheet needs. "Coming" = on the trip and not
 * declined, cancelled or removed (`isViewerOut`, the same notion the idea gate uses).
 */
export function useAddIntents(trip: Trip | null | undefined): { intents: AddIntent[]; isMember: boolean; canSuggestIdea: boolean; isLoading: boolean } {
  const { user } = useAuth()
  const { canManageTrip, isLoading } = useTripPermissions(trip)
  const canSuggestIdea = useCanSuggestIdea(trip)
  const { data: participants } = useParticipants(trip?.id)
  const isComing = !!user && (participants ?? []).some((p) => p.user_id === user.id) && !isViewerOut(user.id, participants ?? [])
  // An archived trip takes nothing new from anybody.
  const intents = tripWriteState(trip).readOnly ? [] : availableIntents(canManageTrip, !trip || isTripFinished(trip), canSuggestIdea, isComing)
  return { intents, isMember: !canManageTrip, canSuggestIdea, isLoading }
}
