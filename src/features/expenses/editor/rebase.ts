/**
 * Somebody else changed the saved expense: put this person's edits on top of theirs. Three copies of the form are compared, the one it opened with
 * (`base`), the one on screen (`mine`) and the one that is stored now (`theirs`). What only one side touched is taken from that side; what both touched
 * differently is a conflict, and nothing is applied until the person has answered each one. Pure.
 */
import { formatMoney, formatMoneyMinor } from '../lib/formatMoney'
import { formatDate } from '../../../lib/time'
import { plainName } from './plainName'
import { categoryLabel } from '../lib/categoryStyle'
import { buildSplitRows } from './expenseSavePayload'
import { peopleAtMeal, hasItems } from './editorState'
import type { ExpenseWizardDraft } from './wizardState'
import { draftTotalMinor, type ItemizedDraft, type ItemizedLineItemDraft } from '../itemized/itemizedState'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))
const sorted = (v: string[] | null | undefined) => [...(v ?? [])].sort()
const json = (v: unknown) => JSON.stringify(v)

/** Everything a person typed into a saved expense; two copies that differ here differ because somebody saved. */
export function contentKey(e: ExpenseWithDetails): string {
  return json([
    Number(e.amount), e.currency, e.paid_by, e.description, e.payment_date, e.category, e.vendor_name ?? null, e.receipt_url ?? null,
    num(e.fx_rate), e.rate_source ?? null, e.participant_ids ? sorted(e.participant_ids) : null,
    [...(e.line_items ?? [])]
      .sort((a, b) => a.line_number - b.line_number)
      .map((l) => [l.id, l.name_original, l.name_english ?? null, Number(l.quantity), Number(l.subtotal), num(l.tax_amount) ?? 0, num(l.service_amount) ?? 0, num(l.line_discount_amount) ?? 0, Number(l.total_amount)]),
    (e.splits ?? []).map((s) => json([s.user_id, Number(s.amount), s.split_type ?? null, num(s.percentage), num(s.shares)])).sort(),
  ])
}

/** What one side of a choice would put in the form: the card's title, and any lines under "Saved by" / "Entered by you". */
export interface CardSide {
  value: string
  lines: string[]
  deleted?: boolean
}
export interface Conflict {
  id: string
  label: string
  yours: string
  theirs: string
  /** As said in "You both changed {thing}". */
  thing: string
  /** What it was before either of them; absent where there is nothing to call it. */
  before?: string
  mine: CardSide
  their: CardSide
  /** What "Keep my form as it is" keeps, as said: "Your £240.00 split". */
  kept: string
}
/** One thing the other person changed: what to say about it. */
export interface ChangedRow {
  /** The conflict's id, where both changed it. */
  id: string
  name: string
  text: string
  lines?: string[]
}
export type Choices = Record<string, 'mine' | 'theirs'>
export interface Rebased {
  draft: ExpenseWizardDraft
  /** Both sides changed these: each needs an answer (until then `draft` holds theirs). */
  conflicts: Conflict[]
  /** What the other person changed, in words. */
  changes: string[]
  /** The same, as rows to show. */
  rows: ChangedRow[]
  /** How it is split now comes from their copy, not from what this person had on screen. */
  theirSplit: boolean
}

type NameOf = (id: string) => string

/** The line under "Keep my form as it is": what stays, from the conflict. */
export function keptLine(result: Pick<Rebased, 'conflicts'>): string {
  const [only, ...more] = result.conflicts
  return only && more.length === 0 && only.kept ? `${only.kept} stays. Nothing is saved yet.` : 'What you entered stays. Nothing is saved yet.'
}

const lineKey = (l: ItemizedLineItemDraft) => json([l.nameOriginal.trim(), Number(l.quantity), l.total?.minor ?? l.lineTotal.trim()])
const adjustKey = (d: ItemizedDraft) => json([d.adjustments, d.flatTaxMinor ?? 0, d.flatServiceMinor ?? 0, d.roundingMinor ?? 0, d.unreadable ?? null])
const peopleKey = (d: ExpenseWizardDraft) => json([sorted(d.participantIds), sorted(peopleAtMeal(d))])
const itemsKey = (d: ExpenseWizardDraft) => json(d.items ? [d.items.lineItems.map((l) => [l.existingLineItemId ?? null, lineKey(l)]), adjustKey(d.items)] : null)

