/**
 * How the people you owe like to be paid. Read only on Settle up and Record a payment, only for those people, and re-read when you come back to the app so a
 * change is seen before you pay. The database decides who may see it (an active place on a shared trip).
 */
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../../../lib/supabase'
import { parsePaymentDetails, type PaymentDetails } from '../paymentDetails'
import { parseHandles, type PaymentHandles } from './handles'

export interface Payee {
  handles: PaymentHandles
  /** The older free-text ways to pay (users.payment_details). */
  other: PaymentDetails
  addedAt: string | null
  changedAt: string | null
  /** False: this person's details are not for the viewer to see (not the same as having none). W4 sets it from `get_payees`; until then always true. */
  visible: boolean
}

export interface HandlesRow {
  user_id: string
  handles: unknown
  added_at: string | null
  changed_at: string | null
}

export const EMPTY_PAYEE: Payee = { handles: {}, other: { rails: [] }, addedAt: null, changedAt: null, visible: true }
export const PAYEES_KEY = 'payees'

export async function fetchPayees(ids: string[]): Promise<Record<string, Payee>> {
  const [handles, users] = await Promise.all([
    supabase.from('payment_handles' as never).select('user_id, handles, added_at, changed_at').in('user_id' as never, ids as never),
    supabase.from('users').select('id, payment_details').in('id', ids),
  ])
  if (users.error) throw users.error
  // PGRST205 / 42P01: the table is not there yet (the new page on an old database): the free text still shows.
  const missing = handles.error && ['PGRST205', '42P01'].includes((handles.error as { code?: string }).code ?? '')
  if (handles.error && !missing) throw handles.error
  const rows = (missing ? [] : (handles.data ?? [])) as unknown as HandlesRow[]
  const out: Record<string, Payee> = {}
  for (const id of ids) {
    const row = rows.find((r) => r.user_id === id)
    const u = (users.data ?? []).find((x) => x.id === id)
    out[id] = { handles: parseHandles(row?.handles), other: parsePaymentDetails(u?.payment_details), addedAt: row?.added_at ?? null, changedAt: row?.changed_at ?? null, visible: true }
  }
  return out
}

export function usePayees(userIds: string[]) {
  const ids = [...new Set(userIds.filter(Boolean))].sort()
  return useQuery({
    queryKey: [PAYEES_KEY, ...ids],
    queryFn: () => fetchPayees(ids),
    enabled: ids.length > 0,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  })
}
