/**
 * Everything that happens to the add/edit expense form, as pure steps: the form's values (`draft`, the part that is kept in storage) and what is known
 * only in this sitting (`session`: what the person typed, the scan the form holds, what a scan offers). The editor runs these, and `editorTable.test.ts`
 * runs them in every order.
 *
 * Two rules everything here follows:
 * - Forgetting a scan drops all it brought: items, notes, the itemise choice, the offer and the stored items draft. Typed fields stay.
 * - Scanned or typed figures carry their own currency (`draft.figures`). Once the person has chosen another, or a receipt's number stands under another,
 *   nothing is saved or itemised until they have said which is meant (see `pendingFigures`).
 */
import { moneyToMajor } from '../../../lib/money/parseMoneyInput'
import type { ReceiptParseResult } from '../../../shared/contracts/receiptParseResult'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import { fieldsChanged, mergeScanIntoDraft, stillOffered, differs, type OwnedField, type ReceiptOffer } from './mergeScan'
import { draftFromParsedReceipt, type ExpenseWizardDraft } from './wizardState'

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
  beforeItemise: { values: Pick<ExpenseWizardDraft, 'amount' | 'currency' | 'fxRateOverride'>; changed: ReadonlySet<OwnedField> } | null
  itemiseDismissed: boolean
  /** The person set how it is split in this sitting: that answers a later receipt's question too. */
  splitChosen: boolean
  /** A receipt has been read into this form since the last photo that was not. */
  readOnce: boolean
  /** A photo was attached without being read after one that had been: the first one's items and notes are gone, and the form says so. */
  readDropped: boolean
}

export interface EditorState {
  draft: ExpenseWizardDraft
  session: EditorSession
}

/** What the stored items draft must lose: all of it, or only items that came from a scan (ones typed by hand stay). */
export type DropItems = 'all' | 'scanned'

/** Does a stored items draft go? One written earlier does not say where its items came from, and counts as scanned: only typed-in ones are kept. */
export function dropsItems(which: DropItems, stored: { fromScan?: boolean } | null): boolean {
  return which === 'all' || stored?.fromScan !== false
}

export interface Step extends EditorState {
  dropItems?: DropItems
}

export function newSession(restored: boolean, scan: ScanData | null): EditorSession {
  return { changed: new Set(), editedHere: false, restored, showRestored: restored, scan, offer: null, read: null, currencyChosen: false, beforeItemise: null, itemiseDismissed: false, splitChosen: false, readOnce: scan !== null, readDropped: false }
}

const forgotten = (session: EditorSession): EditorSession => ({ ...session, scan: null, offer: null, read: null, beforeItemise: null, itemiseDismissed: false })

type Figures = ExpenseWizardDraft['figures']

/** A receipt that goes takes its figures with it, unless the question about them is open and its number is still in the amount box. */
function figuresWithoutScan(draft: ExpenseWizardDraft): Figures {
  const f = draft.figures
  if (!f?.scanned) return f
  return f.ask && f.currency !== draft.currency && moneyToMajor(draft.amount, draft.currency) === f.total ? f : undefined
}

