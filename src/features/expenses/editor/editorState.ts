/**
 * Everything that happens to the add/edit expense form, as pure steps: the form's values (`draft`, the part that is kept in storage, items included) and what
 * is known only in this sitting (`session`: what the person typed, the scan the form holds, what a scan offers). The editor runs these, and
 * `editorTable.test.ts` runs them in every order.
 *
 * The rules everything here follows:
 * - An amount is read once, when it is typed or scanned, and held (heldMoney.ts). A change of currency converts what is held, never the text.
 * - Scanned or typed item figures carry their own currency (`draft.figures`). Once the person has chosen another, or a receipt's number stands under
 *   another, nothing is saved or itemised until they have said which is meant (readCurrency.ts).
 * - Forgetting a scan drops all it brought: items, notes, the itemise choice, the offer. Typed fields stay, and what was dropped can be put back.
 * - "Use what I typed" drops nothing: the items are left aside, untouched, and wanting them again asks again.
 */
import { fromMinorUnits } from '../../../lib/money'
import type { ReceiptParseResult } from '../../../shared/contracts/receiptParseResult'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import { draftTotalMinor, fromReceiptParseResult, emptyItemizedDraft, itemsInCurrency, itemsNeedAsking, type ItemizedDraft } from '../itemized/itemizedState'
import { heldOf, heldNumber, moveHeld, readHeld, type Held } from './heldMoney'
import { fieldsChanged, mergeScanIntoDraft, stillOffered, differs, type OwnedField, type ReceiptOffer } from './mergeScan'
import { currencyQuestion, pendingCurrency, agreement, type AnswerId } from './readCurrency'
import { draftFromParsedReceipt, type ExpenseWizardDraft, type Figures, type RemovedReceipt, type SplitEntry } from './wizardState'

export interface ScanData {
  parsed: ParsedReceiptData | null
  receipt: ReceiptParseResult | null
}

export interface EditorSession {
  /** What the person has changed in this sitting: a scan leaves those alone (a restored draft is not in here). */
  changed: ReadonlySet<OwnedField>
  editedHere: boolean
  /** The form came out of storage. */
  restored: boolean
  showRestored: boolean
  /** The scan the form holds; null once its receipt is removed, replaced or followed by one that was not read. */
  scan: ScanData | null
  offer: ReceiptOffer | null
  /** What Itemise takes from a scan read into this form. */
  read: { amount: string; currency: string } | null
  /** The person chose a currency since the scan: it is their correction of the receipt, and Itemise leaves it. */
  currencyChosen: boolean
  /** What the form said before Itemise took the receipt's amount and currency (null = it took nothing). */
  beforeItemise: {
    values: Pick<ExpenseWizardDraft, 'amount' | 'money' | 'currency' | 'fxRateOverride' | 'splitEntries' | 'figures'>
    changed: ReadonlySet<OwnedField>
  } | null
  itemiseDismissed: boolean
  /** The person set how it is split in this sitting: that answers a later receipt's question too. */
  splitChosen: boolean
  /** A receipt has been read into this form since the last photo that was not. */
  readOnce: boolean
  /** A photo was attached without being read after one that had been: the first one's items and notes are gone, and the form says so. */
  readDropped: boolean
  /** How many claims the saved expense's items have: with any, its items can't be left out. */
  claimed: number
  /** The restored expense that was discarded, until anything else is done. */
  discarded: EditorState | null
}

export interface EditorState {
  draft: ExpenseWizardDraft
  session: EditorSession
}

export interface Step extends EditorState {
  /** `openItems` only: the items screen may be shown. */
  opened?: boolean
}

export function newSession(restored: boolean, scan: ScanData | null, claimed = 0): EditorSession {
  return { changed: new Set(), editedHere: false, restored, showRestored: restored, scan, offer: null, read: null, currencyChosen: false, beforeItemise: null, itemiseDismissed: false, splitChosen: false, readOnce: scan !== null, readDropped: false, claimed, discarded: null }
}

const forgotten = (session: EditorSession): EditorSession => ({ ...session, scan: null, offer: null, read: null, beforeItemise: null, itemiseDismissed: false })

