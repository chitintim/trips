/**
 * Presentation for the Money header (proposal 4.6): turns the frozen
 * `explainMoneyPosition` result into the lines the header prints, so the
 * headline never says "You owe" for money already marked paid and the
 * arithmetic is visible. Pure; no maths beyond arranging the engine's figures.
 */
import { formatMoney } from '../../../lib/money/format'
import type { MoneyEquation } from '../../../lib/cost/moneyEquation'

export type PositionTone = 'owe' | 'owed' | 'waiting' | 'settled'

export interface EquationRowView {
  key: string
  /** "You paid", "Your share", ... */
  label: string
  /** Exact ledger amount, "£11,563.80". Null for text-only rows. */
  amount: string | null
  /** How it enters the sum; '=' marks a result row. */
  sign: '' | '+' | '−' | '='
  strong?: boolean
}

/** "€48.00 of your receipts isn't claimed yet — it's counted as yours until it's shared", with a link per receipt. */
export interface UnclaimedNoticeView {
  text: string
  receipts: Array<{ key: string; label: string; amount: string; claimCode: string | null }>
}

export interface MoneyPositionView {
  headline: string
  note: string | null
  tone: PositionTone
  rows: EquationRowView[]
  /** Small print under the rows (suggested-but-unpaid payments, frozen trips only). */
  footnote: string | null
  /** Payments in another currency that are not part of the sums above (no exchange rate): "¥5,000 marked paid to Sam isn't counted above (different currency)". */
  foreignNote: string | null
  /** "Some payments look recorded twice — check Settle up" when duplicate-looking payments involve you, else null. */
  settleHint: string | null
  /** Where the hint points (the Settle up deep link). */
  settleHintLink: string
  /** Only for the payer of receipts with unclaimed value; null for everyone else. */
  unclaimedNotice: UnclaimedNoticeView | null
  /** True only when truly settled (nothing owed either way, nothing waiting). */
  square: boolean
}

function who(names: string[]): string {
  const unique = [...new Set(names)]
  return unique.length === 1 ? unique[0] : `${unique.length} people`
}

export const DUPLICATE_PAYMENTS_HINT = 'Some payments look recorded twice — check Settle up'
export function unclaimedNoticeText(amount: string): string {
  return `${amount} of your receipts isn't claimed yet — it's counted as yours until it's shared`
}

export const SETTLE_UP_LINK = '?open=settle'

