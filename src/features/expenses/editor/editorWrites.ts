/**
 * What each Save of the expense editor writes, built from what the person entered. The mutation hooks take these inputs and build INSIDE, so a screen has no
 * place to add a column of its own to a database call: whatever is sent is built here, and the contract tests run the same hooks.
 */
import { splitBaseCurrencyAmount, type fxForExpenseEdit, type ExpenseFxFields } from '../../../lib/fx/resolveExpenseFxFields'
import type { ExpenseWithDetails, SplitRow } from '../../../lib/queries/useExpenses'
import { buildDetailsOnlyPayload, buildExpensePayload, buildItemizedExpensePayload, buildItemizedHeaderEditPayload, buildItemizedLineRows, buildSplitRows } from './expenseSavePayload'
import type { ItemizedFigures } from './readCurrency'
import { changedOnly } from './rebase'
import type { ExpenseWizardDraft } from './wizardState'

type ExpenseEditFx = Awaited<ReturnType<typeof fxForExpenseEdit>>

interface Edit {
  expenseId: string
  /** The `updated_at` the form was opened with. */
  expectedUpdatedAt: string
  receiptUrl: string | null
  /** The expense as stored now: only what differs from it is sent. Without it the whole payload is. */
  stored?: ExpenseWithDetails
}

export interface PlainEditInput extends Edit {
  draft: ExpenseWizardDraft
  amountMajor: number
  fx: ExpenseEditFx
  baseCurrency: string
  /** false: who was there did not change, so the stored list is left alone. */
  includeParticipantIds: boolean
  /** false: neither the amount nor the split was touched, so the stored shares stand (converted again if the rate moves). */
  sharing?: boolean
}

export type ExpenseEdit =
  | ({ kind: 'plain' } & PlainEditInput)
  /** Frozen balances: words, category, shop and receipt only. */
  | ({ kind: 'details'; draft: Pick<ExpenseWizardDraft, 'description' | 'category' | 'vendorName'> } & Edit)
  /** An itemised receipt's header: the total belongs to the items. */
  | ({ kind: 'itemizedHeader'; draft: ExpenseWizardDraft; includeParticipantIds: boolean } & Edit)

/** A plain split's parts: the whole expense payload, the whole split, and whether the split has to be written at all. */
export function buildPlainEdit(input: PlainEditInput) {
  const { draft, amountMajor, fx, baseCurrency, stored, sharing = true } = input
  const splits: SplitRow[] =
    sharing || !stored
      ? buildSplitRows(draft, amountMajor, fx.forSplits, baseCurrency)
      : (stored.splits ?? []).map((s) => ({
          user_id: s.user_id,
          amount: Number(s.amount),
          split_type: s.split_type as SplitRow['split_type'],
          percentage: s.percentage,
          shares: s.shares,
          base_currency_amount: splitBaseCurrencyAmount(Number(s.amount), fx.forSplits, baseCurrency),
        }))
  const full = buildExpensePayload(draft, amountMajor, input.receiptUrl, fx.send, { includeParticipantIds: input.includeParticipantIds })
  return { full, splits, writeSplits: sharing || !!fx.send }
}

const onlyChanged = (payload: Record<string, unknown>, stored: ExpenseWithDetails | undefined) => (stored ? changedOnly(payload, stored) : payload)

export function buildExpenseEditWrite(edit: ExpenseEdit): { expenseId: string; expense: Record<string, unknown>; splits: SplitRow[] | null; expectedUpdatedAt: string } {
  const { expenseId, expectedUpdatedAt, receiptUrl, stored } = edit
  if (edit.kind === 'details') return { expenseId, expectedUpdatedAt, expense: onlyChanged(buildDetailsOnlyPayload(edit.draft, receiptUrl), stored), splits: null }
  if (edit.kind === 'itemizedHeader') {
    return { expenseId, expectedUpdatedAt, expense: onlyChanged(buildItemizedHeaderEditPayload(edit.draft, receiptUrl, { includeParticipantIds: edit.includeParticipantIds }), stored), splits: null }
  }
  const { full, splits, writeSplits } = buildPlainEdit(edit)
  // The splits sent are the WHOLE new split: anyone left out is removed by the same all-or-nothing call.
  return { expenseId, expectedUpdatedAt, splits: writeSplits ? splits : null, expense: onlyChanged(full, stored) }
}

/**
 * From a saved itemised receipt back to a plain split: the plain payload only. The database resets the itemised columns (`ai_parsed`, `status`) itself and
 * refuses a request that names them. The whole payload goes: the split is always written again.
 */
export function buildConvertWrite(input: PlainEditInput) {
  const { full, splits } = buildPlainEdit(input)
  return { expenseId: input.expenseId, expense: full as Record<string, unknown>, splits, expectedUpdatedAt: input.expectedUpdatedAt }
}

export interface ItemisedInput {
  draft: ExpenseWizardDraft
  /** The items screen's figures. */
  items: ItemizedFigures
  /** null = send no rate fields (an edit whose currency, total, date and manual rate did not change keeps the stored rate). */
  fx: ExpenseFxFields | null
  /** 'keep': no list is sent, and the saved receipt's stands. */
  participantIds: string[] | 'keep'
  receiptUrl: string | null
}

/** The header of an itemised save. Throws when the figures are not in the expense's currency or do not add up. */
export function buildItemisedHeader(input: ItemisedInput) {
  return buildItemizedExpensePayload(input.draft, input.items, input.fx, input.participantIds, input.receiptUrl)
}

export function buildNewItemisedWrite(input: ItemisedInput) {
  return { expense: buildItemisedHeader(input), lineItems: buildItemizedLineRows(input.items.lineItems) }
}
