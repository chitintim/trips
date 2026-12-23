/**
 * Which currency are the figures in? Figures that were read off a receipt, typed as items, or typed to more decimals than a newly chosen currency has, are
 * in one currency. If the form then says another, the person may be correcting a misread symbol or may expect a conversion (there is none), so nothing is
 * saved until they have said which. Each answer's words and what it does come from the one place here (`currencyQuestion`).
 */
import { formatMoney, formatMoneyMinor } from '../lib/formatMoney'
import { toMinorUnits, fromMinorUnits, sumMinorUnits, largestRemainderDistribute } from '../../../lib/money'
import { heldOf, heldMinor, heldNumber, moveHeld, convertRounded, type Held } from './heldMoney'
import { convertItems, hasPrices, itemsWorth, ROUNDS_TO_NOTHING, type ItemChange, type ItemizedDraft, type ItemizedSaveLine } from '../itemized/itemizedState'
import type { ExpenseWizardDraft, SplitEntry } from './wizardState'

/** The currency in everyday words: "pounds", "yen", "euros". An unknown code stays as it is. */
export function currencyWords(code: string): string {
  if (code === 'GBP') return 'pounds'
  if (code === 'JPY') return 'yen'
  try {
    const parts = new Intl.NumberFormat('en-GB', { style: 'currency', currency: code, currencyDisplay: 'name' }).formatToParts(2)
    return parts.find((p) => p.type === 'currency')?.value ?? code
  } catch {
    return code
  }
}

/** What the button says while the question stands. */
export const CURRENCY_FIRST = 'Choose the currency first.'
/** The id of the question's first answer, where a tap on a button that waits for it lands. */
export const CURRENCY_ANSWER_ID = 'expense-currency-answer'
export const CLAIMED_ITEMS_MESSAGE = "People have already claimed items on this receipt, so they can't be left out."

export type MoneyDraft = Pick<ExpenseWizardDraft, 'amount' | 'money' | 'currency' | 'figures' | 'items' | 'splitMode' | 'splitEntries' | 'participantIds'>

/** The entries of a custom split whose amounts are still held in another currency than the form's. */
const strandedShares = (draft: MoneyDraft): SplitEntry[] =>
  draft.splitMode !== 'custom'
    ? []
    : draft.splitEntries.filter((e) => draft.participantIds.includes(e.userId) && e.money && e.money.text === e.value && e.money.minor !== null && e.money.currency !== draft.currency)

export interface Pending {
  /** 'figures': a receipt's or the items'. 'typed': numbers typed on the form that the chosen currency cannot hold as they are. */
  kind: 'figures' | 'typed'
  /** The currency the figures are in. */
  from: string
}

/** Is a question waiting for an answer? Nothing is saved or itemised while it is. */
export function pendingCurrency(draft: MoneyDraft): Pending | null {
  const f = draft.figures
  // There is a question only while there are figures to ask about: a receipt's, or items that have prices.
  const there = !!f && f.total > 0 && (f.scanned || (!!draft.items && draft.items.currency === f.currency && hasPrices(draft.items)))
  if (f?.ask && there && !f.aside && f.currency !== draft.currency) return { kind: 'figures', from: f.currency }
  const box = heldOf(draft.amount, draft.money, draft.currency)
  if (box.minor !== null && box.currency !== draft.currency) return { kind: 'typed', from: box.currency }
  const share = strandedShares(draft)[0]
  return share ? { kind: 'typed', from: share.money!.currency } : null
}

export type AnswerId = 'keepNumbers' | 'useTyped' | 'keepCurrency'

export interface Answer {
  id: AnswerId
  label: string
  /** Why this one cannot be chosen. */
  unavailable?: string
  /** What would be rounded. The person agrees to exactly this list before the answer is taken. */
  changes: ItemChange[]
  result: Partial<ExpenseWizardDraft>
}

export interface Question extends Pending {
  text: string
  answers: Answer[]
}

/** The names the person has agreed to: a tick given for one list never covers another. */
export const agreement = (changes: ItemChange[]) => JSON.stringify(changes)

