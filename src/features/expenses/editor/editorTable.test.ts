/**
 * The expense editor as a table: every event the screens offer, in every order, from each way the editor can be opened. The steps are the real ones
 * (editorState, which holds the items too); what the component does around them (the picked file, which screen is up, the save) is mirrored here. After
 * every event the rules are checked, and `save` checks them on what would be written.
 *
 * Exhaustive to `DEPTH` events: a state already explored at least as deeply is not explored again (the same state has the same futures, and every rule reads
 * only the state before, the state after and the event), and its sequences are counted.
 */
import { describe, expect, it } from 'vitest'
import type { ReceiptParseResult } from '../../../shared/contracts/receiptParseResult'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import { toMinorUnits, fromMinorUnits, formatMoneyMinor } from '../../../lib/money'
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { step, newSession, hasItems, type EditorEvent, type EditorState } from './editorState'
import { heldOf } from './heldMoney'
import { currencyQuestion, pendingCurrency, agreement, type AnswerId, type Question } from './readCurrency'
import { emptyWizardDraft, draftFromExpense, hasDraftContent, type ExpenseWizardDraft } from './wizardState'
import { buildExpensePayload, buildItemizedExpensePayload, buildItemizedHeaderEditPayload, buildSplitRows } from './expenseSavePayload'
import { draftAmountMajor, validateForm } from './expenseFormLogic'
import { stillOffered } from './mergeScan'
import {
  adjustmentProblems,
  addLineItem,
  buildSaveLines,
  draftTotalMinor,
  emptyItemizedDraft,
  fromExpenseLineItems,
  itemsInCurrency,
  removeLineItem,
  restoreLineItem,
  setLineAmount,
  validateDraftLines,
  type ItemizedDraft,
} from '../itemized/itemizedState'

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

/** Which field the person holds, and what they left in it. */
type Mine = Partial<Pick<ExpenseWizardDraft, 'amount' | 'currency' | 'description' | 'paymentDate' | 'paidBy'>>

interface World {
  state: EditorState
  /** A new file picked on the form, not uploaded yet. */
  picked: string | null
  screen: 'form' | 'items'
  editing: ExpenseWithDetails | null
  /** A saved expense's items as the items screen was opened: "Discard" goes back to them. */
  atOpen: ItemizedDraft | undefined
  mine: Mine
  /** "JPY>GBP": every "keep the numbers" the person has answered. */
  confirmed: string[]
  scans: number
  ids: number
  saved: boolean
}

const BLANK = (): ExpenseWizardDraft => ({ ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['u1', 'u2'] }), clientId: 'id-0' })

/** The receipt a path belongs to: `photo-3` is scan 3's. */
const scanOf = (path: string | null) => path?.split('-')[1] ?? null

interface ScanShape { total?: boolean; shop?: boolean; currency?: boolean; date?: boolean; items?: boolean; pennies?: boolean }
function scanEvent(w: World, shape: ScanShape): EditorEvent {
  const n = w.scans + 1
  const has = { total: true, shop: true, currency: true, date: true, items: true, ...shape }
  // Each line's name carries the currency it was read in.
  const line = (name: string, total: number, code: string) => ({ name_original: `scan${n} ${name} [${code}]`, name_english: null, quantity: 1, unit_price: total, line_total: total, discounts: [], printed_field: 'both' })
  const receipt = {
    vendor_name: has.shop ? `Shop ${n}` : null,
    currency: has.currency ? (shape.pennies ? 'GBP' : 'JPY') : '',
    total: has.total ? (shape.pennies ? 14.25 : 2000) : 0,
    subtotal: null,
    tip: shape.pennies ? 1.5 : null,
    rounding_adjustment: null,
    tax: [],
    discounts: [],
    service_charge: null,
    // The penny receipt has a line that yen cannot hold without becoming nothing.
    line_items: has.items ? (shape.pennies ? [line('Bun', 12.35, 'GBP'), line('Sauce', 0.4, 'GBP')] : [line('Ramen', 2000, 'JPY')]) : [],
  } as unknown as ReceiptParseResult
  // A receipt with items but no currency cannot be read into items at all: the contract always gives one there.
  if (!has.currency) receipt.line_items = []
  const parsed = { scanNumber: n, vendor_name: receipt.vendor_name ?? '', total: receipt.total, currency: receipt.currency, receipt_date: has.date ? '2026-02-14' : '', expense_category: 'food' } as unknown as ParsedReceiptData
  return { type: 'scan', parsed, receipt, path: `photo-${n}`, blank: BLANK(), newId: `id-${w.ids + 1}` }
}