/** Is there anything on these items worth keeping? */
export const hasItems = (items: ItemizedDraft | undefined): items is ItemizedDraft =>
  !!items && (draftTotalMinor(items) > 0 || items.lineItems.some((l) => l.nameOriginal.trim() !== '' || l.lineTotal.trim() !== '' || l.unitPrice.trim() !== ''))

/** Custom split amounts after a change of currency: the same numbers, or (where the currency cannot hold them) left as they were held, to be asked about. */
function moveShares(entries: SplitEntry[], from: string, to: string): SplitEntry[] {
  return entries.map((e) => {
    if (e.value.trim() === '') return e
    const held = heldOf(e.value, e.money, from)
    const moved = moveHeld(e.value, held, held.currency, to)
    return moved ? { ...e, value: moved.text, money: moved } : { ...e, money: held }
  })
}

/** Another currency on the form: every held number goes with it, and the items' figures, if any, are now asked about. */
export function changeCurrency(draft: ExpenseWizardDraft, to: string): ExpenseWizardDraft {
  const from = draft.currency
  if (to === from) return draft
  const held = heldOf(draft.amount, draft.money, from)
  const moved = moveHeld(draft.amount, held, held.currency, to)
  const f = draft.figures
  const figures: Figures | undefined = f && (to === f.currency ? { ...f, ask: false, aside: false } : { ...f, ask: true })
  return {
    ...draft,
    currency: to,
    amount: moved ? moved.text : draft.amount,
    money: moved ?? held,
    figures,
    splitEntries: moveShares(draft.splitEntries, from, to),
    items: draft.items && itemsInCurrency(draft.items, to),
  }
}

const boxNumber = (draft: ExpenseWizardDraft): number | null => {
  const h = heldOf(draft.amount, draft.money, draft.currency)
  return h.minor === null ? null : fromMinorUnits(h.minor, h.currency)
}

/** A receipt that goes takes its figures with it, unless its own number is still in the amount box. */
function figuresWithoutScan(draft: ExpenseWizardDraft): Figures | undefined {
  const f = draft.figures
  if (!f?.scanned) return f
  return !f.aside && boxNumber(draft) === f.total ? { ...f, orphan: true } : undefined
}

/** The receipt leaves the form: its items go (typed ones stay) and can be put back. */
function drop(state: EditorState): { draft: ExpenseWizardDraft; session: EditorSession } {
  const { draft, session } = state
  const scanned = !!draft.items && draft.items.fromScan !== false
  const removed: RemovedReceipt | undefined =
    scanned && hasItems(draft.items) ? { receiptPath: draft.receiptPath, scan: session.scan, items: draft.items, figures: draft.figures } : draft.removed
  return { draft: { ...draft, items: scanned ? undefined : draft.items, figures: figuresWithoutScan(draft), removed }, session: forgotten(session) }
}

export type EditorEvent =
  /** The person typed, emptied or chose something on the form. */
  | { type: 'edit'; patch: Partial<ExpenseWizardDraft> }
  /** A scan was read into the open form. `newId` is used when the form was restored and nobody has touched it: its own id may already have been saved. */
  | { type: 'scan'; parsed: ParsedReceiptData; receipt: ReceiptParseResult | null; path: string | null; blank: ExpenseWizardDraft; newId: string }
  /** A photo attached without being read ("Just attach it", or a scan that failed). */
  | { type: 'attachUnread'; path: string }
  /** A new file picked from the form (Replace, or the first one). It is uploaded at save. */
  | { type: 'pickFile' }
  | { type: 'removeReceipt' }
  /** Undo of the last receipt (and items) taken off the form. */
  | { type: 'undoRemove' }
  | { type: 'useReceiptValues' }
  | { type: 'justSplit' }
  /** The only way into the items screen: it takes the receipt's amount and currency where nothing says otherwise, and asks first where something does. */
  | { type: 'openItems' }
  | { type: 'undoItemise' }
  /** An answer to the currency question. `agreed` is the list of roundings the person was shown (`agreement`); `rate` the manual rate of the currency gone back to. */
  | { type: 'answer'; id: AnswerId; agreed?: string; rate?: string | null }
  /** Undo of "Use what I typed". */
  | { type: 'undoAside' }
  /** An edit on the items screen. */
  | { type: 'items'; items: ItemizedDraft }
  /** A saved expense's item edits are thrown away (Back, then "Discard"). */
  | { type: 'discardItems'; items: ItemizedDraft | undefined }
  | { type: 'discard'; blank: ExpenseWizardDraft }
  | { type: 'undoDiscard' }

