/**
 * The expense editor as a table: every event the screens offer, in every order of two (and of three), from each way the editor can be opened.
 * The form's own steps are the real ones (editorState); what the component does around them (the picked file, the items screen and its stored draft,
 * the save) is mirrored in `apply`. After every event the four rules are checked.
 */
import { describe, expect, it } from 'vitest'
import type { ReceiptParseResult } from '../../../shared/contracts/receiptParseResult'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import { toMinorUnits } from '../../../lib/money'
import { step, newSession, dropsItems, type EditorEvent, type EditorState } from './editorState'
import { emptyWizardDraft, draftFromExpense, hasDraftContent, type ExpenseWizardDraft } from './wizardState'
import { buildExpensePayload, buildItemizedExpensePayload, buildItemizedHeaderEditPayload } from './expenseSavePayload'
import { draftAmountMajor, validateForm } from './expenseFormLogic'
import { stillOffered } from './mergeScan'
import {
  buildSaveLines,
  draftTotalMinor,
  hasItemMoney,
  itemsCurrencyQuestion,
  itemsInCurrency,
  itemsSeed,
  printedTotalText,
  relabelCurrency,
  validateDraftLines,
  type ItemizedDraft,
} from '../itemized/itemizedState'

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

/** Which field the person holds, and what they left in it. */
type Mine = Partial<Pick<ExpenseWizardDraft, 'amount' | 'currency' | 'description' | 'paymentDate' | 'paidBy' | 'splitMode'>>

interface World {
  state: EditorState
  /** A new file picked on the form, not uploaded yet. */
  picked: string | null
  screen: 'form' | 'items'
  /** The items screen's draft while it is open. */
  open: ItemizedDraft | null
  /** The items draft in storage (new expenses only). */
  stored: ItemizedDraft | null
  editing: ExpenseWithDetails | null
  mine: Mine
  /** The currency the items' figures were read or typed in, and whether the person has since said they are another. */
  itemsReadIn: string | null
  confirmed: boolean
  scans: number
  ids: number
  saved: boolean
}

const BLANK = (): ExpenseWizardDraft => ({ ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['u1', 'u2'] }), clientId: 'id-0' })

/** The receipt a path belongs to: `photo-3` is scan 3's. */
const scanOf = (path: string | null) => path?.split('-')[1] ?? null

interface ScanShape { total?: boolean; shop?: boolean; currency?: boolean; date?: boolean; items?: boolean }
function scanEvent(w: World, shape: ScanShape): EditorEvent {
  const n = w.scans + 1
  const has = { total: true, shop: true, currency: true, date: true, items: true, ...shape }
  const receipt = {
    vendor_name: has.shop ? `Shop ${n}` : null,
    currency: has.currency ? 'JPY' : '',
    total: has.total ? 2000 : 0,
    subtotal: null,
    tip: null,
    rounding_adjustment: null,
    tax: [],
    discounts: [],
    service_charge: null,
    line_items: has.items ? [{ name_original: `scan${n} Ramen`, name_english: null, quantity: 1, unit_price: 2000, line_total: 2000, discounts: [], printed_field: 'both' }] : [],
  } as unknown as ReceiptParseResult
  // A receipt with items but no currency cannot be read into items at all: the contract always gives one there.
  if (!has.currency) receipt.line_items = []
  const parsed = {
    vendor_name: receipt.vendor_name ?? '',
    total: receipt.total,
    currency: receipt.currency,
    receipt_date: has.date ? '2026-02-14' : '',
    expense_category: 'food',
  } as ParsedReceiptData
  return { type: 'scan', parsed, receipt, path: `photo-${n}`, blank: BLANK(), newId: `id-${w.ids + 1}` }
}

const receiptOfSession = (w: World) => w.state.session.scan?.receipt ?? null
const asksToItemise = (w: World) => !w.editing && !!w.state.session.scan && (receiptOfSession(w)?.line_items.length ?? 0) > 0 && !w.state.session.itemiseDismissed