/** The amount and how it is shared: one thing, because half of each side's would not add up. */
export function moneyKey(d: ExpenseWizardDraft): string {
  const entries = d.splitMode === 'equal' || d.splitMode === 'itemized' ? [] : d.splitEntries.map((e) => [e.userId, Number(e.value)]).sort()
  return json([d.currency, Number(d.amount), d.splitMode, entries])
}

const lineWords = (l: ItemizedLineItemDraft | undefined, currency: string) => (l ? `${l.nameOriginal || 'Item'} ${formatMoney(Number(l.total?.text ?? l.lineTotal), currency)}` : 'deleted')

/** The amount and who has what. `lines`: the split is by the items on this copy (saved ones, or typed and not yet saved). */
function moneyWords(d: ExpenseWizardDraft, lines: boolean, nameOf: NameOf): string {
  const total = formatMoney(Number(d.amount) || 0, d.currency)
  if (lines) {
    const items = d.items?.lineItems ?? []
    const sum = items.reduce((acc, l) => acc + (Number(l.total?.text ?? l.lineTotal) || 0), 0)
    return `${formatMoney(sum, d.currency)} by items (${items.map((l) => lineWords(l, d.currency)).join(', ')}), for ${peopleAtMeal(d).map(nameOf).join(', ')}`
  }
  let rows: Array<{ user_id: string; amount: number }> = []
  try {
    rows = buildSplitRows(d, Number(d.amount) || 0, { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null })
  } catch {
    return total
  }
  return `${total}: ${rows.map((r) => `${nameOf(r.user_id)} ${formatMoney(r.amount, d.currency)}`).join(', ')}`
}

const SAME = 'Changed, but it reads the same as before'
const wasNow = (was: string, now: string) => (was === now ? SAME : `was ${was}, now ${now}`)

const lineName = (l: ItemizedLineItemDraft) => l.nameEnglish || l.nameOriginal || `Item ${l.lineNumber}`
const lineAmount = (l: ItemizedLineItemDraft, currency: string) => formatMoney(Number(l.total?.text ?? l.lineTotal), currency)

/** The parts of "tax, service, tip and discount" as said, or null where there is none. */
function adjustParts(d: ItemizedDraft, currency: string): Record<string, string | null> {
  const money = (minor: number | undefined) => (minor ? formatMoneyMinor(minor, currency) : null)
  const added = (rate: ItemizedDraft['adjustments']['tax'], flat: number | undefined) =>
    [rate.mode === 'added_on_top' && rate.percent ? `${rate.percent}%` : null, money(flat)].filter(Boolean).join(' and ') || null
  return {
    Tip: d.unreadable?.tip ?? money(d.adjustments.tipMinor),
    Discount: d.unreadable?.discount ?? money(d.adjustments.discountMinor),
    Tax: d.unreadable?.tax ?? added(d.adjustments.tax, d.flatTaxMinor),
    Service: d.unreadable?.service ?? added(d.adjustments.service, d.flatServiceMinor),
    Rounding: d.unreadable?.rounding ?? money(d.roundingMinor),
  }
}
const partsKey = (d: ItemizedDraft) => json(adjustParts(d, d.currency))
/** The named parts of one copy: "Tip ¥300", or "No tip". */
const partsWords = (d: ItemizedDraft, keys: string[], currency: string) => {
  const parts = adjustParts(d, currency)
  return keys.map((k) => (parts[k] ? `${k} ${parts[k]}` : `No ${k.toLowerCase()}`)).join(', ')
}
const differing = (a: ItemizedDraft, b: ItemizedDraft, currency: string) => {
  const [x, y] = [adjustParts(a, currency), adjustParts(b, currency)]
  return Object.keys(x).filter((k) => x[k] !== y[k])
}