const pricedCount = (items: ItemizedDraft | undefined) => (items ? items.lineItems.filter((l) => (l.total?.minor ?? 0) > 0 || l.lineTotal.trim() !== '').length : 0)

/** A box's value in words of money, in the currency it is held in. */
const words = (h: Held) => formatMoneyMinor(h.minor ?? 0, h.currency)

export function currencyQuestion(draft: MoneyDraft, opts: { claimedItems?: number; nameOf?: (userId: string) => string } = {}): Question | null {
  const pending = pendingCurrency(draft)
  if (!pending) return null
  const { kind, from } = pending
  const to = draft.currency
  const f = kind === 'figures' ? draft.figures! : undefined
  const box = heldOf(draft.amount, draft.money, to)
  const items = f && draft.items && draft.items.currency === from && hasPrices(draft.items) ? draft.items : undefined

  // The figures' own amount, in their currency: what the person typed in it, else what the receipt said or the items come to.
  const own: Held | null = f
    ? f.scanned
      ? f.kept && f.kept.currency === from && f.kept.minor !== null ? f.kept : heldNumber(f.total, from)
      : items ? heldMinor(itemsWorth(items), from) : heldNumber(f.total, from)
    : box.currency === from && box.minor !== null ? box : null

  // "keep the numbers": the same figures in the chosen currency, anything rounded listed.
  const converted = items ? convertItems(items, to) : null
  const changes: ItemChange[] = []
  let blocked = converted?.blocked ?? null
  let amount: Held | null = null
  if (own && own.minor !== null) {
    const minor = convertRounded(own.minor, from, to)
    amount = heldMinor(minor, to)
    if (fromMinorUnits(own.minor, from) !== fromMinorUnits(minor, to)) changes.push({ label: 'Amount', before: words(own), after: words(amount) })
    if (own.minor > 0 && minor <= 0) blocked = ROUNDS_TO_NOTHING
    if (box.currency === to && box.minor === minor) amount = box
  }
  if (converted) changes.push(...converted.changes)

  let entries = draft.splitEntries
  const stranded = strandedShares(draft).filter((e) => e.money!.currency === from)
  if (stranded.length > 0) {
    const was = stranded.map((e) => e.money!.minor!)
    const shares = largestRemainderDistribute(convertRounded(sumMinorUnits(was), from, to), was)
    stranded.forEach((e, i) => {
      const next = heldMinor(shares[i], to)
      if (fromMinorUnits(was[i], from) !== fromMinorUnits(shares[i], to)) {
        changes.push({ label: opts.nameOf?.(e.userId) ?? 'A share', before: formatMoneyMinor(was[i], from), after: words(next) })
      }
      if (was[i] > 0 && shares[i] <= 0) blocked = 'Rounding would leave a share at nothing.'
      entries = entries.map((x) => (x.userId === e.userId ? { ...x, value: next.text, money: next } : x))
    })
  }

  // What the button states: the amount it leaves; with no amount on the form (only shares are in question), what the shares come to.
  const sharesIn = (list: SplitEntry[]) => sumMinorUnits(list.filter((e) => stranded.some((s) => s.userId === e.userId)).map((e) => e.money!.minor!)) || 0
  // (An amount of 0 says nothing: then it is the shares that are in question.)
  const boxed = amount ?? (box.minor !== null && box.currency === to ? box : null)
  const shown = boxed && (boxed.minor ?? 0) > 0 ? boxed : stranded.length > 0 ? heldMinor(sharesIn(entries), to) : (boxed ?? heldMinor(0, to))
  const lead = f ? (f.scanned ? 'The receipt is in' : 'The items are in') : own ? 'The amount is in' : 'The amounts are in'
  // Every answer states an amount in a currency. One that would leave nothing is not offered.
  const some = (h: Held) => (h.minor ?? 0) > 0
  const keepNumbers: Answer = {
    id: 'keepNumbers',
    label: `${lead} ${currencyWords(to)}: keep the numbers — ${words(shown)}`,
    ...(blocked && { unavailable: `${blocked} Keep it in ${currencyWords(from)} instead.` }),
    changes,
    result: {
      ...(amount && { amount: amount.text, money: amount }),
      ...(f && { figures: { currency: to, total: fromMinorUnits(convertRounded(toMinorUnits(f.total, from), from, to), to), scanned: f.scanned, receipt: f.receipt, ask: false, relabelled: true } }),
      ...(converted && { items: converted.draft }),
      splitEntries: entries,
    },
  }

  // "keep it in yen": the currency goes back, with the amount it had.
  const back = own ?? moveHeld(draft.amount, box, to, from) ?? box
  const backShown = back.currency === from && (back.minor ?? 0) > 0 ? back : heldMinor(sharesIn(draft.splitEntries), from)
  const keepCurrency: Answer = {
    id: 'keepCurrency',
    label: `Keep it in ${currencyWords(from)} — ${words(backShown)}`,
    changes: [],
    result: {
      currency: from,
      amount: back.text,
      money: back,
      ...(f && { figures: { ...f, ask: false, aside: false } }),
      splitEntries: draft.splitEntries.map((e) => {
        const moved = e.money && e.money.text === e.value ? moveHeld(e.value, e.money, e.money.currency, from) : null
        return moved ? { ...e, value: moved.text, money: moved } : e
      }),
    },
  }

  const answers: Answer[] = some(shown) ? [keepNumbers] : []
  // A third answer only when the box holds another amount the person typed in the chosen currency.
  if (f && own && box.currency === to && box.minor !== null && box.minor > 0 && fromMinorUnits(box.minor, to) !== fromMinorUnits(own.minor ?? 0, from)) {
    const n = pricedCount(items)
    answers.push({
      id: 'useTyped',
      label: `Use what I typed — ${words(box)}${n > 0 ? `, without the ${n} item${n === 1 ? '' : 's'}` : ''}`,
      ...(items && (opts.claimedItems ?? 0) > 0 && { unavailable: CLAIMED_ITEMS_MESSAGE }),
      changes: [],
      result: { figures: { ...f, aside: true } },
    })
  }
  if (some(backShown)) answers.push(keepCurrency)

  // After "keep the numbers" nothing was "read as" or "entered as" this: say only what is so.
  const question = f?.relabelled
    ? `These numbers are in ${currencyWords(from)} now. You chose ${currencyWords(to)}.`
    : f
    ? `${f.scanned ? 'The receipt was read as' : 'The items were entered as'} ${formatMoney(f.scanned ? f.total : fromMinorUnits(own?.minor ?? 0, from), from)}. You chose ${currencyWords(to)}.`
    : `You entered ${own ? words(own) : `amounts in ${currencyWords(from)}`}. You chose ${currencyWords(to)}.`
  return { kind, from, text: question, answers }
}