const seed = (w: World) =>
  itemsSeed({
    saved: w.editing && w.editing.line_items.length > 0 ? { lines: w.editing.line_items, currency: w.editing.currency, total: w.editing.amount } : null,
    receipt: w.editing ? null : receiptOfSession(w),
    currency: w.state.draft.currency,
  })
/** What the items screen shows. */
const shown = (w: World) => itemsInCurrency(w.open!, w.state.draft.currency)

/** One step of the form, with what the component does with the result. */
function run(w: World, event: EditorEvent): World {
  const next = step(w.state, event)
  const stored = next.dropItems && w.stored && dropsItems(next.dropItems, w.stored) ? null : w.stored
  return { ...w, state: { draft: next.draft, session: next.session }, stored }
}

function openItems(w: World): World {
  const after = run(w, { type: 'itemise' })
  const held = after.stored ?? seed(after)
  return {
    ...after,
    screen: 'items',
    open: held,
    stored: after.editing ? after.stored : held,
    // Saved items are in the saved expense's currency, whatever the screen calls them.
    itemsReadIn: after.stored ? after.itemsReadIn : w.editing && w.editing.line_items.length > 0 ? w.editing.currency : hasItemMoney(held) ? held.currency : null,
    confirmed: after.stored ? after.confirmed : false,
  }
}

function setItems(w: World, items: ItemizedDraft): World {
  return { ...w, open: items, stored: w.editing ? w.stored : items }
}

// ---------------------------------------------------------------------------
// The events. Each returns null where the screens do not offer it.
// ---------------------------------------------------------------------------

type Apply = (w: World) => World | null
const onForm = (f: Apply): Apply => (w) => (w.screen === 'form' && !w.saved ? f(w) : null)
const onItems = (f: Apply): Apply => (w) => (w.screen === 'items' && !w.saved ? f(w) : null)
const edit = (patch: Partial<ExpenseWizardDraft>, mine: Mine = patch as Mine): Apply =>
  onForm((w) => ({ ...run(w, { type: 'edit', patch }), mine: { ...w.mine, ...mine } }))
/** Scanning is offered to a new expense only. The screens offer it with no receipt attached; the table tries it with one too. */
const scanned = (shape: ScanShape): Apply =>
  onForm((w) => {
    if (w.editing) return null
    const event = scanEvent(w, shape)
    const after = run(w, event)
    return { ...after, picked: null, scans: w.scans + 1, ids: w.ids + 1 }
  })

function save(w: World): World | null {
  const { draft, session } = w.state
  const receipt = w.picked ?? draft.receiptPath
  let expense: { amount?: number; currency?: string; receipt_url: string | null }
  if (w.screen === 'items') {
    const items = shown(w)
    if (itemsCurrencyQuestion(items, draft.currency) || validateDraftLines(items).length > 0 || draftTotalMinor(items) <= 0) return null
    if (!draft.paidBy || !(draft.description.trim() || draft.vendorName)) return null
    const { totalMinor } = buildSaveLines(items)
    const total = totalMinor / toMinorUnits(1, items.currency)
    expense = buildItemizedExpensePayload(draft, total, null, draft.participantIds, receipt)
    // (1) what the items screen shows is what is saved, and items read in one currency are not saved in another unasked.
    expect(expense.currency, 'items saved in the currency they were shown in').toBe(items.currency)
    expect(toMinorUnits(expense.amount!, items.currency), 'the total on the items screen is saved').toBe(draftTotalMinor(items))
    if (w.itemsReadIn && w.itemsReadIn !== expense.currency) expect(w.confirmed, `items read in ${w.itemsReadIn} saved as ${expense.currency} without being asked`).toBe(true)
  } else {
    if (asksToItemise(w) || !validateForm(draft, { title: true, amount: true }).canSubmit) return null
    if (w.editing && draft.splitMode === 'itemized') expense = buildItemizedHeaderEditPayload(draft, receipt)
    else {
      expense = buildExpensePayload(draft, draftAmountMajor(draft), receipt, null)
      expect([expense.amount, expense.currency], 'the amount and currency on the form are saved').toEqual([draftAmountMajor(draft), draft.currency])
    }
  }
  expect(expense.receipt_url, 'the receipt shown is the one saved').toBe(receipt)
  void session
  return { ...w, saved: true }
}

