/**
 * What each Save of the expense editor writes, built from what the person entered. The mutation hooks take these inputs and build INSIDE, so a screen has no
 * place to add a column of its own to a database call: whatever is sent is built here, and the contract tests run the same hooks.
 */
import type { fxForExpenseEdit, ExpenseFxFields } from '../../../lib/fx/resolveExpenseFxFields'
import type { SplitRow } from '../../../lib/queries/useExpenses'
import { buildDetailsOnlyPayload, buildExpensePayload, buildItemizedExpensePayload, buildItemizedHeaderEditPayload, buildItemizedLineRows, buildSplitRows } from './expenseSavePayload'
import type { ItemizedFigures } from './readCurrency'
import type { ExpenseWizardDraft } from './wizardState'

type ExpenseEditFx = Awaited<ReturnType<typeof fxForExpenseEdit>>

interface Edit {
  expenseId: string
  /** The `updated_at` the form was opened with. */
  expectedUpdatedAt: string
  receiptUrl: string | null
}

export interface PlainEditInput extends Edit {
  draft: ExpenseWizardDraft
  amountMajor: number
  fx: ExpenseEditFx
  baseCurrency: string
  /** false: who was there did not change, so the stored list is left alone. */
  includeParticipantIds: boolean
}

export type ExpenseEdit =
  | ({ kind: 'plain' } & PlainEditInput)
  /** Frozen balances: words, category, shop and receipt only. */
  | ({ kind: 'details'; draft: Pick<ExpenseWizardDraft, 'description' | 'category' | 'vendorName'> } & Edit)
  /** An itemised receipt's header: the total belongs to the items. */
  | ({ kind: 'itemizedHeader'; draft: ExpenseWizardDraft; includeParticipantIds: boolean } & Edit)

export function buildExpenseEditWrite(edit: ExpenseEdit): { expenseId: string; expense: Record<string, unknown>; splits: SplitRow[] | null; expectedUpdatedAt: string } {
  const { expenseId, expectedUpdatedAt, receiptUrl } = edit
  if (edit.kind === 'details') return { expenseId, expectedUpdatedAt, expense: buildDetailsOnlyPayload(edit.draft, receiptUrl), splits: null }
  if (edit.kind === 'itemizedHeader') {
    return { expenseId, expectedUpdatedAt, expense: buildItemizedHeaderEditPayload(edit.draft, receiptUrl, { includeParticipantIds: edit.includeParticipantIds }), splits: null }
  }
  return {
    expenseId,
    expectedUpdatedAt,
    // The splits sent are the WHOLE new split: anyone left out is removed by the same all-or-nothing call.
    splits: buildSplitRows(edit.draft, edit.amountMajor, edit.fx.forSplits, edit.baseCurrency),
    expense: buildExpensePayload(edit.draft, edit.amountMajor, receiptUrl, edit.fx.send, { includeParticipantIds: edit.includeParticipantIds }),
  }
}

/**
 * From a saved itemised receipt back to a plain split: the plain payload only. The database resets the itemised columns (`ai_parsed`, `status`) itself and
 * refuses a request that names them.
 */
export function buildConvertWrite(input: PlainEditInput) {
  const { expenseId, expense, splits, expectedUpdatedAt } = buildExpenseEditWrite({ kind: 'plain', ...input })
  return { expenseId, expense, splits: splits as SplitRow[], expectedUpdatedAt }
}

export interface ItemisedInput {
  draft: ExpenseWizardDraft
  /** The items screen's figures. */
  items: ItemizedFigures
  /** null = send no rate fields (an edit whose currency, total, date and manual rate did not change keeps the stored rate). */
  fx: ExpenseFxFields | null
  participantIds: string[] | null
  receiptUrl: string | null
}

/** The header of an itemised save. Throws when the figures are not in the expense's currency or do not add up. */
export function buildItemisedHeader(input: ItemisedInput) {
  return buildItemizedExpensePayload(input.draft, input.items, input.fx, input.participantIds, input.receiptUrl)
}

export function buildNewItemisedWrite(input: ItemisedInput) {
  return { expense: buildItemisedHeader(input), lineItems: buildItemizedLineRows(input.items.lineItems) }
}
