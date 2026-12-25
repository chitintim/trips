/**
 * View model for Today's "Your cost" card (proposal 4.5 / 4.6). Pure: turns
 * the `buildYourCost` model into the exact strings the card prints, so the
 * wording is unit-tested and the component stays a thin renderer.
 */
import { formatMoney, formatMoneyRange } from '../../../lib/money/format'
import { CERTAINTY_WORD, type Certainty } from '../../../lib/cost/optionPrice'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import { formatRoughEstimate } from '../../people/lib/roughCost'
import type { YourCostLine, YourCostModel } from '../../../lib/cost/yourCost'

export interface YourCostRowView {
  id: string
  label: string
  /** "£640", "≈£60 – £140", "≈£52 (¥12,000)". */
  amount: string
  /** The certainty word: est. / decided / booked / Already bought. */
  chip: string
  certainty: Certainty
  /** Second line: "open: 2 options", "your picks", "£2,000 total · 9 going · est.", "from ¥12,000". */
  detail: string | null
  /** `?open=...` query string for the row, or null when there is nowhere to go. */
  link: string | null
}

export const EXPENSE_ROWS_SHOWN = 8
export const MY_SPENDING_LINK = '?tab=my-spending'

export interface YourCostView {
  mode: YourCostModel['mode']
  /** Bold line: "Planned cost: ≈£1,240", "Your share: £1,287.40", "Organizer's rough estimate: ~£800 each". Null when nothing is priced. */
  headline: string | null
  /** Small line under the headline. */
  subline: string | null
  rows: YourCostRowView[]
  /** "Split between 9 going" (or "9 invited (estimate)"), only when a figure was divided. */
  basis: string | null
  /** "Spent so far: £720.00 (your share of expenses)". */
  spent: string | null
  /** Share mode: "Estimated before the trip: ≈£1,100 – £1,400". */
  comparison: string | null
  notIncluded: string | null
  /** "2 optional activities you haven't chosen aren't counted." */
  optionalNote: string | null
  warnings: string[]
  /** Honest empty state when nothing is priced yet. */
  empty: { title: string; body: string } | null
  /** Finished trips: how many further expenses are not listed (link: Money -> My spending). */
  moreExpenses: { count: number; label: string; link: string } | null
  /** "2 costs weren't shared with you", or null. */
  notSharedNote: string | null
  /** Toggle wording: "Show what's in it" / "Hide details". */
  toggleLabel: { show: string; hide: string }
  /** Rows start open when there are few of them. */
  defaultOpen: boolean
}

export const ALREADY_BOUGHT = 'Already bought'

export const ROUGH_ESTIMATE_LABEL = "Organiser's rough estimate"

function linkFor(line: YourCostLine): string | null {
  const l = line.deepLink
  if (l.type === 'question') return DEEP_LINKS.question(l.sectionId)
  if (l.type === 'event') return DEEP_LINKS.item(l.eventId)
  return null
}

/** The pre-trip estimate is worth showing next to the real share only when it is within a believable band of it. */
export const ESTIMATE_COMPARISON_MIN_COVERAGE = 0.5
export const ESTIMATE_COMPARISON_MAX_RATIO = 2

/** `estimateLow` defaults to the high end (a single figure). A wildly-off comparison helps nobody, so it is omitted. */
export function showEstimateComparison(estimateHigh: number, share: number, estimateLow: number = estimateHigh): boolean {
  return share > 0 && estimateHigh >= share * ESTIMATE_COMPARISON_MIN_COVERAGE && estimateLow <= share * ESTIMATE_COMPARISON_MAX_RATIO
}

function amountFor(line: YourCostLine, currency: string): string {
  if (line.notShared) return 'Not shared with you'
  if (line.low == null || line.high == null) {
    // No rate: show it in its own currency (each currency separately, never one range across them); it is left out of the total.
    return line.nativeByCurrency.map((c) => formatMoneyRange(c.low, c.high, c.currency, { estimate: true })).join(' · ')
  }
  return formatMoneyRange(line.low, line.high, currency, line.approx ? { estimate: true } : {})
}

