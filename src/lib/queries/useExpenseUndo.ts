/**
 * Undo for a deleted expense, and "who changed this" (W5-B).
 *
 * restore_expense (migration 20261222180000) puts a deleted expense back from its expense_history row: same id, its splits, and for an itemised receipt its items and
 * claims. Same people as deletion (the payer, an organiser, a site admin, whoever deleted it), up to 30 days after, never into a frozen trip (hint `frozen`).
 * expense_history is read-only for trip members; the editor shows the last change and a "see changes" list from it.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { callRpc, isMissingRpc, rpcError } from './useExpenses'
import { queryKeys } from './queryKeys'

export interface RestoreExpenseResult {
  restored: boolean
  /** true = it was already back (a second tap, another tab). */
  already: boolean
  id: string
}

/** What to tell a person when the restore is refused, by the database's hint. */
export function restoreRefusalMessage(err: unknown): string {
  const e = err as { hint?: string; message?: string } | null
  switch (e?.hint) {
    case 'frozen':
      return 'Balances are frozen while people settle up, so the expense cannot be put back. An organiser can unfreeze them in Settle up.'
    case 'expired':
      return 'This expense was deleted more than 30 days ago, so it can no longer be put back.'
    case 'not_allowed':
      return 'Only the person who paid, an organiser or the person who deleted it can put it back.'
    case 'too_old':
      return "This receipt was deleted before undo existed, so its items weren't kept and it can't be put back."
    case 'person_gone':
      return 'Someone on this expense is no longer on the trip, so it cannot be put back.'
    case 'nothing_to_restore':
      return 'There is nothing to put back for this expense.'
    case 'reload':
      return e.message ?? 'Undo is being updated. Reload the page and try again.'
    default:
      return "Couldn't put the expense back. Check your connection and try again."
  }
}

export async function restoreExpense(expenseId: string): Promise<RestoreExpenseResult> {
  const { data, error } = await callRpc('restore_expense', { p_expense_id: expenseId })
  if (error) {
    if (isMissingRpc(error, 'restore_expense')) throw Object.assign(new Error('Undo is being updated. Wait a minute, reload the page and try again.'), { hint: 'reload' })
    throw rpcError(error)
  }
  return data as RestoreExpenseResult
}

export function useRestoreExpense(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (expenseId: string) => restoreExpense(expenseId),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.expenses(tripId) })
      queryClient.invalidateQueries({ queryKey: queryKeys.activityFeed(tripId) })
      queryClient.invalidateQueries({ queryKey: queryKeys.actions(tripId) })
    },
  })
}

/** One row of expense_history (the table is not in the generated types yet). `before` / `after` hold only the columns that changed, plus `splits` when the split changed. */
export interface ExpenseHistoryRow {
  id: string
  expense_id: string
  trip_id: string
  actor: string | null
  action: 'create' | 'update' | 'delete'
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  at: string
}

export async function fetchExpenseHistory(expenseId: string): Promise<ExpenseHistoryRow[]> {
  const client = supabase as unknown as {
    from: (t: string) => {
      select: (c: string) => { eq: (k: string, v: string) => { order: (c: string, o: { ascending: boolean }) => Promise<{ data: ExpenseHistoryRow[] | null; error: { message: string } | null }> } }
    }
  }
  const { data, error } = await client.from('expense_history').select('*').eq('expense_id', expenseId).order('seq', { ascending: true })
  if (error) throw new Error(error.message)
  return data ?? []
}

/** The history of one saved expense, oldest first. Only run when the person opens "see changes" (or the editor wants the last-edited line). */
export function useExpenseHistory(tripId: string, expenseId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.expense(tripId, expenseId ?? ''), 'history'] as const,
    queryFn: () => fetchExpenseHistory(expenseId as string),
    enabled: enabled && !!expenseId,
    staleTime: 30_000,
  })
}
