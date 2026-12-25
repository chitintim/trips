import { useCallback, useMemo } from 'react'
import { toInstant, tripToday, useClockKey } from '../time'
import { useAuth } from '../../hooks/useAuth'
import { useTrip, useParticipants, useAllParticipants } from './useTrip'
import { useSections, useVotes, useQuestionPasses } from './usePlanning'
import { useActions } from './useActions'
import { useChecklists } from './useChecklists'
import { useExpenses } from './useExpenses'
import { useClaimResponses, withClaimResponses } from './useClaimResponses'
import { useSettlements } from './useSettlements'
import { useCarriedBalances } from './useCarriedBalances'
import { useTimeline } from './useTimeline'
import { useBookings } from './useBookings'
import { heldPayers, payOnHold, positions, type PositionInput } from '../money/position'
import { fromMinorUnits } from '../money'
import { isTripFinished } from '../answers/answers'
import { computeWaitingOn } from '../todos/computeTodos'
import { everyoneTodoIds, holdReason, splitHeldTodos } from '../todos/heldTodos'
import { todoSurfaceCore } from './todoSurfaces'
import type { Todo, TodoInfo, TripSnapshot, WaitingOn } from '../todos/types'

/**
 * Hooks over the to-dos engine (src/lib/todos/computeTodos.ts).
 *
 * They only read queries the trip screens already own (same query keys, so
 * realtime invalidation in useTripRealtime keeps them fresh) and add NO
 * fetching of their own. Mount them anywhere under a QueryClientProvider.
 */

export interface TripSnapshotResult {
  /** null until EVERY input the engine needs has loaded (never built from partial data). */
  snapshot: TripSnapshot | null
  /** True until the snapshot can be built (any input still loading for the first time). */
  isLoading: boolean
  /** True when an input failed to load, so there will be no snapshot. Treat like loading: show nothing, not 0. */
  isError: boolean
}

type Loaded<T> = { [K in keyof T]: T[K] | undefined | null }

/**
 * The money the to-do engine takes as given: who is held (nothing is asked of them; read while balances are frozen or the trip is finished) and,
 * on a finished trip, each person's position in base-currency major units (negative = owes; waiting payments counted).
 */
export function moneyForTodos(
  trip: Parameters<typeof isTripFinished>[0] & { base_currency: string; settlement_snapshot?: unknown },
  participantIds: string[],
  expenses: PositionInput['expenses'],
  settlements: PositionInput['settlements'],
  carryovers: PositionInput['carryovers'],
  now: Date = new Date()
): { balances?: Record<string, number>; held?: string[]; onHold?: Record<string, number> } {
  const finished = isTripFinished(trip, now)
  const frozen = trip.settlement_snapshot != null
  if (!finished && !frozen) return {}
  const base = trip.base_currency
  const input = { expenses, settlements, participantIds, baseCurrency: base, carryovers, frozen }
  const held = [...heldPayers(input)]
  const onHold = Object.fromEntries([...positions(input).keys()].map((id) => [id, payOnHold(input, id)]).filter(([, count]) => count !== 0))
  if (!finished) return { held, onHold }
  return { held, onHold, balances: Object.fromEntries([...positions(input)].map(([id, minor]) => [id, fromMinorUnits(minor, base)])) }
}

/** Whether the engine reads who is held, and so money: while balances are frozen or the trip is finished (`moneyForTodos`). */
export const todosReadMoney = (trip: Parameters<typeof isTripFinished>[0] & { settlement_snapshot?: unknown }, now: Date = new Date()): boolean =>
  trip.settlement_snapshot != null || isTripFinished(trip, now)

/**
 * All-or-nothing: returns null unless EVERY input the engine needs is present
 * (a snapshot built from partial data would show a wrong count). `money` is what `moneyForTodos` answered: empty where the engine reads none,
 * and missing while it cannot be told, which is never "nobody is held" (review 171 M1).
 */
export function assembleSnapshot(inputs: Loaded<Required<Omit<TripSnapshot, 'passes' | 'passesAvailable' | 'balances' | 'held' | 'onHold'>>> & { money: ReturnType<typeof moneyForTodos> | undefined; passes?: TripSnapshot['passes']; passesAvailable?: boolean }): TripSnapshot | null {
  const { trip, participants, allParticipants, sections, votes, actions, checklists, expenses, settlements, travelEvents, bookings, money, passes, passesAvailable } = inputs
  if (!trip || !participants || !allParticipants || !sections || !votes || !actions || !checklists || !expenses || !settlements || !travelEvents || !bookings || !money) return null
  return { trip, participants, allParticipants, sections, votes, passes, passesAvailable, actions, checklists, expenses, settlements, ...money, travelEvents, bookings }
}