const draftOf = (w: World) => w.state.draft
const lineCount = (w: World) => w.state.session.scan?.receipt?.line_items.length ?? 0
/** The step "how to split it": both ways are offered, and nothing else saves from the form. */
const choiceShown = (w: World) => !w.editing && !!w.state.session.scan && lineCount(w) > 0 && !w.state.session.itemiseDismissed && !draftOf(w).figures?.aside
/** The amount and currency of a saved receipt are locked while it is split by its items. */
const locked = (w: World) => !!w.editing && w.editing.line_items.length > 0 && draftOf(w).splitMode === 'itemized'
const questionOf = (w: World): Question | null => currencyQuestion(draftOf(w), { claimedItems: w.editing?.claims.length ?? 0 })
const shownItems = (w: World) => itemsInCurrency(draftOf(w).items ?? emptyItemizedDraft(draftOf(w).currency), draftOf(w).currency)

/** One step of the form. */
const run = (w: World, event: EditorEvent): World => {
  const next = step(w.state, event)
  return next.draft === w.state.draft && next.session === w.state.session ? w : { ...w, state: { draft: next.draft, session: next.session } }
}

/** The only way from the form into the items screen. */
function openItems(w: World): World {
  // With the question standing, a tap only goes to it.
  if (pendingCurrency(draftOf(w))) return w
  const next = step(w.state, { type: 'openItems' })
  const after: World = { ...w, state: { draft: next.draft, session: next.session } }
  return next.opened ? { ...after, screen: 'items', atOpen: next.draft.items } : after
}

// ---------------------------------------------------------------------------
// The events. Each returns null where the screens do not offer it.
// ---------------------------------------------------------------------------

type Apply = (w: World) => World | null
const onForm = (f: Apply): Apply => (w) => (w.screen === 'form' && !w.saved ? f(w) : null)
const onItems = (f: Apply): Apply => (w) => (w.screen === 'items' && !w.saved ? f(w) : null)
const edit = (patch: Partial<ExpenseWizardDraft>, mine: Mine = {}): Apply =>
  onForm((w) => {
    if (('amount' in patch || 'currency' in patch) && locked(w)) return null
    const next = run(w, { type: 'edit', patch })
    return { ...next, mine: { ...w.mine, ...mine } }
  })
const type = (amount: string) => edit({ amount }, { amount })
const choose = (currency: string): Apply =>
  onForm((w) => {
    const after = edit({ currency }, { currency })(w)
    if (!after) return null
    // Where the decimals differ the box is rewritten from the held number (the number itself is checked below).
    return after.mine.amount === undefined ? after : { ...after, mine: { ...after.mine, amount: draftOf(after).amount } }
  })
/** Scanning is offered to a new expense only. The screens offer it with no receipt attached; the table tries it with one too. */
const scanned = (shape: ScanShape): Apply =>
  onForm((w) => {
    if (w.editing) return null
    const after = run(w, scanEvent(w, shape))
    const mine = { ...after.mine }
    if (mine.amount !== undefined) mine.amount = draftOf(after).amount
    return { ...after, mine, picked: null, scans: w.scans + 1, ids: w.ids + 1 }
  })

const answer = (id: AnswerId, agreed: boolean): Apply =>
  onForm((w) => {
    const a = questionOf(w)?.answers.find((x) => x.id === id)
    if (!a || a.unavailable || (!agreed && a.changes.length === 0 && id === 'keepNumbers')) return null
    const before = draftOf(w)
    const next = run(w, { type: 'answer', id, agreed: agreed ? agreement(a.changes) : undefined })
    if (a.changes.length > 0 && !agreed) {
      expect(next, 'rounded without being agreed to').toBe(w)
      return next
    }
    // The words on the button are what the answer does: its amount, in its currency.
    const d = draftOf(next)
    const box = heldOf(d.amount, d.money, d.currency)
    if (box.minor !== null && box.currency === d.currency) expect(a.label, 'the answer states the amount it leaves').toContain(formatMoneyMinor(box.minor, d.currency))
    expect(pendingCurrency(d)?.kind ?? null, 'an answer answers').not.toBe('figures')
    const confirmed = id === 'keepNumbers' ? [...new Set([...w.confirmed, `${questionOf(w)!.from}>${before.currency}`])] : w.confirmed
    const mine = { ...next.mine }
    if (id !== 'useTyped') {
      delete mine.amount
      delete mine.currency
    }
    return { ...next, mine, confirmed }
  })

/** A typed line: its name carries the currency its price was typed in. */
const priced = (items: ItemizedDraft, at: number, total: string): ItemizedDraft => {
  const line = items.lineItems[at]
  const next = setLineAmount(items, line.lineNumber, 'lineTotal', total)
  return line.existingLineItemId || /\[[A-Z]{3}\]/.test(line.nameOriginal)
    ? next
    : { ...next, lineItems: next.lineItems.map((l, i) => (i === at ? { ...l, nameOriginal: `typed [${items.currency}]` } : l)) }
}
const editItems = (w: World, items: ItemizedDraft): World => run(w, { type: 'items', items })

