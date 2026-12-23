/**
 * `save_expense` and `create_itemised_expense` answer a repeated id with "replayed" without looking at what was sent: the first answer was lost, and the form
 * may have changed since. So what is stored is compared with what was just sent, and a difference is asked about, never called saved.
 */
import { toMinorUnits } from '../../../lib/money'

export interface Sent {
  expense: {
    amount: number
    currency: string
    payment_date: string
    paid_by: string
    description: string
    category?: string
    vendor_name?: string | null
    participant_ids?: string[]
    receipt_url?: string | null
  }
  splits?: ReadonlyArray<{ user_id: string; amount: number; split_type?: string }>
  lines?: ReadonlyArray<{ name_original: string; total_amount: number }>
  /** The person's own exchange rate, where they typed one. */
  manualRate: number | null
}

export interface StoredExpense {
  amount: number | string
  currency: string
  payment_date: string
  paid_by: string
  description: string
  category?: string | null
  vendor_name?: string | null
  participant_ids?: string[] | null
  receipt_url?: string | null
  fx_rate?: number | string | null
  rate_source?: string | null
  splits?: Array<{ user_id: string; amount: number | string; split_type?: string | null }>
  line_items?: Array<{ name_original: string; total_amount: number | string }>
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** What differs, in words; empty where the stored expense is the one sent. */
export function replayDifference(stored: StoredExpense, sent: Sent): string[] {
  const e = sent.expense
  const minor = (v: number | string) => toMinorUnits(Number(v), e.currency)
  const splits = (list: ReadonlyArray<{ user_id: string; amount: number | string; split_type?: string | null }>) => list.map((s) => `${s.user_id} ${minor(s.amount)} ${s.split_type ?? 'equal'}`).sort()
  const lines = (list: ReadonlyArray<{ name_original: string; total_amount: number | string }>) => list.map((l) => `${l.name_original} ${minor(l.total_amount)}`).sort()
  const rateDiffers = sent.manualRate !== null ? Number(stored.fx_rate) !== sent.manualRate : stored.rate_source === 'manual'
  return [
    stored.currency !== e.currency || toMinorUnits(Number(stored.amount), stored.currency) !== minor(e.amount) ? 'the amount' : null,
    stored.payment_date !== e.payment_date ? 'the date' : null,
    stored.paid_by !== e.paid_by ? 'who paid' : null,
    e.participant_ids && !same([...(stored.participant_ids ?? [])].sort(), [...e.participant_ids].sort()) ? 'who was there' : null,
    sent.splits && !same(splits(stored.splits ?? []), splits(sent.splits)) ? 'the split' : null,
    sent.lines && !same(lines(stored.line_items ?? []), lines(sent.lines)) ? 'the items' : null,
    stored.description.trim() !== e.description.trim() ? 'the title' : null,
    e.category && stored.category && stored.category !== e.category ? 'the category' : null,
    (stored.vendor_name ?? '') !== (e.vendor_name ?? '') ? 'the shop or place' : null,
    // A retry uploads the photo again under a new name: only whether there is one is compared.
    !!stored.receipt_url !== !!e.receipt_url ? 'the receipt' : null,
    e.currency === stored.currency && rateDiffers ? 'the exchange rate' : null,
  ].filter((w): w is string => w !== null)
}