const EVENTS: Record<string, Apply> = {
  typeAmount: edit({ amount: '20' }),
  emptyAmount: edit({ amount: '' }),
  typeTitle: edit({ description: 'Our dinner' }),
  emptyTitle: edit({ description: '' }),
  chooseGBP: edit({ currency: 'GBP' }),
  chooseEUR: edit({ currency: 'EUR' }),
  setPayer: edit({ paidBy: 'u2' }),
  changeSplit: edit({ splitMode: 'shares', splitEntries: [{ userId: 'u1', value: '2' }, { userId: 'u2', value: '1' }] }, { splitMode: 'shares' }),
  setDate: edit({ paymentDate: '2026-02-20' }),
  scan: scanned({}),
  scanNoTotal: scanned({ total: false }),
  scanNoShop: scanned({ shop: false }),
  scanNoCurrency: scanned({ currency: false }),
  scanNoItems: scanned({ items: false }),
  scanNothing: scanned({ total: false, shop: false, currency: false, date: false, items: false }),
  /** "Enter it yourself instead" after a scan failed, or "Just attach it": also the second attachment. */
  scanFails: onForm((w) => (w.editing ? null : { ...run(w, { type: 'attachUnread', path: `photo-u${w.scans + 1}` }), picked: null, scans: w.scans + 1 })),
  replacePhoto: onForm((w) => ({ ...run(w, { type: 'pickFile' }), picked: `photo-p${w.scans + 1}`, scans: w.scans + 1 })),
  removePickedPhoto: onForm((w) => (w.picked ? { ...w, picked: null } : null)),
  removePhoto: onForm((w) => (!w.picked && w.state.draft.receiptPath ? run(w, { type: 'removeReceipt' }) : null)),
  useReceiptValues: onForm((w) => {
    const offer = w.state.session.offer
    if (!offer || Object.keys(stillOffered(w.state.draft, offer)).length === 0) return null
    const offered = stillOffered(w.state.draft, offer)
    const mine = { ...w.mine }
    for (const k of Object.keys(offered)) delete mine[k as keyof Mine]
    return { ...run(w, { type: 'useReceiptValues' }), mine }
  }),
  justSplit: onForm((w) => (asksToItemise(w) ? run(w, { type: 'justSplit' }) : null)),
  itemise: onForm((w) => {
    const after = openItems(w)
    // Taking the receipt's amount and currency is said on the screen, with Undo.
    if (after.state.draft.amount === w.state.draft.amount && after.state.draft.currency === w.state.draft.currency) return after
    expect(after.state.session.beforeItemise, 'Itemise took values without saying so').not.toBeNull()
    const mine = { ...after.mine }
    delete mine.amount
    delete mine.currency
    return { ...after, mine }
  }),
  back: onItems((w) => ({ ...w, screen: 'form', open: null })),
  typeItem: onItems((w) => {
    const items = shown(w)
    const lineItems = items.lineItems.map((l, i) => (i === 0 ? { ...l, lineTotal: '30' } : l))
    return { ...setItems(w, { ...items, lineItems }), itemsReadIn: w.itemsReadIn ?? items.currency }
  }),
  chooseItemsCurrency: onItems((w) => {
    const items = shown(w)
    if (!itemsCurrencyQuestion(items, w.state.draft.currency)) return null
    const mine = { ...w.mine }
    delete mine.amount
    delete mine.currency
    return { ...run(w, { type: 'useItemsCurrency', currency: items.currency, total: printedTotalText(items) }), mine }
  }),
  keepFormCurrency: onItems((w) => {
    const items = shown(w)
    if (!itemsCurrencyQuestion(items, w.state.draft.currency)) return null
    return { ...run(setItems(w, relabelCurrency(items, w.state.draft.currency)), { type: 'keepCurrency' }), confirmed: true }
  }),
  undo: onItems((w) => {
    if (!w.state.session.beforeItemise) return null
    // Undo goes back over what Itemise took, never over something typed since.
    expect([w.mine.amount, w.mine.currency], 'Undo would overwrite what was typed since').toEqual([undefined, undefined])
    const mine = { ...w.mine }
    delete mine.amount
    delete mine.currency
    return { ...run(w, { type: 'undoItemise' }), screen: 'form', open: null, mine }
  }),
  discard: onForm((w) => (w.state.session.showRestored ? { ...run(w, { type: 'discard', blank: { ...BLANK(), clientId: `id-${w.ids + 1}` } }), picked: null, mine: {}, ids: w.ids + 1 } : null)),
  /** The page is closed and opened again: the drafts come back, what was only known in the sitting does not. */
  reopen: (w) => {
    if (w.editing || w.saved) return null
    const kept = hasDraftContent(w.state.draft)
    const draft = kept ? w.state.draft : { ...BLANK(), clientId: `id-${w.ids + 1}` }
    return { ...w, state: { draft, session: newSession(kept, null) }, picked: null, screen: 'form', open: null, mine: {}, ids: w.ids + 1 }
  },
  save: (w) => (w.saved ? null : save(w)),
}

