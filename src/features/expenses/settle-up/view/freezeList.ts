import { toMinorUnits } from '../../../../lib/money/minorUnits'
import type { Transaction } from '../../../../lib/debtMinimization'

export const FREEZE_LIST_CHANGED = 'The payments changed while this was open. Check the new list, then freeze.'

/** One list is the same as another when it asks the same people for the same money, in any order. */
export const freezeListKey = (list: ReadonlyArray<Transaction>, currency: string) =>
  list
    .map((t) => `${t.from}>${t.to}:${toMinorUnits(t.amount, currency)}`)
    .sort()
    .join('|')
