import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { queryKeys } from './queryKeys'
import { refreshMoney } from './refreshMoney'
import { questionPassesKey, useQuestionPasses } from './usePlanning'
import { claimResponsesKey, useClaimResponses } from './useClaimResponses'

/**
 * A new topic for every mount. `supabase.channel()` hands back an existing channel of the same name, so a trip left and reopened before the server
 * had acknowledged the leave got the closing channel and no live updates. These channels only carry database changes, so the name is free to vary.
 * (The claim screen's channel also carries live selections between phones and must keep its shared name.)
 */
let channelSerial = 0
const channelTopic = (name: string) => `${name}#${++channelSerial}`

/**
 * Tables that affect this trip's cached queries, and the query-key branch
 * to invalidate when a postgres_changes event fires for that table. Tables
 * are filtered server-side by `trip_id=eq.${tripId}` where the column
 * exists directly; a few (expense_splits, expense_line_items, etc.) are
 * keyed off their parent's trip_id indirectly and are covered by also
 * subscribing to the parent table's row changes invalidating the same
 * broad `expenses` key (the query fn re-fetches the nested shape anyway).
 */
const TABLE_TO_KEY: Record<string, (tripId: string) => readonly unknown[]> = {
  trips: (id) => queryKeys.tripDetail(id),
  // (the dashboard list, `['trips']`, is refreshed alongside: see TRIPS_LIST_TABLES)
  trip_participants: (id) => queryKeys.participants(id),
  planning_sections: (id) => queryKeys.sections(id),
  options: (id) => queryKeys.sections(id),
  selections: (id) => queryKeys.sections(id),
  option_votes: (id) => queryKeys.votes(id),
  comments: (id) => queryKeys.comments(id),
  reactions: (id) => queryKeys.reactions(id),
  expenses: (id) => queryKeys.expenses(id),
  expense_splits: (id) => queryKeys.expenses(id),
  expense_line_items: (id) => queryKeys.expenses(id),
  expense_item_claims: (id) => queryKeys.expenses(id),
  expense_allocation_links: (id) => queryKeys.expenses(id),
  settlements: (id) => queryKeys.settlements(id),
  settlement_carryovers: (id) => queryKeys.settlementCarryovers(id),
  trip_timeline_events: (id) => queryKeys.timeline(id),
  trip_notes: (id) => queryKeys.notes(id),
  bookings: (id) => queryKeys.bookings(id),
  places: (id) => queryKeys.places(id),
  activity_feed: (id) => queryKeys.activityFeed(id),
  ai_proposals: (id) => queryKeys.proposals(id),
  trip_checklists: (id) => queryKeys.checklists(id),
  notifications: (id) => queryKeys.notifications(id),
  trip_chat_messages: (id) => queryKeys.chatMessages(id),
  trip_actions: (id) => queryKeys.actions(id),
  trip_action_completions: (id) => queryKeys.actions(id),
  // users has no trip_id and is embedded (`user:user_id (*)`) into several
  // trip-scoped queries (participants, sections/options, settlements,
  // expenses, notes). Rather than enumerate each of those keys, invalidate
  // the whole `trip(tripId)` prefix -- it cascades to every key nested
  // under it (see queryKeys.ts doc comment). This is a deliberate app-wide
  // fan-out: any user's profile edit (e.g. a new avatar) re-fetches every
  // trip currently open, not just trips that user participates in, since
  // we have no cheap way to filter postgres_changes on `users` by trip
  // membership. Acceptable given how infrequently profiles change.
  users: (id) => queryKeys.trip(id),
}

// Tables filterable directly by trip_id in the postgres_changes subscription.
const DIRECT_TRIP_TABLES = [
  'trips',
  'trip_participants',
  'planning_sections',
  'expenses',
  'settlements',
  'settlement_carryovers',
  'trip_timeline_events',
  'trip_notes',
  'bookings',
  'places',
  'activity_feed',
  'ai_proposals',
  'trip_checklists',
  'notifications',
  'trip_chat_messages',
  'reactions',
  'trip_actions',
  'trip_action_completions',
]

// Tables with no trip_id column — scoped to the trip only via a join
// (option -> section -> trip, or expense -> trip), so we subscribe
// unfiltered and let the debounced flush invalidate the mapped broad key.
// This trip's realtime channel is still trip-scoped by virtue of only
// being mounted while that trip's page is open.
const INDIRECT_TABLES = [
  'options',
  'selections',
  'option_votes',
  'comments',
  'expense_splits',
  'expense_line_items',
  'expense_item_claims',
  'expense_allocation_links',
]

/**
 * A change reaches the screen at once (the first event after a quiet moment flushes straight away), then further events are gathered and flushed at most
 * once per MAX_WAIT_MS however long the burst lasts. The old rule waited 200 ms after the LAST event, so a steady trickle of changes (or a chatty table) could
 * postpone the refresh indefinitely.
 */
const MAX_WAIT_MS = 1000

/** Changes to these are read from more than one query (lib/queries/refreshMoney). */
const MONEY_TABLES = new Set(['settlements', 'settlement_carryovers'])

/** Events on these tables also refresh the dashboard's trip list (counts and "needs you" come from it). */
const TRIPS_LIST_TABLES = new Set(['trips', 'trip_participants'])

