/**
 * Cross-trip carryover discovery (plan §12): what is still open between the current user and a fellow participant of THIS trip on another
 * finished trip, so an organiser can add it to this one. What is open there is that trip's own position (carryOffers, review 143 item 8),
 * never pairs of expenses. Lightweight on purpose: only what the position needs, a trip at a time.
 */
import { USER_PUBLIC_COLUMNS } from '../../../lib/queries/userColumns'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../../lib/supabase'
import { fetchSettlementCarryovers, type Settlement } from '../../../lib/queries/useSettlements'
import { isEligibleCarryoverSourceTrip } from './carryoverDedupe'
import { carryOffersFor, type CarryRefusal } from './carryOffers'
import { isDeletedMember } from '../../../lib/deletedMember'
import { fromMinorUnits } from '../../../lib/money/minorUnits'
import type { ExpenseWithDetails, ExpenseLineItem, ExpenseItemClaim } from '../../../lib/queries/useExpenses'
import type { Tables } from '../../../types/database.types'
import type { User } from '../../../types'

export interface CarryoverCandidate {
  sourceTripId: string
  sourceTripName: string
  otherUserId: string
  otherUserName: string
  /** Positive: the other user owes the current user; negative: current user owes the other user. Base currency of the SOURCE trip. Already net of everything settled, sent or carried elsewhere. */
  netAmount: number
  currency: string
  /** Why the database would refuse this from the current user; null = it can be added. A screen says it and offers no button. */
  refused: CarryRefusal | null
}

type ClaimWithUser = ExpenseItemClaim & { user: Pick<User, 'id' | 'full_name' | 'avatar_url' | 'avatar_data'> }

const emptyResult = <T,>() => Promise.resolve({ data: [] as T[], error: null as null })

export function useCarryoverCandidates(currentTripId: string | undefined, currentUserId: string | undefined) {
  return useQuery({
    queryKey: ['carryoverCandidates', currentTripId, currentUserId] as const,
    queryFn: async (): Promise<CarryoverCandidate[]> => {
      if (!currentTripId || !currentUserId) return []

      const [{ data: currentParticipants }, { data: currentTripRow }] = await Promise.all([
        supabase.from('trip_participants').select('user_id, role').eq('trip_id', currentTripId).eq('active', true),
        supabase.from('trips').select('base_currency').eq('id', currentTripId).single(),
      ])
      const currentTripUserIds = new Set((currentParticipants || []).map((p) => p.user_id))
      const targetBaseCurrency = currentTripRow?.base_currency
      if (!targetBaseCurrency) return []
      const organises = (rows: ReadonlyArray<{ user_id: string; role?: string | null }> | null) => !!rows?.some((p) => p.user_id === currentUserId && p.role === 'organizer')
      const organisesHere = organises(currentParticipants)

      const { data: myOtherTripRows } = await supabase
        .from('trip_participants')
        .select('trip_id, trips!inner(id, name, status, base_currency, settlement_snapshot, archived_at)')
        .eq('user_id', currentUserId)
        .neq('trip_id', currentTripId)

      type TripRow = Pick<Tables<'trips'>, 'id' | 'name' | 'status' | 'base_currency' | 'settlement_snapshot'> & { archived_at?: string | null }
      const otherTrips = ((myOtherTripRows || []) as unknown as Array<{ trip_id: string; trips: TripRow }>)
        .map((r) => r.trips)
        // Completed AND same base currency as the target trip -- carryovers
        // have no FX-conversion path, so cross-currency folds are never
        // offered (see isEligibleCarryoverSourceTrip's doc comment).
        .filter((t) => isEligibleCarryoverSourceTrip(t, targetBaseCurrency))

      const candidates: CarryoverCandidate[] = []

      for (const trip of otherTrips) {
        const { data: participants } = await supabase
          .from('trip_participants')
          .select('user_id, role, user:user_id (full_name, deleted_at)')
          .eq('trip_id', trip.id)
          .eq('active', true)

        const sharedParticipants = (participants || []).filter(
          (p) => p.user_id !== currentUserId && currentTripUserIds.has(p.user_id)
        )
        if (sharedParticipants.length === 0) continue

        const { data: expensesData } = await supabase
          .from('expenses')
          .select(`*, payer:paid_by (${USER_PUBLIC_COLUMNS}), splits:expense_splits(*, user:user_id(${USER_PUBLIC_COLUMNS}))`)
          .eq('trip_id', trip.id)

        const rawExpenses = (expensesData || []) as unknown as ExpenseWithDetails[]
        const itemizedExpenseIds = rawExpenses.filter((e) => e.ai_parsed && e.status).map((e) => e.id)

        const [settlementsRes, carryovers, lineItemsRes, claimsRes] = await Promise.all([
          supabase.from('settlements').select('*').eq('trip_id', trip.id),
          // both ways: brought into that trip, and already taken out of it into another
          fetchSettlementCarryovers(trip.id),
          itemizedExpenseIds.length > 0
            ? supabase.from('expense_line_items').select('*').in('expense_id', itemizedExpenseIds).order('line_number')
            : emptyResult<ExpenseLineItem>(),
          itemizedExpenseIds.length > 0
            ? supabase.from('expense_item_claims').select('*, user:users!expense_item_claims_user_id_fkey (id, full_name, avatar_url, avatar_data)').in('expense_id', itemizedExpenseIds)
            : emptyResult<ClaimWithUser>(),
        ])

        const lineItemsByExpense = new Map<string, ExpenseLineItem[]>()
        for (const item of lineItemsRes.data || []) {
          const list = lineItemsByExpense.get(item.expense_id) || []
          list.push(item)
          lineItemsByExpense.set(item.expense_id, list)
        }

        const claimsByExpense = new Map<string, ClaimWithUser[]>()
        for (const claim of (claimsRes.data || []) as ClaimWithUser[]) {
          const list = claimsByExpense.get(claim.expense_id) || []
          list.push(claim)
          claimsByExpense.set(claim.expense_id, list)
        }

        const expenses: ExpenseWithDetails[] = rawExpenses.map((expense) => ({
          ...expense,
          line_items: lineItemsByExpense.get(expense.id) || [],
          claims: claimsByExpense.get(expense.id) || [],
          allocation_link: null,
          expected_participants: [],
        }))

        const offers = carryOffersFor(
          {
            expenses,
            settlements: (settlementsRes.data || []) as unknown as Settlement[],
            carryovers,
            participantIds: (participants || []).map((p) => p.user_id),
            baseCurrency: trip.base_currency,
            frozen: !!trip.settlement_snapshot,
          },
          currentUserId,
          {
            organisesHere,
            organisesSource: organises(participants),
            sourceArchived: !!trip.archived_at,
            deleted: new Set((participants || []).filter((p) => isDeletedMember(p as never)).map((p) => p.user_id)),
          }
        )
        for (const other of sharedParticipants) {
          const offer = offers.get(other.user_id)
          if (!offer?.minor) continue

          const userInfo = (other as unknown as { user: { full_name: string | null } }).user
          candidates.push({
            sourceTripId: trip.id,
            sourceTripName: trip.name,
            otherUserId: other.user_id,
            otherUserName: userInfo?.full_name || 'Someone',
            netAmount: fromMinorUnits(offer.minor, trip.base_currency),
            currency: trip.base_currency,
            refused: offer.refused,
          })
        }
      }

      return candidates
    },
    enabled: !!currentTripId && !!currentUserId,
    staleTime: 5 * 60 * 1000,
  })
}