function detailFor(line: YourCostLine, currency: string): string | null {
  if (line.notShared) return null
  const parts: string[] = []
  if (line.qualifier === 'open' || line.qualifier === 'your_pick' || line.qualifier === 'your_picks' || line.qualifier === 'on_plan') {
    parts.push(line.note)
    if (line.qualifier === 'your_picks' && line.basisLine) parts.push(line.basisLine)
  } else if (line.basisLine) {
    parts.push(line.basisLine)
  }
  const foreign = line.nativeByCurrency.filter((c) => c.currency !== currency)
  if (foreign.length > 0) {
    const own = foreign.map((c) => formatMoneyRange(c.low, c.high, c.currency, {})).join(' · ')
    if (line.low == null) parts.push(`${own} · no exchange rate yet, not in the total`)
    else if (line.partial) parts.push(`partly priced: ${own} has no exchange rate yet, not in the total`)
    else parts.push(`from ${own}`)
  }
  return parts.length > 0 ? parts.join(' · ') : null
}

function rowFor(line: YourCostLine, currency: string): YourCostRowView {
  // "paid" read as "you have paid this": somebody bought it, and whether you owe for it is what Money says.
  const chip = line.notShared ? '' : line.certainty === 'paid' ? ALREADY_BOUGHT : CERTAINTY_WORD[line.certainty]
  // Certainty is said once, in the chip (141 T34): the same word does not end the line beside it.
  const basis = detailFor(line, currency)
  const detail = basis === null ? null : basis === chip ? null : basis.endsWith(` · ${chip}`) ? basis.slice(0, -chip.length - 3) : basis
  return {
    id: line.id,
    label: line.kind === 'estimate' ? ROUGH_ESTIMATE_LABEL : line.label,
    amount: amountFor(line, currency),
    chip,
    certainty: line.certainty,
    detail,
    link: linkFor(line),
  }
}

/** Says where the viewer stands only when they have said something; someone who has not replied is told nothing about going (the reply card asks). */
function replyLead(reply: YourCostModel['viewerReply']): string {
  if (reply === 'maybe') return "You're down as not sure. "
  return reply === 'waitlist' ? "You're on the waitlist. " : ''
}

function nothingPricedBody(reply: YourCostModel['viewerReply']): string {
  const prices = 'Prices appear here as the group decides things.'
  if (reply === 'maybe' || reply === 'waitlist') return `${replyLead(reply)}${prices}`
  if (reply === 'no_reply') return prices
  return `${prices} Your own share will show up once accommodation has a price.`
}