/** Assemble the engine's snapshot from the TanStack cache. */
export function useTripSnapshot(tripId: string | undefined): TripSnapshotResult {
  const trip = useTrip(tripId)
  const participants = useParticipants(tripId)
  const allParticipants = useAllParticipants(tripId)
  const sections = useSections(tripId)
  const votes = useVotes(tripId)
  // Passes ("No preference" / "None for me") count as answered. Fails soft: if the
  // table is not there yet this is [] and never blocks the snapshot; only the
  // first in-flight load does, so a pass can't flash a to-do that is already done.
  const questionPasses = useQuestionPasses(tripId)
  const actions = useActions(tripId)
  const checklists = useChecklists(tripId)
  const expenses = useExpenses(tripId)
  // Replies to receipts sent to the table. Fails soft like the passes: table missing = no `responses`, the old claim rules.
  const claimResponses = useClaimResponses(tripId)
  const settlements = useSettlements(tripId)
  const carried = useCarriedBalances(tripId)
  const timeline = useTimeline(tripId)
  const bookings = useBookings(tripId)

  // the carried balances matter only where the engine reads money: their failing takes nothing else down
  const asksMoney = !!trip.data && todosReadMoney(trip.data)
  const queries = [trip, participants, allParticipants, sections, votes, actions, checklists, expenses, settlements, ...(asksMoney ? [carried.query] : []), timeline, bookings]
  // failed stays failed while it is asked again, as in `useMoneyRead`
  const isError = queries.some((q) => q.data === undefined && (q.isError || q.errorUpdatedAt > 0))

  const tripData = trip.data
  const participantData = participants.data
  const allParticipantData = allParticipants.data
  // The Ideas bucket is ignored by the to-dos engine itself (computeTodos).
  const sectionData = sections.data
  const voteData = votes.data
  const actionData = actions.data
  const checklistData = checklists.data
  const rawExpenseList = expenses.data?.expenses
  const claimRows = claimResponses.rows
  const claimResponsesAvailable = claimResponses.available
  const expenseList = useMemo(
    () => (rawExpenseList ? withClaimResponses(rawExpenseList, claimRows, claimResponsesAvailable) : undefined),
    [rawExpenseList, claimRows, claimResponsesAvailable]
  )
  const settlementList = settlements.data
  const carryoverData = carried.query.data
  const timelineData = timeline.data
  const bookingData = bookings.data

  // What the engine needs to know about money, worked out only where it reads it.
  const money = useMemo(() => {
    if (!tripData || !participantData || !rawExpenseList || !settlementList) return undefined
    if (!todosReadMoney(tripData)) return {}
    return carryoverData ? moneyForTodos(tripData, participantData.map((p) => p.user_id), rawExpenseList, settlementList, carryoverData) : undefined
  }, [tripData, participantData, rawExpenseList, settlementList, carryoverData])

  const passesPending = questionPasses.isPending || claimResponses.isPending
  const passList = questionPasses.passes
  const passesAvailable = questionPasses.available
  const snapshot = useMemo<TripSnapshot | null>(
    () =>
      passesPending
        ? null
        : assembleSnapshot({
        trip: tripData,
        participants: participantData,
        allParticipants: allParticipantData,
        sections: sectionData,
        votes: voteData,
        passes: passList,
        passesAvailable,
        actions: actionData,
        checklists: checklistData,
        expenses: expenseList,
        settlements: settlementList,
        money,
        travelEvents: timelineData,
        bookings: bookingData,
      }),
    [passesPending, passList, passesAvailable, tripData, participantData, allParticipantData, sectionData, voteData, actionData, checklistData, expenseList, settlementList, money, timelineData, bookingData]
  )

  return { snapshot, isLoading: !snapshot && !isError && !!tripId, isError }
}

/**
 * Changes when the answer of the engine can change with no new data: the trip's calendar day turns, or a deadline in the snapshot
 * (a question's answer-by, a waitlist offer, a receipt's reply-by) passes. Day-granularity on purpose: no re-render every minute.
 */
export function todoClockKey(snapshot: TripSnapshot | null, nowMs: number): string {
  if (!snapshot) return ''
  const instants = [
    ...snapshot.sections.map((s) => s.vote_deadline),
    ...snapshot.participants.map((p) => p.waitlist_offer_expires_at),
    ...snapshot.expenses.map((e) => e.claim_deadline),
  ]
  const passed = instants.filter((v) => !!v && (toInstant(v)?.getTime() ?? Infinity) <= nowMs).length
  return `${tripToday(snapshot.trip, nowMs)}|${passed}`
}

function useTodoClock(snapshot: TripSnapshot | null): string {
  return useClockKey(useCallback((nowMs: number) => todoClockKey(snapshot, nowMs), [snapshot]))
}