/** Leading-edge throttle with a trailing flush: `push` collects a name, `flush` receives everything collected since the last flush. */
export function makeThrottledFlush(flush: (names: string[]) => void, maxWaitMs = MAX_WAIT_MS) {
  const pending = new Set<string>()
  let windowTimer: ReturnType<typeof setTimeout> | null = null
  const run = () => {
    if (pending.size === 0) return
    const names = Array.from(pending)
    pending.clear()
    flush(names)
  }
  const endWindow = () => {
    windowTimer = null
    if (pending.size > 0) {
      run()
      windowTimer = setTimeout(endWindow, maxWaitMs)
    }
  }
  return {
    push(name: string) {
      pending.add(name)
      if (windowTimer === null) {
        run()
        windowTimer = setTimeout(endWindow, maxWaitMs)
      }
    },
    cancel() {
      if (windowTimer) clearTimeout(windowTimer)
      windowTimer = null
      pending.clear()
    },
  }
}

/**
 * Subscribes to postgres_changes for every table that can affect this
 * trip's cached queries and maps events -> invalidateQueries on the
 * matching query-key branch. The first event refreshes at once; a burst of
 * events (e.g. inserting an expense + N splits) is then coalesced into at most
 * one invalidation pass per second (makeThrottledFlush), rather than
 * hand-patching the cache from realtime payloads (per UPGRADE_MASTER_PLAN §4 —
 * invalidate, never hand-patch). When the connection drops and comes back the
 * whole trip is read again, because missed events are never replayed.
 *
 * Mount once per trip (TripDetail).
 */
export function useTripRealtime(tripId: string | undefined) {
  const queryClient = useQueryClient()
  useQuestionPassesRealtime(tripId)
  useClaimResponsesRealtime(tripId)
  // People's names and pictures, on a channel of their own. After the column lockdown a change of `users` should arrive with the readable columns only (nothing here
  // reads the payload), but that has not been seen on the real service: if it refuses the table instead, only this channel goes, never the trip's other updates.
  useGuardedTableRealtime(tripId, true, 'users', 'trip_people', (id) => queryKeys.trip(id))

  useEffect(() => {
    if (!tripId) return

    const throttle = makeThrottledFlush((tables) => {
      for (const t of tables) {
        const fn = TABLE_TO_KEY[t]
        // a payment somebody else marked or confirmed is on every money screen, not only where the payments themselves are read
        if (MONEY_TABLES.has(t)) void refreshMoney(queryClient, tripId)
        else if (fn) queryClient.invalidateQueries({ queryKey: fn(tripId) })
        if (TRIPS_LIST_TABLES.has(t)) queryClient.invalidateQueries({ queryKey: queryKeys.trips() })
      }
    })
    const scheduleInvalidate = (table: string) => {
      if (TABLE_TO_KEY[table]) throttle.push(table)
    }

    const channel = supabase.channel(channelTopic(`trip_realtime:${tripId}`))

    for (const table of DIRECT_TRIP_TABLES) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `trip_id=eq.${tripId}` },
        () => scheduleInvalidate(table)
      )
    }

    for (const table of INDIRECT_TABLES) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => scheduleInvalidate(table))
    }

    // Changes made while the connection was down are never replayed: when the channel comes back, read the whole trip again.
    let wasDown = false
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        if (wasDown) {
          wasDown = false
          queryClient.invalidateQueries({ queryKey: queryKeys.trip(tripId) })
          queryClient.invalidateQueries({ queryKey: queryKeys.trips() })
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        wasDown = true
      }
    })

    return () => {
      throttle.cancel()
      supabase.removeChannel(channel)
    }
  }, [tripId, queryClient])
}

/**
 * "No preference" / "None for me" answers (question_passes) live on their OWN
 * channel, and only once useQuestionPasses has proved the table exists. A
 * postgres_changes binding for a table that does not exist (migration not yet
 * applied) makes the whole channel fail, which on the shared trip channel
 * would silently stop every other live update. Here a failure only ever kills
 * this one channel: it is removed and not retried, and passes keep refreshing
 * on the person's own writes, on focus and on reconnect.
 */
export function useQuestionPassesRealtime(tripId: string | undefined) {
  const { available } = useQuestionPasses(tripId)
  useGuardedTableRealtime(tripId, available, 'question_passes', 'trip_question_passes', (id) => questionPassesKey(id))
}

/**
 * The same, for the replies to "send this receipt to the table" (`expense_claim_responses`, which drive to-dos): their own channel, started only once the table has
 * been read successfully. Before, they relied on a 15-second stale time.
 */
export function useClaimResponsesRealtime(tripId: string | undefined) {
  const { available } = useClaimResponses(tripId)
  useGuardedTableRealtime(tripId, available, 'expense_claim_responses', 'trip_claim_responses', (id) => claimResponsesKey(id))
}

function useGuardedTableRealtime(tripId: string | undefined, available: boolean, table: string, channelName: string, keyFor: (tripId: string) => readonly unknown[]) {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!tripId || !available) return
    let channel: ReturnType<typeof supabase.channel> | null = null
    const throttle = makeThrottledFlush(() => queryClient.invalidateQueries({ queryKey: keyFor(tripId) }))
    try {
      const ch = supabase.channel(channelTopic(`${channelName}:${tripId}`))
      channel = ch
      // No trip_id column on these tables: subscribe unfiltered; the flush only invalidates this trip's copy.
      ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => throttle.push(table))
      ch.subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          // Swallow: drop this channel only.
          supabase.removeChannel(ch).catch(() => undefined)
          if (channel === ch) channel = null
        }
      })
    } catch {
      channel = null
    }
    return () => {
      throttle.cancel()
      if (channel) supabase.removeChannel(channel).catch(() => undefined)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyFor is a module-level function; only the trip and availability change what is subscribed
  }, [tripId, available, queryClient, table, channelName])
}
