import { useMutation, useQueryClient } from '@tanstack/react-query'
import { callRpc, refreshAfterSaveError } from '../../../lib/queries/useExpenses'
import { invalidateReceiptTable } from '../../../lib/queries/useReceiptTable'
import { buildItemisedHeader, type ItemisedInput } from './editorWrites'
import { changedOnly } from './rebase'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ItemizedSaveLine } from '../itemized/itemizedState'
import { previewReitemize, runReitemize, ReitemizeError, type ReitemizeOutcome, type ReitemizeSaveResult } from './reitemizeRun'

export interface ReitemizeParams {
  expenseId: string
  /** What the person entered; the header is built from it here. */
  input: ItemisedInput
  lineItems: ItemizedSaveLine[]
  /** The expense as stored now: only the header keys that differ from it are sent. */
  stored?: ExpenseWithDetails
  allocationCode: string
  /** The `updated_at` the form was opened with. */
  expectedUpdatedAt?: string | null
  /** Called as soon as the items are written, with the expense's new version: a later step can still fail, and the form must not then call its own write somebody else's. */
  onWritten?: (updatedAt: string) => void
}

export interface ReitemizeResult extends ReitemizeSaveResult {
  id: string
  code: string
}

/** The header an itemised save sends, and which of its keys this person changed. */
function headerOf(input: ItemisedInput, stored?: ExpenseWithDetails) {
  const expense = buildItemisedHeader(input)
  return { expense, headerKeys: stored ? Object.keys(changedOnly(expense, stored)) : undefined }
}

/** What a save would clear, asked at Save time (writes nothing). */
export function previewReitemizeExpense({ input, stored, ...params }: Pick<ReitemizeParams, 'expenseId' | 'input' | 'lineItems' | 'stored' | 'expectedUpdatedAt'>): Promise<ReitemizeOutcome> {
  return previewReitemize(callRpc, { ...params, ...headerOf(input, stored) })
}

/**
 * Re-itemise an existing expense, or turn a plain one into an itemised receipt.
 * Uses the `reitemize_expense` database function (claims on unchanged items
 * survive). See reitemizeRun.ts.
 */
export function useReitemizeExpense(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ expenseId, input, lineItems, stored, allocationCode, expectedUpdatedAt, onWritten }: ReitemizeParams): Promise<ReitemizeResult> => {
      const saved = await runReitemize(callRpc, { expenseId, ...headerOf(input, stored), lineItems, expectedUpdatedAt })
      if (saved.updatedAt) onWritten?.(saved.updatedAt)

      // The existing share link, or (when the database says there is none, `needs_link`) a new one with the code made here.
      const { data, error } = await callRpc('ensure_claim_link', { p_expense_id: expenseId, p_code: allocationCode })
      if (error) throw new ReitemizeError("The receipt was saved, but we couldn't open its share link. Try again.")
      return { ...saved, id: expenseId, code: (data as { code?: string } | null)?.code ?? allocationCode }
    },
    // The claim page reads outside the trip expenses prefix (['claimLink', code], ['expenseClaims', id], ['expense', id]), and the to-dos
    // and balances live under 'actions' / 'settlements': refresh all of them so the claim page never shows the old items or total.
    onSuccess: (_result, vars) => invalidateReceiptTable(queryClient, tripId, vars.expenseId),
    onError: (err) => refreshAfterSaveError(queryClient, tripId, err),
  })
}
