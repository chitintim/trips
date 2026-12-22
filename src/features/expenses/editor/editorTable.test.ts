/**
 * The expense editor as a table: every event the screens offer, in every order of two (and of three), from each way the editor can be opened.
 * The form's own steps are the real ones (editorState); what the component does around them (the picked file, the items screen and its stored draft,
 * the save) is mirrored in `apply`. After every event the rules are checked: among them, the currency question and that nothing saves while it stands.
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
import { pendingFigures } from './readCurrency'
import { fromMinorUnits } from '../../../lib/money'
import {
  buildSaveLines,
  draftTotalMinor,
  itemsInCurrency,
  itemsNeedAsking,
  itemsSeed,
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
    answered: w.state.draft.figures?.currency,
  })
/** What the items screen shows. */
const shown = (w: World) => itemsInCurrency(w.open!, w.state.draft.currency)

/** One step of the form, with what the component does with the result. */
function run(w: World, event: EditorEvent): World {
  const next = step(w.state, event)
  const stored = next.dropItems && w.stored && dropsItems(next.dropItems, w.stored) ? null : w.stored
  return { ...w, state: { draft: next.draft, session: next.session }, stored }
}

const total = (items: ItemizedDraft) => fromMinorUnits(draftTotalMinor(items), items.currency)

/** The wizard's openItemized: the only way from the form into the items screen. */
function openItems(w: World): World {
  // With the question standing, a tap only goes to it.
  if (pendingFigures(w.state.draft)) return w
  const after = run(w, { type: 'itemise' })
  const held = after.stored ?? seed(after)
  if (itemsNeedAsking(held, after.state.draft.currency)) return run(after, { type: 'askItems', currency: held.currency, total: total(held) })
  return {
    ...after,
    screen: 'items',
    open: itemsInCurrency(held, after.state.draft.currency),
    stored: after.editing ? after.stored : held,
    // Saved items are in the saved expense's currency, whatever the screen calls them.
    // Scanned items were read in the receipt's currency, whatever the seed calls them: a seed relabelled unasked must be caught.
    itemsReadIn: after.stored ? after.itemsReadIn : w.editing && w.editing.line_items.length > 0 ? w.editing.currency : held.fromScan ? receiptOfSession(after)!.currency : draftTotalMinor(held) > 0 ? held.currency : null,
    // The person's "keep the numbers" stands for this receipt, whether or not the items were stored yet.
    confirmed: after.confirmed,
  }
}

/** An edit on the items screen: its draft is kept, and the form is told what currency its figures are in. */
function setItems(w: World, items: ItemizedDraft): World {
  const kept = { ...w, open: items, stored: w.editing ? w.stored : items }
  return run(kept, { type: 'items', currency: items.currency, total: total(items) })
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
    return { ...after, picked: null, scans: w.scans + 1, ids: w.ids + 1, confirmed: false }
  })

