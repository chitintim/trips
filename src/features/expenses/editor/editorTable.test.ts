/**
 * The expense editor as a table: every event the screens offer, in every order, from each way the editor can be opened. The steps, the opening states,
 * which screen is up, what closing does and what is stored are the real ones (editorState); what the component does around them (the writes themselves) is
 * pinned in editorComponent.test.tsx. After every event the rules are checked, and `save` checks them on what would be written.
 *
 * Exhaustive to `DEPTH` events: a state already explored at least as deeply is not explored again (the same state has the same futures, and every rule reads
 * only the state before, the state after and the event), and its sequences are counted.
 */
import { describe, expect, it, vi } from 'vitest'
import type { ReceiptParseResult } from '../../../shared/contracts/receiptParseResult'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import { toMinorUnits, fromMinorUnits, formatMoneyMinor } from '../../../lib/money'
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import {
  step, keepable, hasItems, backDiscards, splitLocked, peopleAtMeal, openingDraft, openingSession, storedDraft, closeAsks, shownItems, choiceShown, itemsLimits, formSavePath, type EditorEvent, type EditorState,
} from './editorState'
import { heldOf, isAmbiguous, askedOf, canonicalText, type Held } from './heldMoney'
import { amountChoices, readingsSentence } from './amountChoices'
import { currencyQuestion, pendingCurrency, agreement, CURRENCY_FIRST, type AnswerId, type Question } from './readCurrency'
import { emptyWizardDraft, hasDraftContent, type ExpenseWizardDraft } from './wizardState'
import { buildExpensePayload, buildItemizedExpensePayload, buildItemizedHeaderEditPayload, buildSplitRows } from './expenseSavePayload'
import { draftAmountMajor, validateForm, pickEditorScreen } from './expenseFormLogic'
import { asSeen, itemisedPeople, nobodyChosen, onTrip, allowedPeople, retainedPeople, savedPeople, refusedPeople } from './people'
import { participantSelectionChanged } from './wizardState'
import { rebase, changedOnly, moneyKey, keptLine } from './rebase'
import { checkReceiptSave, checkSplitSave, clearedUnsaid, differsFromSaid, type ReceiptWrite, type Snapshot } from './saveCheck'
import { CURRENCY_LIST } from '../lib/currencyList'
import { stillOffered } from './mergeScan'
import { openingCurrency, currencyChips } from './opening'
import { moneyBack, fromNewAmount } from './moneyBack'
import { replayDifference, type Sent, type StoredExpense } from './replay'
import { keepExpense, listKept, removeKept, KEPT_LIMIT } from '../lib/keptExpenses'
import { purgeExpiredDrafts } from '../../../lib/forms/useFormDraft'
import { everyoneGoing, lastTime, notThereOn, leaveOutPatch, partOfItPatch, stepShares, type AskedAbout } from './whoWasThere'
import {
  adjustmentProblems,
  addLineItem,
  buildSaveLines,
  computeDraftReconciliation,
  draftTotalMinor,
  emptyItemizedDraft,
  removeLineItem,
  restoreLineItem,
  answerBox,
  computeDraftLines,
  setLineAmount,
  validateDraftLines,
  type ItemizedDraft,
} from '../itemized/itemizedState'

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

/** Which field the person holds, and what they left in it. */
type Mine = Partial<Pick<ExpenseWizardDraft, 'amount' | 'currency' | 'description' | 'paymentDate' | 'paidBy'>> & {
  /** The custom split's amounts as typed, as numbers. */
  shares?: Array<number | null>
  /** Who they left ticked in "Who was at this meal?". */
  atMeal?: string[]
}

interface World {
  state: EditorState
  editing: ExpenseWithDetails | null
  /** The draft in storage (a new expense's): what a closed tab comes back to. */
  stored: ExpenseWizardDraft | null
  mine: Mine
  /** "JPY>GBP": every "keep the numbers" the person has answered. */
  confirmed: string[]
  scans: number
  ids: number
  /** Who is on the trip now, and whose account has been deleted (they stay on the trip's list, and are offered to nobody new). */
  roster: string[]
  deleted: string[]
  /** People with no record on the trip at all (a saved expense may still name them). */
  former: string[]
  /** Everyone they have unticked by name. */
  unticked: string[]
  /** Saved or closed: nothing more happens. */
  done: boolean
  /** What the database holds under this form's id (an answer may have been lost on the way back). */
  server?: StoredExpense
  /** Written down on the phone; gone only once the database is known to have it. */
  kept?: ExpenseWizardDraft
  /** Just taken off the phone by the person, and offered back by "Undo". */
  removed?: ExpenseWizardDraft
  archived?: boolean
  /** "This was already added as …" is up: what was just sent. */
  asked?: StoredExpense
  frozen?: boolean
  /** The phone has no signal: the screen offers nothing that sends. */
  offline?: boolean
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
  Object.assign(parsed, { v2: { receipt, reconciliation: { reconciled: true } } })
  return { type: 'scan', parsed, receipt, path: `photo-${n}`, blank: BLANK(), newId: `id-${w.ids + 1}` }
}

const draftOf = (w: World) => w.state.draft
const screenOf = (w: World) => w.state.session.screen
/** The amount and currency of a saved receipt are locked while it is split by its items. */
const locked = (w: World) => !!w.editing && w.editing.line_items.length > 0 && draftOf(w).splitMode === 'itemized'
const questionOf = (w: World): Question | null => currencyQuestion(draftOf(w), { claimedItems: w.state.session.claimed })
const itemsOf = (w: World) => shownItems(draftOf(w))

/** One step of the form, and what is then in storage. */
const run = (w: World, event: EditorEvent): World => {
  const next = step(w.state, event)
  if (next.draft === w.state.draft && next.session === w.state.session) return w
  return { ...w, state: { draft: next.draft, session: next.session }, stored: w.editing ? null : storedDraft(next.draft) }
}

/** The only way from the form into the items screen. With the question standing, a tap only goes to it. */
const openItems = (w: World): World => (pendingCurrency(draftOf(w)) ? w : run(w, { type: 'openItems' }))

// ---------------------------------------------------------------------------
// The events. Each returns null where the screens do not offer it.
// ---------------------------------------------------------------------------

type Apply = (w: World) => World | null
const onForm = (f: Apply): Apply => (w) => (screenOf(w) === 'form' && !w.done ? f(w) : null)
const onItems = (f: Apply): Apply => (w) => (screenOf(w) === 'items' && !w.done ? f(w) : null)
const edit = (patch: Partial<ExpenseWizardDraft>, mine: Mine = {}): Apply =>
  onForm((w) => {
    if (('amount' in patch || 'currency' in patch) && locked(w)) return null
    const next = run(w, { type: 'edit', patch })
    return { ...next, mine: { ...w.mine, ...mine } }
  })
/** A way of splitting, where the screen offers it: choosing it changes how the expense is split. */
const split = (patch: Partial<ExpenseWizardDraft>): Apply =>
  onForm((w) => {
    if (splitLocked(draftOf(w), w.state.session.claimed)) return null
    const next = edit(patch)(w)!
    expect(draftOf(next).splitMode, 'an offered split does nothing').toBe(patch.splitMode)
    const mine = { ...next.mine }
    delete mine.shares
    return { ...next, mine }
  })
const type = (amount: string) => edit({ amount }, { amount })
const choose = (currency: string): Apply =>
  onForm((w) => {
    expect(CURRENCY_LIST.map((c) => c.code), 'a currency the picker does not offer').toContain(currency)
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
    return { ...after, mine, scans: w.scans + 1, ids: w.ids + 1 }
  })

const answer = (id: AnswerId, agreed: boolean): Apply =>
  onForm((w) => {
    const a = questionOf(w)?.answers.find((x) => x.id === id)
    if (!a || a.unavailable || (agreed && a.changes.length === 0)) return null
    const before = draftOf(w)
    const next = run(w, { type: 'answer', id, agreed: agreed ? agreement(a.changes) : undefined })
    if (a.changes.length > 0 && !agreed) {
      expect(next, 'rounded without being agreed to').toBe(w)
      return next
    }
    // The words on the button are what the answer does: its amount, in its currency.
    const d = draftOf(next)
    const box = heldOf(d.amount, d.money, d.currency)
    // (With the amount at 0 it is the shares that are in question, and the button states what they come to.)
    if (box.minor !== null && box.minor > 0 && box.currency === d.currency) expect(a.label, 'the answer states the amount it leaves').toContain(formatMoneyMinor(box.minor, d.currency))
    expect(pendingCurrency(d)?.kind ?? null, 'an answer answers').not.toBe('figures')
    const confirmed = id === 'keepNumbers' ? [...new Set([...w.confirmed, `${questionOf(w)!.from}>${before.currency}`])] : w.confirmed
    const mine = { ...next.mine }
    // An answer is the person's: shares they agreed to round, or to put back, are what they are now.
    if (id !== 'useTyped') delete mine.shares
    if (id !== 'useTyped') {
      delete mine.amount
      delete mine.currency
    }
    return { ...next, mine, confirmed }
  })

/** The amount's (or Alex's share's) two readings, and one tap on the card `key`: the screen's own choices and what they send. */
function pick(key: 'round' | 'back', place: 'amount' | 'share'): Apply {
  return onForm((w) => {
    const d = draftOf(w)
    const entry = place === 'share' ? d.splitEntries.find((e) => e.userId === 'u1') : undefined
    if (place === 'share' && (d.splitMode !== 'custom' || !entry)) return null
    const [text, money] = place === 'share' ? [entry!.value, entry!.money] : [d.amount, d.money]
    const userId = place === 'share' ? 'u1' : undefined
    const asked = askedOf(text, money, d.currency)
    // (The currency question comes first, and locked money is not typed.)
    if (!asked || questionOf(w) || locked(w)) return null
    const after = (read: string) => questionOf(run(w, { type: 'readAs', text: read, userId }))
    const choice = amountChoices({ text, from: asked.from, to: d.currency, place, after })?.choices.find((c) => c.key === key)
    if (!choice?.then) return null
    let next = run(w, { type: 'readAs', text: choice.read!, userId })
    next = run(next, { type: 'answer', id: choice.then.id, agreed: choice.then.agreed })
    const done = draftOf(next)
    const box = place === 'share' ? done.splitEntries.find((e) => e.userId === 'u1')! : null
    const held = box ? heldOf(box.value, box.money, done.currency) : heldOf(done.amount, done.money, done.currency)
    // (e) The currency and the amount saved were on the card.
    expect([done.currency, held.currency, held.minor], 'what the card said').toEqual([choice.currency, choice.currency, choice.minor])
    expect(choice.title).toBe(formatMoneyMinor(choice.minor, choice.currency))
    expect(pendingCurrency(done), 'the one tap leaves no question').toBeNull()
    const mine = { ...next.mine }
    delete mine.amount
    delete mine.currency
    delete mine.shares
    const confirmed = choice.then.id === 'keepNumbers' ? [...new Set([...w.confirmed, `${asked.from}>${d.currency}`])] : w.confirmed
    return { ...next, mine, confirmed }
  })
}

/** A typed line: its name carries the currency its price was typed in. */
const priced = (items: ItemizedDraft, at: number, total: string): ItemizedDraft => {
  const line = items.lineItems[at]
  const next = setLineAmount(items, line.lineNumber, 'lineTotal', total)
  return line.existingLineItemId || /\[[A-Z]{3}\]/.test(line.nameOriginal)
    ? next
    : { ...next, lineItems: next.lineItems.map((l, i) => (i === at ? { ...l, nameOriginal: `typed [${items.currency}]` } : l)) }
}
const editItems = (w: World, items: ItemizedDraft): World => run(w, { type: 'items', items })

/** Which items these are: their saved ids, or their names, in order. */
const who = (items: ItemizedDraft | undefined) => (items?.lineItems ?? []).filter((l) => l.nameOriginal !== '' || l.existingLineItemId).map((l) => l.existingLineItemId ?? l.nameOriginal)
/** Saved ids still with the expense: on a line, or removed by the person (and still undoable). */
const idsKept = (items: ItemizedDraft | undefined) => [...(items?.lineItems ?? []).map((l) => l.existingLineItemId), ...(items?.removed ?? []).map((r) => r.line.existingLineItemId)]

function save(w: World): World | null {
  const draft = draftOf(w)
  // Nothing saves until the currency question is answered.
  if (pendingCurrency(draft)) return null
  // The component's own rules for who is on the trip.
  const itemisedRecord = !!w.editing && w.editing.line_items.length > 0
  const allowed = allowedIn(w)
  const seen = asSeen(draft, allowed)
  const seeded = w.editing ? savedPeople(w.editing, ['u1', 'u2'], ['u1', 'u2']) : []
  const changed = !!w.editing && participantSelectionChanged(onTrip(draft.participantIds, allowed), onTrip(seeded, allowed))
  const hadShares = w.editing?.splits.map((x) => x.user_id) ?? []
  const former = retainedPeople(w.editing, w.roster).filter((id) => w.former.includes(id))
  /** On the saved expense, no longer on the trip, and never unticked: nothing may take their charge away. */
  const leavers = retainedPeople(w.editing, w.roster).filter((id) => !w.unticked.includes(id))
  const receipt = w.state.session.picked ?? draft.receiptPath
  let expense: { amount?: number; currency?: string; receipt_url: string | null }
  if (screenOf(w) === 'items') {
    const items = itemsOf(w)
    if (validateDraftLines(items).length > 0 || adjustmentProblems(items).length > 0 || itemsLimits(draft, items).length > 0 || draftTotalMinor(items) <= 0) return null
    if (!draft.paidBy || !(draft.description.trim() || draft.vendorName)) return null
    // With nobody to charge, Save is disabled.
    const ticked = onTrip(peopleAtMeal(draft), allowed)
    if (nobodyChosen(peopleAtMeal(draft), allowed)) return null
    const { lines, totalMinor } = buildSaveLines(items)
    const stored = w.editing?.participant_ids ?? null
    const defaults = w.roster.filter((id) => !w.deleted.includes(id))
    const people = itemisedPeople({ ticked, allowed, saved: itemisedRecord ? { seeded, stored } : null, defaults: w.editing ? savedPeople({ ...w.editing, participant_ids: null }, defaults, w.roster) : defaults })
    if (refusedPeople({ named: people, hadShares, active: w.roster, former, nameOf: (id) => id })) return null
    const written = buildItemizedExpensePayload(draft, { currency: items.currency, totalMajor: fromMinorUnits(totalMinor, items.currency), lineItems: lines }, null, people, receipt)
    expense = written
    // (c) who is charged is who the screen states: those ticked, or (left as it was) the saved receipt's own list.
    const charged = written.participant_ids ?? stored ?? savedPeople(w.editing!, defaults, w.roster)
    if (written.participant_ids) expect([...written.participant_ids].sort(), 'who is charged').toEqual([...ticked].sort())
    else expect(onTrip([...charged].sort(), allowed).every((id) => ticked.includes(id) || stored !== null), 'who is charged').toBe(true)
    expect(charged.length, 'nobody, which the server reads as everyone').toBeGreaterThan(0)
    if (written.participant_ids) expect(written.participant_ids.filter((id) => !w.roster.includes(id) && !retainedPeople(w.editing, w.roster).includes(id)), 'somebody who has left is newly added').toEqual([])
    // Somebody who left and was not unticked by name stays on the receipt.
    const named = w.editing?.participant_ids ?? []
    for (const id of leavers.filter((x) => named.includes(x) || w.editing?.claims.some((c) => c.user_id === x))) expect(charged, `${id} lost their place without being unticked`).toContain(id)
    if (w.mine.atMeal) expect(ticked, 'their ticks').toEqual(onTrip(w.mine.atMeal, allowed))
    // (a) the items are in the expense's currency and add up to its total.
    expect(expense.currency, 'items saved in the currency they were shown in').toBe(items.currency)
    expect(expense.currency, 'the items are in the form\'s currency').toBe(draft.currency)
    expect(lines.reduce((sum, l) => sum + toMinorUnits(l.total_amount, items.currency), 0), 'the lines add up').toBe(toMinorUnits(expense.amount!, items.currency))
    // (c) what the screen states (total, count) is what is saved.
    expect(toMinorUnits(expense.amount!, items.currency), 'the total on the items screen is saved').toBe(draftTotalMinor(items))
    expect(lines.length, 'the items on the screen are the ones saved').toBe(items.lineItems.length)
    // Every saved line the person did not remove is saved under its own id.
    for (const saved of w.editing?.line_items ?? []) {
      const removed = items.removed?.some((r) => r.line.existingLineItemId === saved.id)
      if (!removed) expect(lines.map((l) => l.keepFromLineItemId), 'a saved line id is lost').toContain(saved.id)
    }
    // (e) no line is saved under a currency the person did not agree to.
    for (const line of lines) {
      const read = line.name_original.match(/\[([A-Z]{3})\]/)?.[1] ?? (line.name_original.startsWith('Saved') ? w.editing?.currency : undefined)
      if (read && read !== expense.currency) expect(reaches(w.confirmed, read, expense.currency!), `an item read in ${read} saved as ${expense.currency} without being asked`).toBe(true)
    }
  } else {
    if (choiceShown(w.state) || !validateForm(seen, { title: true, amount: true }).canSubmit) return null
    const path = formSavePath(draft, w.state.session)
    if (path === 'choose-items') return null
    if (path === 'details') {
      if (changed && seen.participantIds.length === 0) return null
      expense = buildItemizedHeaderEditPayload(seen, receipt, { includeParticipantIds: changed })
      const sent = (expense as { participant_ids?: string[] }).participant_ids
      if (sent) {
        expect(sent.length, 'who was there').toBeGreaterThan(0)
        for (const id of leavers.filter((x) => (w.editing!.participant_ids ?? []).includes(x))) expect(sent, `${id} lost their place without being unticked`).toContain(id)
      }
    } else {
      const amount = draftAmountMajor(draft)
      expense = buildExpensePayload(seen, amount, receipt, null)
      // (c) what the box says, read in the currency beside it, is what is saved.
      const box = parseMoneyInput(draft.amount, draft.currency)
      expect([box.ok && box.value, draft.currency], 'the amount and currency on the form are saved').toEqual([expense.amount, expense.currency])
      // A share for somebody who has left can only be one they already had: otherwise the screen says why and nothing is written.
      if (refusedPeople({ shares: seen.participantIds, hadShares, active: w.roster, former, nameOf: (id) => id })) return null
      // Who it is split between is who the form states, never nobody.
      const sent = (expense as { participant_ids?: string[] }).participant_ids!
      expect(sent, 'who it is split between').toEqual(seen.participantIds)
      expect(sent.length, 'nobody').toBeGreaterThan(0)
      expect(sent.filter((id) => !w.roster.includes(id) && !retainedPeople(w.editing, w.roster).includes(id)), 'somebody who has left is newly charged').toEqual([])
      const shares = buildSplitRows(seen, amount, { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null })
      expect(shares.every((x) => sent.includes(x.user_id)), 'a share for somebody not stated').toBe(true)
      // Somebody who left and was not unticked by name keeps a share.
      for (const id of leavers.filter((x) => hadShares.includes(x))) expect(shares.map((x) => x.user_id), `${id} lost their share without being unticked`).toContain(id)
      expect(heldOf(draft.amount, draft.money, draft.currency).currency, 'an unread box saved').toBe(draft.currency)
      if (draft.splitMode === 'custom') {
        expect(shares.reduce((sum, s) => sum + toMinorUnits(s.amount, draft.currency), 0), 'the shares add up').toBe(toMinorUnits(amount, draft.currency))
      }
    }
  }
  expect(expense.receipt_url, 'the receipt shown is the one saved').toBe(receipt)
  return { ...w, done: true, stored: null }
}

