/** Fetching the expense form's chunk, for LazyExpenseEditor and for whoever asks for it ahead of time. */
import type { ComponentType } from 'react'
import { aheadOfNeed } from '../../../lib/aheadOfNeed'
import type { ExpenseEditorWizardProps } from './ExpenseEditorWizard'

export type Form = ComponentType<ExpenseEditorWizardProps>

let arrived: Form | null = null
/** The form once it has arrived: drawn straight away from then on. */
export const expenseEditorIfHere = (): Form | null => arrived

export const loadExpenseEditor = () =>
  import('./ExpenseEditorWizard').then((m) => {
    arrived = m.ExpenseEditorWizard
    return { default: m.ExpenseEditorWizard as Form }
  })

export function preloadExpenseEditor(): Promise<void> {
  // Nothing is shown for a failure here: opening the form tries again and says so.
  return arrived ? Promise.resolve() : aheadOfNeed(loadExpenseEditor)
}
