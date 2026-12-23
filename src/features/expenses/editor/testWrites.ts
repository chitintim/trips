/**
 * For the component tests, which stand in for the save hooks: what each hook would write from what the screen handed it, built by the same builders the real
 * hooks use (`editorWrites`), so a test reads the database call's own shape.
 */
import { buildConvertWrite, buildExpenseEditWrite, buildItemisedHeader, buildNewItemisedWrite, type ExpenseEdit, type ItemisedInput, type PlainEditInput } from './editorWrites'
import { changedOnly } from './rebase'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

export function updateWrite(edit: ExpenseEdit) {
  const { splits, ...write } = buildExpenseEditWrite(edit)
  return splits ? { ...write, splits } : { ...write, skipSplits: true }
}

export const convertWrite = (input: PlainEditInput) => buildConvertWrite(input)

export function newItemisedWrite<T extends ItemisedInput>({ draft, items, fx, participantIds, receiptUrl, ...rest }: T) {
  return { ...rest, ...buildNewItemisedWrite({ draft, items, fx, participantIds, receiptUrl }) }
}

export function reitemiseWrite<T extends { input: ItemisedInput; stored?: ExpenseWithDetails }>({ input, stored, ...rest }: T) {
  const expense = buildItemisedHeader(input)
  return { ...rest, expense, headerKeys: stored ? Object.keys(changedOnly(expense, stored)) : undefined }
}
