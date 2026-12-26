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

/** Rows of one table for a list of ids, a hundred ids at a time (the address has a length). */
async function forEach<T>(ids: string[], read: (some: string[], from: number, to: number) => PromiseLike<PageResult<T>>): Promise<T[]> {
  const chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100))
  return (await Promise.all(chunks.map((some) => fetchAll<T>((from, to) => read(some, from, to))))).flat()
}

export async function readTripMoney(tripId: string): Promise<{ input: Required<PositionInput>; names: Record<string, string> }> {
  const [expenses, settlements, carryovers, people, trip] = await Promise.all([
    fetchAll((from, to) => supabase.from('expenses').select('*').eq('trip_id', tripId).order('created_at').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('settlements').select('*').eq('trip_id', tripId).order('created_at').order('id').range(from, to)),
    fetchSettlementCarryovers(tripId),
    fetchAll((from, to) => supabase.from('trip_participants').select('user_id, active').eq('trip_id', tripId).order('user_id').range(from, to)),
    supabase.from('trips').select('base_currency, settlement_snapshot').eq('id', tripId).single(),
  ])
  if (trip.error || !trip.data) throw new Error('trip not read')
  const ids = expenses.map((e) => e.id)
  const [splits, lines, claims, users] = await Promise.all([
    forEach(ids, (some, from, to) => supabase.from('expense_splits').select('*').in('expense_id', some).order('id').range(from, to)),
    forEach(ids, (some, from, to) => supabase.from('expense_line_items').select('*').in('expense_id', some).order('id').range(from, to)),
    forEach(ids, (some, from, to) => supabase.from('expense_item_claims').select('*').in('expense_id', some).order('id').range(from, to)),
    forEach(people.map((p) => p.user_id), (some, from, to) => supabase.from('users').select('id, full_name').in('id', some).order('id').range(from, to)),
  ])
  const of = <T extends { expense_id: string }>(rows: T[], id: string) => rows.filter((r) => r.expense_id === id)
  return {
    input: {
      expenses: expenses.map((e) => ({ ...e, splits: of(splits, e.id), line_items: of(lines, e.id), claims: of(claims, e.id), allocation_link: null })) as unknown as ExpenseWithDetails[],
      settlements: settlements as Settlement[],
      // as the screens: the people on the trip now
      participantIds: people.filter((p) => p.active !== false).map((p) => p.user_id),
      baseCurrency: trip.data.base_currency,
      carryovers,
      frozen: trip.data.settlement_snapshot != null,
    },
    names: firstNames(users.map((u) => ({ user_id: u.id, user: u }))),
  }
}
