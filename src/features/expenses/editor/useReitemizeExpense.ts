import { useMutation, useQueryClient } from '@tanstack/react-query'
import { callRpc } from '../../../lib/queries/useExpenses'
import { invalidateReceiptTable } from '../../../lib/queries/useReceiptTable'
import type { ItemizedSaveLine } from '../itemized/itemizedState'
import { previewReitemize, runReitemize, ReitemizeError, type ReitemizeOutcome, type ReitemizeSaveResult } from './reitemizeRun'

export interface ReitemizeParams {
  expenseId: string
  /** The whole itemised header payload. */
  expense: Record<string, unknown>
  lineItems: ItemizedSaveLine[]
  /** An edit: the header keys this person changed. */
  headerKeys?: string[]
  allocationCode: string
}

export interface ReitemizeResult extends ReitemizeSaveResult {
  id: string
  code: string
}

/** What a save would clear, asked at Save time (writes nothing). */
export function previewReitemizeExpense(params: Pick<ReitemizeParams, 'expenseId' | 'expense' | 'lineItems' | 'headerKeys'>): Promise<ReitemizeOutcome> {
  return previewReitemize(callRpc, params)
}

/**
 * Re-itemise an existing expense, or turn a plain one into an itemised receipt.
 * Uses the `reitemize_expense` database function (claims on unchanged items
 * survive). See reitemizeRun.ts.
 */
export function useReitemizeExpense(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ expenseId, expense, lineItems, headerKeys, allocationCode }: ReitemizeParams): Promise<ReitemizeResult> => {
      const saved = await runReitemize(callRpc, { expenseId, expense, lineItems, headerKeys })

      // The existing share link, or (when the database says there is none, `needs_link`) a new one with the code made here.
      const { data, error } = await callRpc('ensure_claim_link', { p_expense_id: expenseId, p_code: allocationCode })
      if (error) throw new ReitemizeError("The receipt was saved, but we couldn't open its share link. Try again.")
      return { ...saved, id: expenseId, code: (data as { code?: string } | null)?.code ?? allocationCode }
    },
    // The claim page reads outside the trip expenses prefix (['claimLink', code], ['expenseClaims', id], ['expense', id]), and the to-dos
    // and balances live under 'actions' / 'settlements': refresh all of them so the claim page never shows the old items or total.
    onSuccess: (_result, vars) => invalidateReceiptTable(queryClient, tripId, vars.expenseId),
  })
}
