/**
 * Somebody else changed the saved expense: put this person's edits on top of theirs. Three copies of the form are compared, the one it opened with
 * (`base`), the one on screen (`mine`) and the one that is stored now (`theirs`). What only one side touched is taken from that side; what both touched
 * differently is a conflict, and nothing is applied until the person has answered each one. Pure.
 */
import { formatMoney } from '../lib/formatMoney'
import { categoryLabel } from '../lib/categoryStyle'
import { buildSplitRows } from './expenseSavePayload'
import { peopleAtMeal, hasItems } from './editorState'
import type { ExpenseWizardDraft } from './wizardState'
import type { ItemizedDraft, ItemizedLineItemDraft } from '../itemized/itemizedState'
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

export interface Conflict {
  id: string
  label: string
  yours: string
  theirs: string
  /** The two cards: what each will save. */
  mineTitle: string
  theirsTitle: string
  mineLines?: string[]
  theirsLines?: string[]
}
/** One thing the other person changed: what it was and what it is, or (where both read the same) only that it was saved again. */
export interface ChangedRow {
  name: string
  was?: string[]
  now?: string[]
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

/** The amount and who has what, a line each. */
function moneyLines(d: ExpenseWizardDraft, lines: boolean, nameOf: NameOf): string[] {
  const words = moneyWords(d, lines, nameOf)
  if (lines) {
    const items = d.items?.lineItems ?? []
    return [`${words.slice(0, words.indexOf(' by items'))} by items`, ...items.map((l) => lineWords(l, d.currency)), `For ${peopleAtMeal(d).map(nameOf).join(', ')}`]
  }
  const at = words.indexOf(': ')
  return at < 0 ? [words] : [`${words.slice(0, at)} in total`, ...words.slice(at + 2).split(', ')]
}

/** What a header field is called on a card. */
const THING: Record<string, string> = { description: 'title', vendorName: 'shop', category: 'category', paymentDate: 'date', paidBy: 'payer', receiptPath: 'photo', fxRateOverride: 'rate', people: 'list of people' }

export function rebase(base: ExpenseWizardDraft, mine: ExpenseWizardDraft, theirs: ExpenseWizardDraft, choices: Choices, nameOf: NameOf): Rebased {
  const conflicts: Conflict[] = []
  const changes: string[] = []
  const rows: ChangedRow[] = []
  const row = (name: string, was: string[], now: string[]) => rows.push(was.join('\n') === now.join('\n') ? { name } : { name, was, now })
  let draft: ExpenseWizardDraft = { ...mine }

  /** Which side a group of fields comes from. */
  const side = (
    id: string,
    label: string,
    key: (d: ExpenseWizardDraft) => string,
    words: (d: ExpenseWizardDraft) => string,
    card?: { lines: (d: ExpenseWizardDraft) => string[]; title: (d: ExpenseWizardDraft, whose: 'mine' | 'theirs') => string },
  ): 'mine' | 'theirs' => {
    const [was, me, them] = [key(base), key(mine), key(theirs)]
    if (them === was) return 'mine'
    const [before, now] = [words(base), words(theirs)]
    changes.push(before === now ? `${label}: changed by them.` : `${label}: was ${before}, now ${now}.`)
    row(label, card ? card.lines(base) : [words(base)], card ? card.lines(theirs) : [words(theirs)])
    if (me === was || me === them) return 'theirs'
    conflicts.push({
      id,
      label,
      yours: words(mine),
      theirs: words(theirs),
      mineTitle: card ? card.title(mine, 'mine') : `Use my ${THING[id] ?? label}: ${words(mine)}`,
      theirsTitle: card ? card.title(theirs, 'theirs') : `Keep the new ${THING[id] ?? label}: ${words(theirs)}`,
      ...(card && { mineLines: card.lines(mine), theirsLines: card.lines(theirs) }),
    })
    return choices[id] ?? 'theirs'
  }
  const take = <K extends keyof ExpenseWizardDraft>(fields: K[]) => {
    for (const f of fields) draft[f] = theirs[f]
  }
  const field = <K extends keyof ExpenseWizardDraft>(f: K, label: string, words: (d: ExpenseWizardDraft) => string) => {
    if (side(f, label, (d) => json(typeof d[f] === 'string' ? (d[f] as string).trim() : (d[f] ?? null)), words) === 'theirs') take([f])
  }

  field('description', 'What it was for', (d) => `"${d.description}"`)
  field('vendorName', 'Shop or place', (d) => (d.vendorName ? `"${d.vendorName}"` : 'blank'))
  field('category', 'Category', (d) => categoryLabel(d.category))
  field('paymentDate', 'Date', (d) => d.paymentDate)
  field('paidBy', 'Who paid', (d) => nameOf(d.paidBy))
  field('receiptPath', 'Receipt photo', (d) => (d.receiptPath ? 'attached' : 'none'))
  field('fxRateOverride', 'Exchange rate', (d) => d.fxRateOverride ?? 'automatic')

  const byItems = [base, mine, theirs].every((d) => d.splitMode === 'itemized' && d.currency === base.currency)
  if (!byItems) {
    // Items on a copy that is not yet "itemised" are a change of split in progress: they are part of what that side has on screen.
    const typed = (d: ExpenseWizardDraft) => (hasItems(d.items) ? itemsKey(d) : null)
    const byLines = (d: ExpenseWizardDraft) => hasItems(d.items) && (d.splitMode === 'itemized' || typed(d) !== typed(base))
    const key = (d: ExpenseWizardDraft) => json([moneyKey(d), peopleKey(d), typed(d)])
    const from = side('money', 'Amount and split', key, (d) => moneyWords(d, byLines(d), nameOf), {
      lines: (d) => moneyLines(d, byLines(d), nameOf),
      title: (d, whose) => {
        const total = moneyLines(d, byLines(d), nameOf)[0].replace(/ (in total|by items)$/, '')
        return `${whose === 'mine' ? 'Use my' : 'Keep the new'} ${total} ${byLines(d) ? 'items' : 'split'}`
      },
    })
    if (from === 'theirs') {
      take(['amount', 'money', 'currency', 'figures', 'splitMode', 'splitEntries', 'nightsWeightingApplied', 'participantIds', 'atMeal', 'items'])
    } else if (draft.items) {
      // A line of mine that is no longer saved goes in as a new one: its id is gone.
      const still = new Set(theirs.items?.lineItems.map((l) => l.existingLineItemId))
      draft.items = { ...draft.items, lineItems: draft.items.lineItems.map((l) => (l.existingLineItemId && !still.has(l.existingLineItemId) ? { ...l, existingLineItemId: undefined } : l)) }
    }
    return { draft: { ...draft, removed: undefined }, conflicts, changes, rows, theirSplit: from === 'theirs' }
  }

  if (side('people', "Who it's for", peopleKey, (d) => peopleAtMeal(d).map(nameOf).join(', ')) === 'theirs') take(['participantIds', 'atMeal'])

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
    const name = (a ?? c)!.nameOriginal || 'Item'
    row(c ? (a ? name : `Added: ${name}`) : `Deleted: ${name}`, a ? [lineWords(a, cur)] : ['not there'], c ? [lineWords(c, cur)] : ['deleted'])
    if (kb === ka || kb === kc) return c
    conflicts.push({
      id,
      label: name,
      yours: lineWords(b, cur),
      theirs: lineWords(c, cur),
      mineTitle: b ? `Use my ${lineWords(b, cur)}` : `Delete ${name}, as I did`,
      theirsTitle: c ? `Keep the new ${lineWords(c, cur)}` : `Delete ${name}, as they did`,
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
  if (adjustKey(them) !== adjustKey(was)) {
    const words = (d: ItemizedDraft) => `tip ${formatMoney(d.adjustments.tipMinor / 100, cur)}, discount ${formatMoney(d.adjustments.discountMinor / 100, cur)}`
    changes.push('Tax, service, tip or discount changed.')
    row('Tax, service, tip and discount', [words(was)], [words(them)])
    if (adjustKey(me) === adjustKey(was)) adjust = them
    else if (adjustKey(me) !== adjustKey(them)) {
      conflicts.push({ id: 'adjustments', label: 'Tax, service, tip and discount', yours: words(me), theirs: words(them), mineTitle: `Use my ${words(me)}`, theirsTitle: `Keep the new ${words(them)}` })
      if (choices.adjustments !== 'mine') adjust = them
    }
  }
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