function save(w: World): World | null {
  const draft = draftOf(w)
  // Nothing saves until the currency question is answered.
  if (pendingCurrency(draft)) return null
  const receipt = w.picked ?? draft.receiptPath
  let expense: { amount?: number; currency?: string; receipt_url: string | null }
  if (w.screen === 'items') {
    const items = shownItems(w)
    if (validateDraftLines(items).length > 0 || adjustmentProblems(items).length > 0 || draftTotalMinor(items) <= 0) return null
    if (!draft.paidBy || !(draft.description.trim() || draft.vendorName)) return null
    const { lines, totalMinor } = buildSaveLines(items)
    expense = buildItemizedExpensePayload(draft, { currency: items.currency, totalMajor: fromMinorUnits(totalMinor, items.currency), lineItems: lines }, null, draft.participantIds, receipt)
    // (a) the items are in the expense's currency and add up to its total.
    expect(expense.currency, 'items saved in the currency they were shown in').toBe(items.currency)
    expect(expense.currency, 'the items are in the form\'s currency').toBe(draft.currency)
    expect(lines.reduce((sum, l) => sum + toMinorUnits(l.total_amount, items.currency), 0), 'the lines add up').toBe(toMinorUnits(expense.amount!, items.currency))
    // (c) what the screen states (total, count) is what is saved.
    expect(toMinorUnits(expense.amount!, items.currency), 'the total on the items screen is saved').toBe(draftTotalMinor(items))
    expect(lines.length, 'the items on the screen are the ones saved').toBe(items.lineItems.length)
    // (e) no line is saved under a currency the person did not agree to.
    for (const line of lines) {
      const read = line.name_original.match(/\[([A-Z]{3})\]/)?.[1] ?? (line.name_original.startsWith('Saved') ? w.editing?.currency : undefined)
      if (read && read !== expense.currency) expect(reaches(w.confirmed, read, expense.currency!), `an item read in ${read} saved as ${expense.currency} without being asked`).toBe(true)
    }
  } else {
    if (choiceShown(w) || !validateForm(draft, { title: true, amount: true }).canSubmit) return null
    if (w.editing && w.editing.line_items.length > 0 && draft.splitMode === 'itemized') {
      if (draft.currency !== w.editing.currency) return null
      expense = buildItemizedHeaderEditPayload(draft, receipt)
    } else {
      const amount = draftAmountMajor(draft)
      expense = buildExpensePayload(draft, amount, receipt, null)
      // (c) what the box says, read in the currency beside it, is what is saved.
      const box = parseMoneyInput(draft.amount, draft.currency)
      expect([box.ok && box.value, draft.currency], 'the amount and currency on the form are saved').toEqual([expense.amount, expense.currency])
      if (draft.splitMode === 'custom') {
        const shares = buildSplitRows(draft, amount, { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null })
        expect(shares.reduce((sum, s) => sum + toMinorUnits(s.amount, draft.currency), 0), 'the shares add up').toBe(toMinorUnits(amount, draft.currency))
      }
    }
  }
  expect(expense.receipt_url, 'the receipt shown is the one saved').toBe(receipt)
  return { ...w, saved: true }
}

function reaches(pairs: string[], from: string, to: string, seen = new Set<string>()): boolean {
  if (from === to) return true
  seen.add(from)
  return pairs.some((p) => p.startsWith(`${from}>`) && !seen.has(p.slice(4)) && reaches(pairs, p.slice(4), to, seen))
}