export function buildYourCostView(model: YourCostModel): YourCostView {
  const cur = model.currency
  const planningRows = model.lines.filter((l) => !l.notShared).map((l) => rowFor(l, cur))
  const notSharedCount = model.lines.filter((l) => l.notShared).length
  const notSharedNote = notSharedCount > 0 ? `${notSharedCount} ${notSharedCount === 1 ? "cost wasn't" : "costs weren't"} shared with you` : null
  const expenseRowsAll: YourCostRowView[] = model.expenseShares.map((e) => ({
    id: `expense:${e.id}`,
    label: e.title,
    amount: `your share ${formatMoney(e.share, cur, { mode: 'exact' })}`,
    chip: '',
    certainty: 'paid' as Certainty,
    detail: null,
    link: null,
  }))
  const finishedShare = model.mode === 'share' && model.share != null && expenseRowsAll.length > 0
  const rows = finishedShare ? expenseRowsAll.slice(0, EXPENSE_ROWS_SHOWN) : planningRows
  const moreCount = finishedShare ? Math.max(0, expenseRowsAll.length - EXPENSE_ROWS_SHOWN) : 0
  const moreExpenses = moreCount > 0 ? { count: moreCount, label: `and ${moreCount} more`, link: MY_SPENDING_LINK } : null
  const toggleLabel = { show: "Show what's in it", hide: 'Hide details' }
  const countable = model.lines.filter((l) => !l.notShared && l.low != null)
  const onlyRough = model.lines.length > 0 && model.lines.every((l) => l.kind === 'estimate')
  const divided = model.lines.some((l) => !l.notShared && l.dividedByHeadcount)

  const warnings: string[] = []
  if (model.missingRates.length > 0) {
    warnings.push(`No exchange rate for ${model.missingRates.join(', ')} yet, so ${model.missingRates.length === 1 ? 'that price is' : 'those prices are'} not in the total.`)
  }
  if (model.expensesMissingRate.length > 0) {
    const n = model.expensesMissingRate.length
    warnings.push(`${n} expense${n === 1 ? '' : 's'} can't be converted yet, so ${n === 1 ? "it isn't" : "they aren't"} counted below.`)
  }

  for (const label of model.failedLines) warnings.push(`"${label}" couldn't be priced, so it isn't included.`)

  const spent =
    model.alreadySpent != null && model.alreadySpent > 0
      ? `Spent so far: ${formatMoney(model.alreadySpent, cur, { mode: 'exact' })} (your share of expenses)`
      : null

  // The noun follows the in-scope rule (tracking off -> "going"), so it never contradicts "N going" elsewhere.
  const basis =
    divided && model.headcount > 0
      ? `Split between ${model.headcount} ${model.headcountNoun}${model.headcountNoun === 'invited' ? ' (estimate)' : ''}`
      : null
  const notIncluded = model.notIncluded.length > 0 ? `Not included: ${model.notIncluded.join(' · ')}` : null
  const optionalNote =
    model.optionalNotChosen > 0
      ? `${model.optionalNotChosen} optional ${model.optionalNotChosen === 1 ? 'question' : 'questions'} with a price ${model.optionalNotChosen === 1 ? "isn't" : "aren't"} counted until you pick.`
      : null

  const base = { rows, moreExpenses, notSharedNote, toggleLabel, basis, notIncluded, optionalNote, warnings, defaultOpen: rows.length <= 4 }

  // Finished: the real figure, with the estimate faded underneath.
  if (model.mode === 'share' && model.share != null) {
    return {
      ...base,
      mode: 'share',
      headline: `Your share: ${formatMoney(model.share, cur, { mode: 'exact' })}`,
      subline: 'Your part of every expense on this trip.',
      spent: null,
      comparison:
        countable.length > 0 && showEstimateComparison((model.estimateForComparison ?? model.totals).high, model.share, (model.estimateForComparison ?? model.totals).low)
          ? `Estimated before the trip: ${model.estimateForComparison?.text ?? model.totals.text}`
          : null,
      empty: null,
      // The planning lines are history now; keep them folded.
      defaultOpen: false,
    }
  }

  // Nothing of theirs: say exactly why, never estimate.
  if (model.emptyReason) {
    return {
      ...base,
      mode: 'estimate',
      headline: null,
      subline: null,
      spent: null,
      comparison: null,
      empty: {
        title: model.emptyReason === 'not_going' ? "You're not going on this trip" : 'You have no costs recorded on this trip.',
        body: model.emptyReason === 'not_going' ? 'There is no cost to estimate for you.' : 'Expenses shared with you would show up here.',
      },
    }
  }

  // Something is priced, and none of it is split with this person: not "nothing is priced" (wording review 164, M10).
  const othersOnly = countable.length === 0 && model.lines.some((l) => l.notShared && l.low != null)

  // Nothing priced at all.
  if (model.isEmpty || countable.length === 0) {
    // Money already logged but nothing else priced: say what is logged, not "nothing is priced".
    if (model.alreadySpent != null && model.alreadySpent > 0) {
      return {
        ...base,
        mode: 'estimate',
        headline: null,
        subline: null,
        spent,
        comparison: null,
        empty: {
          title: `Spent so far: ${formatMoney(model.alreadySpent, cur, { mode: 'exact' })}`,
          body: 'Your share of the expenses logged. Prices appear here as the group decides things.',
        },
      }
    }
    return {
      ...base,
      mode: 'estimate',
      headline: null,
      subline: null,
      spent,
      comparison: null,
      empty: {
        title: othersOnly ? 'Nothing of yours yet' : 'Nothing is priced yet',
        body: othersOnly ? `${replyLead(model.viewerReply)}Costs shared with you show here. What's already priced isn't split with you so far.` : nothingPricedBody(model.viewerReply),
      },
    }
  }

  // Only the organiser's rough figure so far: say exactly that, never as "your cost".
  if (onlyRough) {
    const line = countable[0]
    const rough = formatRoughEstimate(line.native.low, line.native.currency, cur, line.low)
    return {
      ...base,
      mode: 'estimate',
      rows: [],
      basis: null,
      headline: `${ROUGH_ESTIMATE_LABEL}: ${rough}`,
      // Money already logged means "nothing is priced" would be false: say what the estimate is waiting for instead.
      subline: spent
        ? 'Replaced by real prices as the group decides them. Expenses already logged are counted separately below.'
        : 'Nothing is priced yet. This is replaced by real prices as the group decides.',
      spent,
      comparison: null,
      empty: null,
    }
  }

  return {
    ...base,
    mode: 'estimate',
    headline: `Planned cost: ${model.totals.text}`,
    subline: model.note ?? (model.totals.isRange ? 'The range narrows as open questions get decided.' : null),
    spent,
    comparison: null,
    empty: null,
  }
}
