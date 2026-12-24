import { getCurrencyExponent } from '../../../../lib/money/currencyExponent'
import type { Statement, StatementExpenseLine } from './buildStatement'
import { formatMoney, formatMoneyMinor } from '../../../../lib/money/format'
import { HELD_RESULT, saysTheySent, sumRows, type SumLine, type SumRow } from '../../../../lib/money/positionWords'

/** One CSV cell. Text starting with = + - @ tab or CR is read as a formula by spreadsheets, so it gets a leading apostrophe. */
function cell(value: string | number | null | undefined): string {
  let s = value == null ? '' : String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
/** Why a waiting payment is not in the figure ('' when it is). */
export function notCounted(p: { counted: boolean; currency: string }, baseCurrency: string): string {
  if (p.counted) return ''
  return p.currency === baseCurrency ? 'not counted, looks the same as another one' : 'not counted, another currency'
}

/** The figures of "Adding it up", each with its words; `other` is the person's first name on somebody else's statement. Signed: above 0 = in their favour. */
function totals(statement: Statement, other: string | null): SumLine[] {
  const carried = (moved: boolean, direction: 'sent' | 'received') =>
    statement.payments.filter((p) => p.kind === 'carryover' && !!p.moved === moved && p.direction === direction).reduce((s, p) => s + p.amountMinor, 0)
  const carriedNet = (moved: boolean) => carried(moved, 'sent') - carried(moved, 'received')
  const all = (direction: 'sent' | 'received') => carried(false, direction) + carried(true, direction)
  return [
    { key: 'paid', label: other ? 'Paid for the group' : 'You paid for the group', minor: statement.totalPaidMinor },
    { key: 'share', label: other ? 'Their share of everything' : 'Your share of everything', minor: -statement.totalShareMinor },
    { key: 'sent', label: other ? 'Paid back' : "You've paid back", minor: statement.paymentsSentMinor - all('sent') },
    { key: 'received', label: other ? 'Paid back to them' : 'Paid back to you', minor: -(statement.paymentsReceivedMinor - all('received')) },
    { key: 'from', label: 'From another trip', minor: carriedNet(false) },
    { key: 'moved', label: 'Now on another trip', minor: carriedNet(true) },
    { key: 'sentWaiting', label: other ? 'Sent, not confirmed yet' : 'You sent, not confirmed yet', minor: statement.sentWaitingMinor },
    { key: 'receivedWaiting', label: other ? 'Sent to them, not confirmed yet' : 'Sent to you, not confirmed yet', minor: -statement.receivedWaitingMinor },
  ]
}

/** Where a held person stands: "Ben says they sent you £40.00", naming them (`other`) on somebody else's statement. Null for everybody else. */
export function heldStands(statement: Statement, other: string | null): string | null {
  if (!statement.held) return null
  const received = statement.waitingForConfirmation.filter((p) => p.counted && p.direction === 'received')
  return saysTheySent(received.map((p) => ({ personId: p.otherId, name: p.otherName, minor: p.amountMinor })), statement.currency, other ?? 'you')
}

/** "Adding it up": the printed rows, the last of them where the person stands (the same figure as Money's). */
export function statementRows(statement: Statement, other: string | null): SumRow[] {
  const net = statement.headlineNetMinor
  const label = net < 0 ? (statement.held ? HELD_RESULT : other ? `${other} owes` : 'You owe') : net > 0 ? (other ? `${other} is owed` : "You're owed") : 'All square'
  return sumRows(totals(statement, other), { label, minor: net }, statement.currency)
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

/** Which way round each total is written in the CSV. */
const CSV_SIGN: Record<string, 1 | -1> = { paid: 1, share: -1, sent: 1, received: -1, from: 1, moved: 1, sentWaiting: 1, receivedWaiting: -1 }
const ALWAYS = new Set(['paid', 'share', 'sent', 'received'])

export function buildStatementCsv(statement: Statement, meta: { tripName: string; personName: string; /** Their first name, on somebody else's. */ other?: string | null; /** For a held person: why nothing is asked, or that a payment is waiting. */ heldLine?: string | null }): string {
  const c = statement.currency
  const m = (n: number) => minorToDecimal(n, c)
  const held = heldStands(statement, meta.other ?? null)
  const minus = held ? 'minus means it would go back' : 'minus means you owe'
  const out: string[] = [
    row(['Statement']),
    row(['Trip', meta.tripName]),
    row(['Person', meta.personName]),
    row(['Currency', c]),
    ...(held ? [row(['Where you stand', meta.heldLine ? `${held}. ${meta.heldLine}` : held])] : []),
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
    out.push(row([p.date, p.direction === 'sent' ? 'You paid' : 'You received', p.otherName, m(p.amountMinor), p.kind === 'carryover' ? (p.moved ? 'Now on another trip' : 'From another trip') : 'Payment', p.note]))
  }
  if (statement.waitingForConfirmation.length > 0) {
    out.push('', row(['Not confirmed yet, and already in the total']), row(['Date', 'Direction', 'With', 'Amount', 'Note']))
    for (const p of statement.waitingForConfirmation) {
      out.push(row([p.date, p.direction === 'sent' ? 'You paid' : 'You received', p.otherName, minorToDecimal(p.amountMinor, p.currency), notCounted(p, c)]))
    }
  }
  const lines = totals(statement, meta.other ?? null)
  const confirmed = lines.filter((l) => !l.key.endsWith('Waiting'))
  const waiting = lines.filter((l) => l.key.endsWith('Waiting'))
  out.push(
    '',
    row(['Totals']),
    // The same labels as the sheet, with the signed numbers the CSV has always had (share and money received are positive).
    ...confirmed.filter((l) => l.minor !== 0 || ALWAYS.has(l.key)).map((l) => row([l.label, m(CSV_SIGN[l.key] * l.minor)])),
    row([`Total without the unconfirmed payments (${minus})`, m(statement.netMinor)]),
    ...waiting.map((l) => row([l.label, m(CSV_SIGN[l.key] * l.minor)])),
    row([`Total with the unconfirmed payments (${minus})`, m(statement.headlineNetMinor)])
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
