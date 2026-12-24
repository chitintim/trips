import { useMemo } from 'react'
import { useExpenses } from '../../../lib/queries/useExpenses'

/** Expense id -> what the receipt is called, for the messages (`reminderText`): the to-do itself may be worded with somebody's name. */
export function useReceiptNames(tripId: string): ReadonlyMap<string, string> {
  const { data } = useExpenses(tripId)
  return useMemo(() => new Map((data?.expenses ?? []).flatMap((e) => (e.description ? [[e.id, e.description] as const] : []))), [data])
}
