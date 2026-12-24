/**
 * Whose part of one expense is what, for reading it: in the currency it was paid in, with the trip-currency figure the balances use
 * (`expenseLedgerLines`, and for itemised receipts each claim converted on its own, the ledger's rule 5). Pure; no new sums.
 */
import { amountToBaseMinor, fromMinorUnits, toMinorUnits } from '../../../lib/money'
import { formatDateShort } from '../../../lib/time'
import { formatMoney } from './formatMoney'
import { expenseLedgerLines } from './balances'
import { isItemizedExpense } from '../types'
import { unclaimedMinor } from '../claims/claimMath'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

export interface Part {
  userId: string
  /** The expense's own currency, minor units. */
  ownMinor: number
  /** Trip currency, minor units; null without an exchange rate. */
  baseMinor: number | null
}

export interface ExpenseParts {
  parts: Part[]
  /**
   * Itemised: on items nobody has picked (own currency, minor units). THE "not picked yet" figure: the sheet, the list and Settle up's notice
   * (`analyseReceiptClaims`, the same line rule) all print it. It counts as the payer's for now.
   */
  notPickedMinor: number
  /** What the total has beyond that and on no item (service, rounding). Also the payer's for now. */
  onNoItemMinor: number
}

export function expenseParts(expense: ExpenseWithDetails, baseCurrency: string): ExpenseParts {
  const own = expense.currency
  // The ledger's rate rule: none in the trip's own currency, else the stored one.
  const rate = own === baseCurrency ? 1 : expense.fx_rate
  const byUser = new Map<string, Part>()
  const add = (userId: string, ownMinor: number, baseMinor: number | null) => {
    const p = byUser.get(userId) ?? { userId, ownMinor: 0, baseMinor: baseMinor == null ? null : 0 }
    byUser.set(userId, { userId, ownMinor: p.ownMinor + ownMinor, baseMinor: p.baseMinor == null || baseMinor == null ? null : p.baseMinor + baseMinor })
  }
  if (isItemizedExpense(expense)) {
    for (const c of expense.claims) add(c.user_id, toMinorUnits(c.amount_owed, own), rate == null ? null : amountToBaseMinor(c.amount_owed, own, baseCurrency, rate))
    const claimed = [...byUser.values()].reduce((sum, p) => sum + p.ownMinor, 0)
    const left = Math.max(0, toMinorUnits(expense.amount, own) - claimed)
    const notPickedMinor = unclaimedMinor(expense.line_items, expense.claims, own)
    return { parts: [...byUser.values()], notPickedMinor, onNoItemMinor: Math.max(0, left - notPickedMinor) }
  }
  const lines = expenseLedgerLines(expense, baseCurrency)
  for (const s of expense.splits) add(s.user_id, toMinorUnits(s.amount, own), lines ? 0 : null)
  if (lines) for (const p of byUser.values()) p.baseMinor = lines.owed.get(p.userId) ?? 0
  return { parts: [...byUser.values()], notPickedMinor: 0, onNoItemMinor: 0 }
}

/** "¥5,500", or "¥5,500 (£28.60)" where it was paid in another currency and the rate is known. */
export function partText(part: Pick<Part, 'ownMinor' | 'baseMinor'>, currency: string, baseCurrency: string): string {
  const own = formatMoney(fromMinorUnits(part.ownMinor, currency), currency)
  return currency === baseCurrency || part.baseMinor == null ? own : `${own} (${formatMoney(fromMinorUnits(part.baseMinor, baseCurrency), baseCurrency)})`
}

/** How it is shared, in one line. */
export function splitWords(expense: ExpenseWithDetails): string {
  if (isItemizedExpense(expense)) return 'By what each person had'
  const types = new Set(expense.splits.map((s) => s.split_type))
  if (types.size === 1 && types.has('equal')) {
    const n = expense.splits.length
    return `Split equally between ${n} ${n === 1 ? 'person' : 'people'}`
  }
  if (types.size === 1 && types.has('shares')) return 'Split by shares'
  if (types.size === 1 && types.has('percentage')) return 'Split by percentage'
  return "Each person's own amount"
}

/** "≈£44.00 at 1 JPY = 0.0052 GBP", from the rate stored on the expense; null in the trip's own currency. */
export function rateLine(expense: ExpenseWithDetails, baseCurrency: string): string | null {
  if (expense.currency === baseCurrency) return null
  if (expense.fx_rate == null || expense.base_currency_amount == null) return 'No exchange rate yet, so it is not counted'
  const rate = Number(Number(expense.fx_rate).toPrecision(6))
  return `≈${formatMoney(expense.base_currency_amount, baseCurrency)} at 1 ${expense.currency} = ${rate} ${baseCurrency}${expense.rate_source === 'manual' ? ' · manual rate' : ''}`
}

/** The message behind "Something wrong?". */
export function askMessage(input: { to: string | null; expense: ExpenseWithDetails; myPart: string | null; link: string }): string {
  const { to, expense, myPart, link } = input
  const about = `"${expense.description}" (${formatMoney(expense.amount, expense.currency)}, ${formatDateShort(expense.payment_date)})`
  return `Hi${to ? ` ${to}` : ''}, can you check ${about}? ${myPart ? `My part is ${myPart}.` : "I'm not in it."} ${link}`
}