const EVENTS: Record<string, Apply> = {
  typeAmount: type('20'),
  typeFraction: type('12.50'),
  typeComma: type('1,234'),
  emptyAmount: type(''),
  typeTitle: edit({ description: 'Our dinner' }, { description: 'Our dinner' }),
  emptyTitle: edit({ description: '' }, { description: '' }),
  chooseGBP: choose('GBP'),
  chooseEUR: choose('EUR'),
  chooseJPY: choose('JPY'),
  setPayer: edit({ paidBy: 'u2' }, { paidBy: 'u2' }),
  setDate: edit({ paymentDate: '2026-02-20' }, { paymentDate: '2026-02-20' }),
  splitShares: edit({ splitMode: 'shares', splitEntries: [{ userId: 'u1', value: '2' }, { userId: 'u2', value: '1' }] }),
  splitCustom: onForm((w) => edit({ splitMode: 'custom', splitEntries: [{ userId: 'u1', value: '' }, { userId: 'u2', value: '' }] })(w)),
  typeShares: onForm((w) => (draftOf(w).splitMode === 'custom' ? run(w, { type: 'edit', patch: { splitEntries: [{ userId: 'u1', value: '6.25' }, { userId: 'u2', value: '6.25' }] } }) : null)),
  /** Leaving "Itemised" is refused once anybody has claimed an item. */
  splitEqual: onForm((w) => (draftOf(w).splitMode === 'equal' || (locked(w) && w.editing!.claims.length > 0) ? null : run(w, { type: 'edit', patch: { splitMode: 'equal', splitEntries: [] } }))),
  scan: scanned({}),
  scanPennies: scanned({ pennies: true }),
  scanNoTotal: scanned({ total: false }),
  scanNoShop: scanned({ shop: false }),
  scanNoCurrency: scanned({ currency: false }),
  scanNoItems: scanned({ items: false }),
  scanNothing: scanned({ total: false, shop: false, currency: false, date: false, items: false }),
  /** "Enter it yourself instead" after a scan failed, or "Just attach it": also the second attachment. */
  scanFails: onForm((w) => (w.editing ? null : { ...run(w, { type: 'attachUnread', path: `photo-u${w.scans + 1}` }), picked: null, scans: w.scans + 1 })),
  replacePhoto: onForm((w) => ({ ...run(w, { type: 'pickFile' }), picked: `photo-p${w.scans + 1}`, scans: w.scans + 1 })),
  removePickedPhoto: onForm((w) => (w.picked ? { ...w, picked: null } : null)),
  removePhoto: onForm((w) => (!w.picked && draftOf(w).receiptPath ? run(w, { type: 'removeReceipt' }) : null)),
  undoRemove: onForm((w) => (draftOf(w).removed?.items ? { ...run(w, { type: 'undoRemove' }), picked: null } : null)),
  useReceiptValues: onForm((w) => {
    const offer = w.state.session.offer
    if (!offer || locked(w)) return null
    const offered = stillOffered(draftOf(w), offer)
    if (Object.keys(offered).length === 0) return null
    const mine = { ...w.mine }
    for (const k of Object.keys(offered)) delete mine[k as keyof Mine]
    return { ...run(w, { type: 'useReceiptValues' }), mine }
  }),
  justSplit: onForm((w) => (choiceShown(w) ? run(w, { type: 'justSplit' }) : null)),
  itemise: onForm((w) => {
    const after = openItems(w)
    if (after === w) return w
    // Taking the receipt's amount and currency is said on the screen, with Undo.
    if (draftOf(after).amount === draftOf(w).amount && draftOf(after).currency === draftOf(w).currency) return after
    expect(after.state.session.beforeItemise, 'Itemise took values without saying so').not.toBeNull()
    const mine = { ...after.mine }
    delete mine.amount
    delete mine.currency
    return { ...after, mine }
  }),
  keepNumbers: answer('keepNumbers', false),
  confirmRounding: answer('keepNumbers', true),
  useTyped: answer('useTyped', false),
  keepCurrency: answer('keepCurrency', false),
  undoAside: onForm((w) => (draftOf(w).figures?.aside ? run(w, { type: 'undoAside' }) : null)),
  back: onItems((w) => ({ ...(w.editing ? run(w, { type: 'discardItems', items: w.atOpen }) : w), screen: 'form' })),
  typeItem: onItems((w) => (shownItems(w).lineItems.length ? editItems(w, priced(shownItems(w), 0, '30')) : null)),
  typeItemFraction: onItems((w) => (shownItems(w).lineItems.length ? editItems(w, priced(shownItems(w), 0, '12.50')) : null)),
  /** A unit price with no line total. */
  priceOnly: onItems((w) => {
    const items = shownItems(w)
    if (items.lineItems.length === 0) return null
    const n = items.lineItems[0].lineNumber
    return editItems(w, setLineAmount(setLineAmount(items, n, 'lineTotal', ''), n, 'unitPrice', '1.50'))
  }),
  addItem: onItems((w) => {
    const items = shownItems(w)
    if (items.lineItems.length > 1) return null
    const next = addLineItem(items)
    return editItems(w, priced(next, next.lineItems.length - 1, '7'))
  }),
  removeItem: onItems((w) => {
    const items = shownItems(w)
    return items.lineItems.length === 0 ? null : editItems(w, removeLineItem(items, items.lineItems[0].lineNumber))
  }),
  undoRemoveItem: onItems((w) => (shownItems(w).removed ? editItems(w, restoreLineItem(shownItems(w))) : null)),
  undoItemise: onItems((w) => {
    if (!w.state.session.beforeItemise) return null
    // Undo goes back over what Itemise took, never over something typed since.
    expect([w.mine.amount, w.mine.currency], 'Undo would overwrite what was typed since').toEqual([undefined, undefined])
    return { ...run(w, { type: 'undoItemise' }), screen: 'form' }
  }),
  discard: onForm((w) => (w.state.session.showRestored ? { ...run(w, { type: 'discard', blank: { ...BLANK(), clientId: `id-${w.ids + 1}` } }), picked: null, mine: {}, ids: w.ids + 1 } : null)),
  undoDiscard: onForm((w) => (w.state.session.discarded ? { ...run(w, { type: 'undoDiscard' }), mine: {} } : null)),
  /** The page is closed and opened again: the draft comes back from storage, what was only known in the sitting does not. */
  reopen: (w) => {
    if (w.editing || w.saved) return null
    const kept = hasDraftContent(draftOf(w))
    const draft = kept ? (JSON.parse(JSON.stringify(draftOf(w))) as ExpenseWizardDraft) : { ...BLANK(), clientId: `id-${w.ids + 1}` }
    return { ...w, state: { draft, session: newSession(kept, null) }, picked: null, screen: 'form', mine: {}, ids: w.ids + 1 }
  },
  save: (w) => (w.saved ? null : save(w)),
}

