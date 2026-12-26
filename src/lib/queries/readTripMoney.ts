/**
 * One trip's money read outside a screen, as the gate takes it (`payGate`): every expense, payment, carried balance and person on it, or nothing.
 * Used where there is no screen holding the queries: the account's "can it be deleted" check.
 */
import { supabase } from '../supabase'
import { fetchAll, type PageResult } from './fetchAll'
import { fetchSettlementCarryovers, type Settlement } from './useSettlements'
import type { ExpenseWithDetails } from './useExpenses'
import type { PositionInput } from '../money/position'
import { firstNames } from '../../features/expenses/settle-up/firstNames'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any

export async function readTripMoney(tripId: string): Promise<{ input: Required<PositionInput>; names: Record<string, string> }> {
  const table = (name: string): Query => (supabase as Query).from(name)
  const all = (build: () => Query) => fetchAll<Row>((from, to) => build().range(from, to) as PromiseLike<PageResult<Row>>)
  const [expenses, settlements, carryovers, people, trips] = await Promise.all([
    all(() => table('expenses').select('*, splits:expense_splits(*), line_items:expense_line_items(*), claims:expense_item_claims(*)').eq('trip_id', tripId).order('created_at').order('id')), // copy-ok: table names
    all(() => table('settlements').select('*').eq('trip_id', tripId).order('created_at').order('id')),
    fetchSettlementCarryovers(tripId),
    all(() => table('trip_participants').select('user_id, active, user:users(full_name)').eq('trip_id', tripId).order('user_id')),
    all(() => table('trips').select('id, base_currency, settlement_snapshot').eq('id', tripId).order('id')),
  ])
  const trip = trips[0]
  if (!trip) throw new Error('trip not read')
  return {
    input: {
      expenses: expenses.map((e) => ({ ...e, splits: e.splits ?? [], line_items: e.line_items ?? [], claims: e.claims ?? [], allocation_link: null })) as unknown as ExpenseWithDetails[],
      settlements: settlements as unknown as Settlement[],
      // as the screens: the people on the trip now
      participantIds: people.filter((p) => p.active !== false).map((p) => p.user_id as string),
      baseCurrency: trip.base_currency as string,
      carryovers,
      frozen: trip.settlement_snapshot != null,
    },
    names: firstNames(people as unknown as Array<{ user_id: string; user: { full_name: string | null } | null }>),
  }
}