/** The person (or a value of the receipt's they asked for) puts another currency on the form: the figures, if any, are now asked about. */
function chosen(draft: ExpenseWizardDraft, currency: string): Figures {
  const f = draft.figures
  if (!f || currency === draft.currency) return f
  // Leaving the figures' own currency: remember the amount, which is one in that currency.
  const kept = draft.currency === f.currency ? ((moneyToMajor(draft.amount, draft.currency) ?? 0) > 0 ? draft.amount : undefined) : f.kept
  return { ...f, ask: currency !== f.currency, kept }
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
  | { type: 'useReceiptValues' }
  | { type: 'justSplit' }
  | { type: 'itemise' }
  | { type: 'undoItemise' }
  /** The answer "keep the numbers": the figures are in the chosen currency after all. (Stored items are relabelled by the component.) */
  | { type: 'keepNumbers' }
  /** The answer "keep it in yen": the form takes the figures' currency, and the amount it had in it. */
  | { type: 'keepFiguresCurrency' }
  /** The items screen has figures of its own (a scan keeps what it read). */
  | { type: 'items'; currency: string; total: number }
  /** Items in another currency than the form's were about to be opened: ask first. */
  | { type: 'askItems'; currency: string; total: number }
  | { type: 'discard'; blank: ExpenseWizardDraft }

/** Receipt values put in the form are the receipt's, not typed: a later scan may replace them. */
function taken(state: EditorState, values: Partial<ExpenseWizardDraft>): EditorState {
  const changed = new Set(state.session.changed)
  fieldsChanged(values).forEach((f) => changed.delete(f))
  const rate = values.currency && values.currency !== state.draft.currency ? { fxRateOverride: null } : null
  const figures = values.currency ? { figures: chosen(state.draft, values.currency) } : null
  return { draft: { ...state.draft, ...values, ...rate, ...figures }, session: { ...state.session, changed } }
}

export function step(state: EditorState, event: EditorEvent): Step {
  const { draft, session } = state
  switch (event.type) {
    case 'edit': {
      const { patch } = event
      const changed = new Set(session.changed)
      fieldsChanged(patch).forEach((f) => changed.add(f))
      const money = 'amount' in patch || 'currency' in patch || 'fxRateOverride' in patch
      const split = 'splitMode' in patch || 'splitEntries' in patch || 'participantIds' in patch
      return {
        draft: { ...draft, ...patch, ...(patch.currency !== undefined && draft.figures && { figures: chosen(draft, patch.currency) }) },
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
      // What this receipt's figures are in. Under another currency they are asked about when that currency is the person's choice, or the amount shown
      // is the receipt's own number. (An amount they typed, in the currency the form opened with, stays theirs: the receipt's values are offered.)
      const read = draftFromParsedReceipt(blank, parsed, path).figures
      const asks = !!read && read.currency !== merged.draft.currency && (session.changed.has('currency') || moneyToMajor(merged.draft.amount, merged.draft.currency) === read.total)
      const figures: Figures = read ? { ...read, ask: asks } : figuresWithoutScan(current)
      // "Restored your unsaved expense" stays while something restored is still on the form.
      const kept = (before: string, after: string) => before.trim() !== '' && before === after
      return {
        draft: { ...merged.draft, figures },
        session: {
          ...session,
          scan: { parsed, receipt },
          offer: merged.offer,
          read: { amount: parsed.total > 0 ? String(parsed.total) : '', currency: parsed.currency || merged.draft.currency },
          currencyChosen: false,
          beforeItemise: null,
          itemiseDismissed: session.splitChosen,
          readOnce: true,
          readDropped: false,
          showRestored: session.showRestored && (kept(current.amount, merged.draft.amount) || kept(current.description, merged.draft.description)),
        },
        // Items of an earlier receipt must not turn up under this one. A receipt with no items leaves what was typed by hand.
        dropItems: receipt && receipt.line_items.length > 0 ? 'all' : 'scanned',
      }
    }
    case 'attachUnread':
      return {
        draft: { ...draft, receiptPath: event.path, figures: figuresWithoutScan(draft) },
        session: { ...forgotten(session), readOnce: false, readDropped: session.readDropped || session.readOnce },
        dropItems: 'scanned',
      }
    case 'pickFile':
      return { draft: { ...draft, figures: figuresWithoutScan(draft) }, session: forgotten(session), dropItems: 'scanned' }
    case 'removeReceipt':
      return { draft: { ...draft, receiptPath: null, figures: figuresWithoutScan(draft) }, session: { ...forgotten(session), editedHere: true }, dropItems: 'scanned' }
    case 'useReceiptValues': {
      if (!session.offer) return state
      const next = taken(state, stillOffered(draft, session.offer))
      return { draft: next.draft, session: { ...next.session, offer: null, beforeItemise: null } }
    }
    case 'justSplit':
      return { draft, session: { ...session, itemiseDismissed: true } }
    case 'itemise': {
      // The items are the receipt's, so is their currency: itemising takes the receipt's amount and currency, and says so with Undo.
      const { read } = session
      if (!read || session.currencyChosen || (draft.figures?.ask && draft.figures.currency !== draft.currency)) return state
      const { amount, currency } = read
      if (draft.currency === currency && (amount === '' || !differs(draft, amount, currency))) return state
      const next = taken(state, { currency, ...(amount !== '' && { amount }) })
      const values = { amount: draft.amount, currency: draft.currency, fxRateOverride: draft.fxRateOverride }
      return { draft: next.draft, session: { ...next.session, beforeItemise: { values, changed: session.changed } } }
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
      const figures = draft.figures && { ...draft.figures, ask: false }
      return { draft: { ...draft, ...values, ...(figures && { figures }) }, session: { ...session, changed, beforeItemise: null } }
    }
    case 'keepNumbers': {
      const f = draft.figures
      if (!f) return state
      return {
        draft: { ...draft, figures: { currency: draft.currency, total: f.total, scanned: f.scanned, ask: false } },
        session: { ...session, currencyChosen: true, beforeItemise: null },
      }
    }
    case 'keepFiguresCurrency': {
      const f = draft.figures
      if (!f) return state
      // The amount it had in that currency; else the receipt's total (a number typed since is in the other currency).
      const amount = f.kept ?? (f.scanned ? String(f.total) : draft.amount)
      const next = taken(state, { currency: f.currency, amount })
      return { draft: { ...next.draft, figures: { ...f, ask: false, kept: undefined } }, session: { ...next.session, currencyChosen: true, beforeItemise: null } }
    }
    case 'items': {
      if (draft.figures?.scanned) return state
      const figures = event.total > 0 ? { currency: event.currency, total: event.total, scanned: false, ask: false } : undefined
      return { draft: { ...draft, figures }, session }
    }
    case 'askItems': {
      const f = draft.figures
      const figures = f && f.currency === event.currency ? { ...f, ask: true } : { currency: event.currency, total: event.total, scanned: false, ask: true }
      return { draft: { ...draft, figures }, session }
    }
    case 'discard':
      return { draft: event.blank, session: newSession(false, null), dropItems: 'all' }
  }
}
