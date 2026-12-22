import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../../lib/supabase'
import { useAuth } from '../../../hooks/useAuth'
import { throwIfError } from '../../../lib/queries/assertRowsAffected'
import { wasSent, type EmailLogRow } from './emailLog'

/** The kind the receipt result notice is logged under (supabase/functions/_shared/receiptNoticeCore.ts RECEIPT_RESULT_KIND). */
export const RECEIPT_RESULT_KIND = 'receipt_result'
/** How long the card stays on Today after the result. */
export const LEFTOVER_NOTICE_DAYS = 7

export interface LeftoverNotice {
  /** The notification row id. */
  id: string
  expenseId: string
  /** The receipt's description, or null when it can no longer be read. */
  description: string | null
  sentAt: string
}

/** Pure: the newest result notice per receipt that went out, within the window. */
export function pickLeftoverNotices(rows: ReadonlyArray<EmailLogRow>, now: Date): Array<Omit<LeftoverNotice, 'description'>> {
  const since = now.getTime() - LEFTOVER_NOTICE_DAYS * 86_400_000
  const byExpense = new Map<string, EmailLogRow>()
  for (const r of rows) {
    if (r.kind !== RECEIPT_RESULT_KIND || !r.entity_id || !wasSent(r)) continue
    if (new Date(r.sent_at).getTime() < since) continue
    const prev = byExpense.get(r.entity_id)
    if (!prev || new Date(r.sent_at) > new Date(prev.sent_at)) byExpense.set(r.entity_id, r)
  }
  return [...byExpense.values()].map((r) => ({ id: r.id, expenseId: r.entity_id as string, sentAt: r.sent_at }))
}

/** "You were charged a share of the leftovers on <receipt>": the person's own result notices for this trip, last 7 days. */
export function useLeftoverNotices(tripId: string | undefined) {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['leftoverNotices', tripId ?? '', user?.id ?? ''],
    queryFn: async (): Promise<LeftoverNotice[]> => {
      const since = new Date(Date.now() - LEFTOVER_NOTICE_DAYS * 86_400_000).toISOString()
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('trip_id', tripId as string)
        .eq('user_id', user?.id as string)
        .eq('kind', RECEIPT_RESULT_KIND)
        .gte('sent_at', since)
        .order('sent_at', { ascending: false })
        .limit(20)
      throwIfError(error)
      const picked = pickLeftoverNotices((data ?? []) as unknown as EmailLogRow[], new Date())
      if (picked.length === 0) return []
      const { data: receipts, error: rErr } = await supabase.from('expenses').select('id, description').in('id', picked.map((p) => p.expenseId))
      throwIfError(rErr)
      const names = new Map(((receipts ?? []) as Array<{ id: string; description: string | null }>).map((r) => [r.id, r.description]))
      return picked.map((p) => ({ ...p, description: names.get(p.expenseId) ?? null }))
    },
    enabled: !!tripId && !!user?.id,
  })
}
