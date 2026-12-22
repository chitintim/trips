import { useQuery } from '@tanstack/react-query'
import { callRpc } from '../../../lib/callRpc'
import { canDeleteExpense } from './expenseFormLogic'

export const MONEY_LOCKED_NOTE = 'Only the person who paid, the person who added it or an organiser can change the amount, currency, exchange rate or who paid.'

/**
 * Whether the money fields of a SAVED expense are locked for this person (20261223150000: the database refuses their change). The payer, an organiser and a
 * site admin are known here; "the person who added it" is private, so the database is asked. Unknown or unanswered = not locked: the save still decides.
 */
export function useMoneyLock(
  expense: { id: string; paid_by: string } | null,
  who: { userId: string | undefined; isTripOrganizer: boolean; isSiteAdmin: boolean }
): boolean {
  const sure = !expense || canDeleteExpense({ ...who, paidBy: expense.paid_by })
  const { data } = useQuery({
    queryKey: ['mayChangeExpenseMoney', expense?.id, who.userId],
    enabled: !sure && !!who.userId,
    retry: false,
    queryFn: async () => {
      const { data, error } = await callRpc<boolean>('_expense_may_change_payer', { p_expense_id: expense!.id, p_uid: who.userId })
      if (error) throw error
      return data === true
    },
  })
  return !sure && data === false
}
