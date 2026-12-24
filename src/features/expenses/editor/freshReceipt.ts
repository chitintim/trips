/** A saved expense as the database has it at this moment (see saveCheck.ts). Throws when it cannot be read: a save is not made blind. */
import { supabase } from '../../../lib/supabase'
import { isDeletedMember } from '../../../lib/deletedMember'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Snapshot } from './saveCheck'

export const CANNOT_CHECK = "We couldn't check what this changes for others. Check your connection and try again."

export async function readFresh(expenseId: string, tripId: string): Promise<Snapshot | null> {
  const [expense, people, responses] = await Promise.all([
    supabase.from('expenses').select('*, splits:expense_splits (*), line_items:expense_line_items (*), claims:expense_item_claims (*)').eq('id', expenseId).maybeSingle(), // copy-ok: table names, not words
    supabase.from('trip_participants').select('user_id, active, confirmation_status, user:user_id (deleted_at)').eq('trip_id', tripId),
    supabase.from('expense_claim_responses').select('user_id, response').eq('expense_id', expenseId),
  ])
  if (expense.error || people.error || responses.error) throw new Error(CANNOT_CHECK)
  if (!expense.data) return null
  const rows = responses.data ?? []
  const found = expense.data as unknown as ExpenseWithDetails
  found.line_items = [...(found.line_items ?? [])].sort((a, b) => a.line_number - b.line_number)
  return {
    expense: found,
    people: ((people.data ?? []) as unknown as Array<{ user_id: string; active: boolean | null; confirmation_status: string | null; user: { deleted_at: string | null } | null }>).map((p) => ({
      user_id: p.user_id,
      active: p.active,
      confirmation_status: p.confirmation_status,
      deleted: isDeletedMember(p),
    })),
    done: rows.filter((r) => r.response === 'done').map((r) => r.user_id),
    notThere: rows.filter((r) => r.response === 'not_there').map((r) => r.user_id),
  }
}
