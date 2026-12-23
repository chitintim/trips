/**
 * How the people you owe like to be paid. Read only on Settle up and Record a payment, only for those people, and re-read when you come back to the app so a
 * change is seen before you pay. `get_payees` decides who may see it (an active place on a shared trip) and nothing else is read: on a database without it the
 * details are not available, and nothing is offered to save over them.
 */
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../../../lib/supabase'
import { callRpc } from '../../../../lib/callRpc'
import { parsePaymentDetails, type PaymentDetails } from '../paymentDetails'
import { parseHandles, type PaymentHandles } from './handles'

export interface Payee {
  handles: PaymentHandles
  /** The older free-text ways to pay (users.payment_details). */
  other: PaymentDetails
  addedAt: string | null
  changedAt: string | null
  /** False: this person's details are not for the viewer to see (not the same as having none). Yourself is always visible. */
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

/** The most `get_payees` takes in one call. */
export const PAYEES_PER_CALL = 50

interface PayeeRow extends HandlesRow {
  payment_details: unknown
}

export async function fetchPayees(ids: string[]): Promise<Record<string, Payee>> {
  const calls: string[][] = []
  for (let i = 0; i < ids.length; i += PAYEES_PER_CALL) calls.push(ids.slice(i, i + PAYEES_PER_CALL))
  const answers = await Promise.all(calls.map((some) => callRpc<PayeeRow[]>('get_payees', { p_ids: some })))
  const failed = answers.find((a) => a.error)?.error
  if (failed) {
    const missing = failed.code === 'PGRST202' || failed.code === '42883'
    throw Object.assign(new Error(missing ? "Payment details aren't available just now." : failed.message), { code: failed.code, hint: failed.hint })
  }
  const rows = new Map(answers.flatMap((a) => a.data ?? []).map((r) => [r.user_id, r]))
  // a person asked for and not in the answer is not for this viewer to see; your own are always yours
  const me = ids.some((id) => !rows.has(id)) ? (await supabase.auth.getSession()).data.session?.user.id : undefined
  const out: Record<string, Payee> = {}
  for (const id of ids) {
    const row = rows.get(id)
    out[id] = {
      handles: parseHandles(row?.handles),
      other: parsePaymentDetails(row?.payment_details as Parameters<typeof parsePaymentDetails>[0]),
      addedAt: row?.added_at ?? null,
      changedAt: row?.changed_at ?? null,
      visible: !!row || id === me,
    }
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