/** The amount and who has what, as a card. `lines`: the split is by the items on this copy. */
function moneyCard(d: ExpenseWizardDraft, lines: boolean, nameOf: NameOf): CardSide {
  if (lines && d.items) {
    const items = d.items.lineItems
    return {
      value: `${formatMoneyMinor(draftTotalMinor(d.items), d.currency)} from ${items.length} ${items.length === 1 ? 'item' : 'items'}`,
      lines: [...items.map((l) => `${lineName(l)} ${lineAmount(l, d.currency)}`), `For ${peopleAtMeal(d).map(nameOf).join(', ')}`],
    }
  }
  const value = formatMoney(Number(d.amount) || 0, d.currency)
  let rows: Array<{ user_id: string; amount: number }> = []
  try {
    rows = buildSplitRows(d, Number(d.amount) || 0, { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null })
  } catch {
    return { value, lines: [] }
  }
  const even = rows.length > 1 && rows.every((r) => r.amount === rows[0].amount)
  return { value, lines: even ? [`${formatMoney(rows[0].amount, d.currency)} each for ${rows.length} people`] : rows.map((r) => `${nameOf(r.user_id)} ${formatMoney(r.amount, d.currency)}`) }
}
const moneyTotal = (card: CardSide) => card.value.replace(/ from \d+ items?$/, '')

/** Two cards that would read the same say what differs: quantities, then tax, service, tip and the rest, then how each is shared. */
function tellApart(mine: CardSide, theirs: CardSide, a: ExpenseWizardDraft, b: ExpenseWizardDraft, nameOf: NameOf): [CardSide, CardSide] {
  if (json(mine) !== json(theirs)) return [mine, theirs]
  const extra = (d: ExpenseWizardDraft, other: ExpenseWizardDraft): string[] => {
    if (d.items && other.items) {
      const qty = d.items.lineItems.filter((l, i) => other.items!.lineItems[i] && l.quantity !== other.items!.lineItems[i].quantity).map((l) => `${lineName(l)}, quantity ${l.quantity}`)
      const keys = differing(d.items, other.items, d.currency)
      return [...qty, ...(keys.length ? [partsWords(d.items, keys, d.currency)] : [])]
    }
    let rows: Array<{ user_id: string; amount: number }> = []
    try {
      rows = buildSplitRows(d, Number(d.amount) || 0, { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null })
    } catch {
      return []
    }
    return rows.map((r) => `${nameOf(r.user_id)} ${formatMoney(r.amount, d.currency)}`)
  }
  return [{ ...mine, lines: [...mine.lines, ...extra(a, b)] }, { ...theirs, lines: [...theirs.lines, ...extra(b, a)] }]
}

