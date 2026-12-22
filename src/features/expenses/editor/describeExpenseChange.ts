/**
 * "Edited by Sam on 3 Dec: see changes" (W5-B): turns one expense_history row into plain lines. Pure; the database keeps only the columns that changed
 * (`before` / `after`), plus `splits` when the split changed, so a line is built per changed column. Columns that are bookkeeping (updated_at, rates behind an
 * amount, ids) are never shown on their own.
 */
import { formatMoney } from '../lib/formatMoney'
import { formatDateTime } from '../../../lib/time'
import type { ExpenseHistoryRow } from '../../../lib/queries/useExpenseUndo'

export interface ChangeLine {
  label: string
  from: string | null
  to: string | null
}

export interface DescribedChange {
  id: string
  who: string
  /** "Sam edited this", "Sam added this", "Sam deleted this". */
  headline: string
  /** "3 Dec 2026, 17:04" on the trip's clock. */
  when: string
  lines: ChangeLine[]
}

const LABELS: Record<string, string> = {
  amount: 'Amount',
  currency: 'Currency',
  description: 'What it was for',
  category: 'Category',
  vendor_name: 'Where',
  location: 'Place',
  payment_date: 'Date',
  receipt_date: 'Receipt date',
  receipt_url: 'Receipt photo',
  paid_by: 'Who paid',
  participant_ids: 'Who it is shared with',
  fx_rate: 'Exchange rate',
  splits: 'Who owes what',
}

/** Columns that follow another one (the amount in the trip currency, the rate's date and source): shown only through the column they belong to. */
const HIDDEN = new Set(['base_currency_amount', 'fx_rate_date', 'rate_source', 'updated_at', 'status', 'ai_parsed_data', 'id', 'trip_id', 'created_at', 'ai_parsed', 'option_id', 'booking_id', 'place_id', 'claim_deadline', 'claims_sent_at', 'claims_closed_at'])

export interface DescribeContext {
  /** A person's name from their id; unknown people read as "someone". */
  nameOf: (userId: string) => string
  /** The expense's currency, for amounts when the row does not carry one. */
  currency: string
  /** The trip's time zone name, for the time stamp. */
  tripZone: string
}

function money(v: unknown, currency: string): string | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? formatMoney(n, currency) : null
}

function people(v: unknown, nameOf: (id: string) => string): string | null {
  return Array.isArray(v) ? (v.length === 0 ? 'everyone' : v.map((x) => nameOf(String(x))).join(', ')) : null
}

interface SplitLike {
  user_id?: unknown
  amount?: unknown
}
function splits(v: unknown, currency: string, nameOf: (id: string) => string): string | null {
  if (!Array.isArray(v)) return null
  return (v as SplitLike[]).map((s) => `${nameOf(String(s.user_id))} ${money(s.amount, currency) ?? ''}`.trim()).join(', ')
}

function plain(v: unknown): string | null {
  if (v == null || v === '') return null
  return String(v)
}

export function describeExpenseChange(row: ExpenseHistoryRow, ctx: DescribeContext): DescribedChange {
  const who = row.actor ? ctx.nameOf(row.actor) : 'Someone'
  const when = formatDateTime(row.at, ctx.tripZone)
  const before = row.before ?? {}
  const after = row.after ?? {}
  const currency = String(after.currency ?? before.currency ?? ctx.currency)
  const lines: ChangeLine[] = []
  if (row.action === 'update') {
    for (const key of Object.keys({ ...before, ...after })) {
      if (HIDDEN.has(key)) continue
      const label = LABELS[key]
      if (!label) continue
      const fmt = (v: unknown): string | null => {
        switch (key) {
          case 'amount':
            return money(v, currency)
          case 'paid_by':
            return typeof v === 'string' ? ctx.nameOf(v) : null
          case 'participant_ids':
            return people(v, ctx.nameOf)
          case 'splits':
            return splits(v, currency, ctx.nameOf)
          case 'receipt_url':
            return v ? 'a photo' : null
          default:
            return plain(v)
        }
      }
      lines.push({ label, from: fmt(before[key]), to: fmt(after[key]) })
    }
  }
  const headline = row.action === 'create' ? `${who} added this` : row.action === 'delete' ? `${who} deleted this` : `${who} edited this`
  return { id: row.id, who, headline, when, lines }
}

/** The line shown in the editor: the last real edit ("Edited by Sam on 3 Dec 2026, 17:04"), or null when nobody has edited it since it was added. */
export function lastEditLine(rows: ReadonlyArray<ExpenseHistoryRow>, ctx: DescribeContext): string | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].action !== 'update') continue
    const d = describeExpenseChange(rows[i], ctx)
    if (d.lines.length === 0) continue
    return `Edited by ${d.who} on ${d.when}`
  }
  return null
}
