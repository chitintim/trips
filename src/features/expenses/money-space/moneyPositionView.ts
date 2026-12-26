/**
 * Presentation for the Money header (proposal 4.6): turns the frozen
 * `explainMoneyPosition` result into the lines the header prints, so the
 * headline never says "You owe" for money already marked paid and the
 * arithmetic is visible. Pure; no maths beyond arranging the engine's figures.
 */
import { lookAlikeLead } from '../../../lib/money/lookAlikeLead'
import { fromListNote } from '../lib/askWords'
import { formatMoney } from '../../../lib/money/format'
import { toMinorUnits } from '../../../lib/money/minorUnits'
import { positionSums, saysTheySent, shareNoteWords, type SumRow } from '../../../lib/money/positionWords'
import { HELD_CONFIRM_ALONE, HELD_DISPUTED_ALONE, heldWhy } from '../lib/heldWords'
import type { MoneyEquation } from '../../../lib/cost/moneyEquation'

export type PositionTone = 'owe' | 'owed' | 'waiting' | 'settled'

/** "Nobody has picked €48.00 of what you paid for…", with a link per receipt. */
export interface UnclaimedNoticeView {
  text: string
  receipts: Array<{ key: string; label: string; amount: string; claimCode: string | null }>
}

export interface MoneyPositionView {
  headline: string
  /** What the figure is made of while something is waiting. */
  why: string | null
  /** What happens next, for somebody with no card to act on. */
  next: string | null
  /** A frozen trip whose amounts have since changed. */
  stale: string | null
  /** The figure counts money they have not confirmed, to be checked before paying (`countingSentence`). */
  check: string | null
  /** Frozen: money sent to them after the list was made, which no listed amount counts. */
  unlisted: string | null
  /** `why` and `stale` as one line, for Today. */
  note: string | null
  tone: PositionTone
  /** "How this adds up": one sum, or two when something is waiting (lib/money/positionWords). Empty when nothing was ever recorded. */
  sums: Array<{ heading: string | null; rows: SumRow[] }>
  /** The first sum's rows: what was paid, the share, what was paid back. */
  rows: SumRow[]
  /** Small print under the sums (suggested-but-unpaid payments, frozen trips only). */
  footnote: string | null
  /** Payments in another currency that are not part of the sums above (no exchange rate). */
  foreignNote: string | null
  /** "Two payments look the same", where the why line does not already say it. */
  settleHint: string | null
  /** Where the hint points (the Settle up deep link). */
  settleHintLink: string
  /** Only for the payer of receipts with unclaimed value; null for everyone else. */
  unclaimedNotice: UnclaimedNoticeView | null
  /** Set when nothing is asked of them because what they owe is only money not yet confirmed (`heldPayers`). */
  held: HeldView | null
  /** True only when truly settled (nothing owed either way, nothing waiting). */
  square: boolean
}

export interface HeldView {
  /** "Ben says they sent you £40.00": also their headline. */
  said: string
  /** Why nothing is asked, in one sentence, for after `said`. */
  ask: string
  /** The same where `said` is not beside it. */
  alone: string
  /** `ask`, where no confirm card on the same screen says it: after "It hasn't arrived", or with payments that look the same. */
  note: string | null
}

function heldOfView(eq: MoneyEquation): HeldView | null {
  if (!eq.held) return null
  const received = eq.words.waiting.filter((p) => p.direction === 'received')
  const disputed = received.length > 0 && received.every((p) => p.disputed)
  // a look-alike pair is counted once and is still two payments to answer
  const payments = received.length + eq.words.lookAlikes.filter((l) => l.direction === 'received').reduce((n, l) => n + l.count - 1, 0)
  const ask = heldWhy(payments, disputed)
  const alone = disputed ? HELD_DISPUTED_ALONE : HELD_CONFIRM_ALONE
  return { said: saysTheySent(received, eq.currency), ask, alone, note: disputed || eq.words.lookAlikes.length > 0 ? ask : null }
}

export const duplicatePaymentsHint = (count: number) => `${lookAlikeLead(count)} look the same`
export function unclaimedNoticeText(amount: string): string {
  return `Nobody has picked ${amount} of what you paid for. It counts as yours until somebody does.`
}

export const SETTLE_UP_LINK = '?open=settle'

function sumsOf(eq: MoneyEquation): MoneyPositionView['sums'] {
  const minor = (v: number) => toMinorUnits(v, eq.currency)
  const nothing = !eq.paid && !eq.share && !eq.sentConfirmed && !eq.receivedConfirmed && eq.carriedOver.length === 0 && eq.words.waiting.length === 0
  if (nothing) return []
  return positionSums({
    ...eq.words,
    paidMinor: minor(eq.paid),
    shareMinor: minor(eq.share),
    paidBackMinor: minor(eq.sentConfirmed),
    receivedBackMinor: minor(eq.receivedConfirmed),
    shareNote: eq.unclaimed ? shareNoteWords(eq.currency, minor(eq.unclaimed.amount), minor(eq.unclaimed.pendingInShare)) : undefined,
    carried: eq.carriedOver.map((c) => ({ id: c.id, trip: c.tripLabel, person: c.otherPartyName, minor: (c.direction === 'owed_to_you' ? 1 : -1) * minor(c.amount), moved: !!c.moved })),
  })
}

export function buildMoneyPositionView(eq: MoneyEquation): MoneyPositionView {
  const cur = eq.currency
  const money = (v: number) => formatMoney(v, cur, { mode: 'exact' })
  const h = eq.headline
  const square = h.kind === 'settled' && !eq.stale
  // a held person's headline is a sentence, not a figure owed
  const tone: PositionTone = square ? 'settled' : eq.held ? 'waiting' : h.kind === 'owe' || h.kind === 'overpaid' ? 'owe' : h.kind === 'owed' ? 'owed' : 'waiting'
  const stale = h.stale ?? null
  const sums = sumsOf(eq)

  // Suggested rows only mean something while balances are frozen (computeTodos). Never printed next to "square".
  const suggested = eq.sentSuggested > 0 && !square && !eq.stale && eq.frozen && eq.gate.kind === 'pay' ? fromListNote(eq.gate, money(eq.sentSuggested)) : null
  const foreign = eq.excludedForeign.map((p) => `${formatMoney(p.amount, p.currency, { mode: 'exact' })} sent to ${eq.sentPayments.some((x) => x.id === p.id) ? p.counterpartyName : 'you'}`)
  const foreignNote =
    foreign.length === 0
      ? null
      : foreign.length === 1
        ? `${foreign[0]} isn't in this sum, because it's in another currency.`
        : `${foreign.slice(0, -1).join(', ')} and ${foreign[foreign.length - 1]} aren't in this sum, because they're in other currencies.`
  const held = heldOfView(eq)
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
    why: h.why,
    next: h.next,
    stale,
    check: h.check ?? null,
    unlisted: h.unlisted ?? null,
    note: [h.why, stale].filter(Boolean).join(' ') || null,
    tone,
    sums,
    rows: sums[0]?.rows ?? [],
    // Settle up lists nothing for a held person, so nothing is said to be on its list
    footnote: held ? held.ask : suggested,
    foreignNote,
    // the why line says a waiting look-alike pair itself (141, 1.3 rule 5)
    settleHint: eq.hasDuplicatePayments && eq.words.lookAlikes.length === 0 ? duplicatePaymentsHint(eq.lookAlikeCount) : null,
    settleHintLink: SETTLE_UP_LINK,
    unclaimedNotice,
    held,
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