// ---------------------------------------------------------------------------
// The rules, after every event
// ---------------------------------------------------------------------------

/** The number a box holds, whatever currency it is held in. */
const held = (d: ExpenseWizardDraft) => {
  const h = heldOf(d.amount, d.money, d.currency)
  return h.minor === null ? null : fromMinorUnits(h.minor, h.currency)
}
/** Which items these are: their names and saved ids, in order. */
const who = (items: ItemizedDraft | undefined) => (items?.lineItems ?? []).filter((l) => l.nameOriginal !== '').map((l) => `${l.nameOriginal}#${l.existingLineItemId ?? ''}`)

function check(before: World, after: World, name: string) {
  const { draft, session } = after.state
  const was = draftOf(before)
  const attached = after.picked ?? draft.receiptPath

  // The scan the form holds (its notes, offer and question) is the attached receipt's, and so are any scanned items.
  const scanNumber = (session.scan?.parsed as unknown as { scanNumber?: number } | null)?.scanNumber
  if (session.scan) expect(scanOf(attached), 'a scan held for a receipt that is not attached').toBe(String(scanNumber))
  const fromScan = draft.items?.lineItems.map((l) => l.nameOriginal.match(/^scan(\d+) /)?.[1]).find(Boolean)
  if (fromScan) expect(fromScan, 'items of a receipt that is no longer attached').toBe(scanOf(attached))

  // A number on the form is never scaled by a change of currency: it is the same number until an answer, or the receipt, says another.
  if (name.startsWith('choose') || name === 'reopen' || name.startsWith('undoAside') || name === 'useTyped') {
    if (held(was) !== null && draft.amount !== '' && name !== 'reopen') expect(held(draft), 'the number a box holds').toBe(held(was))
  }
  // A figure already on the form is not turned into another currency except by the person, on screen.
  const relabels = ['chooseGBP', 'chooseEUR', 'chooseJPY', 'useReceiptValues', 'itemise', 'undoItemise', 'keepCurrency', 'discard', 'undoDiscard', 'reopen']
  // (A scan that reads a total puts the receipt's own figure there, with its currency, unless the figure is theirs.)
  const ownTotal = name.startsWith('scan') && !['scanNoTotal', 'scanNothing', 'scanFails'].includes(name) && !session.changed.has('amount')
  if (!relabels.includes(name) && !ownTotal && was.amount.trim() !== '' && draft.amount === was.amount) {
    expect(draft.currency, 'the currency of a figure already there').toBe(was.currency)
  }

  // Choosing another currency than the figures' asks which was meant; a number the currency cannot hold is asked about too.
  const figures = draft.figures
  if (name.startsWith('choose') && draft.currency !== was.currency) {
    if (figures && !figures.aside) expect(pendingCurrency(draft)?.kind === 'figures', 'a chosen currency that is not the figures\' is asked about').toBe(draft.currency !== figures.currency)
    const box = heldOf(draft.amount, draft.money, draft.currency)
    if (box.minor !== null && box.currency !== draft.currency) expect(pendingCurrency(draft), 'a number held in another currency is asked about').not.toBeNull()
  }
  // A receipt's own number never stands under another currency without the question.
  if (name.startsWith('scan') && figures?.scanned && held(draft) === figures.total && draft.currency !== figures.currency) {
    expect(pendingCurrency(draft), 'the receipt\'s number under another currency, unasked').not.toBeNull()
  }
  const question = questionOf(after)
  if (question) {
    // Nothing is ever asked about nothing (a price with no line total is not a figure).
    expect([question.text, ...question.answers.map((a) => a.label)].join(' '), 'a question about 0').not.toMatch(/[£€¥]0(\.00)?(?![\d.])/)
    expect(question.answers.length).toBeGreaterThanOrEqual(2)
    expect(question.answers.length).toBeLessThanOrEqual(3)
    for (const a of question.answers) if (!a.unavailable) expect(a.label, 'an answer says an amount').toMatch(/— .*\d/)
  }

  // (b) A scan empties nothing, and changes nothing the receipt did not give (restored values included).
  if (name.startsWith('scan') && name !== 'scanFails') {
    for (const field of ['amount', 'description', 'vendorName'] as const) if (was[field] !== '') expect(draft[field], `a scan emptied the ${field}`).not.toBe('')
    if (name === 'scanNoTotal' || name === 'scanNothing') expect(held(draft), 'no total, so no new number').toBe(held(was))
    if (name === 'scanNothing') expect([draft.paymentDate, draft.currency, draft.vendorName], 'nothing read, nothing changed').toEqual([was.paymentDate, was.currency, was.vendorName])
    if ((name === 'scanNothing' || name === 'scanNoShop') && was.description !== '') expect(draft.description, 'no shop, so the title stays').toBe(was.description)
  }
  // (b) What the person typed or emptied is still there.
  for (const [field, value] of Object.entries(after.mine)) expect(draft[field as keyof Mine], `their ${field}`).toBe(value)

  // Items never vanish: each event that takes them off keeps them where Undo finds them.
  if (hasItems(was.items) && name !== 'removeItem' && name !== 'save') {
    const now = who(draft.items)
    const gone = who(was.items).filter((id) => !now.includes(id))
    if (gone.length > 0) {
      const inUndo = who(draft.removed?.items)
      // "Discard" on a saved receipt's item edits, and on a restored draft, say so themselves.
      const ok = gone.every((id) => inUndo.includes(id)) || (name === 'back' && !!after.editing) || (name === 'discard' && !!session.discarded)
      expect(ok, `items dropped by ${name} with no way back: ${gone.join(', ')}`).toBe(true)
    }
  }
  // Undo puts back the same items, in the same order, with the same ids.
  if (name === 'undoRemove') expect(who(draft.items), 'Undo restores the items').toEqual(who(was.removed!.items))
  if (name === 'useTyped' || name === 'undoAside') expect(draft.items, 'left aside, not changed').toEqual(was.items)
  if (name === 'undoRemoveItem') {
    const stack = was.items!.removed!
    const last = stack[stack.length - 1]
    const back = draft.items!.lineItems[last.at]
    expect([back.nameOriginal, back.existingLineItemId, draft.items!.lineItems.length], 'the item is back where it was').toEqual([last.line.nameOriginal, last.line.existingLineItemId, was.items!.lineItems.length + 1])
  }
  // Items are never left out of an expense people have claimed from.
  if ((after.editing?.claims.length ?? 0) > 0) expect(figures?.aside ?? false, 'claimed items left out').toBe(false)

  // The step after a scan has two ways on, and both lead somewhere: the items (or the question), or the plain form with its "Add".
  if (choiceShown(after) && after.screen === 'form' && !pendingCurrency(draft)) {
    const items = step(after.state, { type: 'openItems' })
    expect(items.opened || !!pendingCurrency(items.draft), 'Itemise goes to the items or asks').toBe(true)
    expect(choiceShown({ ...after, state: step(after.state, { type: 'justSplit' }) }), 'splitting the total brings "Add"').toBe(false)
  }

  // (d) One id per expense: a new one only for a fresh form, or a scan read over a restored form nobody touched.
  if (draft.clientId !== was.clientId) {
    const fresh = name === 'discard' || name === 'undoDiscard' || (name === 'reopen' && !hasDraftContent(was))
    const rescan = name.startsWith('scan') && before.state.session.restored && !before.state.session.editedHere
    expect(fresh || rescan, 'the client id changed').toBe(true)
  }
}