/** What closing a saved expense would throw away, if anything on it had changed. */
const work = (d: ExpenseWizardDraft) =>
  JSON.stringify([held(d), d.currency, d.description, d.paidBy, d.paymentDate, d.splitMode, d.splitEntries.map((e) => e.value), d.participantIds, d.receiptPath, d.fxRateOverride, hasItems(d.items) ? [who(d.items), d.items.lineItems.map((l) => l.lineTotal)] : []])

function reaches(pairs: string[], from: string, to: string, seen = new Set<string>()): boolean {
  if (from === to) return true
  seen.add(from)
  return pairs.some((p) => p.startsWith(`${from}>`) && !seen.has(p.slice(4)) && reaches(pairs, p.slice(4), to, seen))
}

/** Whom the screen shows as chips: those on the trip, and those who have left but are on this expense. */
const allowedIn = (w: World) => allowedPeople(w.editing, w.roster)
/** The next choice of people: everyone shown, the first alone, the last alone (those who have left have chips too). */
function nextTicks(now: string[], w: World): string[] {
  const offered = allowedIn(w).filter((id) => !w.deleted.includes(id) || now.includes(id))
  const choices = [offered, offered.slice(0, 1), offered.slice(-1)]
  const at = choices.findIndex((c) => [...c].sort().join() === [...now].sort().join())
  return choices[(at + 1) % choices.length]
}
/** What a tick changes, by name. */
const untickedAfter = (w: World, was: string[], next: string[]) => [...new Set([...w.unticked.filter((id) => !next.includes(id)), ...was.filter((id) => !next.includes(id))])]

const EVENTS: Record<string, Apply> = {
  dayTurns: onForm((w) => run(w, { type: 'today', day: NEXT_DAY })),
  typeAmount: type('20'),
  /** An amount that yen cannot hold without becoming nothing. */
  typeSmall: type('0.40'),
  typeFraction: type('12.50'),
  typeComma: type('1,234'),
  emptyAmount: type(''),
  typeZero: type('0'),
  /** Sam is taken off the trip; Sam deletes their account; Cy is added. Each can happen while the form is open or shut. */
  removeSam: (w) => (w.done || !w.roster.includes('u2') ? null : { ...w, roster: w.roster.filter((id) => id !== 'u2') }),
  deleteSam: (w) => (w.done || w.deleted.includes('u2') || !w.roster.includes('u2') ? null : { ...w, deleted: ['u2'] }),
  /** One tap on Sam's chip, on whichever screen is up: nobody else's tick moves. */
  toggleSam: (w) => {
    if (w.done || !allowedIn(w).includes('u2')) return null
    const items = screenOf(w) === 'items'
    const was = items ? onTrip(peopleAtMeal(draftOf(w)), allowedIn(w)) : asSeen(draftOf(w), allowedIn(w)).participantIds
    const ids = was.includes('u2') ? was.filter((id) => id !== 'u2') : [...was, 'u2']
    const next = run(w, items ? { type: 'atMeal', ids } : { type: 'edit', patch: { participantIds: ids } })
    const mine = { ...next.mine }
    if (items) mine.atMeal = ids
    else delete mine.atMeal
    return { ...next, mine, unticked: untickedAfter(w, was, ids) }
  },
  /** Sam's record on the trip is deleted outright. */
  wipeSam: (w) => (w.done || !w.roster.includes('u2') ? null : { ...w, roster: w.roster.filter((id) => id !== 'u2'), former: ['u2'] }),
  addCy: (w) => (w.done || w.roster.includes('u3') ? null : { ...w, roster: [...w.roster, 'u3'] }),
  /** "£12,505.00 or £12.51?" */
  typeAmbiguous: type('12.505'),
  /** The person taps one of the two readings of a box that kept its question. */
  readAmount: onForm((w) => {
    const asked = askedOf(draftOf(w).amount, draftOf(w).money, draftOf(w).currency)
    if (!asked || locked(w)) return null
    const next = run(w, { type: 'readAs', text: asked.choices[0].text })
    return { ...next, mine: { ...next.mine, amount: draftOf(next).amount } }
  }),
  /** One tap on the rounded choice (or the first of two steps), and on "back to the old currency": what the card says is what is in the box. */
  pickRounded: pick('round', 'amount'),
  pickBack: pick('back', 'amount'),
  typeShareAmbiguous: onForm((w) => {
    if (draftOf(w).splitMode !== 'custom' || draftOf(w).currency !== 'GBP') return null
    const next = run(w, { type: 'edit', patch: { splitEntries: [{ userId: 'u1', value: '1.505' }, { userId: 'u2', value: '8' }] } })
    const mine = { ...next.mine }
    delete mine.shares
    return { ...next, mine }
  }),
  pickRoundedShare: pick('round', 'share'),
  pickBackShare: pick('back', 'share'),
  pickRoundedLine: onItems((w) => {
    const items = itemsOf(w)
    const line = items.lineItems.find((l) => askedOf(l.lineTotal, l.total, items.currency))
    if (!line) return null
    const from = askedOf(line.lineTotal, line.total, items.currency)!.from
    const choice = amountChoices({ text: line.lineTotal, from, to: items.currency, place: 'items' })!.choices.find((c) => c.write !== undefined)
    if (!choice) return null
    const next = editItems(w, setLineAmount(items, line.lineNumber, 'lineTotal', canonicalText(choice.write!, items.currency)))
    const total = itemsOf(next).lineItems.find((l) => l.lineNumber === line.lineNumber)!.total!
    expect([total.currency, total.minor], 'the line holds what the card said').toEqual([items.currency, choice.minor])
    expect(choice.title).toBe(formatMoneyMinor(choice.minor, items.currency))
    return next
  }),
  typeTitle: edit({ description: 'Our dinner' }, { description: 'Our dinner' }),
  emptyTitle: edit({ description: '' }, { description: '' }),
  chooseGBP: choose('GBP'),
  chooseEUR: choose('EUR'),
  chooseJPY: choose('JPY'),
  /** Three decimals, the most the picker offers. */
  chooseKWD: choose('KWD'),
  /** Somebody unticked (or ticked again) on the form's "Who is it split between?". */
  tickOnForm: onForm((w) => {
    // The chips offer whoever is on the trip: everybody, only Alex, only Sam, in turn.
    const shownNow = asSeen(draftOf(w), allowedIn(w)).participantIds
    const ids = nextTicks(shownNow, w)
    const next = { ...run(w, { type: 'edit', patch: { participantIds: ids } }), unticked: untickedAfter(w, shownNow, ids) }
    const mine = { ...next.mine }
    delete mine.atMeal
    return { ...next, mine }
  }),
  setPayer: edit({ paidBy: 'u2' }, { paidBy: 'u2' }),
  setDate: edit({ paymentDate: '2026-02-20' }, { paymentDate: '2026-02-20' }),
  splitShares: split({ splitMode: 'shares', splitEntries: [{ userId: 'u1', value: '2' }, { userId: 'u2', value: '1' }] }),
  splitCustom: split({ splitMode: 'custom', splitEntries: [{ userId: 'u1', value: '' }, { userId: 'u2', value: '' }] }),
  typeShares: onForm((w) => {
    if (draftOf(w).splitMode !== 'custom') return null
    const next = run(w, { type: 'edit', patch: { splitEntries: [{ userId: 'u1', value: '1200' }, { userId: 'u2', value: '800' }] } })
    return { ...next, mine: { ...next.mine, shares: [1200, 800] } }
  }),
  /** Amounts yen cannot hold. */
  typeSharesFraction: onForm((w) => {
    if (draftOf(w).splitMode !== 'custom' || !['GBP', 'EUR'].includes(draftOf(w).currency)) return null
    const next = run(w, { type: 'edit', patch: { splitEntries: [{ userId: 'u1', value: '6.25' }, { userId: 'u2', value: '6.25' }] } })
    return { ...next, mine: { ...next.mine, shares: [6.25, 6.25] } }
  }),
  /** "Weight by nights present": offered wherever the button is not disabled. */
  weighByNights: split({ splitMode: 'shares', splitEntries: [{ userId: 'u1', value: '3' }, { userId: 'u2', value: '2' }] }),
  splitEqual: onForm((w) => (draftOf(w).splitMode === 'equal' || splitLocked(draftOf(w), w.state.session.claimed) ? null : split({ splitMode: 'equal', splitEntries: [] })(w))),
  /** "Change the rate", offered when the currency is not the trip's. */
  typeRate: onForm((w) => (draftOf(w).currency === 'GBP' ? null : run(w, { type: 'edit', patch: { fxRateOverride: '0.5' } }))),
  scan: scanned({}),
  scanPennies: scanned({ pennies: true }),
  scanNoTotal: scanned({ total: false }),
  scanNoShop: scanned({ shop: false }),
  scanNoCurrency: scanned({ currency: false }),
  scanNoItems: scanned({ items: false }),
  scanNothing: scanned({ total: false, shop: false, currency: false, date: false, items: false }),
  /** "Enter it yourself instead" after a scan failed, or "Just attach it": also the second attachment. */
  scanFails: onForm((w) => (w.editing ? null : { ...run(w, { type: 'attachUnread', path: `photo-u${w.scans + 1}` }), scans: w.scans + 1 })),
  replacePhoto: onForm((w) => ({ ...run(w, { type: 'pickFile', name: `photo-p${w.scans + 1}` }), scans: w.scans + 1 })),
  removePickedPhoto: onForm((w) => (w.state.session.picked ? run(w, { type: 'removePickedFile' }) : null)),
  removePhoto: onForm((w) => (!w.state.session.picked && draftOf(w).receiptPath ? run(w, { type: 'removeReceipt' }) : null)),
  undoRemove: onForm((w) => (draftOf(w).removed ? run(w, { type: 'undoRemove' }) : null)),
  useReceiptValues: onForm((w) => {
    const offer = w.state.session.offer
    if (!offer || locked(w)) return null
    const offered = stillOffered(draftOf(w), offer)
    if (Object.keys(offered).length === 0) return null
    const mine = { ...w.mine }
    for (const k of Object.keys(offered)) delete mine[k as keyof Mine]
    const next = run(w, { type: 'useReceiptValues' })
    // A change of currency alone rewrites the box from the same number.
    if (mine.amount !== undefined) {
      expect(held(draftOf(next)), 'the number typed').toBe(held(draftOf(w)))
      mine.amount = draftOf(next).amount
    }
    return { ...next, mine }
  }),
  justSplit: onForm((w) => (choiceShown(w.state) ? run(w, { type: 'justSplit' }) : null)),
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
  back: onItems((w) => {
    const next = run(w, { type: 'back' })
    if (!w.editing) return next
    // A saved expense's ticks are thrown away with its item edits (and Back says so first).
    const mine = { ...next.mine }
    delete mine.atMeal
    return { ...next, mine }
  }),
  typeItemAmbiguous: onItems((w) => (itemsOf(w).lineItems.length ? editItems(w, priced(itemsOf(w), 0, '12.505')) : null)),
  readLine: onItems((w) => {
    const items = itemsOf(w)
    const line = items.lineItems.find((l) => askedOf(l.lineTotal, l.total, items.currency))
    if (!line) return null
    const asked = askedOf(line.lineTotal, line.total, items.currency)!
    return editItems(w, answerBox(items, line.lineNumber, 'lineTotal', asked.choices[0].text, asked.from))
  }),
  /** A discount and a negative rounding that together push one small line below nothing. */
  discountAndRound: onItems((w) => {
    const items = itemsOf(w)
    if (items.currency !== 'GBP' || items.lineItems.length !== 1) return null
    let next = priced(items, 0, '10')
    for (let i = 0; i < 2; i++) next = priced(addLineItem(next), i + 1, '0.01')
    return editItems(w, { ...next, adjustments: { ...next.adjustments, discountMinor: 500 }, roundingMinor: -334 })
  }),
  /** Somebody unticked (or ticked again) in "Who was at this meal?". */
  untick: onItems((w) => {
    const shownNow = onTrip(peopleAtMeal(draftOf(w)), allowedIn(w))
    const ids = nextTicks(shownNow, w)
    const next = { ...run(w, { type: 'atMeal', ids }), unticked: untickedAfter(w, shownNow, ids) }
    return { ...next, mine: { ...next.mine, atMeal: ids } }
  }),
  /** A discount as large as the items. */
  discountAll: onItems((w) => {
    const items = itemsOf(w)
    const all = items.lineItems.reduce((sum, l) => sum + (l.total?.minor ?? 0), 0)
    return all > 0 ? editItems(w, { ...items, adjustments: { ...items.adjustments, discountMinor: all } }) : null
  }),
  typeItem: onItems((w) => (itemsOf(w).lineItems.length ? editItems(w, priced(itemsOf(w), 0, '30')) : null)),
  typeItemFraction: onItems((w) => (itemsOf(w).lineItems.length ? editItems(w, priced(itemsOf(w), 0, '12.50')) : null)),
  /** A unit price with no line total. */
  priceOnly: onItems((w) => {
    const items = itemsOf(w)
    if (items.lineItems.length === 0) return null
    const n = items.lineItems[0].lineNumber
    return editItems(w, setLineAmount(setLineAmount(items, n, 'lineTotal', ''), n, 'unitPrice', '1.50'))
  }),
  addItem: onItems((w) => {
    const items = itemsOf(w)
    if (items.lineItems.length > 1) return null
    const next = addLineItem(items)
    return editItems(w, priced(next, next.lineItems.length - 1, '7'))
  }),
  removeItem: onItems((w) => {
    const items = itemsOf(w)
    return items.lineItems.length === 0 ? null : editItems(w, removeLineItem(items, items.lineItems[0].lineNumber))
  }),
  undoRemoveItem: onItems((w) => {
    const items = itemsOf(w)
    const top = items.removed?.[items.removed.length - 1]
    // Offered only while the items are in the currency the line was typed in.
    return top && top.currency === items.currency ? editItems(w, restoreLineItem(items)) : null
  }),
  undoItemise: onItems((w) => {
    if (!w.state.session.beforeItemise) return null
    // Undo goes back over what Itemise took, never over something typed since.
    expect([w.mine.amount, w.mine.currency], 'Undo would overwrite what was typed since').toEqual([undefined, undefined])
    return run(w, { type: 'undoItemise' })
  }),
  discard: onForm((w) => (w.state.session.showRestored ? { ...run(w, { type: 'discard', blank: { ...BLANK(), clientId: `id-${w.ids + 1}` } }), mine: {}, ids: w.ids + 1 } : null)),
  undoDiscard: onForm((w) => (w.state.session.discarded ? { ...run(w, { type: 'undoDiscard' }), mine: {} } : null)),
  /** Close, where nothing asks first. */
  close: (w) => (w.done || closeAsks(w.state) ? null : { ...w, done: true, stored: null }),
  /** Close, then "Discard" on the sheet that asks. */
  closeAndDiscard: (w) => (w.done || !closeAsks(w.state) ? null : { ...w, done: true, stored: null }),
  /** The tab is closed under the form and opened again: what is in storage comes back, what was only known in the sitting does not. */
  reopen: (w) => {
    if (w.editing || w.done) return null
    const stored = w.stored && (JSON.parse(JSON.stringify(w.stored)) as ExpenseWizardDraft)
    // A kept expense comes back from the phone where nothing newer was stored for it.
    const draft = stored ?? (w.kept ? (JSON.parse(JSON.stringify(w.kept)) as ExpenseWizardDraft) : { ...BLANK(), clientId: `id-${w.ids + 1}` })
    const session = openingSession({ editing: null, initial: draft, restored: !!stored, parsed: null, receipt: null, receiptPath: null, kept: !!w.kept })
    // Who was at the meal is part of the stored form.
    return { ...w, state: { draft, session }, mine: stored && w.mine.atMeal ? { atMeal: w.mine.atMeal } : {}, ids: w.ids + 1 }
  },
  // Signal comes and goes under the open form. Neither is anything the person did.
  signalLost: (w) => (w.done || w.offline ? null : { ...run(w, { type: 'signalLost' }), offline: true }),
  signalBack: (w) => (w.done || !w.offline ? null : { ...run(w, { type: 'signalBack' }), offline: false }),
  // Without signal the form keeps the expense or says "Needs signal": nothing is sent.
  save: (w) => (w.done || w.offline ? null : save(w)),
}

