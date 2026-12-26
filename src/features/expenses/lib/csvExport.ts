/**
 * Client-side CSV export (plan §12): full expense ledger + settlement
 * summary, generated entirely in the browser as a Blob (no server round
 * trip, no new dependency -- plain string building + escaping).
 */
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'
import { isItemizedExpense } from '../types'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money'
import { expenseLedgerLines } from './balances'
import { ON_HOLD_LINE } from './askWords'
import type { PayGate, PayPermit } from '../../../lib/money/payGate'

/** One entry per person: a person holds one claim row per line (any leftover share is a part of it); all lines are counted. */
function sumClaimsByUser(claims: ExpenseWithDetails['claims'], currency: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const c of claims) out.set(c.user_id, (out.get(c.user_id) ?? 0) + toMinorUnits(c.amount_owed, currency))
  return out
}

/** A plain number written as text ("-12.50", "+3"): a spreadsheet reads it as a number, not a formula, so it is left alone. */
const PLAIN_NUMBER = /^[+-]?(\d+([.,]\d+)?|[.,]\d+)$/

/**
 * One CSV cell. Text that starts with = + - @ tab or carriage return could be read as a FORMULA by Excel and Sheets (a description of
 * "=HYPERLINK(...)" would run), so it gets a leading apostrophe (the standard guard). Real numbers (type number) and text that is just a number are
 * written as they are, so amount columns stay numeric.
 */
export function csvEscape(value: string | number | null | undefined): string {
  let s = value == null ? '' : String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

function toRow(values: Array<string | number | null | undefined>): string {
  return values.map(csvEscape).join(',')
}

export interface CsvUserLookup {
  (userId: string): string
}

/**
 * Builds the full expense ledger CSV: one row per expense, splits summarized inline. With the trip's base currency the "Base amount"
 * column is the ledger's own figure (what the balances use, rounded the one way), and "Base currency" names it; an expense with no
 * exchange rate yet has an empty base amount. Without it the stored (float) base amount is written, as before.
 */
export function buildExpenseLedgerCsv(expenses: ExpenseWithDetails[], userName: CsvUserLookup, baseCurrency?: string): string {
  const header = toRow([
    'Date',
    'Vendor',
    'Description',
    'Category',
    'Paid by',
    'Amount',
    'Currency',
    'Base amount',
    'Base currency',
    'Rate',
    'Rate date',
    'Split type',
    'Itemized',
    'Splits (name:amount)',
  ])

  const rows = expenses.map((e) => {
    const itemized = isItemizedExpense(e)
    const splitsSummary = itemized
      ? [...sumClaimsByUser(e.claims, e.currency)].map(([id, minor]) => `${userName(id)}:${fromMinorUnits(minor, e.currency)}`).join('; ')
      : e.splits.map((s) => `${userName(s.user_id)}:${s.amount}`).join('; ')
    const splitType = itemized ? 'itemized' : e.splits[0]?.split_type ?? 'equal'
    const lines = baseCurrency ? expenseLedgerLines(e, baseCurrency) : null
    const baseAmount = baseCurrency ? (lines ? fromMinorUnits(lines.totalBaseMinor, baseCurrency) : '') : (e.base_currency_amount ?? '')

    return toRow([
      e.payment_date,
      e.vendor_name ?? '',
      e.description,
      e.category,
      userName(e.paid_by),
      e.amount,
      e.currency,
      baseAmount,
      baseCurrency && lines ? baseCurrency : '',
      // only where something was converted
      e.currency === baseCurrency ? '' : (e.fx_rate ?? ''),
      e.currency === baseCurrency ? '' : (e.fx_rate_date ?? ''),
      splitType,
      itemized ? 'yes' : 'no',
      splitsSummary,
    ])
  })

  return [header, ...rows].join('\n')
}

export interface CsvPayment {
  from: string
  to: string
  amount: number
  currency: string
  /** The payer's gate said yes: a payment somebody may not be asked for is not written as still to pay. */
  permit: PayPermit
}

/** The stored status, in the words the app uses. */
const STATUS_WORDS: Record<string, string> = { suggested: 'Suggested', marked_paid: 'Not confirmed yet', confirmed: 'Received' }

/** The status of a row, in the screen's words where the payer may not be asked to pay it. */
function statusWords(s: Settlement, gate: PayGate): string {
  if (s.status === 'suggested' && gate.kind === 'held') return 'Nothing to pay until a payment is confirmed'
  if (s.status === 'suggested' && gate.kind === 'onHold') return ON_HOLD_LINE
  return STATUS_WORDS[s.status] ?? s.status
}

/** Builds the settlement summary CSV: one row per settlement payment, then "Who pays whom": what is still to be paid. */
export function buildSettlementSummaryCsv(
  settlements: Settlement[],
  userName: CsvUserLookup,
  /** What each payer may be asked right now (`payGate`): a listed payment that is held or on hold says so in the Status column. */
  gateOf: (userId: string) => PayGate,
  /** Memos are private to payer, payee and trip managers; omit to include all. */
  canSeeMemo: (s: Settlement) => boolean = () => true,
  whoPaysWhom: ReadonlyArray<CsvPayment> = []
): string {
  const header = toRow(['From', 'To', 'Amount', 'Currency', 'Status', 'Settled at', 'Notes'])
  const rows = settlements.map((s) =>
    toRow([userName(s.from_user_id), userName(s.to_user_id), s.amount, s.currency ?? '', statusWords(s, gateOf(s.from_user_id)), s.settled_at, canSeeMemo(s) ? s.notes ?? '' : ''])
  )
  const still = whoPaysWhom.length === 0 ? [] : ['', toRow(['Who pays whom']), toRow(['From', 'To', 'Amount', 'Currency']), ...whoPaysWhom.map((p) => toRow([p.from, p.to, p.amount, p.currency]))]
  return [header, ...rows, ...still].join('\n')
}

/** Triggers a browser download of the given CSV text as a Blob (no dependency, plain DOM APIs). */
export function downloadCsv(filename: string, csvText: string): void {
  // A byte-order mark so Excel reads £ and € as UTF-8 instead of garbling them.
  const blob = new Blob(['\uFEFF', csvText], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