/** Receipt values put in the form are the receipt's, not typed: a later scan may replace them. */
function taken(state: EditorState, values: Partial<ExpenseWizardDraft>): EditorState {
  const changed = new Set(state.session.changed)
  fieldsChanged(values).forEach((f) => changed.delete(f))
  const { amount, currency, ...rest } = values
  let draft = state.draft
  if (currency && currency !== draft.currency) draft = { ...changeCurrency(draft, currency), fxRateOverride: null }
  if (amount !== undefined) {
    const money = heldNumber(Number(amount), draft.currency)
    const f = draft.figures
    draft = { ...draft, amount: money.text, money, figures: f && f.currency === draft.currency ? { ...f, kept: undefined, ask: false, aside: false } : f }
  }
  return { draft: { ...draft, ...rest }, session: { ...state.session, changed } }
}

/** Itemising a receipt that was read into this form takes its amount and currency, and says so with Undo. */
function takeForItems(state: EditorState): EditorState {
  const { draft, session } = state
  const { read } = session
  if (!read || session.currencyChosen || draft.figures?.aside) return state
  const { amount, currency } = read
  if (draft.currency === currency && (amount === '' || !differs(draft, amount, currency))) return state
  const next = taken(state, { currency, ...(amount !== '' && { amount }) })
  const { money, fxRateOverride, splitEntries, figures } = draft
  const values = { amount: draft.amount, money, currency: draft.currency, fxRateOverride, splitEntries, figures }
  return { draft: next.draft, session: { ...next.session, beforeItemise: { values, changed: session.changed } } }
}

export function step(state: EditorState, event: EditorEvent): Step {
  const next = run(state, event)
  // The offer to undo a discard lasts until something else is done.
  if (event.type !== 'discard' && next.session.discarded && next !== state) return { ...next, session: { ...next.session, discarded: null } }
  return next
}