// ---------------------------------------------------------------------------
// The rules, after every event
// ---------------------------------------------------------------------------

/** The number a box holds, whatever currency it is held in. */
const held = (d: ExpenseWizardDraft) => {
  const h = heldOf(d.amount, d.money, d.currency)
  return h.minor === null ? null : fromMinorUnits(h.minor, h.currency)
}
/** Every amount a receipt in this table was read as. Nothing else may be said to have been "read as". */
const READ_AS = ['¥2,000', '£14.25', '£12.75']

function check(before: World, after: World, name: string) {
  // A kept expense opened again from its row is a new sitting on what was kept: nothing of the closed one is in it.
  if (name === 'openKept') return void expect(after.state.draft, 'what is opened is what was kept').toEqual(after.kept)
  const { draft, session } = after.state
  const was = draftOf(before)
  const attached = session.picked ?? draft.receiptPath

  // Signal lost or back changes no amount, currency or split, nothing that is stored or saved, and sends nothing.
  if (name === 'signalLost' || name === 'signalBack') {
    expect(after.state, 'the signal changed the form').toEqual(before.state)
    expect([after.stored, after.server, after.kept, after.done, after.mine], 'the signal stored, sent or kept something').toEqual([before.stored, before.server, before.kept, before.done, before.mine])
  }

  // "Were they part of it?" is only about somebody else, not the payer, not asked before, and only for money spent on the trip.
  const asked = whoIsAsked(draft)
  if (asked) {
    expect(draft.paymentDate >= TRIP_START && draft.paymentDate <= TRIP_END, 'asked who was there for spending outside the trip').toBe(true)
    expect(['u1', draft.paidBy, ...(draft.leftOutAsked ?? [])], 'asked about the person filling in, the payer, or somebody already asked about').not.toContain(asked.userId)
  }
  // A date the person chose never moves; one nobody chose is the trip's day.
  if (name === 'dayTurns') {
    expect(draft.paymentDate, 'the date after the day turns over').toBe(!after.editing && !session.kept && was.followsToday ? NEXT_DAY : was.paymentDate)
    expect([session.dirty, draft.amount], 'the day turning over is nobody\'s work').toEqual([before.state.session.dirty, was.amount])
  }
  if (after.mine.paymentDate !== undefined) expect(draft.followsToday, 'a chosen date that still moves').toBeFalsy()

  // Every state can be drawn: the items screen's sums never throw.
  const drawn = itemsOf(after)
  buildSaveLines(drawn)
  computeDraftReconciliation(drawn)

  // A saved line keeps its id unless the person removed that line.
  for (const saved of after.editing?.line_items ?? []) expect(idsKept(draft.items), `saved line ids lost by ${name}`).toContain(saved.id)

  // A receipt taken off the form leaves no figures, no question about them, and not its unanswered number.
  if (name === 'removePhoto' || name === 'replacePhoto' || name === 'scanFails') {
    expect(draft.figures?.scanned ?? false, 'figures of a removed receipt').toBe(false)
    const f = was.figures
    if (f?.scanned && !before.state.session.changed.has('amount') && f.currency !== was.currency && held(was) === f.total) {
      expect(draft.amount, 'a removed receipt\'s number left under another currency').toBe('')
    }
  }
  // Closing never loses work silently.
  if (name === 'close') {
    if (after.editing) {
      expect(session.picked, 'a picked file closed away').toBeNull()
      expect(work(draft), 'changes closed away without asking').toBe(work(opened(after.editing)))
    } else if (!session.kept) expect(hasDraftContent(draft), 'a draft closed away without asking').toBe(false)
  }
  // A discard can be undone until the form is closed, and what Undo brings back is kept.
  if (before.state.session.discarded && !['undoDiscard', 'reopen', 'keepOnPhone'].includes(name)) expect(session.discarded, 'the discarded expense is gone').not.toBeNull()
  if (name === 'undoDiscard') {
    expect(closeAsks(after.state), 'closing after Undo asks').toBe(true)
    expect(draft, 'the discarded expense is back').toEqual(before.state.session.discarded!.state.draft)
    expect(!!after.stored, 'and kept in storage').toBe(!after.editing && hasDraftContent(draft))
  }
  // A manual rate goes with its own currency.
  if (name.startsWith('choose') && draft.currency !== was.currency) {
    expect(draft.fxRateOverride, 'the rate of another currency').toBe(session.savedRate?.currency === draft.currency ? session.savedRate.rate : null)
  }

  // The scan the form holds (its notes, offer and question) is the attached receipt's, and so are any scanned items.
  const scanNumber = (session.scan?.parsed as unknown as { scanNumber?: number } | null)?.scanNumber
  if (session.scan) expect(scanOf(attached), 'a scan held for a receipt that is not attached').toBe(String(scanNumber))
  const fromScan = draft.items?.lineItems.map((l) => l.nameOriginal.match(/^scan(\d+) /)?.[1]).find(Boolean)
  if (fromScan) expect(fromScan, 'items of a receipt that is no longer attached').toBe(scanOf(attached))

  // A number on the form is never scaled by a change of currency: it is the same number until an answer, or the receipt, says another.
  if (name.startsWith('choose') || name === 'reopen' || name.startsWith('undoAside') || name === 'useTyped') {
    if (held(was) !== null && draft.amount !== '' && name !== 'reopen') expect(held(draft), 'the number a box holds').toBe(held(was))
  }
  // A figure already on the form is not turned into another currency except by the person, on screen (their card, when somebody else saved, included).
  const relabels = ['pickRounded', 'pickBack', 'pickRoundedShare', 'pickBackShare', 'pickRoundedLine', 'chooseGBP', 'chooseEUR', 'chooseJPY', 'chooseKWD', 'chooseByLastChip', 'chooseByTripChip', 'readAmount', 'useReceiptValues', 'itemise', 'undoItemise', 'keepCurrency', 'discard', 'undoDiscard', 'reopen', 'theyChangeMine', 'theyChangeTheirs', 'theyChangeBelow']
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
    // A receipt is spoken of only where there is one.
    if (/receipt/i.test(question.text)) expect(attached, 'a question about a receipt that is not there').not.toBeNull()
    const said = question.text.match(/read as (\S+?)\. /)?.[1]
    if (said) expect(READ_AS, 'an amount no receipt was read as').toContain(said)
    // Nothing is ever asked about nothing (a price with no line total is not a figure).
    expect([question.text, ...question.answers.map((a) => a.label)].join(' '), 'a question about 0').not.toMatch(/[£€¥]0(\.00)?(?![\d.])/)
    expect(question.answers.length).toBeGreaterThanOrEqual(1)
    // The heading has words for two or three choices, for going back alone and for the typed amount alone; never for keeping the numbers alone.
    expect(question.answers.map((a) => a.id).join(), 'a question with no heading of its own').not.toBe('keepNumbers')
    expect(question.answers.length).toBeLessThanOrEqual(3)
    // Every answer offered states an amount (of something) and its currency.
    for (const a of question.answers) expect(a.label, 'an answer says an amount').toMatch(/^Use (-)?([£€¥$]|[A-Z]{3}|CN¥|HK\$)\s?[\d,]*\.?\d*[1-9]/)
    // There is a question only while there are figures to ask about.
    if (question.kind === 'figures') expect(draft.figures!.scanned || draftTotalMinor(itemsOf(after)) !== 0 || (draft.items?.lineItems.some((l) => (l.total?.minor ?? 0) > 0) ?? false), 'a question about nothing').toBe(true)
  }

  // (b) A scan empties nothing, and changes nothing the receipt did not give (restored values included).
  if (name.startsWith('scan') && name !== 'scanFails') {
    // (An earlier receipt's unanswered number leaves with that receipt, as when it is removed.)
    const f = was.figures
    const itsOwn = !!f?.scanned && !before.state.session.changed.has('amount') && f.currency !== was.currency && held(was) === f.total
    for (const field of ['amount', 'description', 'vendorName'] as const) if (was[field] !== '' && !(field === 'amount' && itsOwn)) expect(draft[field], `a scan emptied the ${field}`).not.toBe('')
    if (name === 'scanNoTotal' || name === 'scanNothing') expect(held(draft), 'no total, so no new number').toBe(itsOwn ? null : held(was))
    if (name === 'scanNothing') expect([draft.paymentDate, draft.currency, draft.vendorName], 'nothing read, nothing changed').toEqual([was.paymentDate, was.currency, was.vendorName])
    if ((name === 'scanNothing' || name === 'scanNoShop') && was.description !== '') expect(draft.description, 'no shop, so the title stays').toBe(was.description)
  }
  // (b) What the person typed or emptied is still there.
  for (const [field, value] of Object.entries(after.mine)) {
    if (field !== 'shares' && field !== 'atMeal') expect(draft[field as keyof ExpenseWizardDraft], `their ${field}`).toBe(value)
  }
  if (after.mine.shares) {
    expect(draft.splitEntries.map((e) => (e.money?.minor == null ? null : fromMinorUnits(e.money.minor, e.money.currency))), 'their shares').toEqual(after.mine.shares)
  }

  // Who they left ticked stays ticked.
  if (after.mine.atMeal) expect(peopleAtMeal(draft), 'their ticks').toEqual(after.mine.atMeal)

  // A box that could mean two amounts is never read until it is typed again or answered.
  const unread = (held: Held | undefined) => !!held && held.minor === null && isAmbiguous(held)
  // (Typing it again is a new reading, in the currency on the form then.)
  if (!name.startsWith('type') && !['emptyAmount', 'readAmount', 'discard', 'undoDiscard', 'undoRemove', 'undoItemise', 'keepCurrency', 'keepNumbers', 'confirmRounding'].includes(name) && unread(was.money) && draft.amount === was.amount) {
    expect(draft.money?.minor ?? null, `the amount was read by ${name}`).toBeNull()
  }
  if (!name.startsWith('type') && !['readLine', 'discard', 'undoDiscard', 'discountAndRound', 'addItem'].includes(name)) {
    for (const l of was.items?.lineItems ?? []) {
      if (!unread(l.total)) continue
      const now = draft.items?.lineItems.find((x) => x.nameOriginal === l.nameOriginal && x.lineTotal === l.lineTotal)
      if (now) expect(now.total?.minor ?? null, `a line was read by ${name}`).toBeNull()
    }
  }

  // The sentence over the cards counts them.
  const box = askedOf(draft.amount, draft.money, draft.currency)
  if (box && !questionOf(after)) {
    const ask = amountChoices({ text: draft.amount, from: box.from, to: draft.currency, place: 'amount', after: (read) => questionOf(run(after, { type: 'readAs', text: read })) })
    if (ask) expect(readingsSentence(draft.amount, ask.choices.length), 'the sentence counts its cards').toBe(`"${draft.amount}" can be read ${ask.choices.length === 3 ? 'three' : 'two'} ways.`)
  }

  // Whatever waits for an answer has one.
  if (pendingCurrency(draft)) expect(questionOf(after)?.answers.length ?? 0, 'a question with no answers').toBeGreaterThan(0)
  // Undo twice is where you started: the same photo and the same items.
  if (name === 'undoRemove' && draft.removed && draft.removed !== was.removed!.earlier) {
    const twice = step(after.state, { type: 'undoRemove' }).draft
    expect([twice.receiptPath, who(twice.items)], 'the second Undo').toEqual([was.receiptPath, who(was.items)])
  }

  // Scanned figures are only ever held with their own photo.
  if (draft.figures?.scanned) expect(draft.figures.receipt, 'figures of another receipt than the one on screen').toBe(draft.receiptPath)
  // Undo of a removal puts the amount back as it was, unless one has been typed since.
  if (name === 'undoRemove' && !was.removed!.typedSince && !before.state.session.changed.has('amount') && was.removed!.box) {
    const box = was.removed!.box
    // A box that was never read comes back as its text.
    if (box.minor === null) expect(draft.amount, 'the text of the receipt coming back').toBe(box.text)
    else expect(held(draft), 'the amount of the receipt coming back').toBe(fromMinorUnits(box.minor, box.currency))
  }
  // Going back asks only where it throws something away, and then it does.
  if (name === 'back') {
    const there = (d: ExpenseWizardDraft, atMeal: string[] | undefined) => JSON.stringify([d.items, [...(atMeal ?? d.participantIds)].sort()])
    const kept = there(draft, draft.atMeal) === there(was, was.atMeal)
    expect(kept, 'what Back says and what it does').toBe(!backDiscards(before.state))
  }

  // Items never vanish: each event that takes them off keeps them where Undo finds them.
  if (hasItems(was.items) && !['removeItem', 'save', 'close', 'closeAndDiscard'].includes(name)) {
    const now = who(draft.items)
    const gone = who(was.items).filter((id) => !now.includes(id))
    if (gone.length > 0) {
      const inUndo = who(draft.removed?.items)
      // "Discard" on a saved receipt's item edits, and on a restored draft, say so themselves.
      const discarded = who(session.discarded?.state.draft.items)
      const ok = gone.every((id) => inUndo.includes(id) || discarded.includes(id)) || (name === 'back' && !!after.editing)
      expect(ok, `items dropped by ${name} with no way back: ${gone.join(', ')}`).toBe(true)
    }
  }
  // Undo puts back the same items, in the same order, with the same ids.
  if (name === 'undoRemove') expect(who(draft.items), 'Undo restores the items').toEqual(who(was.removed!.items ?? (!was.removed!.whole && was.items?.fromScan === false ? was.items : undefined)))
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
  if (choiceShown(after.state) && session.screen === 'form' && !pendingCurrency(draft)) {
    const items = step(after.state, { type: 'openItems' })
    expect(items.opened || !!pendingCurrency(items.draft), 'Itemise goes to the items or asks').toBe(true)
    expect(choiceShown(step(after.state, { type: 'justSplit' })), 'splitting the total brings "Add"').toBe(false)
  }

  // (d) One id per expense: a new one only for a fresh form, or a scan read over a restored form nobody touched.
  if (draft.clientId !== was.clientId) {
    const fresh = name === 'discard' || name === 'undoDiscard' || (name === 'reopen' && !hasDraftContent(was) && !before.kept)
    const rescan = name.startsWith('scan') && before.state.session.restored && !before.state.session.editedHere
    expect(fresh || rescan, 'the client id changed').toBe(true)
  }
}