export function buildMoneyPositionView(eq: MoneyEquation): MoneyPositionView {
  const cur = eq.currency
  const money = (v: number) => formatMoney(v, cur, { mode: 'exact' })
  const h = eq.headline
  const square = h.kind === 'settled' && !eq.stale
  const tone: PositionTone = square ? 'settled' : h.kind === 'owe' || h.kind === 'overpaid' ? 'owe' : h.kind === 'owed' ? 'owed' : 'waiting'

  const rows: EquationRowView[] = []
  if (eq.paid > 0 || eq.share > 0 || eq.sentConfirmed > 0 || eq.receivedConfirmed > 0 || eq.carriedOver.length > 0) {
    rows.push({ key: 'paid', label: 'You paid for the group', amount: money(eq.paid), sign: '' })
    rows.push({ key: 'share', label: 'Your share of everything', amount: money(eq.share), sign: '−' })
    // Already inside the share above: a memo line, not a second cost.
    if (eq.unclaimed && eq.unclaimed.pendingInShare > 0) {
      // The notice gives the unclaimed items alone. What else of a receipt is on nobody (a total above its items, rounding) has its own line,
      // so the two figures are never read as one amount that disagrees with itself.
      const rest = Math.round((eq.unclaimed.pendingInShare - eq.unclaimed.amount) * 100) / 100
      if (rest > 0) {
        rows.push({ key: 'share-pending', label: 'includes items nobody has claimed yet, so it counts as yours for now', amount: money(eq.unclaimed.amount), sign: '' })
        rows.push({ key: 'share-pending-rest', label: 'and receipt totals that are on no item (service, rounding)', amount: money(rest), sign: '' })
      } else {
        rows.push({ key: 'share-pending', label: 'includes receipts nobody has claimed yet, so it counts as yours for now', amount: money(eq.unclaimed.pendingInShare), sign: '' })
      }
    }
    if (eq.sentConfirmed > 0) rows.push({ key: 'sent', label: 'You paid back', amount: money(eq.sentConfirmed), sign: '+' })
    if (eq.receivedConfirmed > 0) rows.push({ key: 'received', label: 'Paid back to you', amount: money(eq.receivedConfirmed), sign: '−' })

    for (const c of eq.carriedOver) {
      rows.push({
        key: `carried:${c.id}`,
        // moved away, the direction is the reverse of the debt: it takes it off this trip
        label: c.moved
          ? `Moved to ${c.tripLabel} (${c.direction === 'owed_to_you' ? `you owed ${c.otherPartyName}` : `${c.otherPartyName} owed you`})`
          : c.direction === 'owed_by_you'
            ? `Carried over from ${c.tripLabel} (you owe ${c.otherPartyName})`
            : `Carried over from ${c.tripLabel} (${c.otherPartyName} owes you)`,
        amount: money(c.amount),
        sign: c.direction === 'owed_by_you' ? '−' : '+',
      })
    }

    // With unconfirmed payments below, this row is only the middle of the sum, so it must not read as the conclusion.
    const hasWaiting = eq.sentWaiting > 0 || eq.receivedWaiting > 0
    if (eq.kind === 'owe') rows.push({ key: 'ledger', label: hasWaiting ? 'Before the payments still to confirm, you owed' : 'So far you owe', amount: money(eq.ledgerAmount), sign: '=', strong: true })
    else if (eq.kind === 'owed') rows.push({ key: 'ledger', label: hasWaiting ? 'Before the payments still to confirm, you were owed' : "So far you're owed", amount: money(eq.ledgerAmount), sign: '=', strong: true })
    else rows.push({ key: 'ledger', label: hasWaiting ? 'Before the payments still to confirm, you were all square' : 'All square', amount: null, sign: '=', strong: true })
  }

  // Signs by direction, the same as "You paid back" and "Paid back to you"; the last row is always the headline's figure.
  const waitingOn = eq.sentPayments.filter((p) => p.counted).map((p) => p.counterpartyName)
  if (eq.sentWaiting > 0) {
    rows.push({ key: 'sent-waiting', label: `Sent, waiting for ${who(waitingOn)} to confirm`, amount: money(eq.sentWaiting), sign: '+' })
  }
  const waitingFrom = eq.receivedPayments.filter((p) => p.counted).map((p) => p.counterpartyName)
  if (eq.receivedWaiting > 0) {
    rows.push({ key: 'received-waiting', label: `${who(waitingFrom)} ${new Set(waitingFrom).size === 1 ? 'says' : 'say'} they've paid you, confirm receipt`, amount: money(eq.receivedWaiting), sign: '−' })
  }

  if (eq.sentWaiting > 0 || eq.receivedWaiting > 0) {
    const left = (label: string, amount: string | null = null) => rows.push({ key: 'left', label, amount, sign: '=', strong: true })
    if (eq.overpaid > 0) left(`You've sent ${money(eq.overpaid)} too much`)
    else if (eq.position < 0) left('Still to pay', money(-eq.position))
    else if (eq.position > 0) left(`You're owed ${money(eq.position)}`)
    else if (eq.receivedWaiting === 0) left('Nothing more to pay once confirmed')
    else if (eq.sentWaiting === 0) left('Nothing more due once you confirm')
    else left('All square')
  }

  // Suggested rows only mean something while balances are frozen (computeTodos). Never printed next to "square".
  const suggested = eq.sentSuggested > 0 && !square && !eq.stale && eq.frozen ? `${money(eq.sentSuggested)} of suggested payments from you not paid yet` : null
  const foreign = eq.excludedForeign.map((p) => {
    const amount = formatMoney(p.amount, p.currency, { mode: 'exact' })
    const verb = p.status === 'suggested' ? 'suggested' : 'marked paid'
    return `${amount} ${verb} ${eq.sentPayments.some((x) => x.id === p.id) ? 'to' : 'by'} ${p.counterpartyName}`
  })
  const foreignNote = foreign.length > 0 ? `${foreign.join(', ')} ${foreign.length === 1 ? "isn't" : "aren't"} counted above (different currency)` : null
  const unclaimedNotice: UnclaimedNoticeView | null = eq.unclaimed
    ? {
        text: unclaimedNoticeText(money(eq.unclaimed.amount)),
        receipts: eq.unclaimed.receipts.map((r) => ({
          key: r.expenseId,
          label: r.description,
          amount: formatMoney(r.amount, r.currency, { mode: 'exact' }),
          claimCode: r.claimCode,
        })),
      }
    : null
  return {
    headline: square ? 'All square' : h.text,
    note: h.note,
    tone,
    rows,
    footnote: suggested,
    foreignNote,
    settleHint: eq.hasDuplicatePayments ? DUPLICATE_PAYMENTS_HINT : null,
    settleHintLink: SETTLE_UP_LINK,
    unclaimedNotice,
    square,
  }
}

/**
 * The per-person "owes you / you owe" rows the header may list. On a FROZEN trip that reads "All square" those rows are not debts: they are direct
 * pair netting, while the payments were routed through fewer transfers, so a row can be large with nothing owed. Listing them under "All square"
 * contradicted the headline, so on a settled frozen trip none are shown. Otherwise rows within `toleranceMinor` (old rounding) are dropped.
 */
export function visiblePairRows<T extends { netMinor: number }>(rows: T[], opts: { frozen: boolean; square: boolean; toleranceMinor: number }): T[] {
  if (opts.frozen && opts.square) return []
  return rows.filter((r) => Math.abs(r.netMinor) > opts.toleranceMinor)
}