// ---------------------------------------------------------------------------
// Where the editor starts
// ---------------------------------------------------------------------------

const world = (draft = BLANK(), over: Partial<World> = {}): World => ({
  state: { draft, session: newSession(false, null) }, picked: null, screen: 'form', editing: null, atOpen: undefined, mine: {}, confirmed: [], scans: 0, ids: 0, saved: false, ...over,
})
const after = (w: World, ...names: string[]) => names.reduce((v, n) => {
  const next = EVENTS[n](v)
  if (!next) throw new Error(`${n} is not offered here`)
  check(v, next, n)
  return next
}, w)

const savedExpense = (lines: boolean, claimed = false) =>
  ({
    id: 'id-0', description: 'Saved dinner', vendor_name: null, amount: 3000, currency: 'JPY', payment_date: '2026-02-01', category: 'food', participant_ids: ['u1', 'u2'],
    receipt_url: null, paid_by: 'u1', splits: [], claims: claimed ? [{ line_item_id: 'l1', user_id: 'u2', quantity_claimed: 1 }] : [], rate_source: null, fx_rate: null,
    line_items: lines ? [{ id: 'l1', line_number: 1, name_original: 'Saved ramen', name_english: null, quantity: 1, unit_price: 3000, subtotal: 3000, tax_amount: 0, service_amount: 0, total_amount: 3000 }] : [],
  }) as unknown as ExpenseWithDetails