/** What an itemised save hands over: the currency the items were shown in, their total and the lines. */
export interface ItemizedFigures {
  currency: string
  totalMajor: number
  lineItems: ItemizedSaveLine[]
}

/** Why these items must not be saved under this form, or null. */
export function itemizedCurrencyProblem(draft: MoneyDraft, items: ItemizedFigures): string | null {
  if (pendingCurrency(draft)) return 'Choose which currency the figures are in before you save.'
  const c = draft.currency
  if (items.currency !== c) return `The items are in ${currencyWords(items.currency)} but the expense is in ${currencyWords(c)}. Go back and choose which is right.`
  const fits = (v: number) => Math.abs(fromMinorUnits(toMinorUnits(v, c), c) - v) < 1e-9
  const amounts = items.lineItems.flatMap((l) => [l.unit_price, l.subtotal, l.tax_amount, l.service_amount, l.line_discount_amount ?? 0, l.total_amount])
  if (![items.totalMajor, ...amounts].every(fits)) return `An amount on this receipt has more decimal places than ${currencyWords(c)} can have. Check the items.`
  if (sumMinorUnits(items.lineItems.map((l) => toMinorUnits(l.total_amount, c))) !== toMinorUnits(items.totalMajor, c)) {
    return "The items don't add up to the total. Check the items and try again."
  }
  return null
}