export interface UseTodosResult {
  /** Ordered to-dos for the signed-in user (personal group first, then "For you as organiser"). Empty while loading. */
  todos: Todo[]
  /** True while to-dos wait for the reply to "Are you coming?" (lib/todos/heldTodos). */
  holding: boolean
  /** Why to-dos for everyone wait although they have replied: on the waitlist, or not sure. */
  waitingFor?: 'place' | 'decide'
  /** The to-dos that wait. Not in `todos`, `count` or `hasOverdue`. */
  held: Todo[]
  /** The engine's whole list, for deep links only (an emailed link must open whatever it names). */
  allTodos: Todo[]
  /** Informational lines outside the count (e.g. "You'll be able to settle up once..."). */
  info: TodoInfo[]
  /** `todos.length`, or `undefined` while loading / failed: never 0 and never a partial number. */
  count: number | undefined
  /** True if any to-do is overdue (red header pill). False while loading. */
  hasOverdue: boolean
  /** Only show "You're all set ✓" when `!isLoading && count === 0`. */
  isLoading: boolean
  /** An input failed to load; `count` is undefined. */
  isError: boolean
  snapshot: TripSnapshot | null
}

/** The signed-in user's to-dos on one trip. */
export function useTodos(tripId: string | undefined): UseTodosResult {
  const { user } = useAuth()
  const { snapshot, isLoading, isError } = useTripSnapshot(tripId)
  const clock = useTodoClock(snapshot)
  return useMemo(() => {
    if (!snapshot) return { todos: [], holding: false, held: [], allTodos: [], info: [], count: undefined, hasOverdue: false, isLoading, isError, snapshot: null }
    const core = todoSurfaceCore(snapshot, user?.id)
    return { ...core, isLoading, isError, snapshot }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, user, isLoading, isError, clock])
}

export interface UseWaitingOnResult {
  /** null until the snapshot has loaded (never computed from partial data). */
  waitingOn: WaitingOn | null
  isLoading: boolean
  isError: boolean
}

/**
 * The engine's list as each person's own screen shows it (review 141, 5.4): what waits for their reply, a place or a decision is not listed
 * against them (`lib/todos/heldTodos`, the same split their screens use). The engine's `computeWaitingOn` is unchanged: the emails read it.
 */
export function shownWaitingOn(snapshot: TripSnapshot, now: Date = new Date()): WaitingOn {
  const all = computeWaitingOn(snapshot, now)
  const everyone = everyoneTodoIds(snapshot.actions)
  const byUser = new Map<string, Todo[]>()
  for (const [userId, todos] of all.byUser) {
    const { shown } = splitHeldTodos(todos, holdReason(snapshot, userId, now), everyone)
    if (shown.length > 0) byUser.set(userId, shown)
  }
  const byPerson = all.byPerson
    .flatMap((p) => {
      const todos = byUser.get(p.userId)
      return todos ? [{ ...p, todos, count: todos.length, overdueCount: todos.filter((t) => t.overdue).length }] : []
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const byItem = all.byItem.flatMap((item) => {
    const userIds = item.userIds.filter((userId) => byUser.get(userId)?.some((t) => t.id === item.todoIds[userId]))
    if (userIds.length === 0) return []
    // A count beside a list is a count of that list: whoever is held back is neither named nor counted.
    const total = item.done === undefined ? {} : { total: item.done + userIds.length }
    return [{ ...item, userIds, ...total }]
  })
  return { byPerson, byItem, byUser, totalPeople: byPerson.length, totalTodos: byPerson.reduce((n, p) => n + p.count, 0) }
}

/** The organiser's mirror: who owes what, by person and by item. */
export function useWaitingOn(tripId: string | undefined): UseWaitingOnResult {
  const { snapshot, isLoading, isError } = useTripSnapshot(tripId)
  const clock = useTodoClock(snapshot)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => ({ waitingOn: snapshot ? shownWaitingOn(snapshot) : null, isLoading, isError }), [snapshot, isLoading, isError, clock])
}

export interface TodoCountsByTrip {
  /** tripId -> to-do count, for trips whose count has LOADED. A loading trip is absent (not 0). */
  counts: Record<string, number>
  /** Pass to every `<TripCard onAttentionCount={report} />`. Stable identity. `undefined` = still loading. */
  report: (tripId: string, count: number | undefined) => void
  /** Sum across trips, or `undefined` while any reporting trip is still loading. */
  total: number | undefined
  /** True while any trip that has reported is still loading. */
  isLoading: boolean
}

/** Fold what the trip cards reported into counts/total/isLoading. A still-loading trip is absent from `counts` and makes `total` undefined. */
export function summariseCounts(reported: Record<string, number | undefined>): Omit<TodoCountsByTrip, 'report'> {
  const counts: Record<string, number> = {}
  let loading = false
  for (const [id, c] of Object.entries(reported)) {
    if (c === undefined) loading = true
    else counts[id] = c
  }
  return { counts, total: loading ? undefined : Object.values(counts).reduce((n, c) => n + c, 0), isLoading: loading }
}