function save(w: World): World | null {
  const { draft } = w.state
  // Nothing saves until the currency question is answered.
  if (pendingFigures(draft)) return null
  const receipt = w.picked ?? draft.receiptPath
  let expense: { amount?: number; currency?: string; receipt_url: string | null }
  if (w.screen === 'items') {
    const items = shown(w)
    if (validateDraftLines(items).length > 0 || draftTotalMinor(items) <= 0) return null
    if (!draft.paidBy || !(draft.description.trim() || draft.vendorName)) return null
    const { totalMinor } = buildSaveLines(items)
    const { lines } = buildSaveLines(items)
    expense = buildItemizedExpensePayload(draft, { currency: items.currency, totalMajor: totalMinor / toMinorUnits(1, items.currency), lineItems: lines }, null, draft.participantIds, receipt)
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
  return { ...w, saved: true }
}

const EVENTS: Record<string, Apply> = {
  typeAmount: edit({ amount: '20' }),
  emptyAmount: edit({ amount: '' }),
  typeTitle: edit({ description: 'Our dinner' }),
  emptyTitle: edit({ description: '' }),
  chooseGBP: edit({ currency: 'GBP' }),
  chooseEUR: edit({ currency: 'EUR' }),
  chooseJPY: edit({ currency: 'JPY' }),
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
  /** "The receipt is in pounds: keep the numbers": the form stays; stored items are called the chosen currency. */
  keepNumbers: onForm((w) => {
    if (!pendingFigures(w.state.draft)) return null
    const stored = w.stored && relabelCurrency(w.stored, w.state.draft.currency)
    return { ...run({ ...w, stored }, { type: 'keepNumbers' }), confirmed: true }
  }),
  /** "Keep it in yen": the currency goes back, with the amount it had in it. */
  keepFiguresCurrency: onForm((w) => {
    const question = pendingFigures(w.state.draft)
    if (!question) return null
    const next = run(w, { type: 'keepFiguresCurrency' })
    expect(next.state.draft.currency, 'the currency that was offered').toBe(question.currency)
    const mine = { ...next.mine }
    delete mine.amount
    delete mine.currency
    return { ...next, mine }
  }),
  back: onItems((w) => ({ ...w, screen: 'form', open: null })),
  typeItem: onItems((w) => {
    const items = shown(w)
    const lineItems = items.lineItems.map((l, i) => (i === 0 ? { ...l, lineTotal: '30' } : l))
    return { ...setItems(w, { ...items, lineItems }), itemsReadIn: w.itemsReadIn ?? items.currency }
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
  discard: onForm((w) => (w.state.session.showRestored ? { ...run(w, { type: 'discard', blank: { ...BLANK(), clientId: `id-${w.ids + 1}` } }), picked: null, mine: {}, ids: w.ids + 1, confirmed: false } : null)),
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
  const relabels = ['chooseGBP', 'chooseEUR', 'chooseJPY', 'useReceiptValues', 'itemise', 'undo', 'keepFiguresCurrency', 'discard', 'reopen']
  // (A scan that reads a total puts the receipt's own figure there, with its currency, unless the figure is theirs.)
  const ownTotal = name.startsWith('scan') && !['scanNoTotal', 'scanNothing', 'scanFails'].includes(name) && !session.changed.has('amount')
  if (!relabels.includes(name) && !ownTotal && before.state.draft.amount.trim() !== '' && draft.amount === before.state.draft.amount) {
    expect(draft.currency, 'the currency of a figure already there').toBe(before.state.draft.currency)
  }

  // (3) Choosing another currency than the figures' asks which was meant (the question stands until answered, or the currency goes back).
  const figures = draft.figures
  if (name.startsWith('choose') && figures && draft.currency !== before.state.draft.currency) {
    expect(!!pendingFigures(draft), 'a chosen currency that is not the figures\' is asked about').toBe(draft.currency !== figures.currency)
  }
  // (3) A receipt's own number never stands under another currency without the question.
  if (name.startsWith('scan') && figures?.scanned && Number(draft.amount) === figures.total && draft.currency !== figures.currency) {
    expect(pendingFigures(draft), 'the receipt\'s number under another currency, unasked').not.toBeNull()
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
  asked: () => after(world(), 'scan', 'chooseGBP'),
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

/** Three events from each start. `EDITOR_TABLE_DEPTH=4` for the longer run (over a million sequences). */
const DEPTH = Number((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.EDITOR_TABLE_DEPTH ?? 3)

describe('the expense editor keeps its rules in every order of events', () => {
  it.each(Object.keys(STARTS))('%s: every pair and every three events', (start) => {
    const found: Found[] = []
    const count = { sequences: 0 }
    walk(STARTS[start](), DEPTH, [start], found, count)
    expect(found.slice(0, 20)).toEqual([])
    expect(count.sequences).toBeGreaterThan(50)
  }, 300_000)
})

describe('named sequences', () => {
  /** The follow-up to the live fix saved a scanned ¥2,000 as £2,000 after the currency was moved away, items typed, moved again and moved back. */
  it('moving the currency twice with items typed in between, then back, never turns the scanned ¥2,000 into £2,000 unasked', () => {
    const w = after(world(), 'scan', 'chooseGBP', 'keepFiguresCurrency', 'itemise', 'typeItem', 'back')
    for (const path of [['chooseEUR', 'chooseGBP'], ['chooseGBP', 'chooseEUR', 'chooseGBP']]) {
      const moved = after(w, ...path)
      expect(EVENTS.save(moved), 'saved while the question stands').toBeNull()
      expect(after(moved, 'itemise').screen, 'the items open only once answered').toBe('form')
    }
  })
})