// ---------------------------------------------------------------------------
// The rules, after every event
// ---------------------------------------------------------------------------

function check(before: World, after: World, name: string) {
  const { draft, session } = after.state
  const attached = after.picked ?? draft.receiptPath

  // (1) The scan the form holds (its notes, offer and question) is the attached receipt's, and so are any scanned items.
  if (session.scan) expect(scanOf(attached), 'a scan held for a receipt that is not attached').toBe(scanOf(`photo-${after.scans}`))
  const items = after.screen === 'items' ? shown(after) : after.stored
  const line = items?.fromScan ? items.lineItems[0].nameOriginal.match(/^scan(\d+) /) : null
  if (line) expect(line[1], 'items of a receipt that is no longer attached').toBe(scanOf(attached))

  // (1) A figure already on the form is not turned into another currency except by the person, on screen.
  const relabels = ['chooseGBP', 'chooseEUR', 'useReceiptValues', 'itemise', 'undo', 'chooseItemsCurrency', 'discard', 'reopen']
  // (A scan that reads a total puts the receipt's own figure there, with its currency, unless the figure is theirs.)
  const ownTotal = name.startsWith('scan') && !['scanNoTotal', 'scanNothing', 'scanFails'].includes(name) && !session.changed.has('amount')
  if (!relabels.includes(name) && !ownTotal && before.state.draft.amount.trim() !== '' && draft.amount === before.state.draft.amount) {
    expect(draft.currency, 'the currency of a figure already there').toBe(before.state.draft.currency)
  }

  // (2) A scan empties nothing, and changes nothing the receipt did not give (restored values included).
  if (name.startsWith('scan') && name !== 'scanFails') {
    const was = before.state.draft
    for (const field of ['amount', 'description', 'vendorName'] as const) if (was[field] !== '') expect(draft[field], `a scan emptied the ${field}`).not.toBe('')
    if (name === 'scanNoTotal' || name === 'scanNothing') expect(draft.amount, 'no total, so no new amount').toBe(was.amount)
    if (name === 'scanNothing') expect([draft.paymentDate, draft.currency, draft.vendorName], 'nothing read, nothing changed').toEqual([was.paymentDate, was.currency, was.vendorName])
    if ((name === 'scanNothing' || name === 'scanNoShop') && was.description !== '') expect(draft.description, 'no shop, so the title stays').toBe(was.description)
  }

  // (2) What the person typed or emptied is still there.
  for (const [field, value] of Object.entries(after.mine)) expect(draft[field as keyof Mine], `their ${field}`).toBe(value)

  // (4) One id per expense: a new one only for a fresh form, or a scan read over a restored form nobody touched.
  if (draft.clientId !== before.state.draft.clientId) {
    const fresh = name === 'discard' || (name === 'reopen' && !hasDraftContent(before.state.draft))
    const rescan = name.startsWith('scan') && before.state.session.restored && !before.state.session.editedHere
    expect(fresh || rescan, 'the client id changed').toBe(true)
  }
}

