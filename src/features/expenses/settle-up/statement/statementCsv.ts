import { getCurrencyExponent } from '../../../../lib/money/currencyExponent'
import type { Statement, StatementExpenseLine } from './buildStatement'
import { formatMoney, formatMoneyMinor } from '../../../../lib/money/format'

/** One CSV cell. Text starting with = + - @ tab or CR is read as a formula by spreadsheets, so it gets a leading apostrophe. */
function cell(value: string | number | null | undefined): string {
  let s = value == null ? '' : String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const row = (v: Array<string | number | null | undefined>) => v.map(cell).join(',')

/** Integer minor units as an exact decimal string with the currency's own number of decimals (no floats). */
export function minorToDecimal(minor: number, currency: string): string {
  const exp = getCurrencyExponent(currency)
  const neg = minor < 0
  const abs = String(Math.abs(minor)).padStart(exp + 1, '0')
  const body = exp === 0 ? abs : `${abs.slice(0, -exp)}.${abs.slice(-exp)}`
  return neg ? `-${body}` : body
}

/** "¥5,500 at 0.0052 = £28.60"; empty for an expense in the trip's own currency. */
export function conversionLine(e: Pick<StatementExpenseLine, 'converted'>, baseCurrency: string): string {
  const c = e.converted
  return c ? `${formatMoney(c.amount, c.currency, { mode: 'exact' })} at ${Number(c.rate.toPrecision(6))} = ${formatMoneyMinor(c.baseMinor, baseCurrency)}` : ''
}

export function buildStatementCsv(statement: Statement, meta: { tripName: string; personName: string }): string {
  const c = statement.currency
  const m = (n: number) => minorToDecimal(n, c)
  const out: string[] = [
    row(['Statement']),
    row(['Trip', meta.tripName]),
    row(['Person', meta.personName]),
    row(['Currency', c]),
    '',
    row(['Expenses']),
    row(['Date', 'Description', 'Paid by', 'You paid', 'Your share', 'Converted']),
    ...statement.expenses.map((e) => row([e.date, e.description, e.paidByName, m(e.paidMinor), m(e.shareMinor), conversionLine(e, c)])),
  ]
  if (statement.missingRate.length > 0) {
    out.push('', row(['Left out: no exchange rate yet']), row(['Date', 'Description', 'Currency']))
    for (const e of statement.missingRate) out.push(row([e.date, e.description, e.currency]))
  }
  out.push('', row(['Payments']), row(['Date', 'Direction', 'With', 'Amount', 'Kind', 'Note']))
  for (const p of statement.payments) {
    out.push(row([p.date, p.direction === 'sent' ? 'You paid' : 'You received', p.otherName, m(p.amountMinor), p.kind === 'carryover' ? 'Carried over' : 'Payment', p.note]))
  }
  if (statement.waitingForConfirmation.length > 0) {
    out.push('', row(['Waiting for confirmation (not counted yet)']), row(['Date', 'Direction', 'With', 'Amount']))
    for (const p of statement.waitingForConfirmation) {
      out.push(row([p.date, p.direction === 'sent' ? 'You paid' : 'You received', p.otherName, minorToDecimal(p.amountMinor, p.currency)]))
    }
  }
  out.push(
    '',
    row(['Totals']),
    row(['You paid for expenses', m(statement.totalPaidMinor)]),
    row(['Your share of expenses', m(statement.totalShareMinor)]),
    row(['Payments you made', m(statement.paymentsSentMinor)]),
    row(['Payments you received', m(statement.paymentsReceivedMinor)]),
    row(['Net (positive = you are owed, negative = you owe)', m(statement.netMinor)])
  )
  return out.join('\n')
}

export function statementFilename(tripName: string, personName: string): string {
  const slug = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
  const parts = [slug(tripName), slug(personName)].filter(Boolean)
  return `statement-${parts.join('-') || 'trip'}.csv`
}