function run(state: EditorState, event: EditorEvent): Step {
  const { draft, session } = state
  switch (event.type) {
    case 'edit': {
      const { patch } = event
      const changed = new Set(session.changed)
      fieldsChanged(patch).forEach((f) => changed.add(f))
      const money = 'amount' in patch || 'currency' in patch || 'fxRateOverride' in patch
      const split = 'splitMode' in patch || 'splitEntries' in patch || 'participantIds' in patch
      const { currency, amount, splitEntries, ...rest } = patch
      let next: ExpenseWizardDraft = currency !== undefined ? changeCurrency(draft, currency) : draft
      next = { ...next, ...rest }
      if (amount !== undefined) {
        const held: Held = readHeld(amount, next.currency)
        const f = next.figures
        // A number typed in the figures' own currency is what that currency's answer keeps.
        let figures = f && f.currency === next.currency ? { ...f, kept: held.minor ? held : undefined } : f
        // A number typed over a removed receipt's is the person's: there is nothing of the receipt's left to ask about.
        if (f?.orphan && !pendingCurrency(draft)) figures = undefined
        next = { ...next, amount, money: held, figures }
      }
      if (splitEntries !== undefined) {
        next = {
          ...next,
          splitEntries: splitEntries.map((e) => {
            const was = next.splitEntries.find((x) => x.userId === e.userId)
            if (was && was.value === e.value) return was
            return next.splitMode === 'custom' ? { userId: e.userId, value: e.value, money: readHeld(e.value, next.currency) } : e
          }),
        }
      }
      return {
        draft: next,
        session: {
          ...session,
          changed,
          editedHere: true,
          currencyChosen: session.currencyChosen || 'currency' in patch,
          beforeItemise: money ? null : session.beforeItemise,
          // Changing how it is split answers the receipt's question.
          itemiseDismissed: session.itemiseDismissed || split,
          splitChosen: session.splitChosen || split,
        },
      }
    }
    case 'scan': {
      const { parsed, receipt, path, blank, newId } = event
      const current = session.restored && !session.editedHere ? { ...draft, clientId: newId } : draft
      const merged = mergeScanIntoDraft({ current, blank, parsed, receiptPath: path, changed: session.changed })
      let next = merged.draft
      const fromScan = parsed.total > 0 && !session.changed.has('amount')
      if (fromScan) {
        const money = heldNumber(parsed.total, next.currency)
        next = { ...next, amount: money.text, money }
      } else if (next.currency !== current.currency) {
        next = { ...next, money: readHeld(next.amount, next.currency) }
      }
      if (next.currency !== current.currency) next = { ...next, splitEntries: moveShares(current.splitEntries, current.currency, next.currency) }
      // What this receipt's figures are in. Under another currency they are asked about when that currency is the person's choice, or the amount shown
      // is the receipt's own number. (An amount they typed, in the currency the form opened with, stays theirs: the receipt's values are offered.)
      const read = draftFromParsedReceipt(blank, parsed, path).figures
      const asks = !!read && read.currency !== next.currency && (session.changed.has('currency') || fromScan || boxNumber(next) === read.total)
      const theirs = read && read.currency === next.currency && session.changed.has('amount') ? heldOf(next.amount, next.money, next.currency) : undefined
      const figures: Figures | undefined = read ? { ...read, ask: asks, ...(theirs?.minor && { kept: theirs }) } : figuresWithoutScan(current)
      // Items of an earlier receipt must not turn up under this one. A receipt with no items leaves what was typed by hand.
      const hasLines = !!receipt && receipt.line_items.length > 0
      const before = current.items
      const items = hasLines
        ? fromReceiptParseResult(receipt.currency ? receipt : { ...receipt, currency: next.currency })
        : before && before.fromScan !== false ? undefined : before && itemsInCurrency(before, next.currency)
      const lost = hasItems(before) && (hasLines || before.fromScan !== false)
      const removed = lost ? { receiptPath: current.receiptPath, scan: session.scan, items: before, figures: current.figures } : next.removed
      // "Restored your unsaved expense" stays while something restored is still on the form.
      const kept = (was: string, is: string) => was.trim() !== '' && was === is
      return {
        draft: { ...next, figures, items, removed },
        session: {
          ...session,
          scan: { parsed, receipt },
          offer: merged.offer,
          read: { amount: parsed.total > 0 ? String(parsed.total) : '', currency: parsed.currency || next.currency },
          currencyChosen: false,
          beforeItemise: null,
          itemiseDismissed: session.splitChosen,
          readOnce: true,
          readDropped: false,
          showRestored: session.showRestored && (kept(current.amount, next.amount) || kept(current.description, next.description)),
        },
      }
    }
    case 'attachUnread': {
      const next = drop(state)
      return { draft: { ...next.draft, receiptPath: event.path }, session: { ...next.session, readOnce: false, readDropped: session.readDropped || session.readOnce } }
    }
    case 'pickFile':
      return drop(state)
    case 'removeReceipt': {
      const next = drop(state)
      return { draft: { ...next.draft, receiptPath: null }, session: { ...next.session, editedHere: true } }
    }
    case 'undoRemove': {
      const back = draft.removed
      if (!back) return state
      // What is on the form now is kept in its place, so this can be undone too.
      const now = hasItems(draft.items) ? { receiptPath: draft.receiptPath, scan: session.scan, items: draft.items, figures: draft.figures } : undefined
      const items = back.items && itemsInCurrency(back.items, draft.currency)
      let figures = back.figures && { ...back.figures, ask: back.figures.currency !== draft.currency, aside: false }
      if (!figures && items && itemsNeedAsking(items, draft.currency)) {
        figures = { currency: items.currency, total: fromMinorUnits(draftTotalMinor(items), items.currency), scanned: items.fromScan !== false, ask: true, aside: false }
      }
      return {
        draft: { ...draft, receiptPath: back.receiptPath, items, figures, removed: now },
        session: { ...forgotten(session), scan: back.scan, editedHere: true, readOnce: true, readDropped: false },
      }
    }
    case 'useReceiptValues': {
      if (!session.offer) return state
      const next = taken(state, stillOffered(draft, session.offer))
      return { draft: next.draft, session: { ...next.session, offer: null, beforeItemise: null } }
    }
    case 'justSplit':
      return { draft, session: { ...session, itemiseDismissed: true } }
    case 'openItems': {
      // With the question standing, a tap only goes to it.
      if (pendingCurrency(draft)) return { ...state, opened: false }
      const after = takeForItems(state)
      const d = after.draft
      const items = itemsInCurrency(d.items ?? emptyItemizedDraft(d.currency), d.currency)
      if (itemsNeedAsking(items, d.currency)) {
        const f = d.figures?.currency === items.currency ? d.figures : undefined
        const figures: Figures = {
          currency: items.currency,
          total: f?.total ?? fromMinorUnits(draftTotalMinor(items), items.currency),
          scanned: f ? f.scanned : items.fromScan !== false,
          kept: f?.kept,
          ask: true,
          aside: false,
        }
        return { draft: { ...d, items, figures }, session: after.session, opened: false }
      }
      // Items that are wanted again are no longer left aside.
      const figures = d.figures?.aside ? { ...d.figures, aside: false, ask: false } : d.figures
      return { draft: { ...d, items, figures }, session: after.session, opened: true }
    }
    case 'undoItemise': {
      if (!session.beforeItemise) return state
      const { values, changed: before } = session.beforeItemise
      // Only whose the money fields are goes back: anything typed since stays theirs.
      const changed = new Set(session.changed)
      for (const f of ['amount', 'currency', 'rate'] as const) {
        if (before.has(f)) changed.add(f)
        else changed.delete(f)
      }
      // The currency that comes back is the one the form had before: nobody chose it over the receipt's, so nothing is asked.
      const figures = values.figures && { ...values.figures, ask: false }
      return { draft: { ...draft, ...values, figures }, session: { ...session, changed, beforeItemise: null } }
    }
    case 'answer': {
      const answer = currencyQuestion(draft, { claimedItems: session.claimed })?.answers.find((a) => a.id === event.id)
      if (!answer || answer.unavailable || (answer.changes.length > 0 && event.agreed !== agreement(answer.changes))) return state
      const back = answer.id === 'keepCurrency'
      const changed = new Set(session.changed)
      // Gone back to the figures' currency: the amount is theirs, not typed over.
      if (back) (['amount', 'currency', 'rate'] as const).forEach((f) => changed.delete(f))
      return {
        draft: { ...draft, ...answer.result, ...(back && { fxRateOverride: event.rate ?? null }) },
        session: { ...session, changed, currencyChosen: true, beforeItemise: null },
      }
    }
    case 'undoAside': {
      const f = draft.figures
      if (!f?.aside) return state
      return { draft: { ...draft, figures: { ...f, aside: false, ask: f.currency !== draft.currency } }, session }
    }
    case 'items': {
      const { items } = event
      if (draft.figures?.scanned) return { draft: { ...draft, items }, session }
      const total = draftTotalMinor(items)
      const figures = total > 0 ? { currency: items.currency, total: fromMinorUnits(total, items.currency), scanned: false, ask: false } : undefined
      return { draft: { ...draft, items, figures }, session }
    }
    case 'discardItems': {
      const { items } = event
      if (draft.figures?.scanned || !items) return { draft: { ...draft, items }, session }
      const total = draftTotalMinor(items)
      const figures = total > 0 ? { currency: items.currency, total: fromMinorUnits(total, items.currency), scanned: false, ask: items.currency !== draft.currency } : undefined
      return { draft: { ...draft, items, figures }, session }
    }
    case 'discard':
      return { draft: event.blank, session: { ...newSession(false, null, session.claimed), discarded: state } }
    case 'undoDiscard':
      return session.discarded ?? state
  }
}