// ---------------------------------------------------------------------------
// Where the editor starts: opened the way the component opens it
// ---------------------------------------------------------------------------

const opened = (e: ExpenseWithDetails) =>
  openingDraft({ editing: e, blank: BLANK(), defaultTagged: ['u1', 'u2'], parsed: null, receipt: null, receiptPath: null, active: ['u1', 'u2'] })

const world = (draft = BLANK(), over: Partial<World> = {}, restoredDraft = false): World => ({
  state: { draft, session: openingSession({ editing: over.editing ?? null, initial: draft, restored: restoredDraft, parsed: null, receipt: null, receiptPath: null }) },
  editing: null, stored: restoredDraft ? draft : null, mine: {}, confirmed: [], scans: 0, ids: 0, roster: ['u1', 'u2'], deleted: [], former: [], unticked: [], done: false, ...over,
})
const after = (w: World, ...names: string[]) => names.reduce((v, n) => {
  const next = (lost[n] ?? EVENTS[n] ?? ROUND3[n])(v)
  if (!next) throw new Error(`${n} is not offered here`)
  check(v, next, n)
  return next
}, w)

interface Saved { lines?: number; claims?: number; receipt?: boolean; rate?: boolean; people?: string[] | null; split?: boolean; claimedBy?: string; leftover?: boolean }
const savedExpense = ({ lines = 0, claims = 0, receipt = false, rate = false, people = ['u1', 'u2'], split = false, claimedBy = 'u2', leftover = false }: Saved) => {
  const each = lines > 1 ? 1500 : 3000
  return {
    id: 'id-0', description: 'Saved dinner', vendor_name: null, amount: 3000, currency: 'JPY', payment_date: '2026-02-01', category: 'food', participant_ids: people,
    receipt_url: receipt ? 'photo-0' : null, paid_by: 'u1', splits: split ? ['u1', 'u2', 'u3'].map((user_id) => ({ user_id, split_type: 'equal', amount: 1000 })) : [], rate_source: rate ? 'manual' : null, fx_rate: rate ? 0.005 : null,
    claims: Array.from({ length: claims }, (_, i) => ({ line_item_id: `l${i + 1}`, user_id: claimedBy, quantity_claimed: 1, amount_owed: each, leftover_quantity: leftover ? 1 : 0, leftover_amount: leftover ? each : 0 })),
    line_items: Array.from({ length: lines }, (_, i) => ({ id: `l${i + 1}`, line_number: i + 1, name_original: `Saved dish ${i + 1}`, name_english: null, quantity: 1, unit_price: each, subtotal: each, tax_amount: 0, service_amount: 0, total_amount: each })),
  } as unknown as ExpenseWithDetails
}
const editWorld = (what: Saved) => {
  const e = savedExpense(what)
  return world(opened(e), { editing: e })
}

const restored = (): World => world({ ...BLANK(), amount: '55.20', description: 'Lift passes' }, {}, true)

const STARTS: Record<string, () => World> = {
  blank: () => world(),
  typed: () => after(world(), 'typeAmount', 'typeTitle'),
  scanned: () => after(world(), 'typeAmount', 'scan'),
  pennies: () => after(world(), 'scanPennies', 'chooseJPY'),
  itemising: () => after(world(), 'scan', 'itemise'),
  itemisingTip: () => after(world(), 'scanPennies', 'itemise'),
  tookAndLeft: () => after(world(), 'typeAmount', 'scan', 'itemise', 'back'),
  restored,
  discarded: () => after(restored(), 'discard'),
  restoredScan: () => after(world(), 'scan', 'itemise', 'back', 'reopen'),
  asked: () => after(world(), 'scan', 'chooseGBP'),
  keptNumbers: () => after(world(), 'scan', 'chooseGBP', 'keepNumbers'),
  retyped: () => after(world(), 'scan', 'chooseGBP', 'typeAmount'),
  olderItems: () => {
    const w = after(world(), 'typeAmount', 'typeTitle')
    const items = priced(emptyItemizedDraft('JPY'), 0, '12')
    return run(w, { type: 'adoptOlderItems', items })
  },
  /** A form stored by the live app: typed items, apart from the draft, with no word of where they came from. */
  liveDraft: () => {
    const w = restored()
    const items = priced(emptyItemizedDraft('JPY'), 0, '500')
    return run(w, { type: 'adoptOlderItems', items: { ...items, fromScan: undefined } })
  },
  tookCustom: () => after(world(), 'typeAmount', 'scan', 'itemise', 'back', 'splitCustom', 'typeShares'),
  replacedReceipt: () => after(world(), 'scan', 'removePhoto', 'scanNoItems'),
  removedInYen: () => after(world(), 'chooseJPY', 'typeTitle', 'itemise', 'typeItem', 'removeItem', 'back'),
  noPayerYet: () => run(world({ ...BLANK(), paidBy: '' }), { type: 'payerKnown', userId: 'u1' }),
  savedItemised: () => editWorld({ lines: 1 }),
  savedClaimed: () => editWorld({ lines: 1, claims: 1 }),
  savedPlain: () => editWorld({}),
  savedReceipt: () => editWorld({ lines: 1, receipt: true }),
  savedReceiptPartly: () => editWorld({ lines: 2, claims: 1, receipt: true }),
  savedReceiptClaimed: () => editWorld({ lines: 2, claims: 2, receipt: true }),
  savedPlainReceipt: () => editWorld({ receipt: true }),
  savedRate: () => editWorld({ rate: true }),
  // Rosters that have changed since: nobody stored a list; a list and a split that name Cy, who has left.
  savedNullList: () => editWorld({ lines: 1, people: null }),
  savedWithLeaver: () => editWorld({ lines: 1, people: ['u1', 'u2', 'u3'] }),
  savedSplitWithLeaver: () => editWorld({ people: ['u1', 'u2', 'u3'], split: true }),
  // Somebody who has left: holding claims with no list stored; holding only leftovers; the only person named; with no record at all.
  savedLeaverClaims: () => editWorld({ lines: 1, people: null, claims: 1, claimedBy: 'u3' }),
  savedLeaverLeftover: () => editWorld({ lines: 1, people: null, claims: 1, claimedBy: 'u3', leftover: true }),
  savedOnlyLeaver: () => editWorld({ lines: 1, people: ['u3'] }),
  savedFormer: () => ({ ...editWorld({ lines: 1, people: ['u1', 'u3'] }), former: ['u3'] }),
  // Typed items replaced by a scan, then every line of the scan taken out.
  scanOverTyped: () => after(world(), 'typeTitle', 'itemise', 'typeItem', 'back', 'scan', 'itemise', 'removeItem', 'back'),
  onlySamTicked: () => after(world(), 'typeAmount', 'typeTitle', 'itemise', 'typeItem', 'untick', 'untick', 'back'),
  // The same receipts, from the form: an itemised record opens on its items.
  savedReceiptOnForm: () => after(editWorld({ lines: 1, receipt: true }), 'back'),
  savedPartlyOnForm: () => after(editWorld({ lines: 2, claims: 1, receipt: true }), 'back'),
  savedClaimedOnForm: () => after(editWorld({ lines: 2, claims: 2, receipt: true }), 'back'),
}

const stateText = (w: World) => JSON.stringify(w, (_k, v: unknown) => (v instanceof Set ? [...v].sort() : v))
/** A 53-bit hash of a state (cyrb53): millions of whole states as text would not fit in memory. */
const key = (w: World) => {
  const text = stateText(w)
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return 4294967296 * (2097151 & b) + (a >>> 0)
}

interface Walk { found: Array<{ sequence: string[]; rule: string }>; seen: Map<string, number> }
/** How many sequences of at most `depth` events leave this state (each one checked). */
function walk(start: World, depth: number, path: string[], out: Walk, events: Record<string, Apply> = EVENTS): number {
  const memo = depth > 1 ? `${depth}:${key(start)}` : ''
  const known = out.seen.get(memo)
  if (known !== undefined) return known
  let count = 0
  const failures = out.found.length
  for (const name of Object.keys(events)) {
    let next: World | null
    try {
      next = events[name](start)
      if (!next) continue
      check(start, next, name)
    } catch (err) {
      out.found.push({ sequence: [...path, name], rule: (err as Error).message.split('\n')[0] })
      continue
    }
    count++
    if (depth > 1) count += walk(next, depth - 1, [...path, name], out, events)
  }
  if (memo && out.found.length === failures) out.seen.set(memo, count)
  return count
}

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
/** Three events from each start in the normal run. `npm run test:editor-table` goes to four. */
const DEPTH = Number(env.EDITOR_TABLE_DEPTH ?? 3)

/**
 * CI splits the starts over parallel jobs: "2/3" is the second of three. Unset: all of them. The starts differ a hundredfold in size, so they are
 * not dealt out in turn: the largest go first, each to the part with least to do. SECONDS is what each took at depth 4 (measured on a Mac,
 * 2026-12-25); only their proportions matter, and a start not listed counts as a middling one.
 */
const [SHARD, SHARDS] = (env.EDITOR_TABLE_SHARD ?? '1/1').split('/').map(Number)
const SECONDS: Record<string, number> = {
  pennies: 365, retyped: 264, asked: 254, scanned: 206, restoredScan: 201, tookAndLeft: 199, tookCustom: 199, keptNumbers: 196, onlySamTicked: 190,
  liveDraft: 189, scanOverTyped: 181, restored: 174, discarded: 165, blank: 156, typed: 150, replacedReceipt: 141, olderItems: 113, removedInYen: 87,
  noPayerYet: 78, itemisingTip: 31, itemising: 20, savedReceiptOnForm: 18,
  savedItemised: 5, savedClaimed: 5, savedPlain: 12, savedReceipt: 5, savedReceiptPartly: 5, savedReceiptClaimed: 5, savedPlainReceipt: 8, savedRate: 11,
  savedNullList: 5, savedWithLeaver: 5, savedSplitWithLeaver: 7, savedLeaverClaims: 5, savedLeaverLeftover: 5, savedOnlyLeaver: 5, savedFormer: 5,
  savedPartlyOnForm: 5, savedClaimedOnForm: 5,
}
/** The long random walks, further down, run in the first part only. */
const WALKS_SECONDS = 52
const PARTS = Array.from({ length: SHARDS }, (_, i) => ({ seconds: i === 0 ? WALKS_SECONDS : 0, starts: [] as string[] }))
for (const start of Object.keys(STARTS).sort((a, b) => (SECONDS[b] ?? 100) - (SECONDS[a] ?? 100))) {
  const part = PARTS.reduce((least, p) => (p.seconds < least.seconds ? p : least))
  part.seconds += SECONDS[start] ?? 100
  part.starts.push(start)
}
const HERE = PARTS[SHARD - 1].starts