export function rebase(
  base: ExpenseWizardDraft,
  mine: ExpenseWizardDraft,
  theirs: ExpenseWizardDraft,
  choices: Choices,
  nameOf: NameOf,
  hasLeft: (userId: string) => boolean = () => false,
): Rebased {
  // In this list and on these cards, names are without emoji.
  const person = (id: string) => plainName(nameOf(id))
  const conflicts: Conflict[] = []
  const changes: string[] = []
  const rows: ChangedRow[] = []
  /** How one field is shown: in a row when only they changed it, on two cards when both did. */
  interface Shown {
    thing: string
    /** A copy's value, on a card or in a row. */
    card: (d: ExpenseWizardDraft, whose: 'base' | 'mine' | 'theirs') => CardSide
    before?: () => string | undefined
    row?: () => { text: string; lines?: string[] }
    /** "Your title "Ramen"", from the card of what this person entered. Unset: "What you entered". */
    kept?: (mine: CardSide) => string
    /** The sentence for the list of changes, where "was, now" says nothing. */
    said?: () => string
    apart?: (a: CardSide, b: CardSide) => [CardSide, CardSide]
  }
  let draft: ExpenseWizardDraft = { ...mine }

  /** Which side a group of fields comes from. */
  const side = (id: string, label: string, key: (d: ExpenseWizardDraft) => string, words: (d: ExpenseWizardDraft) => string, shown: Shown): 'mine' | 'theirs' => {
    const [was, me, them] = [key(base), key(mine), key(theirs)]
    if (them === was) return 'mine'
    const [before, now] = [words(base), words(theirs)]
    changes.push(shown.said ? shown.said() : before === now ? `${label}: changed by them.` : `${label}: was ${before}, now ${now}.`)
    rows.push({ id, name: label, ...(shown.row ? shown.row() : { text: wasNow(shown.card(base, 'base').value, shown.card(theirs, 'theirs').value) }) })
    if (me === was || me === them) return 'theirs'
    let [a, b] = [shown.card(mine, 'mine'), shown.card(theirs, 'theirs')]
    if (shown.apart) [a, b] = shown.apart(a, b)
    conflicts.push({ id, label, yours: words(mine), theirs: words(theirs), thing: shown.thing, before: shown.before ? shown.before() : shown.card(base, 'base').value, mine: a, their: b, kept: shown.kept?.(a) ?? '' })
    return choices[id] ?? 'theirs'
  }
  const take = <K extends keyof ExpenseWizardDraft>(fields: K[]) => {
    for (const f of fields) draft[f] = theirs[f]
  }
  const field = <K extends keyof ExpenseWizardDraft>(f: K, label: string, words: (d: ExpenseWizardDraft) => string, shown: Shown) => {
    if (side(f, label, (d) => json(typeof d[f] === 'string' ? (d[f] as string).trim() : (d[f] ?? null)), words, shown) === 'theirs') take([f])
  }
  const plainly = (thing: string, value: (d: ExpenseWizardDraft, whose: 'base' | 'mine' | 'theirs') => string, kept?: (value: string) => string): Shown => ({ thing, card: (d, whose) => ({ value: value(d, whose), lines: [] }), ...(kept && { kept: (card: CardSide) => kept(card.value) }) })

  field('description', 'What it was for', (d) => `"${d.description}"`, plainly('the title', (d) => d.description, (v) => `Your title "${v}"`))
  field('vendorName', 'Shop or place', (d) => (d.vendorName ? `"${d.vendorName}"` : 'blank'), plainly('the shop or place', (d) => d.vendorName || 'No shop or place', (v) => `Your shop or place "${v}"`))
  field('category', 'Category', (d) => categoryLabel(d.category), plainly('the category', (d) => categoryLabel(d.category), (v) => `Your category "${v}"`))
  field('paymentDate', 'Date', (d) => d.paymentDate, plainly('the date', (d) => formatDate(d.paymentDate), (v) => `Your date, ${v},`))
  field('paidBy', 'Who paid', (d) => nameOf(d.paidBy), {
    thing: 'who paid',
    kept: (card) => `Your choice of who paid, ${card.value},`,
    card: (d) => ({ value: person(d.paidBy), lines: hasLeft(d.paidBy) ? ['Has left the trip.'] : [] }),
  })
  /** What they did to the photo, in words: a path says nothing. */
  const photo = !theirs.receiptPath ? 'removed it' : base.receiptPath ? 'attached a different one' : 'attached one'
  field('receiptPath', 'Receipt photo', (d) => (d.receiptPath ? 'attached' : 'none'), {
    ...plainly('the receipt photo', (d, whose) => (!d.receiptPath ? 'No photo' : whose === 'mine' ? 'Use my photo' : 'Use their photo'), (v) => (v === 'No photo' ? '' : 'Your photo')),
    // There are no words for the photo it had before: said only where it had none.
    before: () => (base.receiptPath ? undefined : 'No photo'),
    row: () => ({ text: `They ${photo}.` }),
    said: () => `Receipt photo: they ${photo}.`,
  })
  field('fxRateOverride', 'Exchange rate', (d) => d.fxRateOverride ?? 'automatic', plainly('the exchange rate', (d) => d.fxRateOverride ?? 'Automatic rate', (v) => `Your exchange rate (${v})`))

  const byItems = [base, mine, theirs].every((d) => d.splitMode === 'itemized' && d.currency === base.currency)
  if (!byItems) {
    // Items on a copy that is not yet "itemised" are a change of split in progress: they are part of what that side has on screen.
    const typed = (d: ExpenseWizardDraft) => (hasItems(d.items) ? itemsKey(d) : null)
    const byLines = (d: ExpenseWizardDraft) => hasItems(d.items) && (d.splitMode === 'itemized' || typed(d) !== typed(base))
    const key = (d: ExpenseWizardDraft) => json([moneyKey(d), peopleKey(d), typed(d)])
    const card = (d: ExpenseWizardDraft) => moneyCard(d, !!byLines(d), person)
    const from = side('money', 'Amount and split', key, (d) => moneyWords(d, !!byLines(d), nameOf), {
      // where both sides still add up to the same figure, the amount is not what they both changed
      thing: moneyTotal(card(mine)) === moneyTotal(card(theirs)) && moneyTotal(card(mine)) === moneyTotal(card(base)) ? "how it's shared" : 'the amount and split',
      card,
      before: () => moneyTotal(card(base)),
      kept: (c) => `Your ${moneyTotal(c)} split`,
      row: () => {
        const [was, now] = [card(base), card(theirs)]
        if (json(was) === json(now)) return { text: SAME }
        const [a, b] = [moneyTotal(was), moneyTotal(now)]
        return { text: a === b ? `Still ${b}, shared differently` : `was ${a}, now ${b}`, lines: now.lines }
      },
      apart: (a, b) => tellApart(a, b, mine, theirs, person),
    })
    if (from === 'theirs') {
      take(['amount', 'money', 'currency', 'figures', 'splitMode', 'splitEntries', 'nightsWeightingApplied', 'participantIds', 'atMeal', 'items', 'moneyBack'])
    } else if (draft.items) {
      // A line of mine that is no longer saved goes in as a new one: its id is gone.
      const still = new Set(theirs.items?.lineItems.map((l) => l.existingLineItemId))
      draft.items = { ...draft.items, lineItems: draft.items.lineItems.map((l) => (l.existingLineItemId && !still.has(l.existingLineItemId) ? { ...l, existingLineItemId: undefined } : l)) }
    }
    return { draft: { ...draft, removed: undefined }, conflicts, changes, rows, theirSplit: from === 'theirs' }
  }

  const eaters = (d: ExpenseWizardDraft) => peopleAtMeal(d).map(person)
  const whoFor = (d: ExpenseWizardDraft): CardSide => {
    const names = eaters(d)
    return names.length === 1 ? { value: names[0], lines: [] } : { value: `${names.length} people`, lines: [names.join(', ')] }
  }
  if (side('people', "Who it's for", peopleKey, (d) => peopleAtMeal(d).map(nameOf).join(', '), { thing: "who it's for", card: whoFor, row: () => ({ text: wasNow(eaters(base).join(', '), eaters(theirs).join(', ')) }) }) === 'theirs') take(['participantIds', 'atMeal'])

  // The items, line by line (a saved line is known by its id).
  const cur = base.currency
  const [was, me, them] = [base.items!, mine.items ?? base.items!, theirs.items!]
  const byId = (d: ItemizedDraft) => new Map(d.lineItems.filter((l) => l.existingLineItemId).map((l) => [l.existingLineItemId!, l]))
  const [wasBy, mineBy, theirsBy] = [byId(was), byId(me), byId(them)]
  const lines: ItemizedLineItemDraft[] = []
  const pick = (id: string, a: ItemizedLineItemDraft | undefined, b: ItemizedLineItemDraft | undefined, c: ItemizedLineItemDraft | undefined) => {
    const [ka, kb, kc] = [a, b, c].map((l) => (l ? lineKey(l) : null))
    if (kc === ka) return b
    changes.push(c ? (a ? `${a.nameOriginal}: was ${lineWords(a, cur)}, now ${lineWords(c, cur)}.` : `Added: ${lineWords(c, cur)}.`) : `Deleted: ${lineWords(a, cur)}.`)
    const known = (a ?? c)!
    const name = lineName(known)
    const renamed = !!a && !!c && lineName(a) !== lineName(c)
    const said = (l: ItemizedLineItemDraft, other?: ItemizedLineItemDraft) => `${renamed ? `${lineName(l)} ` : ''}${lineAmount(l, cur)}${other && other.quantity !== l.quantity ? `, quantity ${l.quantity}` : ''}`
    rows.push({ id, name, text: !a ? `Added at ${lineAmount(c!, cur)}` : !c ? `Deleted. It was ${lineAmount(a, cur)}` : wasNow(said(a, c), said(c, a)) })
    if (kb === ka || kb === kc) return c
    conflicts.push({
      id,
      label: name,
      yours: lineWords(b, cur),
      theirs: lineWords(c, cur),
      thing: name,
      before: a ? lineAmount(a, cur) : undefined,
      mine: b ? { value: `${lineName(b)} ${lineAmount(b, cur)}${c && c.quantity !== b.quantity ? `, quantity ${b.quantity}` : ''}`, lines: [] } : { value: `Leave ${name} out`, lines: [], deleted: true },
      their: c ? { value: `${lineName(c)} ${lineAmount(c, cur)}${b && c.quantity !== b.quantity ? `, quantity ${c.quantity}` : ''}`, lines: [] } : { value: `Leave ${name} out`, lines: [], deleted: true },
      kept: '',
    })
    return choices[id] === 'mine' ? b : c
  }
  for (const l of them.lineItems) {
    const id = l.existingLineItemId!
    const chosen = pick(id, wasBy.get(id), wasBy.has(id) ? mineBy.get(id) : undefined, l)
    if (chosen) lines.push(chosen)
  }
  for (const l of was.lineItems) {
    const id = l.existingLineItemId!
    if (theirsBy.has(id)) continue
    const chosen = pick(id, l, mineBy.get(id), undefined)
    // Kept although they deleted it: it goes back as a new line.
    if (chosen) lines.push({ ...chosen, existingLineItemId: undefined })
  }
  lines.push(...me.lineItems.filter((l) => !l.existingLineItemId))

  let adjust = me
  if (partsKey(them) !== partsKey(was)) {
    const words = (d: ItemizedDraft) => partsWords(d, differing(me, them, cur).length ? differing(me, them, cur) : differing(was, them, cur), cur)
    const moved = differing(was, them, cur)
    changes.push('Tax, service, tip or discount changed.')
    rows.push({ id: 'adjustments', name: 'Tax, service, tip and discount', text: wasNow(partsWords(was, moved, cur), partsWords(them, moved, cur)) })
    if (partsKey(me) === partsKey(was)) adjust = them
    else if (partsKey(me) !== partsKey(them)) {
      const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1)
      conflicts.push({
        id: 'adjustments',
        label: 'Tax, service, tip and discount',
        yours: words(me),
        theirs: words(them),
        thing: 'tax, service, tip or discount',
        before: words(was).split(', ').map(lower).join(', '),
        mine: { value: words(me), lines: [] },
        their: { value: words(them), lines: [] },
        kept: '',
      })
      if (choices.adjustments !== 'mine') adjust = them
    }
  } else if (adjustKey(them) !== adjustKey(was) && adjustKey(me) === adjustKey(was)) adjust = them
  draft = {
    ...draft,
    // The header's amount is the items': theirs until the items are saved again.
    amount: theirs.amount,
    money: theirs.money,
    figures: theirs.figures,
    items: {
      ...them,
      adjustments: adjust.adjustments,
      flatTaxMinor: adjust.flatTaxMinor,
      flatServiceMinor: adjust.flatServiceMinor,
      roundingMinor: adjust.roundingMinor,
      unreadable: adjust.unreadable,
      unreadableIn: adjust.unreadableIn,
      lineItems: lines.map((l, i) => ({ ...l, lineNumber: i + 1 })),
      removed: undefined,
    },
    removed: undefined,
  }
  return { draft, conflicts, changes, rows, theirSplit: false }
}

const norm = (v: unknown) => (v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v.trim() : v)

/** Only what differs from what is stored: a field this person did not change is never written. Rate fields travel together. */
export function changedOnly<T extends Record<string, unknown>>(payload: T, stored: ExpenseWithDetails): Partial<T> {
  const have = stored as unknown as Record<string, unknown>
  const rate = (k: string) => /^(fx_|base_currency|rate_source)/.test(k)
  const differs = ([k, v]: [string, unknown]) => {
    if (k === 'amount' || k === 'fx_rate' || k === 'base_currency_amount') return num(v) !== num(have[k])
    if (k === 'participant_ids') return json(v ? sorted(v as string[]) : null) !== json(have[k] ? sorted(have[k] as string[]) : null)
    return json(norm(v)) !== json(norm(have[k]))
  }
  const entries = Object.entries(payload)
  const rateMoves = entries.some((e) => rate(e[0]) && differs(e))
  return Object.fromEntries(entries.filter((e) => (rate(e[0]) ? rateMoves : differs(e)))) as Partial<T>
}