// ---------------------------------------------------------------------------
// Where the editor starts
// ---------------------------------------------------------------------------

const world = (draft = BLANK(), over: Partial<World> = {}): World => ({
  state: { draft, session: newSession(false, null) }, picked: null, screen: 'form', open: null, stored: null, editing: null, mine: {}, itemsReadIn: null, confirmed: false, scans: 0, ids: 0, saved: false, ...over,
})
const after = (w: World, ...names: string[]) => names.reduce((v, n) => {
  const next = EVENTS[n](v)
  if (!next) throw new Error(`${n} is not offered here`)
  check(v, next, n)
  return next
}, w)

const savedExpense = (lines: boolean) =>
  ({
    id: 'id-0', description: 'Saved dinner', vendor_name: null, amount: 3000, currency: 'JPY', payment_date: '2026-02-01', category: 'food', participant_ids: ['u1', 'u2'],
    receipt_url: null, paid_by: 'u1', splits: [], claims: [], rate_source: null, fx_rate: null,
    line_items: lines ? [{ id: 'l1', line_number: 1, name_original: 'Saved ramen', name_english: null, quantity: 1, unit_price: 3000, subtotal: 3000, tax_amount: 0, service_amount: 0, total_amount: 3000 }] : [],
  }) as unknown as ExpenseWithDetails
const editWorld = (lines: boolean) => {
  const e = savedExpense(lines)
  return world(draftFromExpense(e, ['u1', 'u2']), { editing: e })
}

const STARTS: Record<string, () => World> = {
  blank: () => world(),
  typed: () => after(world(), 'typeAmount', 'typeTitle'),
  scanned: () => after(world(), 'typeAmount', 'scan'),
  itemising: () => after(world(), 'scan', 'itemise'),
  tookAndLeft: () => after(world(), 'typeAmount', 'scan', 'itemise', 'back'),
  restored: () => world({ ...BLANK(), amount: '55.20', description: 'Lift passes' }, { state: { draft: { ...BLANK(), amount: '55.20', description: 'Lift passes' }, session: newSession(true, null) } }),
  restoredScan: () => after(world(), 'scan', 'itemise', 'back', 'reopen'),
  savedItemised: () => editWorld(true),
  savedPlain: () => editWorld(false),
}

interface Found { sequence: string[]; rule: string }
function walk(start: World, depth: number, path: string[], found: Found[], count: { sequences: number }) {
  for (const name of Object.keys(EVENTS)) {
    let next: World | null
    try {
      next = EVENTS[name](start)
      if (!next) continue
      check(start, next, name)
    } catch (err) {
      found.push({ sequence: [...path, name], rule: (err as Error).message.split('\n')[0] })
      continue
    }
    count.sequences++
    if (depth > 1) walk(next, depth - 1, [...path, name], found, count)
  }
}

/** Three events from each start. `EDITOR_TABLE_DEPTH=4` for the longer run (about 900,000 sequences). */
const DEPTH = Number((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.EDITOR_TABLE_DEPTH ?? 3)

describe('the expense editor keeps its rules in every order of events', () => {
  it.each(Object.keys(STARTS))('%s: every pair and every three events', (start) => {
    const found: Found[] = []
    const count = { sequences: 0 }
    walk(STARTS[start](), DEPTH, [start], found, count)
    expect(found.slice(0, 20)).toEqual([])
    expect(count.sequences).toBeGreaterThan(500)
  }, 300_000)
})