const editWorld = (lines: boolean, claimed = false) => {
  const e = savedExpense(lines, claimed)
  const draft: ExpenseWizardDraft = {
    ...draftFromExpense(e, ['u1', 'u2']),
    ...(lines && { figures: { currency: e.currency, total: e.amount, scanned: false }, items: fromExpenseLineItems(e.line_items, e.currency, { printedTotalMajor: e.amount }) }),
  }
  return world(draft, { editing: e, state: { draft, session: newSession(false, null, e.claims.length) } })
}

const restored = (): World => {
  const draft = { ...BLANK(), amount: '55.20', description: 'Lift passes' }
  return world(draft, { state: { draft, session: newSession(true, null) } })
}

const STARTS: Record<string, () => World> = {
  blank: () => world(),
  typed: () => after(world(), 'typeAmount', 'typeTitle'),
  scanned: () => after(world(), 'typeAmount', 'scan'),
  pennies: () => after(world(), 'scanPennies', 'chooseJPY'),
  itemising: () => after(world(), 'scan', 'itemise'),
  tookAndLeft: () => after(world(), 'typeAmount', 'scan', 'itemise', 'back'),
  restored,
  restoredScan: () => after(world(), 'scan', 'itemise', 'back', 'reopen'),
  asked: () => after(world(), 'scan', 'chooseGBP'),
  retyped: () => after(world(), 'scan', 'chooseGBP', 'typeAmount'),
  savedItemised: () => editWorld(true),
  savedClaimed: () => editWorld(true, true),
  savedPlain: () => editWorld(false),
}

const key = (w: World) => JSON.stringify(w, (_k, v: unknown) => (v instanceof Set ? [...v].sort() : v))

interface Walk { found: Array<{ sequence: string[]; rule: string }>; seen: Map<string, number> }
/** How many sequences of at most `depth` events leave this state (each one checked). */
function walk(start: World, depth: number, path: string[], out: Walk): number {
  const memo = depth > 1 ? `${depth}:${key(start)}` : ''
  const known = out.seen.get(memo)
  if (known !== undefined) return known
  let count = 0
  const failures = out.found.length
  for (const name of Object.keys(EVENTS)) {
    let next: World | null
    try {
      next = EVENTS[name](start)
      if (!next) continue
      check(start, next, name)
    } catch (err) {
      out.found.push({ sequence: [...path, name], rule: (err as Error).message.split('\n')[0] })
      continue
    }
    count++
    if (depth > 1) count += walk(next, depth - 1, [...path, name], out)
  }
  if (memo && out.found.length === failures) out.seen.set(memo, count)
  return count
}

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
/** Three events from each start in the normal run. `npm run test:editor-table` goes to four. */
const DEPTH = Number(env.EDITOR_TABLE_DEPTH ?? 3)

describe('the expense editor keeps its rules in every order of events', () => {
  it.each(Object.keys(STARTS))('%s: every order of events', (start) => {
    const out: Walk = { found: [], seen: new Map() }
    const sequences = walk(STARTS[start](), DEPTH, [start], out)
    // The shortest sequence for each broken rule.
    const rules = new Map<string, string>()
    for (const f of [...out.found].sort((a, b) => a.sequence.length - b.sequence.length)) if (!rules.has(f.rule)) rules.set(f.rule, f.sequence.join(' > '))
    expect([...rules]).toEqual([])
    expect(sequences).toBeGreaterThan(50)
    if (env.EDITOR_TABLE_COUNT) process.stdout.write(`table ${start} ${sequences} sequences, ${Object.keys(EVENTS).length} events\n`)
  }, 900_000)
})

// ---------------------------------------------------------------------------
// The faults that have been found, each by name (all reachable in the table: the same events from the same starts)
// ---------------------------------------------------------------------------

const answers = (w: World) => questionOf(w)?.answers.map((a) => a.label)

