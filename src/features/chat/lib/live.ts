import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { isDeletedMember } from '../../../lib/deletedMember'
import { tripZone } from '../../../lib/time/tripToday'
import { useMemo, useRef } from 'react'
import { type QueryClient } from '@tanstack/react-query'
import { isTripFinished } from '../../../lib/answers/answers'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { useActions, useTodoWhoSupport, type ActionWithCompletions } from '../../../lib/queries/useActions'
import { useChecklists, type ChecklistItem } from '../../../lib/queries/useChecklists'
import { questionPassesKey, useQuestionPasses, useSections, useVotes, type OptionVoteWithUser, type QuestionPass, type SectionWithOptions } from '../../../lib/queries/usePlanning'
import { useTimeline } from '../../../lib/queries/useTimeline'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'
import { useMoneyRead } from '../../../lib/queries/useHeld'
import { claimResponsesKey, useClaimResponses, type ClaimResponseRow } from '../../../lib/queries/useClaimResponses'
import { useParticipants, useTrip, type ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { TimelineEvent, Trip } from '../../../types'
import type { LiveData } from '../actions/types'

interface Inputs {
  userId: string
  trip: Trip
  canManage: boolean
  participants: ParticipantWithUser[] | undefined
  sections: SectionWithOptions[] | undefined
  votes: OptionVoteWithUser[] | undefined
  passes: QuestionPass[] | undefined
  actions: ActionWithCompletions[] | undefined
  checklists: ChecklistItem[] | undefined
  events: TimelineEvent[] | undefined
  todoWho: boolean
  money?: LiveData['money']
  moneyUnread?: LiveData['moneyUnread']
}

/** The person's full name as the trip knows them (cards disambiguate and never shorten it; see `personName`). */
export function fullName(p: ParticipantWithUser): string {
  return (p.user?.full_name || 'Someone').trim()
}

/** Builds the view of the app's own data the cards use. Pure. */
export function buildLive(i: Inputs): LiveData {
  return {
    userId: i.userId,
    tripId: i.trip.id,
    frozen: !!i.trip.settlement_snapshot,
    finished: isTripFinished(i.trip),
    archived: tripWriteState(i.trip).archived,
    baseCurrency: i.trip.base_currency,
    tripZone: tripZone(i.trip),
    canManage: i.canManage,
    todoWho: i.todoWho,
    roster: (i.participants ?? []).map((p) => ({ user_id: p.user_id, name: fullName(p), active: p.active !== false && !isDeletedMember(p), confirmation_status: p.confirmation_status ?? null, ...(isDeletedMember(p) ? { deleted: true } : {}) })),
    sections: i.sections ?? [],
    votes: i.votes ?? [],
    passes: i.passes,
    actions: i.actions ?? [],
    checklists: i.checklists ?? [],
    events: i.events,
    trip: i.trip,
    participants: i.participants,
    money: i.money,
    moneyUnread: i.moneyUnread,
  }
}

/** Cards of these kinds are drawn from the trip's expenses and payments, which are only read while one is on screen. */
export const MONEY_KINDS: ReadonlySet<string> = new Set(['claim_items', 'not_there', 'record_payment'])

/** Live data for rendering: subscribes to the same caches the screens use, so a card re-checks itself as the data changes. */
export function useChatLive(trip: Trip, userId: string | undefined, canManage: boolean, enabled: boolean, needsMoney = false): LiveData | null {
  const id = enabled ? trip.id : undefined
  const { data: tripData } = useTrip(id)
  const { data: participants } = useParticipants(id)
  const { data: sections } = useSections(id)
  const { data: votes } = useVotes(id)
  const passesResult = useQuestionPasses(id)
  const { data: actions } = useActions(id)
  const { data: checklists } = useChecklists(id)
  const { data: timeline, status: timelineStatus } = useTimeline(id)
  const events = timelineStatus === 'success' ? timeline : undefined
  const todoWho = useTodoWhoSupport()
  const moneyId = needsMoney ? id : undefined
  // the expenses, payments, carried balances and people, all or nothing (`useMoneyRead`)
  const read = useMoneyRead(moneyId)
  const input = read.known ? read.input : null
  const responses = useClaimResponses(moneyId)
  const money = useMemo(
    () => (input && !responses.isPending ? { expenses: input.expenses, settlements: input.settlements, carryovers: input.carryovers ?? [], responses: responses.rows } : undefined),
    [input, responses.isPending, responses.rows]
  )
  const unread = moneyId && !read.known && !read.pending ? read : undefined
  const unreadFailed = !!unread
  const carriedFailed = !!unread?.carriedFailed
  // the newest retry, without rebuilding the view on every render
  const retry = useRef(() => {})
  retry.current = unread?.retry ?? (() => {})
  const moneyUnread = useMemo(() => (unreadFailed ? { carriedFailed, retry: () => retry.current() } : undefined), [unreadFailed, carriedFailed])
  return useMemo(
    () =>
      userId
        ? buildLive({
            userId,
            trip: tripData ?? trip,
            canManage,
            participants,
            sections,
            votes,
            passes: passesResult.available ? passesResult.passes : undefined,
            actions,
            checklists,
            events,
            todoWho,
            money,
            moneyUnread,
          })
        : null,
    [userId, tripData, trip, canManage, participants, sections, votes, passesResult.available, passesResult.passes, actions, checklists, events, todoWho, money, moneyUnread]
  )
}

/** The same view read straight from the query cache (after a refetch), for the moment of confirming. */
export function readLive(queryClient: QueryClient, trip: Trip, userId: string, canManage: boolean): LiveData {
  const t = trip.id
  const passesState = queryClient.getQueryState(questionPassesKey(t))
  const expenseData = queryClient.getQueryData<{ expenses: ExpenseWithDetails[] }>(queryKeys.expenses(t))
  const settlements = queryClient.getQueryData<Settlement[]>(queryKeys.settlements(t))
  const carryovers = queryClient.getQueryData<SettlementCarryover[]>(queryKeys.settlementCarryovers(t))
  return buildLive({
    money:
      expenseData && settlements && carryovers
        ? { expenses: expenseData.expenses, settlements, carryovers, responses: queryClient.getQueryData<ClaimResponseRow[]>(claimResponsesKey(t)) ?? [] }
        : undefined,
    userId,
    trip: queryClient.getQueryData<Trip>(queryKeys.tripDetail(t)) ?? trip,
    canManage,
    participants: queryClient.getQueryData<ParticipantWithUser[]>(queryKeys.participants(t)),
    sections: queryClient.getQueryData<SectionWithOptions[]>(queryKeys.sections(t)),
    votes: queryClient.getQueryData<OptionVoteWithUser[]>(queryKeys.votes(t)),
    passes: passesState?.status === 'success' ? queryClient.getQueryData<QuestionPass[]>(questionPassesKey(t)) ?? [] : undefined,
    actions: queryClient.getQueryData<ActionWithCompletions[]>(queryKeys.actions(t)),
    checklists: queryClient.getQueryData<ChecklistItem[]>(queryKeys.checklists(t)),
    events: queryClient.getQueryState(queryKeys.timeline(t))?.status === 'success' ? queryClient.getQueryData<TimelineEvent[]>(queryKeys.timeline(t)) : undefined,
    todoWho: true,
  })
}

/** Refetch what the cards read, so a suggestion is checked (and an answer planned) against the true state. */
export async function refreshLive(queryClient: QueryClient, tripId: string): Promise<void> {
  await Promise.all(
    [queryKeys.tripDetail(tripId), queryKeys.participants(tripId), queryKeys.sections(tripId), queryKeys.votes(tripId), questionPassesKey(tripId), queryKeys.actions(tripId), queryKeys.checklists(tripId), queryKeys.timeline(tripId), queryKeys.expenses(tripId), claimResponsesKey(tripId), queryKeys.settlements(tripId), queryKeys.settlementCarryovers(tripId)].map((queryKey) =>
      queryClient.refetchQueries({ queryKey, exact: true }).catch(() => undefined)
    )
  )
}