describe('the expense editor keeps its rules in every order of events', () => {
  it.each(HERE)('%s: every order of events', (start) => {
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
  it('the one-tap choices are each reached: rounded, back to the old currency, for the amount, a share and a line', () => {
    const amount = after(world(), 'typeAmbiguous', 'chooseJPY')
    expect(draftOf(after(amount, 'pickRounded'))).toMatchObject({ amount: '13', currency: 'JPY' })
    expect(draftOf(after(amount, 'pickBack'))).toMatchObject({ amount: '12.51', currency: 'GBP' })
    const share = after(world(), 'typeAmount', 'splitCustom', 'typeShareAmbiguous', 'chooseJPY')
    expect(draftOf(after(share, 'pickRoundedShare')).splitEntries[0].value).toBe('2')
    expect(draftOf(after(share, 'pickBackShare'))).toMatchObject({ currency: 'GBP' })
    const line = after(world(), 'itemise', 'typeItemAmbiguous', 'back', 'chooseJPY', 'itemise')
    expect(itemsOf(after(line, 'pickRoundedLine')).lineItems[0].lineTotal).toBe('13')
  })

  it('a scanned ¥2,000 with items, pounds chosen by hand, then Itemise: asks', () => {
    const w = after(world(), 'scan', 'chooseGBP')
    expect(answers(w)).toEqual(['Use £2,000.00', 'Use ¥2,000'])
    expect(screenOf(after(w, 'itemise'))).toBe('form')
    expect(EVENTS.save(w)).toBeNull()
  })

  it('type an amount, scan yen, remove or replace the photo, Itemise: the old items are gone', () => {
    for (const off of ['removePhoto', 'replacePhoto']) {
      const w = after(world(), 'typeAmount', 'scan', off, 'itemise')
      expect(screenOf(w)).toBe('items')
      expect(itemsOf(w)).toMatchObject({ currency: 'GBP' })
      expect(draftTotalMinor(itemsOf(w))).toBe(0)
    }
  })

  it('a scan with no total or shop leaves a restored amount and title', () => {
    const w = after(restored(), 'scanNothing')
    expect([draftOf(w).amount, draftOf(w).description]).toEqual(['55.20', 'Lift passes'])
  })

  it('"Use what I typed" twice with items typed in between, then back to yen or Undo: the ¥2,000 is never £2,000 unasked', () => {
    const start = after(world(), 'scan', 'chooseGBP', 'typeAmount')
    expect(answers(start)).toEqual(['Use £2,000.00', 'Use £20.00', 'Use ¥2,000'])
    const aside = after(start, 'useTyped')
    expect(questionOf(aside)).toBeNull()
    // Wanting the items again asks again: there is no way to a blank items screen to type over them.
    const again = after(aside, 'itemise')
    expect([screenOf(again), questionOf(again)?.answers.length]).toEqual(['form', 3])
    const twice = after(again, 'useTyped', 'chooseEUR', 'chooseGBP')
    for (const w of [after(twice, 'undoAside'), after(twice, 'chooseJPY'), after(twice, 'chooseJPY', 'chooseGBP'), twice]) {
      const items = after(w, 'itemise')
      if (screenOf(items) !== 'items') expect(EVENTS.save(items), 'saved while the question stands').toBeNull()
      else expect(itemsOf(items).currency).toBe('JPY')
    }
  })

  it('saved yen items, split switched away, currency changed, back to Itemised: asks, and discarding the item edits asks again', () => {
    const moved = after(editWorld({ lines: 1 }), 'back', 'splitEqual', 'chooseGBP')
    expect(answers(moved)).toEqual(['Use £3,000.00', 'Use ¥3,000'])
    expect(screenOf(after(moved, 'itemise'))).toBe('form')
    const kept = after(moved, 'keepCurrency', 'itemise')
    expect(itemsOf(kept).currency).toBe('JPY')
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
    expect(keep.unavailable).toContain('Rounding would leave an item at ¥0 or less')
    expect(EVENTS.confirmRounding(w)).toBeNull()
    const typed = after(world(), 'typeFraction', 'chooseJPY')
    expect(questionOf(typed)?.answers.map((a) => a.label)).toEqual(['Use ¥13', 'Use £12.50'])
    expect(draftOf(after(typed, 'keepNumbers')).currency).toBe('JPY')
    expect(questionOf(after(typed, 'keepNumbers'))).not.toBeNull()
    expect(draftOf(after(typed, 'confirmRounding')).amount).toBe('13')
  })

  it('claimed items are never left out: the currency is locked and the split cannot be left', () => {
    const w = after(editWorld({ lines: 1, claims: 1 }), 'back')
    expect(EVENTS.chooseGBP(w)).toBeNull()
    expect(EVENTS.splitShares(after(w, 'itemise', 'back'))).toBeNull()
  })

  it('a saved itemised expense keeps its items through removing or replacing its photo', () => {
    for (const claims of [0, 1, 2]) {
      for (const off of ['removePhoto', 'replacePhoto']) {
        const w = after(editWorld({ lines: 2, claims, receipt: true }), 'back', off, 'itemise')
        expect(who(draftOf(w).items)).toEqual(['l1', 'l2'])
      }
    }
  })

  it('every line of a receipt with a tip can be removed', () => {
    const w = after(world(), 'scanPennies', 'itemise', 'removeItem', 'removeItem')
    expect(EVENTS.save(w)).toBeNull()
    expect(after(w, 'undoRemoveItem', 'undoRemoveItem').state.draft.items?.lineItems).toHaveLength(2)
  })

  it('after "keep the numbers" the next question says what the numbers are in, not what they were read as', () => {
    const w = after(world(), 'scan', 'chooseGBP', 'keepNumbers', 'chooseEUR')
    expect(questionOf(w)?.text).toBe('You said these amounts are in pounds. You have now chosen euros.')
  })

  it('a removed receipt takes its figures and its unanswered number with it, and Undo brings both back', () => {
    const w = after(world(), 'scan', 'chooseGBP', 'removePhoto')
    expect([draftOf(w).amount, questionOf(w), draftOf(w).figures]).toEqual(['', null, undefined])
    expect(questionOf(after(w, 'typeAmount'))).toBeNull()
    expect(questionOf(after(w, 'undoRemove'))?.text).toBe('The receipt was read as ¥2,000. You chose pounds.')
  })

  it('Undo after several receipts never leaves one receipt\'s items under another', () => {
    const w = after(world(), 'scanPennies', 'chooseJPY', 'scanNothing', 'removePhoto', 'scan', 'undoRemove')
    expect([draftOf(w).receiptPath, who(draftOf(w).items)]).toEqual(['photo-1', ['scan1 Bun [GBP]', 'scan1 Sauce [GBP]']])
    // And the newer one comes back with the next Undo.
    expect(who(draftOf(after(w, 'undoRemove')).items)).toEqual(['scan3 Ramen [JPY]'])
  })

  it('discard, Undo, close: asks, and the draft is still stored', () => {
    const w = after(restored(), 'discard', 'undoDiscard')
    expect(EVENTS.close(w)).toBeNull()
    expect(w.stored?.amount).toBe('55.20')
    expect(draftOf(after(w, 'reopen')).amount).toBe('55.20')
  })

  it('Undo after a newer receipt brings the older one back whole, and keeps the newer to hand', () => {
    const w = after(world(), 'scan', 'removePhoto', 'scanNoItems', 'undoRemove')
    expect([draftOf(w).receiptPath, draftOf(w).figures?.receipt, draftOf(w).amount]).toEqual(['photo-1', 'photo-1', '2000'])
    expect(draftOf(after(w, 'undoRemove')).receiptPath).toBe('photo-2')
  })

  it('Undo of what Itemise took leaves shares typed since', () => {
    const w = after(world(), 'typeAmount', 'scan', 'itemise', 'back', 'splitCustom', 'typeShares', 'itemise', 'undoItemise')
    expect(draftOf(w).splitEntries.map((e) => e.value)).toEqual(['1200', '800'])
  })

  it('no answer offers an amount of nothing, with items discounted to nothing', () => {
    const w = after(world(), 'scan', 'itemise', 'discountAll', 'back', 'chooseEUR')
    for (const label of answers(w) ?? []) expect(label).not.toMatch(/[£€¥]0(\.00)?$/)
    expect(questionOf(w)).not.toBeNull()
  })

  it('typed items from the live app are not said to have been read off a receipt', () => {
    const w = after(STARTS.liveDraft(), 'itemise')
    expect(questionOf(w)?.text).toBe('The items were entered as ¥500. You chose pounds.')
  })

  it('a claimed receipt offers no weighting by nights', () => {
    expect(EVENTS.weighByNights(after(editWorld({ lines: 1, claims: 1 }), 'back'))).toBeNull()
  })

  it('an item removed in yen is not put back into a form in pounds', () => {
    const w = after(STARTS.removedInYen(), 'chooseGBP', 'itemise')
    expect(EVENTS.undoRemoveItem(w)).toBeNull()
    expect(itemsOf(after(w, 'back', 'chooseJPY', 'itemise', 'undoRemoveItem')).lineItems[0].lineTotal).toBe('30')
  })

  it('Back on a new expense discards nothing', () => {
    const w = after(world(), 'typeAmount', 'itemise', 'typeItem', 'untick')
    expect(backDiscards(w.state)).toBe(false)
    expect(after(w, 'back').state.draft.atMeal).toEqual(['u1'])
  })

  it('somebody unticked at the meal stays unticked through Back, Itemised and a reload', () => {
    const w = after(world(), 'typeAmount', 'typeTitle', 'itemise', 'typeItem', 'untick', 'back', 'itemise')
    expect(peopleAtMeal(draftOf(w))).toEqual(['u1'])
    expect(peopleAtMeal(draftOf(after(w, 'reopen')))).toEqual(['u1'])
  })

  it('an ambiguous line or amount is not read by another currency', () => {
    const line = after(world(), 'typeTitle', 'itemise', 'typeItemAmbiguous', 'back', 'chooseJPY', 'itemise')
    expect([itemsOf(line).lineItems[0].lineTotal, EVENTS.save(line)]).toEqual(['12.505', null])
    const amount = after(world(), 'typeAmbiguous', 'typeTitle', 'chooseJPY')
    expect(EVENTS.save(amount)).toBeNull()
    expect(draftOf(after(amount, 'readAmount')).amount).toBe('12505')
  })

  it('Undo and Undo over items from the live app leave no question with nothing to ask about', () => {
    const w = after(STARTS.liveDraft(), 'itemise', 'scanFails', 'undoRemove', ...[])
    const again = EVENTS.undoRemove(w) ?? w
    expect(questionOf(again)?.kind === 'figures' && !draftOf(again).items).toBe(false)
  })

  it('a line pushed below nothing is not saved', () => {
    const w = after(world(), 'typeTitle', 'itemise', 'discountAndRound')
    expect(computeDraftLines(itemsOf(w)).some((l) => l.totalMinor < 0)).toBe(true)
    expect(EVENTS.save(w)).toBeNull()
  })

  it('the only person ticked leaves and the form is reloaded: nothing saves, never "everyone"', () => {
    const w = after(STARTS.onlySamTicked(), 'removeSam', 'reopen', 'itemise')
    expect(onTrip(peopleAtMeal(draftOf(w)), w.roster)).toEqual([])
    expect(EVENTS.save(w)).toBeNull()
  })

  it('somebody who has left keeps their place through a tick on somebody else, on either screen', () => {
    const items = after(STARTS.savedWithLeaver(), 'untick')
    expect(peopleAtMeal(draftOf(items))).toEqual(['u1'])
    const form = after(STARTS.savedWithLeaver(), 'back', 'tickOnForm')
    expect(EVENTS.save(form)).not.toBeNull()
  })

  it('an expense that names only people who have left can still be saved', () => {
    expect(EVENTS.save(STARTS.savedOnlyLeaver())).not.toBeNull()
  })

  it('an emptied amount with shares the currency cannot hold still has an answer', () => {
    const w = after(world(), 'typeFraction', 'splitCustom', 'typeSharesFraction', 'typeZero', 'chooseJPY')
    expect(answers(w)!.length).toBeGreaterThan(0)
  })

  it('Undo and Undo again never leaves typed items under the newer receipt', () => {
    const w = after(STARTS.scanOverTyped(), 'removePhoto', 'scanNoItems', 'undoRemove', 'undoRemove')
    expect(who(draftOf(w).items)).toEqual([])
  })

  it('Undo and Undo again comes back to exactly what was there', () => {
    const w = after(world(), 'scan', 'removePhoto', 'scanNoItems', 'undoRemove')
    const there = who(draftOf(w).items)
    expect(who(draftOf(after(w, 'undoRemove', 'undoRemove')).items)).toEqual(there)
  })
})

// ---------------------------------------------------------------------------
// Long sequences. The table above is exhaustive but short; some faults take eight or nine events. These are random walks, seeded so a failure repeats.
// ---------------------------------------------------------------------------

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WALKS = Number(env.EDITOR_TABLE_WALKS ?? (DEPTH > 3 ? 60_000 : 4_000))
const STEPS = 30
/** Events that end the walk are taken only now and then, so that walks are long. */
const ENDS = ['save', 'close', 'closeAndDiscard']

describe('the same rules over long random sequences', () => {
  it.runIf(SHARD === 1)(`${WALKS} walks of ${STEPS} events`, () => {
    const names = Object.keys(EVENTS)
    const starts = Object.keys(STARTS)
    const rand = random(20261223)
    const rules = new Map<string, string>()
    let steps = 0
    for (let walk = 0; walk < WALKS; walk++) {
      const start = starts[walk % starts.length]
      let w = STARTS[start]()
      const path = [start]
      for (let i = 0; i < STEPS && !w.done; i++) {
        const name = names[Math.floor(rand() * names.length)]
        if (ENDS.includes(name) && rand() < 0.9) continue
        try {
          const next = EVENTS[name](w)
          if (!next) continue
          path.push(name)
          check(w, next, name)
          w = next
          steps++
        } catch (err) {
          const rule = (err as Error).message.split('\n')[0]
          const sequence = path[path.length - 1] === name ? path.join(' > ') : [...path, name].join(' > ')
          if (!rules.has(rule) || sequence.length < rules.get(rule)!.length) rules.set(rule, sequence)
          break
        }
      }
    }
    expect([...rules]).toEqual([])
    if (env.EDITOR_TABLE_COUNT) process.stdout.write(`walks ${WALKS} steps ${steps}\n`)
  }, 900_000)
})

// ---------------------------------------------------------------------------
// Somebody else acts between opening the form and saving it
// ---------------------------------------------------------------------------

describe('another person acts between open and save', () => {
  type Row = { id: string; line_item_id: string; user_id: string; quantity_claimed: number; amount_owed: number; leftover_quantity: number; leftover_amount: number }
  const line = (id: string, n: number, total: number, table = false) => ({ id, line_number: n, name_original: id, quantity: 1, subtotal: total, total_amount: total, shared_by_all: table })
  const claim = (line_item_id: string, user_id: string, amount: number, spare = 0): Row => ({ id: `${line_item_id}-${user_id}`, line_item_id, user_id, quantity_claimed: 1, amount_owed: amount, leftover_quantity: spare ? 1 : 0, leftover_amount: spare })
  const opened = (): Snapshot => ({
    expense: {
      id: 'e', amount: 90, currency: 'GBP', paid_by: 'me', description: 'Dinner', payment_date: '2026-03-04', category: 'food', vendor_name: null, participant_ids: ['me', 'bo', 'cy'], fx_rate: null, splits: [], updated_at: 't0',
      line_items: [line('wine', 1, 60), line('bread', 2, 30)], claims: [],
    } as unknown as Snapshot['expense'],
    people: ['me', 'bo', 'cy'].map((user_id) => ({ user_id, active: true })),
    done: [],
    notThere: [],
  })
  const rows = (s: Snapshot) => s.expense.claims as unknown as Row[]
  const set = (s: Snapshot, claims: Row[]) => ({ ...s, expense: { ...s.expense, claims: claims as never } })
  const ACTS: Record<string, (s: Snapshot) => Snapshot | null> = {
    boClaims: (s) => (rows(s).some((c) => c.user_id === 'bo') ? null : set(s, [...rows(s), claim('wine', 'bo', 60)])),
    cyClaims: (s) => (rows(s).some((c) => c.user_id === 'cy') ? null : set(s, [...rows(s), claim('bread', 'cy', 30)])),
    boUnclaims: (s) => (rows(s).some((c) => c.user_id === 'bo') ? set(s, rows(s).filter((c) => c.user_id !== 'bo')) : null),
    sharesLeftovers: (s) => (rows(s).some((c) => c.leftover_amount) ? null : set(s, [...rows(s).filter((c) => c.line_item_id !== 'bread'), claim('bread', 'cy', 30, 30)])),
    boSaysDone: (s) => (s.done.includes('bo') ? null : { ...s, done: [...s.done, 'bo'] }),
    cyWasNotThere: (s) => (s.notThere.includes('cy') ? null : { ...s, notThere: [...s.notThere, 'cy'] }),
    boEdits: (s) => (s.expense.description === 'Lunch' ? null : { ...s, expense: { ...s.expense, description: 'Lunch' } }),
    cyLeaves: (s) => (s.people.some((p) => p.user_id === 'cy' && p.active === false) ? null : { ...s, people: s.people.map((p) => (p.user_id === 'cy' ? { ...p, active: false } : p)) }),
    boDeletes: () => null,
  }
  const saveLine = (id: string, total: number) => ({ name_original: id, name_english: null, quantity: 1, unit_price: total, subtotal: total, tax_amount: 0, service_amount: 0, line_discount_amount: null, total_amount: total, keepFromLineItemId: id })
  const MINE: Record<string, () => ReceiptWrite> = {
    nothing: () => ({ header: { currency: 'GBP', paid_by: 'me' }, lines: [saveLine('wine', 60), saveLine('bread', 30)] }),
    tip: () => ({ header: { currency: 'GBP', paid_by: 'me' }, lines: [saveLine('wine', 66), saveLine('bread', 33)] }),
    wineDearer: () => ({ header: { currency: 'GBP', paid_by: 'me' }, lines: [saveLine('wine', 66), saveLine('bread', 30)] }),
    breadGone: () => ({ header: { currency: 'GBP', paid_by: 'me' }, lines: [saveLine('wine', 60)] }),
    cyUnticked: () => ({ header: { currency: 'GBP', paid_by: 'me', participant_ids: ['me', 'bo'] }, lines: [saveLine('wine', 60), saveLine('bread', 30)] }),
  }
  const owes = (s: Snapshot) => Object.fromEntries(rows(s).map((c) => [c.user_id, Math.round(c.amount_owed * 100)]))

  it('every act of others, in every order up to three, before every save: said or refused, and never silently', () => {
    let sequences = 0
    const bad: string[] = []
    const names = Object.keys(ACTS)
    const visit = (now: Snapshot | null, did: string[]) => {
      for (const [mine, write] of Object.entries(MINE)) {
        sequences += 1
        const before = opened()
        const check = checkReceiptSave({ opened: before, now, write: write(), me: 'me', baseCurrency: 'GBP', confirmationEnabled: false, nameOf: (id) => id })
        const where = `${did.join(' > ') || 'nobody'} / ${mine}`
        const changed = JSON.stringify(now) !== JSON.stringify(before)
        if (!now || now.expense.description !== 'Dinner') {
          if (!check.blocked) bad.push(`${where}: saved over another person's edit or deletion`)
          continue
        }
        if (check.blocked) {
          bad.push(`${where}: refused: ${check.blocked}`)
          continue
        }
        if (changed && check.notices.length === 0) bad.push(`${where}: nothing said about what others did`)
        if (!changed && check.notices.length > 0) bad.push(`${where}: said something happened when nothing did`)
        // Anybody whose money differs from what is stored now is named with both figures.
        for (const id of ['bo', 'cy']) {
          const was = owes(now)[id] ?? 0
          const after = check.expected[id] ?? 0
          if (was !== after && !check.changes.some((c) => c.userId === id && c.before === was && c.after === after)) bad.push(`${where}: ${id} ${was} to ${after} not named`)
          if (was !== after && !check.text?.includes(id)) bad.push(`${where}: ${id} not in the words`)
        }
        // The write lands as said: nothing to report. One claim more in between: reported.
        const written = set(now, rows(now).flatMap((c) => (check.expected[c.user_id] ? [{ ...c, amount_owed: check.expected[c.user_id] / 100 }] : [])))
        if (differsFromSaid(check.expected, written, 'me', (id) => id)) bad.push(`${where}: reported a difference where there is none`)
        const raced = set(written, [...rows(written).filter((c) => c.user_id !== 'bo'), claim('wine', 'bo', 99)])
        if (!differsFromSaid(check.expected, raced, 'me', (id) => id)) bad.push(`${where}: a change during the write went unreported`)
      }
      if (did.length === 3) return
      for (const act of names) {
        const next = act === 'boDeletes' ? null : now && ACTS[act](now)
        if (!now || (act !== 'boDeletes' && !next)) continue
        visit(next, [...did, act])
      }
    }
    visit(opened(), [])
    expect(bad.slice(0, 8)).toEqual([])
    expect(sequences).toBeGreaterThan(1500)
    if (env.EDITOR_TABLE_COUNT) console.log(`another person acts: ${sequences} sequences`)
    expect(clearedUnsaid([], ['bo'], 'me', (id) => id)).toContain('bo')
    expect(checkSplitSave({ before: [{ user_id: 'bo', amount: 20 }], after: [{ user_id: 'bo', amount: 20 }], me: 'me', wasCurrency: 'GBP', currency: 'GBP', baseCurrency: 'GBP', nameOf: (id) => id })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Somebody else SAVES while the form is open: a save writes only what this person changed
// ---------------------------------------------------------------------------

describe('a save writes only what this person changed, relative to what is stored', () => {
  const PEOPLE = ['me', 'bo', 'cy']
  const row = (id: string, n: number, name: string, total: number) => ({ id, line_number: n, name_original: name, name_english: null, quantity: 1, unit_price: total, subtotal: total, tax_amount: 0, service_amount: 0, total_amount: total })
  const shares = (amounts: number[], type: string) => PEOPLE.map((user_id, i) => ({ user_id, amount: amounts[i], split_type: type, percentage: null, shares: null }))
  const stored = (items: boolean) =>
    ({
      id: 'e', description: 'Dinner', vendor_name: null, amount: 60, currency: 'GBP', payment_date: '2026-03-02', category: 'food', participant_ids: PEOPLE, receipt_url: null, paid_by: 'me',
      splits: items ? [] : shares([20, 20, 20], 'equal'), claims: [], rate_source: null, fx_rate: null, fx_rate_date: null, base_currency_amount: null, updated_at: 't',
      line_items: items ? [row('a', 1, 'soup', 10), row('b', 2, 'fish', 20), row('c', 3, 'wine', 30)] : [],
    }) as unknown as ExpenseWithDetails
  const formOf = (e: ExpenseWithDetails) => openingDraft({ editing: e, blank: emptyWizardDraft({ today: '2026-03-02', baseCurrency: 'GBP', currentUserId: 'me', allParticipantIds: PEOPLE }), defaultTagged: PEOPLE, parsed: null, receipt: null, receiptPath: null, active: PEOPLE })
  const on = (e: ExpenseWithDetails, draft: ExpenseWizardDraft, event: EditorEvent) => step({ draft, session: openingSession({ editing: e, initial: draft, restored: false, parsed: null, receipt: null, receiptPath: null }) }, event).draft
  type Edit = (e: ExpenseWithDetails, d: ExpenseWizardDraft, who: 'my' | 'their') => ExpenseWizardDraft
  const field = (patch: (who: 'my' | 'their') => Partial<ExpenseWizardDraft>): Edit => (e, d, who) => on(e, d, { type: 'edit', patch: patch(who) })
  const COMMON: Record<string, Edit> = {
    nothing: (_e, d) => d,
    title: field((who) => ({ description: `${who} title` })),
    payer: field((who) => ({ paidBy: who === 'my' ? 'cy' : 'bo' })),
    date: field((who) => ({ paymentDate: who === 'my' ? '2026-03-04' : '2026-03-03' })),
    category: field((who) => ({ category: who === 'my' ? 'other' : 'transport' })),
  }
  const PLAIN: Record<string, Edit> = {
    ...COMMON,
    amount: field((who) => ({ amount: who === 'my' ? '66' : '90' })),
    split: (e, d, who) => {
      const a = Number(d.amount) / 3
      const x = who === 'my' ? 5 : 10
      return on(e, on(e, d, { type: 'edit', patch: { splitMode: 'custom' } }), { type: 'edit', patch: { splitEntries: PEOPLE.map((userId, i) => ({ userId, value: String(i === 0 ? a + x : i === 1 ? a - x : a) })) } })
    },
  }
  const items = (e: ExpenseWithDetails, d: ExpenseWizardDraft, next: ItemizedDraft) => on(e, d, { type: 'items', items: next })
  const priced = (at: number): Edit => (e, d, who) => {
    const line = shownItems(d).lineItems[at]
    return line ? items(e, d, setLineAmount(shownItems(d), line.lineNumber, 'lineTotal', who === 'my' ? '27' : '25')) : d
  }
  const ITEMS: Record<string, Edit> = {
    ...COMMON,
    price: priced(1),
    otherPrice: priced(0),
    tip: (e, d, who) => items(e, d, { ...shownItems(d), adjustments: { ...shownItems(d).adjustments, tipMinor: who === 'my' ? 900 : 600 } }),
    add: (e, d, who) => {
      const more = addLineItem(shownItems(d))
      const last = more.lineItems[more.lineItems.length - 1]
      return items(e, d, setLineAmount({ ...more, lineItems: more.lineItems.map((l) => (l === last ? { ...l, nameOriginal: `${who} dessert` } : l)) }, last.lineNumber, 'lineTotal', '9'))
    },
    drop: (e, d) => (shownItems(d).lineItems[1] ? items(e, d, removeLineItem(shownItems(d), shownItems(d).lineItems[1].lineNumber)) : d),
  }

  /** What the database holds once `draft` is written over `was`: only the keys sent are written. */
  function write(was: ExpenseWithDetails, draft: ExpenseWizardDraft, byItems: boolean) {
    const figures = byItems ? buildSaveLines(shownItems(draft)) : null
    const full = figures
      ? buildItemizedExpensePayload(draft, { currency: draft.currency, totalMajor: fromMinorUnits(figures.totalMinor, draft.currency), lineItems: figures.lines }, null, 'keep', was.receipt_url)
      : buildExpensePayload(draft, Number(draft.amount), was.receipt_url, null, { includeParticipantIds: false })
    const sent: Record<string, unknown> = changedOnly(full, was)
    delete sent.ai_parsed
    delete sent.status
    const next = { ...was, ...sent } as ExpenseWithDetails
    if (figures) next.line_items = figures.lines.map((l, i) => ({ ...l, id: l.keepFromLineItemId ?? `new-${l.name_original}`, line_number: i + 1 })) as never
    else if (moneyKey(draft) !== moneyKey(formOf(was))) next.splits = buildSplitRows(draft, Number(draft.amount), { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }, 'GBP') as never
    return { sent, next }
  }

  const facts = (d: ExpenseWizardDraft) => ({
    description: d.description,
    paidBy: d.paidBy,
    paymentDate: d.paymentDate,
    category: d.category,
  })
  const lines = (d: ExpenseWizardDraft) => new Map(shownItems(d).lineItems.filter((l) => l.existingLineItemId).map((l) => [l.existingLineItemId!, JSON.stringify([l.nameOriginal, Number(l.lineTotal)])]))
  const added = (d: ExpenseWizardDraft) => shownItems(d).lineItems.filter((l) => !l.existingLineItemId).map((l) => JSON.stringify([l.nameOriginal, Number(l.lineTotal)]))

  /** The rule, said without the code: mine where I changed it (and kept mine where they did too), otherwise theirs. */
  function expected(base: ExpenseWizardDraft, mine: ExpenseWizardDraft, theirs: ExpenseWizardDraft, side: 'mine' | 'theirs', byItems: boolean) {
    const pick = <T,>(b: T, m: T, t: T): T => (m === b ? t : t === b || t === m ? m : side === 'mine' ? m : t)
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(facts(base)) as Array<keyof ReturnType<typeof facts>>) out[k] = pick(facts(base)[k], facts(mine)[k], facts(theirs)[k])
    if (!byItems) out.money = pick(moneyKey(base), moneyKey(mine), moneyKey(theirs))
    else {
      const [b, m, t] = [lines(base), lines(mine), lines(theirs)]
      const all: string[] = []
      for (const id of new Set([...b.keys(), ...t.keys()])) {
        const v = b.has(id) ? pick(b.get(id), m.get(id), t.get(id)) : t.get(id)
        if (v) all.push(v)
      }
      out.lines = [...all, ...added(mine)].sort()
      out.tip = pick(shownItems(base).adjustments.tipMinor, shownItems(mine).adjustments.tipMinor, shownItems(theirs).adjustments.tipMinor)
    }
    return out
  }
  const got = (e: ExpenseWithDetails, byItems: boolean) => {
    const d = formOf(e)
    return byItems
      ? { ...facts(d), lines: [...lines(d).values(), ...added(d)].sort(), tip: shownItems(d).adjustments.tipMinor }
      : { ...facts(d), money: moneyKey(d) }
  }

  it.each([
    ['header and plain split', false],
    ['items', true],
  ])('%s: their save before my change, after it, and during the retry', (_name, byItems) => {
    const acts = byItems ? ITEMS : PLAIN
    const bad: string[] = []
    let sequences = 0
    for (const [myName, mineEdit] of Object.entries(acts)) {
      for (const [first, a] of Object.entries(acts)) {
        for (const second of [null, ...Object.keys(acts)]) {
          for (const side of ['mine', 'theirs'] as const) {
            for (const mineAfter of [false, true]) {
              sequences += 1
              const where = `mine ${myName}${mineAfter ? ' (made after the first rebase)' : ''} | theirs ${first} then ${second} | ${side}`
              let row0 = stored(byItems)
              let base = formOf(row0)
              let mine = mineAfter ? base : mineEdit(row0, base, 'my')
              let wanted: Record<string, unknown> | null = null
              for (const theirEdit of [a, second ? acts[second] : null]) {
                if (!theirEdit) continue
                const now = write(row0, theirEdit(row0, formOf(row0), 'their'), byItems).next
                const theirs = formOf(now)
                const choices = Object.fromEntries(['description', 'paidBy', 'paymentDate', 'category', 'money', 'people', 'adjustments', 'a', 'b', 'c', ...now.line_items.map((l) => l.id)].map((k) => [k, side]))
                const merged = rebase(base, mine, theirs, choices, (id) => id)
                wanted = expected(base, mine, theirs, side, byItems)
                // Everything asked about is something both changed; nothing is asked where only one did.
                if (merged.conflicts.length && merged.changes.length === 0) bad.push(`${where}: asked about a change it does not name`)
                row0 = now
                base = theirs
                mine = merged.draft
              }
              if (mineAfter) {
                mine = mineEdit(row0, mine, 'my')
                wanted = expected(base, mine, base, side, byItems)
              }
              // Items that would not save at all (nothing left) are refused on screen.
              if (byItems && (shownItems(mine).lineItems.length === 0 || validateDraftLines(shownItems(mine)).length > 0)) continue
              const { sent, next } = write(row0, mine, byItems)
              const result = JSON.stringify(got(next, byItems))
              if (result !== JSON.stringify(wanted && orderLike(got(next, byItems), wanted))) bad.push(`${where}: ${result} is not ${JSON.stringify(wanted)}`)
              for (const key of ['description', 'paid_by', 'payment_date', 'category', 'amount'] as const) {
                if (key in sent && String(sent[key]) === String(row0[key])) bad.push(`${where}: sent ${key} unchanged`)
              }
            }
          }
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([])
    expect(sequences).toBeGreaterThan(1000)
    if (env.EDITOR_TABLE_COUNT) console.log(`somebody else saves, ${_name}: ${sequences} sequences`)
  })
  const orderLike = (shape: object, value: Record<string, unknown>) => Object.fromEntries(Object.keys(shape).map((k) => [k, value[k]]))

  // ---- a change of split in progress, when somebody else saves ---------------------------------------------------------------------------------
  const open = (e: ExpenseWithDetails): EditorState => {
    const draft = formOf(e)
    return { draft, session: openingSession({ editing: e, initial: draft, restored: false, parsed: null, receipt: null, receiptPath: null }) }
  }
  const after = (state: EditorState, event: EditorEvent): EditorState => step(state, event)
  const typed = (state: EditorState, rows: Array<[string, string]>) =>
    rows.reduce((acc, [name, total]) => {
      const shown = shownItems(acc.draft)
      const blank = shown.lineItems.length === 1 && !shown.lineItems[0].lineTotal
      const next = blank ? shown : addLineItem(shown)
      const last = next.lineItems[next.lineItems.length - 1]
      return after(acc, { type: 'items', items: setLineAmount({ ...next, lineItems: next.lineItems.map((l) => (l === last ? { ...l, nameOriginal: name } : l)) }, last.lineNumber, 'lineTotal', total) })
    }, state)
  /** Every state a change of split can be in: from which stored kind, and what the person has done. */
  const PENDING: Record<string, [boolean, (e: ExpenseWithDetails) => EditorState]> = {
    'split, on the items screen, nothing typed': [false, (e) => after(open(e), { type: 'openItems' })],
    'split, one item typed': [false, (e) => typed(after(open(e), { type: 'openItems' }), [['mine one', '60']])],
    'split, two items typed': [false, (e) => typed(after(open(e), { type: 'openItems' }), [['mine one', '40'], ['mine two', '20']])],
    'items, switched to an even split': [true, (e) => after(after(open(e), { type: 'back' }), { type: 'edit', patch: { splitMode: 'equal', splitEntries: [] } })],
    'items, switched to shares': [true, (e) => after(after(open(e), { type: 'back' }), { type: 'edit', patch: { splitMode: 'shares', splitEntries: PEOPLE.map((userId) => ({ userId, value: '1' })) } })],
  }
  const onScreen = (s: EditorState) =>
    s.session.screen === 'items'
      ? JSON.stringify(['items', shownItems(s.draft).lineItems.filter((l) => l.nameOriginal || l.lineTotal).map((l) => [l.nameOriginal, Number(l.lineTotal)])])
      : JSON.stringify(['form', s.draft.splitMode, moneyKey(s.draft)])

  it('a change of split in progress × their save × each choice: what is on screen is kept, or the person chose theirs', () => {
    const bad: string[] = []
    let sequences = 0
    for (const [name, [byItems, build]] of Object.entries(PENDING)) {
      const row0 = stored(byItems)
      for (const [theirName, theirEdit] of Object.entries(byItems ? ITEMS : PLAIN)) {
        for (const theirConversion of [false, true]) {
          for (const side of ['mine', 'theirs'] as const) {
            sequences += 1
            const where = `${name} | theirs ${theirName}${theirConversion ? ' and converted' : ''} | ${side}`
            const mine = build(row0)
            let now = write(row0, theirEdit(row0, formOf(row0), 'their'), byItems).next
            if (theirConversion)
              now = (byItems ? { ...now, line_items: [], splits: shares([20, 20, 20], 'equal') } : { ...now, splits: [], line_items: [row('t', 1, 'theirs', 90)], amount: 90 }) as unknown as ExpenseWithDetails
            const theirs = formOf(now)
            const merged = rebase(formOf(row0), mine.draft, theirs, Object.fromEntries(['description', 'paidBy', 'paymentDate', 'category', 'money', 'people', 'adjustments', 'a', 'b', 'c'].map((k) => [k, side])), (id) => id)
            const next = step(mine, { type: 'rebase', draft: merged.draft, keepScreen: !merged.theirSplit, saved: { lines: now.line_items.length, claims: 0, rate: { currency: 'GBP', rate: null }, items: theirs.items } })
            const theyMovedIt = moneyKey(theirs) !== moneyKey(formOf(row0)) || theirs.splitMode !== formOf(row0).splitMode || JSON.stringify(lines(theirs).size ? [...lines(theirs).values()] : []) !== JSON.stringify(lines(formOf(row0)).size ? [...lines(formOf(row0)).values()] : [])
            const iMovedIt = onScreen(mine) !== onScreen(open(row0)) && !name.endsWith('nothing typed')
            if (iMovedIt && theyMovedIt && !merged.conflicts.some((c) => c.id === 'money')) bad.push(`${where}: both changed the split and it was not asked`)
            if (iMovedIt && !(theyMovedIt && side === 'theirs') && onScreen(next) !== onScreen(mine)) bad.push(`${where}: lost ${onScreen(mine)}, now ${onScreen(next)}`)
            if (iMovedIt && theyMovedIt && side === 'theirs' && (moneyKey(next.draft) !== moneyKey(theirs) || next.session.screen !== (theirs.splitMode === 'itemized' ? 'items' : 'form'))) bad.push(`${where}: chose theirs and did not get it`)
            for (const c of merged.changes) {
              const was = /: was (.*), now (.*)\.$/.exec(c)
              if (was && was[1] === was[2]) bad.push(`${where}: a row where was and now are the same: ${c}`)
            }
          }
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([])
    expect(sequences).toBeGreaterThan(150)
    if (env.EDITOR_TABLE_COUNT) console.log(`a change of split in progress: ${sequences} sequences`)
  })
})

it("a scan's offer is still there after somebody else's change is taken in", () => {
  const start = openingDraft({ editing: null, blank: emptyWizardDraft({ today: '2026-03-02', baseCurrency: 'GBP', currentUserId: 'me', allParticipantIds: ['me'] }), defaultTagged: ['me'], parsed: null, receipt: null, receiptPath: null })
  const session = { ...openingSession({ editing: null, initial: start, restored: false, parsed: null, receipt: null, receiptPath: null }), offer: { amount: '12', currency: 'GBP' } as never }
  const next = step({ draft: start, session }, { type: 'rebase', draft: start, keepScreen: true, saved: { lines: 0, claims: 0, rate: { currency: 'GBP', rate: null }, items: undefined } })
  expect(next.session.offer).toEqual(session.offer)
})

// ---------------------------------------------------------------------------
// Somebody else changes the saved expense: the receipt photo, and what "Keep my form as it is" keeps
// ---------------------------------------------------------------------------

describe('the receipt photo and "keep my form": every pair of changes', () => {
  const base = (receipt: string | null) => ({ ...savedExpense({}), receipt_url: receipt }) as ExpenseWithDetails
  const PHOTOS = [null, 'a', 'b']
  const MINE_PHOTO = [null, 'a', 'picked']
  const EDITS: Array<Partial<ExpenseWizardDraft>> = [{}, { description: 'Ramen' }, { amount: '4000' }, { paymentDate: '2026-02-03' }]

  it('a photo somebody removed or replaced is said in words, both attaching is two cards, and the kept line says what stays', () => {
    let cases = 0
    for (const was of [null, 'a']) for (const theirs of PHOTOS) for (const mine of MINE_PHOTO) for (const theirEdit of EDITS) for (const myEdit of EDITS) {
      const b = opened(base(was))
      const m = { ...b, ...myEdit, ...(myEdit.amount && { money: undefined }), receiptPath: mine }
      const t = { ...b, ...theirEdit, ...(theirEdit.amount && { money: undefined }), receiptPath: theirs }
      const r = rebase(b, m, t, {}, (id) => id)
      cases++
      const row = r.rows.find((x) => x.id === 'receiptPath')
      if (theirs === was) expect(row).toBeUndefined()
      else if (theirs === null) expect(row?.text).toBe('They removed it.')
      else if (was !== null) expect(row?.text).toBe('They attached a different one.')
      else expect(row?.text).toBe('They attached one.')
      if (theirs && theirs !== was && mine === 'picked') {
        const c = r.conflicts.find((x) => x.id === 'receiptPath')!
        expect([c.their.value, c.mine.value]).toEqual(['Use their photo', 'Use my photo'])
      }
      const line = keptLine(r)
      expect(line).toMatch(/ Nothing is saved yet\.$/)
      if (r.conflicts.length !== 1) expect(line).toBe('What you entered stays. Nothing is saved yet.')
      else if (r.conflicts[0].id === 'money') expect(line).toBe('Your ¥4,000 split stays. Nothing is saved yet.')
      else if (r.conflicts[0].id === 'description') expect(line).toBe('Your title "Ramen" stays. Nothing is saved yet.')
      else expect(line).toMatch(/^(Your .+ stays|What you entered stays)\./)
    }
    expect(cases).toBeGreaterThan(200)
  })

  it('the currency question has one line for the buttons that wait for it', () => {
    expect(CURRENCY_FIRST).toBe('Answer the question above first.')
  })
})

// ---------------------------------------------------------------------------
// The third round's events, in every order with the ones they can meet. A table of their own, so that the main one stays as fast as it was.
// ---------------------------------------------------------------------------

/** A new expense as the component opens it for somebody whose last one here was in `remembered`. */
const openedIn = (remembered: string | null, expenses: Array<{ currency: string; created_at: string }> = [], today = '2026-03-01') => {
  const trip = { base_currency: 'GBP', start_date: '2026-02-27', end_date: '2026-03-05' }
  return { ...BLANK(), currency: openingCurrency({ remembered, trip, expenses, today }) }
}
const chip = (which: 'last' | 'trip'): Apply =>
  onForm((w) => {
    if (w.editing) return null
    const code = which === 'last' ? 'JPY' : 'GBP'
    return currencyChips(draftOf(w).currency, 'JPY', 'GBP').includes(code) ? choose(code)(w) : null
  })

/** The last plain expense here: split 1 and ½ between Alex and Sam, or Alex alone. */
const lastExpense = (ids: string[], shares?: number[]) => [{ paid_by: 'u1', created_at: '1', line_items: [], splits: ids.map((user_id, i) => ({ user_id, split_type: shares ? 'shares' : 'equal', shares: shares?.[i] ?? null })) }] as never
const sameAsLast = (ids: string[], shares?: number[]): Apply =>
  onForm((w) => {
    if (w.editing) return null
    const again = lastTime(lastExpense(ids, shares), 'u1', w.roster, asSeen(draftOf(w), allowedIn(w)).participantIds)
    if (!again) return null
    if (splitLocked(draftOf(w), w.state.session.claimed)) return null
    const next = run(w, { type: 'edit', patch: again.patch })
    const got = asSeen(draftOf(next), allowedIn(next)).participantIds
    expect([...got].sort(), 'same as last time ticks the people it named').toEqual([...again.ids].sort())
    expect(got.every((id) => w.roster.includes(id)), 'same as last time names somebody who has left').toBe(true)
    if (shares) expect(draftOf(next).splitMode).toBe('shares')
    const mine = { ...next.mine }
    delete mine.atMeal
    if (shares) delete mine.shares
    return { ...next, mine, unticked: untickedAfter(w, asSeen(draftOf(w), allowedIn(w)).participantIds, got) }
  })
/** Sam flies in after the day on the form. */
const TRAVEL = [{ id: 't', category: 'flight', event_date: '2026-03-03', participant_ids: ['u2'], metadata: { travel_details: true, direction: 'arrival' }, title: 'Sam arrives', updated_at: '1' }] as never
/** Between the date an event can set (20 Feb, bought ahead) and a new expense's own (1 Mar, on the trip and before Sam). */
const TRIP_START = '2026-02-25'
const TRIP_END = '2026-03-10'
/** The day after the one a new form opens on. */
const NEXT_DAY = '2026-03-02'
const whoIsAsked = (d: ExpenseWizardDraft, ticked = d.participantIds, over: Partial<AskedAbout> = {}) =>
  notThereOn(TRAVEL, d.paymentDate, ticked, { me: 'u1', payer: d.paidBy, answered: d.leftOutAsked, start: TRIP_START, end: TRIP_END, undecided: false, ...over })
const tick = (ids: (w: World) => string[]): Apply =>
  onForm((w) => {
    const was = asSeen(draftOf(w), allowedIn(w)).participantIds
    const next = run(w, { type: 'edit', patch: { participantIds: ids(w) } })
    const mine = { ...next.mine }
    delete mine.atMeal
    return { ...next, mine, unticked: untickedAfter(w, was, asSeen(draftOf(next), allowedIn(next)).participantIds) }
  })
const shareStep = (by: 1 | -1): Apply =>
  onForm((w) => {
    if (draftOf(w).splitMode !== 'shares') return null
    const entries = draftOf(w).splitEntries
    const now = Number(entries.find((e) => e.userId === 'u2')?.value ?? '1')
    const value = String(stepShares(now, by))
    const next = run(w, { type: 'edit', patch: { splitEntries: [...entries.filter((e) => e.userId !== 'u2'), { userId: 'u2', value }] } })
    expect(Number(value) % 0.5, 'shares go in halves').toBe(0)
    const mine = { ...next.mine }
    delete mine.shares
    return { ...next, mine }
  })

const ROUND3: Record<string, Apply> = {
  everyoneGoing: onForm((w) => {
    const before = draftOf(w).participantIds
    const next = tick((x) => everyoneGoing(x.roster.filter((id) => !x.deleted.includes(id)), draftOf(x).participantIds, x.roster))(w)!
    for (const id of before.filter((x) => !w.roster.includes(x))) expect(draftOf(next).participantIds, '"Everyone going" unticked somebody who has left').toContain(id)
    return next
  }),
  clearPeople: tick(() => []),
  sameAsLastAlone: sameAsLast(['u1']),
  sameAsLastShares: sameAsLast(['u1', 'u2'], [1, 0.5]),
  leaveSamOut: onForm((w) => {
    if (w.editing) return null
    const away = whoIsAsked(draftOf(w), asSeen(draftOf(w), allowedIn(w)).participantIds)
    if (!away) return null
    const next = tick((x) => leaveOutPatch(draftOf(x), away.userId).participantIds!)(w)!
    const marked = run(next, { type: 'edit', patch: { leftOutAsked: leaveOutPatch(draftOf(w), away.userId).leftOutAsked } })
    expect(whoIsAsked(draftOf(marked), ['u1', 'u2']), 'asked again after it was answered').toBeNull()
    return marked
  }),
  samWasPartOfIt: onForm((w) => {
    if (w.editing) return null
    const away = whoIsAsked(draftOf(w), asSeen(draftOf(w), allowedIn(w)).participantIds)
    if (!away) return null
    const next = run(w, { type: 'edit', patch: partOfItPatch(draftOf(w), away.userId) })
    expect(draftOf(next).participantIds, '"They were part of it" unticked somebody').toEqual(draftOf(w).participantIds)
    expect(whoIsAsked(draftOf(next), ['u1', 'u2']), 'asked again after "They were part of it"').toBeNull()
    return next
  }),
  fewerShares: shareStep(-1),
  moreShares: shareStep(1),
  chooseByLastChip: chip('last'),
  chooseByTripChip: chip('trip'),
}
// ---- written down on the phone, and answers that are lost -------------------------------------------------------------------------------------
const NO_RATE = { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }
/** What the component sends for this form, as the database would then hold it. */
const sentOf = (w: World): Sent => {
  const seen = asSeen(draftOf(w), allowedIn(w))
  const amount = draftAmountMajor(draftOf(w))
  const rate = seen.currency === 'GBP' ? null : Number(seen.fxRateOverride) || null
  return { expense: buildExpensePayload(seen, amount, draftOf(w).receiptPath, null, { includeParticipantIds: true }), splits: buildSplitRows(seen, amount, NO_RATE), manualRate: rate }
}
const storedOf = (sent: Sent): StoredExpense => ({ ...sent.expense, splits: [...sent.splits!], fx_rate: sent.manualRate, rate_source: sent.manualRate ? 'manual' : null })
/** Everything about an expense that the person can see, in one string: the truth `replayDifference` is held to. */
const everything = (e: StoredExpense) =>
  JSON.stringify([Number(e.amount), e.currency, e.payment_date, e.paid_by, e.description, e.category, e.vendor_name ?? null, [...(e.participant_ids ?? [])].sort(), (e.splits ?? []).map((s) => `${s.user_id} ${s.amount} ${s.split_type}`).sort(), !!e.receipt_url, Number(e.fx_rate) || 0])
const plainNew = (w: World) => !w.done && !w.editing && !w.asked && screenOf(w) === 'form' && keepable(w.state)

const lost: Record<string, Apply> = {
  keepOnPhone: (w) => {
    if (!plainNew(w) || pendingCurrency(draftOf(w)) || choiceShown(w.state) || !validateForm(asSeen(draftOf(w), allowedIn(w)), { title: true, amount: true }).canSubmit) return null
    const kept = JSON.parse(JSON.stringify(asSeen(draftOf(w), allowedIn(w)))) as ExpenseWizardDraft
    // Closed, and opened again from the row: what comes back is what the screen stated, under the same id.
    const session = openingSession({ editing: null, initial: kept, restored: false, parsed: null, receipt: null, receiptPath: null, kept: true })
    expect(closeAsks({ draft: kept, session }), 'closing a kept expense loses nothing').toBe(false)
    const next: World = { ...w, state: { draft: kept, session }, kept, stored: null, mine: {}, unticked: w.unticked }
    expect([sentOf(next), kept.clientId], 'what is opened is what was kept').toEqual([sentOf(w), draftOf(w).clientId])
    return next
  },
  /** The database takes it and the answer never arrives. */
  answerLost: (w) => (!plainNew(w) || w.frozen || !save(w) ? null : { ...w, server: w.server ?? storedOf(sentOf(w)) }),
  freeze: (w) => (w.done || w.frozen ? null : { ...w, frozen: true }),
  archive: (w) => (w.done || w.archived ? null : { ...w, archived: true }),
  /** "Remove from this phone", on the form, the frozen screen or the list: a kept expense only, whatever the trip has become. */
  removeKept: (w) => (w.kept && !w.asked ? { ...w, kept: undefined, removed: w.kept, done: true, stored: null } : null),
  undoRemoveKept: (w) => (w.removed ? { ...w, kept: w.removed, removed: undefined } : null),
  /** The row on the phone tapped again. A frozen or archived trip opens the list instead: there is no form to add from. */
  openKept: (w) => {
    if (!w.done || !w.kept || w.frozen || w.archived) return null
    const draft = JSON.parse(JSON.stringify(w.kept)) as ExpenseWizardDraft
    const session = openingSession({ editing: null, initial: draft, restored: false, parsed: null, receipt: null, receiptPath: null, kept: true })
    return { ...w, state: { draft, session }, done: false, stored: null, mine: {} }
  },
  save: (w) => {
    // A frozen or archived trip has no form to save from: a kept expense stays where it is.
    if (w.asked || pickEditorScreen(!!w.frozen || !!w.archived, false) === 'frozen') return null
    const next = EVENTS.save(w)
    if (!next || w.editing || screenOf(w) !== 'form') return next
    const sent = storedOf(sentOf(w))
    if (!w.server) return { ...next, server: sent, kept: undefined }
    const differs = replayDifference(w.server, sentOf(w))
    expect(differs.length === 0, `a repeated create is success only where nothing differs (${differs.join()})`).toBe(everything(w.server) === everything(sent))
    return differs.length ? { ...w, asked: sent } : { ...next, kept: undefined }
  },
  changeIt: (w) => (w.asked && !w.frozen ? { ...w, server: w.asked, asked: undefined, kept: undefined, done: true, stored: null } : null),
  leaveIt: (w) => (w.asked ? { ...w, asked: undefined, kept: undefined, done: true, stored: null } : null),
}
/** After every event: one expense at most, the phone's copy stays until it is known to be saved, and "added" means what the screen stated. */
function checkKept(before: World, next: World, name: string) {
  if (before.kept && !next.kept) expect(['save', 'changeIt', 'leaveIt', 'removeKept'], 'the phone\'s copy went without a confirmed save or a removal').toContain(name)
  if (name === 'removeKept' || name === 'undoRemoveKept') expect(next.server, 'removing from the phone, or undoing it, reached the database').toEqual(before.server)
  if (name === 'undoRemoveKept') expect(next.kept, 'Undo brought back something else').toEqual(before.removed)
  if (name === 'save' && before.archived) expect(next.server, 'an archived trip was written to').toEqual(before.server)
  if (before.server && name !== 'changeIt') expect(next.server, 'what is stored changed without being asked').toEqual(before.server)
  if (next.done && !before.done && (name === 'save' || name === 'changeIt')) {
    const stated = name === 'save' ? (before.editing || screenOf(before) !== 'form' ? null : storedOf(sentOf(before))) : before.asked!
    if (stated) expect(everything(next.server!), 'said to be added, and something else is stored').toBe(everything(stated))
  }
}

const MET = ['dayTurns', 'setDate', 'typeAmount', 'typeFraction', 'typeAmbiguous', 'emptyAmount', 'typeTitle', 'chooseEUR', 'splitShares', 'splitCustom', 'typeShares', 'splitEqual', 'tickOnForm', 'scan', 'scanNoCurrency', 'scanNothing', 'itemise', 'back', 'typeItem', 'discard', 'undoDiscard', 'reopen', 'close', 'closeAndDiscard', 'save']
const roundThreeEvents = (): Record<string, Apply> =>
  Object.fromEntries(
    Object.entries({ ...Object.fromEntries(MET.map((n) => [n, EVENTS[n]])), ...ROUND3, ...lost }).map(([name, apply]) => [
      name,
      // While the question is up, only its own buttons answer.
      (w: World) => {
        if (w.asked && name !== 'changeIt' && name !== 'leaveIt') return null
        const next = apply(w)
        if (next) checkKept(w, next, name)
        return next
      },
    ]),
  )

// ---- money back on a saved expense, and somebody else changing its amount meanwhile ------------------------------------------------------------
const offersMoneyBack = (w: World) => !!w.editing && !w.frozen && draftOf(w).currency === w.editing.currency && w.editing.line_items.length === 0
const back = (text: string): Apply =>
  onForm((w) => {
    if (!offersMoneyBack(w)) return null
    const from = Number(w.editing!.amount)
    const next = run(w, { type: 'moneyBack', from, text })
    // Exactly what typing the figure does.
    const result = moneyBack(from, text, w.editing!.currency)
    const typed = step(w.state, { type: 'edit', patch: { amount: 'amount' in result ? result.amount : String(from) } }).draft
    expect({ ...draftOf(next), moneyBack: undefined }, 'money back is not the same as typing the figure').toEqual({ ...typed, moneyBack: undefined })
    const mine = { ...next.mine }
    delete mine.amount
    return { ...next, mine }
  })
/** Somebody else saves another amount; the person answers the usual question one way. */
const theyChange = (side: 'mine' | 'theirs', amount: number): Apply =>
  onForm((w) => {
    if (!w.editing || w.frozen || w.editing.line_items.length > 0 || Number(w.editing.amount) === amount) return null
    const stored = { ...w.editing, amount, splits: w.editing.splits.map((x) => ({ ...x, amount: amount / w.editing!.splits.length })) } as ExpenseWithDetails
    const [base, theirs] = [opened(w.editing), opened(stored)]
    const merged = rebase(base, fromNewAmount(draftOf(w), base, stored), theirs, { money: side }, (id) => id)
    const next = run(w, { type: 'rebase', draft: merged.draft, saved: { lines: 0, claims: 0, rate: { currency: stored.currency, rate: theirs.fxRateOverride }, items: theirs.items } })
    const d = draftOf(next)
    if (d.moneyBack && 'amount' in moneyBack(amount, d.moneyBack, d.currency)) expect(held(d), 'the sum starts from the new amount').toBe(amount - Number(d.moneyBack))
    if (side === 'theirs' && draftOf(w).moneyBack) expect([held(d), d.moneyBack], 'their figure, and no sum of mine').toEqual([amount, undefined])
    const mine = { ...next.mine }
    delete mine.amount
    delete mine.currency
    delete mine.shares
    return { ...next, editing: stored, mine }
  })
const refund: Record<string, Apply> = {
  backSome: back('40'),
  backAll: back('3000'),
  backTooMuch: back('5000'),
  backNothing: back(''),
  theyChangeMine: theyChange('mine', 4000),
  theyChangeTheirs: theyChange('theirs', 4000),
  theyChangeBelow: theyChange('theirs', 30),
}
/** The amount with money back on the form is always the saved one less that: never a sum from an older figure. */
function checkBack(next: World, name: string) {
  const d = draftOf(next)
  if (!next.editing || !d.moneyBack || next.done) return
  const result = moneyBack(Number(next.editing.amount), d.moneyBack, d.currency)
  if ('amount' in result) expect(held(d), `the sum and the box disagree after ${name}`).toBe(Number(result.amount))
}
const splitSaved = (split_type: 'equal' | 'custom' | 'shares') => {
  const e = { ...savedExpense({}), splits: [{ user_id: 'u1', split_type, amount: 2000, shares: split_type === 'shares' ? 2 : null }, { user_id: 'u2', split_type, amount: 1000, shares: split_type === 'shares' ? 1 : null }] } as unknown as ExpenseWithDetails
  return world(opened(e), { editing: e })
}
const REFUND_STARTS: Record<string, () => World> = { equal: () => splitSaved('equal'), exact: () => splitSaved('custom'), shares: () => splitSaved('shares'), receipt: () => after(editWorld({ lines: 1 }), 'back') }

describe('money back: equal, exact, shares and a receipt, in yen on a trip in pounds, with freezing and somebody else changing it', () => {
  const events = (): Record<string, Apply> =>
    Object.fromEntries(
      Object.entries({ ...Object.fromEntries(['typeAmount', 'emptyAmount', 'typeTitle', 'chooseGBP', 'chooseJPY', 'splitEqual', 'splitShares', 'splitCustom', 'tickOnForm', 'close', 'closeAndDiscard', 'save'].map((n) => [n, EVENTS[n]])), ...refund, freeze: lost.freeze }).map(([name, apply]) => [
        name,
        (w: World) => {
          if (w.frozen && name === 'save') return null
          const next = apply(w)
          if (next) checkBack(next, name)
          return next
        },
      ]),
    )
  it.each(Object.keys(REFUND_STARTS))('%s', (start) => {
    const out: Walk = { found: [], seen: new Map() }
    const sequences = walk(REFUND_STARTS[start](), DEPTH, [start], out, events())
    const rules = new Map<string, string>()
    for (const f of [...out.found].sort((a, b) => a.sequence.length - b.sequence.length)) if (!rules.has(f.rule)) rules.set(f.rule, f.sequence.join(' > '))
    expect([...rules]).toEqual([])
    expect(sequences).toBeGreaterThan(50)
  }, 900_000)

  it('property: money back of x saves what typing the lower amount saves, to the yen and the penny', () => {
    const rand = random(7)
    for (let i = 0; i < 2000; i++) {
      const currency = ['GBP', 'JPY', 'KWD', 'EUR'][i % 4]
      const places = currency === 'JPY' ? 0 : 2
      const unit = 10 ** places
      const from = (2 + Math.floor(rand() * 1_000_000)) / unit
      const x = (1 + Math.floor(rand() * (from * unit - 1))) / unit
      const e = { ...savedExpense({}), currency, amount: from, splits: [{ user_id: 'u1', split_type: 'equal', amount: from }] } as unknown as ExpenseWithDetails
      const w = world(opened(e), { editing: e })
      const lower = (Math.round((from - x) * unit) / unit).toFixed(places)
      const byBack = step(w.state, { type: 'moneyBack', from, text: x.toFixed(places) }).draft
      const byHand = step(w.state, { type: 'edit', patch: { amount: lower } }).draft
      const fx = { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }
      const write = (d: ExpenseWizardDraft) => [buildExpensePayload(d, draftAmountMajor(d), null, null), buildSplitRows(d, draftAmountMajor(d), fx)]
      expect(write(byBack), `${from} ${currency} less ${x}`).toEqual(write(byHand))
    }
  })
})

const ROUND3_STARTS: Record<string, () => World> = {
  inYen: () => world(openedIn('JPY')),
  inTripCurrency: () => world(openedIn(null)),
  newestExpense: () => world(openedIn(null, [{ currency: 'EUR', created_at: '1' }, { currency: 'JPY', created_at: '2' }])),
  restoredOverRemembered: () => world({ ...openedIn('JPY'), currency: 'GBP', amount: '55.20', description: 'Lift passes' }, {}, true),
}

describe('the third round: every order of its events', () => {
  it.each(Object.keys(ROUND3_STARTS))('%s', (start) => {
    const out: Walk = { found: [], seen: new Map() }
    const sequences = walk(ROUND3_STARTS[start](), DEPTH, [start], out, roundThreeEvents())
    const rules = new Map<string, string>()
    for (const f of [...out.found].sort((a, b) => a.sequence.length - b.sequence.length)) if (!rules.has(f.rule)) rules.set(f.rule, f.sequence.join(' > '))
    expect([...rules]).toEqual([])
    expect(sequences).toBeGreaterThan(50)
  }, 900_000)

  it('clear leaves nobody and nothing saves; same as last time and halves are what the screen states', () => {
    const none = after(world(), 'typeAmount', 'typeTitle', 'clearPeople')
    expect(EVENTS.save(none)).toBeNull()
    expect(ROUND3.sameAsLastAlone(editWorld({}))).toBeNull()
    const shares = after(world(), 'typeAmount', 'typeTitle', 'clearPeople', 'sameAsLastShares', 'fewerShares')
    expect(draftOf(shares).splitEntries.find((e) => e.userId === 'u2')?.value).toBe('0.5')
    expect([stepShares(1, -1), stepShares(2, -1), stepShares(3, -1), stepShares(1.5, 1), stepShares(2, 1)]).toEqual([0.5, 1.5, 2, 2, 3])
    expect(after(world(), 'typeAmount', 'typeTitle', 'leaveSamOut').state.draft.participantIds).toEqual(['u1'])
  })

  it('¥4,800 saved and the answer lost, then ¥5,200: asked, and only "Change it" moves what is stored', () => {
    const w = after(world(), 'typeAmount', 'typeTitle', 'answerLost', 'typeFraction', 'save')
    expect([w.asked?.amount, w.server?.amount, w.done]).toEqual([12.5, 20, false])
    expect(after(w, 'changeIt').server?.amount).toBe(12.5)
    expect(after(w, 'leaveIt').server?.amount).toBe(20)
    expect(after(world(), 'typeAmount', 'typeTitle', 'answerLost', 'save').done).toBe(true)
  })

  it('keep, open again, already saved, frozen: one expense, and it stays on the phone until it is known to be in', () => {
    const w = after(world(), 'typeAmount', 'typeTitle', 'answerLost', 'keepOnPhone')
    expect(w.kept).toBeTruthy()
    expect(after(w, 'save').kept).toBeUndefined()
    const frozen = after(w, 'freeze')
    expect([lost.save(frozen), frozen.kept?.amount]).toEqual([null, '20'])
    for (const closed of [frozen, after(w, 'archive')]) {
      expect([lost.openKept(after(closed, 'removeKept')), lost.save(closed)]).toEqual([null, null])
      expect(after(closed, 'removeKept', 'undoRemoveKept').kept).toEqual(w.kept)
      expect(after(closed, 'removeKept').kept).toBeUndefined()
    }
    expect(lost.keepOnPhone(editWorld({}))).toBeNull()
    expect(lost.keepOnPhone(after(world(), 'scan', 'itemise', 'back'))).toBeNull()
  })

  it('on the phone: read back, at most twenty, and no sweep of old drafts takes it', () => {
    const m = new Map<string, string>()
    const storage = { get length() { return m.size }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
    vi.stubGlobal('window', { localStorage: storage, dispatchEvent: () => true })
    const draft = (i: number) => ({ ...BLANK(), clientId: `c${i}`, amount: '1', description: 'x' })
    for (let i = 0; i < KEPT_LIMIT; i++) expect(keepExpense('u1', 't1', draft(i), i)).toBe(true)
    expect(keepExpense('u1', 't1', draft(99), 99)).toBe(false)
    expect(keepExpense('u1', 't1', { ...draft(0), amount: '2' }, 100)).toBe(true)
    purgeExpiredDrafts(1, Date.now() + 10_000_000)
    expect(listKept('u1', 't1')).toHaveLength(KEPT_LIMIT)
    expect([listKept('u2', 't1'), listKept('u1', 't2')]).toEqual([[], []])
    removeKept('u1', 't1', 'c0')
    expect(listKept('u1').map((k) => k.clientId)).not.toContain('c0')
    storage.setItem = () => {}
    expect(keepExpense('u1', 't1', draft(0))).toBe(false)
    vi.unstubAllGlobals()
  })

  it('the currency it opens in: last used, else the newest expense while the trip is on, else the trip\'s; a scan and a restored draft win', () => {
    expect(ROUND3_STARTS.inYen().state.draft.currency).toBe('JPY')
    expect(ROUND3_STARTS.newestExpense().state.draft.currency).toBe('JPY')
    expect(openedIn(null, [{ currency: 'JPY', created_at: '2' }], '2026-03-09').currency).toBe('GBP')
    expect(after(world(openedIn('EUR')), 'scan').state.draft).toMatchObject({ currency: 'JPY', amount: '2000' })
    expect(after(ROUND3_STARTS.restoredOverRemembered(), 'reopen').state.draft.currency).toBe('GBP')
  })
})

// ---- the day of the trip, and who was there -----------------------------------------------------------------------------------------------------

describe('"Were they part of it?": every case', () => {
  const on = (paymentDate: string, paidBy = 'u1'): ExpenseWizardDraft => ({ ...BLANK(), paymentDate, paidBy })
  /** Bea (u2) flies in on 3 Mar; the trip is 25 Feb to 10 Mar. */
  it.each([
    ['before the trip', on('2026-02-24'), {}, null],
    ['on the first day', on('2026-02-25'), {}, 'u2'],
    ['after they arrived, on the last day', on('2026-03-10'), {}, null],
    ['after the trip', on('2026-03-11'), {}, null],
    ['with the dates not decided', on('2026-02-26'), { undecided: true }, null],
    ['about yourself', on('2026-02-26'), { me: 'u2' }, null],
    ['about the payer', on('2026-02-26', 'u2'), {}, null],
    ['a second time', { ...on('2026-02-26'), leftOutAsked: ['u2'] } as ExpenseWizardDraft, {}, null],
  ] as Array<[string, ExpenseWizardDraft, Partial<AskedAbout>, string | null]>)('%s', (_name, draft, over, who) => {
    expect(whoIsAsked(draft, ['u1', 'u2'], over)?.userId ?? null).toBe(who)
  })

  it('says who, what their travel says, and asks', () => {
    expect(whoIsAsked(on('2026-02-26'), ['u1', 'u2'])!.words('Tom')).toBe("Tom's travel says they arrive on 3 Mar, after this. Were they part of it?")
  })

  it('a date nobody chose follows the day; a picked, a scanned and a restored chosen one stay', () => {
    const moved = (w: World) => draftOf(run(w, { type: 'today', day: NEXT_DAY })).paymentDate
    expect(moved(world())).toBe(NEXT_DAY)
    expect(moved(after(world(), 'setDate'))).toBe('2026-02-20')
    expect(moved(after(world(), 'scan'))).toBe('2026-02-14')
  })
})