describe('named sequences', () => {
  it('a scanned ¥2,000 with items, pounds chosen by hand, then Itemise: asks', () => {
    const w = after(world(), 'scan', 'chooseGBP')
    expect(answers(w)).toEqual(['The receipt is in pounds: keep the numbers — £2,000.00', 'Keep it in yen — ¥2,000'])
    expect(after(w, 'itemise').screen).toBe('form')
    expect(EVENTS.save(w)).toBeNull()
  })

  it('type an amount, scan yen, remove or replace the photo, Itemise: the old items are gone', () => {
    for (const off of ['removePhoto', 'replacePhoto']) {
      const w = after(world(), 'typeAmount', 'scan', off, 'itemise')
      expect(w.screen).toBe('items')
      expect(shownItems(w)).toMatchObject({ currency: 'GBP' })
      expect(draftTotalMinor(shownItems(w))).toBe(0)
    }
  })

  it('a scan with no total or shop leaves a restored amount and title', () => {
    const w = after(restored(), 'scanNothing')
    expect([draftOf(w).amount, draftOf(w).description]).toEqual(['55.20', 'Lift passes'])
  })

  it('"Use what I typed" twice with items typed in between, then back to yen or Undo: the ¥2,000 is never £2,000 unasked', () => {
    const start = after(world(), 'scan', 'chooseGBP', 'typeAmount')
    expect(answers(start)).toEqual(['The receipt is in pounds: keep the numbers — £2,000.00', 'Use what I typed — £20.00, without the 1 item', 'Keep it in yen — ¥2,000'])
    const aside = after(start, 'useTyped')
    expect(questionOf(aside)).toBeNull()
    // Wanting the items again asks again: there is no way to a blank items screen to type over them.
    const again = after(aside, 'itemise')
    expect([again.screen, questionOf(again)?.answers.length]).toEqual(['form', 3])
    const twice = after(again, 'useTyped', 'chooseEUR', 'chooseGBP')
    for (const w of [after(twice, 'undoAside'), after(twice, 'chooseJPY'), after(twice, 'chooseJPY', 'chooseGBP'), twice]) {
      const items = after(w, 'itemise')
      if (items.screen !== 'items') expect(EVENTS.save(items), 'saved while the question stands').toBeNull()
      else expect(shownItems(items).currency).toBe('JPY')
    }
  })

  it('saved yen items, split switched away, currency changed, back to Itemised: asks, and discarding the item edits asks again', () => {
    const w = editWorld(true)
    const moved = after(w, 'splitEqual', 'chooseGBP')
    expect(answers(moved)).toEqual(['The items are in pounds: keep the numbers — £3,000.00', 'Keep it in yen — ¥3,000'])
    expect(after(moved, 'itemise').screen).toBe('form')
    const kept = after(moved, 'keepCurrency', 'itemise')
    expect(shownItems(kept).currency).toBe('JPY')
  })

  it('Undo after Itemise forgets no later typing and no later currency choice', () => {
    for (const later of ['chooseEUR', 'typeAmount']) {
      const w = after(world(), 'typeFraction', 'scan', 'itemise', 'back', later)
      expect(w.state.session.beforeItemise).toBeNull()
    }
  })

  it('a typed comma amount keeps its number under each currency', () => {
    for (const code of ['chooseGBP', 'chooseEUR', 'chooseJPY']) {
      const w = after(world(), 'chooseJPY', 'typeComma', code)
      expect(held(draftOf(w))).toBe(1234)
      expect(questionOf(w)).toBeNull()
    }
  })

  it('pennies into yen: what rounds is listed and agreed to, and a line that would become nothing is refused', () => {
    const w = after(world(), 'scanPennies', 'chooseJPY')
    const keep = questionOf(w)!.answers[0]
    expect(keep.unavailable).toContain('Rounding would leave an item at nothing')
    expect(EVENTS.confirmRounding(w)).toBeNull()
    const typed = after(world(), 'typeFraction', 'chooseJPY')
    expect(questionOf(typed)?.answers.map((a) => a.label)).toEqual(['The amount is in yen: keep the numbers — ¥13', 'Keep it in pounds — £12.50'])
    expect(draftOf(after(typed, 'keepNumbers')).currency).toBe('JPY')
    expect(questionOf(after(typed, 'keepNumbers'))).not.toBeNull()
    expect(draftOf(after(typed, 'confirmRounding')).amount).toBe('13')
  })

  it('claimed items are never left out: the currency is locked and the split cannot be left', () => {
    const w = editWorld(true, true)
    expect(EVENTS.splitEqual(w)).toBeNull()
    expect(EVENTS.chooseGBP({ ...w, screen: 'form' })).toBeNull()
  })
})
