import { USER_PUBLIC_COLUMNS } from './userColumns'
import { fetchMyProfile } from './myProfile'
import { fillMissingPeople } from './tripPeople'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { Trip, TripInsert, TripUpdate, TripParticipant, User } from '../../types'
import { queryKeys } from './queryKeys'
import { useOptimisticMutation } from './makeOptimisticMutation'
import { assertRowsAffected, throwIfError } from './assertRowsAffected'
import { callRpc } from '../callRpc'
import { fetchAll } from './fetchAll'
import { sharedRead } from './sharedRead'
import { isRpcMissingError } from './useDecide'
import { createTripV2, type DatePollInput, type TripFields } from './atomicSaves'

export interface ParticipantWithUser extends TripParticipant {
  user: User
}

export interface TripWithCount extends Trip {
  confirmed_count: number
  /** Active roster size — what "confirmed" means when confirmation tracking is off. */
  participant_count: number
  /**
   * True when the signed-in person is an ACTIVE participant of this trip. RLS lets everyone see public trips,
   * so visibility says nothing about being on one: "Your trips" and the share picker go by this flag.
   * Optional so a hand-built trip (a test, a preview) without it is simply "not known to be a member".
   */
  is_member?: boolean
  /** The signed-in person's role on this trip when they are an active participant, else null. */
  my_role?: 'organizer' | 'participant' | null
  /** This person put the (finished) trip away from their own list (`my_dashboard`). */
  hidden?: boolean
  /** People on the roster who have not answered yet (`my_dashboard`). */
  invited_count?: number
  /**
   * How many things on this trip need the signed-in person, counted by the database in the same call that lists the trips (`my_dashboard`). A simplified count: the
   * dashboard only says "needs you" when it is above zero; the exact list is the to-do engine's, which runs when the trip is opened. Undefined = not known (the
   * database function is not there yet), 0 = nothing.
   */
  attention_count?: number
  /** What those things are, for the words on the card (P13). Absent until the database says so: the card then says only "Needs you". */
  attention_items?: AttentionItem[]
}

export type AttentionKind = 'offer' | 'reply' | 'confirm_payment' | 'respond_payment' | 'pay' | 'questions' | 'receipts' | 'todos' | 'offer_place'
export interface AttentionItem {
  kind: AttentionKind
  n: number
}

/** One element of what `my_dashboard()` returns. */
export interface DashboardRow {
  trip: Trip
  is_member: boolean
  my_role: 'organizer' | 'participant' | null
  going: number
  invited: number
  participant_count: number
  capacity: number | null
  attention: number
  attention_items?: AttentionItem[]
  /** Added by 20261223110000; absent before it. */
  hidden?: boolean
}

export function tripFromDashboardRow(row: DashboardRow): TripWithCount {
  return {
    ...row.trip,
    confirmed_count: row.going,
    participant_count: row.participant_count,
    invited_count: row.invited,
    is_member: row.is_member,
    my_role: row.my_role,
    attention_count: row.attention,
    ...(row.attention_items && { attention_items: row.attention_items }),
    ...(row.hidden && { hidden: true }),
  }
}

/**
 * Dashboard list: every trip visible to the current user (RLS handles
 * public/participant visibility) plus a confirmed-participant count per
 * trip. Mirrors Dashboard.tsx's fetchTrips shape so the page can be ported
 * with minimal changes.
 */
export function useTrips() {
  return useQuery({
    queryKey: queryKeys.trips(),
    queryFn: async (): Promise<TripWithCount[]> => {
      // ONE call lists every trip the person can see with its counts and their own "needs you" count (it used to be the trips, then two count requests per trip,
      // then the whole data set of every trip just for a badge).
      const { data, error } = await callRpc<DashboardRow[]>('my_dashboard', {})
      if (!error && Array.isArray(data)) return data.map(tripFromDashboardRow)
      // The function is not in the database yet (this page shipped first): read the way it used to, without the "needs you" count.
      if (error && isRpcMissingError(error, 'my_dashboard')) return legacyTrips()
      throw new Error(error?.message ?? "Couldn't load your trips")
    },
  })
}

/** The way the dashboard list was read before `my_dashboard`: kept only as the fallback for a database that does not have the function yet. */
async function legacyTrips(): Promise<TripWithCount[]> {
  const { data: tripsData, error } = await supabase
    .from('trips')
    .select('*')
    .order('start_date', { ascending: false })

  throwIfError(error)
  if (!tripsData) return []

  // Which of these trips the signed-in person is really on (their own roster rows; RLS shows them their own).
  const { data: sessionData } = await supabase.auth.getSession()
  const myId = sessionData.session?.user.id
  const roleByTrip = new Map<string, 'organizer' | 'participant'>()
  if (myId) {
    const { data: mine, error: mineError } = await supabase
      .from('trip_participants')
      .select('trip_id, role')
      .eq('user_id', myId)
      .eq('active', true)
    throwIfError(mineError)
    for (const row of mine ?? []) roleByTrip.set(row.trip_id, row.role)
  }

  return Promise.all(
    tripsData.map(async (trip) => {
      const [{ count: confirmedCount }, { count: participantCount }] = await Promise.all([
        supabase
          .from('trip_participants')
          .select('*', { count: 'exact', head: true })
          .eq('trip_id', trip.id)
          .eq('active', true)
          .eq('confirmation_status', 'confirmed'),
        supabase
          .from('trip_participants')
          .select('*', { count: 'exact', head: true })
          .eq('trip_id', trip.id)
          .eq('active', true),
      ])

      const myRole = roleByTrip.get(trip.id) ?? null
      return {
        ...trip,
        confirmed_count: confirmedCount || 0,
        participant_count: participantCount || 0,
        is_member: myRole !== null,
        my_role: myRole,
      }
    })
  )
}

/** Single trip by id. */
export function useTrip(tripId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.tripDetail(tripId || ''),
    queryFn: async (): Promise<Trip | null> => {
      const { data, error } = await supabase
        .from('trips')
        .select('*')
        .eq('id', tripId as string)
        .single()

      throwIfError(error)
      return data
    },
    enabled: !!tripId,
    // "No such row" is an answer here (a deleted trip, a wrong link), not a browser error: queryClient.ts.
    meta: { mayBeGone: true },
  })
}

/** Every roster row of the trip (removed people included) with the user joined. Read once, whichever of the two lists below asks first. */
function readRoster(tripId: string): Promise<ParticipantWithUser[]> {
  return sharedRead(`roster:${tripId}`, async () => {
    const roster = await fetchAll<ParticipantWithUser>(
      (from, to) =>
        supabase
          .from('trip_participants')
          .select(`*, user:user_id (${USER_PUBLIC_COLUMNS})`)
          .eq('trip_id', tripId)
          .order('user_id')
          .range(from, to) as unknown as PromiseLike<{ data: ParticipantWithUser[] | null; error: { message: string } | null }>
    )
    await fillMissingPeople(tripId, roster.map((p) => [p, 'user', p.user_id]))
    return roster
  })
}

/** Active participants + joined user rows, as used across TripDetail and its tabs. */
export function useParticipants(tripId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.participants(tripId || ''),
    queryFn: async (): Promise<ParticipantWithUser[]> => (await readRoster(tripId as string)).filter((p) => p.active),
    enabled: !!tripId,
  })
}

/**
 * Every participant row for the trip INCLUDING removed ones (active=false),
 * with the user joined. Needed by Settle Up so that someone who left with
 * expense history is still named and shown (marked "left the trip") rather
 * than vanishing from the ledger. Relies on the same read policy as
 * useParticipants; if RLS hides inactive rows the caller falls back to
 * "Former member" for unknown ids.
 */
export function useAllParticipants(tripId: string | undefined) {
  return useQuery({
    queryKey: [...queryKeys.participants(tripId || ''), 'all'],
    queryFn: async (): Promise<ParticipantWithUser[]> => readRoster(tripId as string),
    enabled: !!tripId,
  })
}

/** Current user's `public.users` row (role, avatar, payment details, etc), from `get_my_profile` (myProfile.ts says what a database without it gives). */
export function useCurrentUserRow(userId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.currentUser(userId),
    queryFn: async (): Promise<User | null> => (await fetchMyProfile(userId as string)).row,
    enabled: !!userId,
  })
}

/**
 * Create a new trip: the trip, its organiser and (optionally) the "Trip dates" question with its options in ONE all-or-nothing call (`create_trip_v2`, W2-E).
 * `clientId` is the trip id the form made when it opened: the same call sent twice (a double tap, a retry) answers with the same trip and makes no second one.
 */
export function useCreateTrip() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { clientId: string; trip: TripFields; datePoll?: DatePollInput | null }) => createTripV2(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.trips() })
    },
  })
}

/** Update an existing trip (edit modal). */
export function useUpdateTrip(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (update: TripUpdate) => {
      const { data, error } = await supabase.from('trips').update(update).eq('id', tripId).select('id')
      throwIfError(error)
      assertRowsAffected(data, "Couldn't save: you may not have permission to edit this trip.")
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.tripDetail(tripId) })
      queryClient.invalidateQueries({ queryKey: queryKeys.trips() })
    },
  })
}

/**
 * Optimistic variant of `useUpdateTrip`, for one-tap "accept" actions that
 * should feel instant (stage-advance suggestions, setting dates from a
 * closed date poll) — patches the single cached `tripDetail` object
 * immediately, rolls back on error. Deliberately does NOT patch the
 * `trips()` dashboard list optimistically (that cache holds an array of a
 * different shape); it's still invalidated on success so the dashboard
 * stays correct. Other `useUpdateTrip` consumers (edit forms, which already
 * have their own saving/pending UI) are unaffected — use this only where an
 * instant, low-risk optimistic patch is actually wanted.
 */
export function useOptimisticUpdateTrip(tripId: string) {
  const queryClient = useQueryClient()
  return useOptimisticMutation<void, TripUpdate, Trip | null>({
    mutationFn: async (update) => {
      const { data, error } = await supabase.from('trips').update(update).eq('id', tripId).select('id')
      throwIfError(error)
      assertRowsAffected(data, "Couldn't save: you may not have permission to edit this trip.")
    },
    queryKey: () => queryKeys.tripDetail(tripId),
    updater: (trip, update) => (trip ? { ...trip, ...update } : null),
    options: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.trips() })
      },
    },
  })
}

export type { TripInsert }
