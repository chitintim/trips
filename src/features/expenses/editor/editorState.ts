/**
 * Everything that happens to the add/edit expense form, as pure steps: the form's values (`draft`, the part that is kept in storage, items included) and what
 * is known only in this sitting (`session`: what the person typed, the scan the form holds, what a scan offers). The editor runs these, and
 * `editorTable.test.ts` runs them in every order.
 *
 * The rules everything here follows:
 * - An amount is read once, when it is typed or scanned, and held (heldMoney.ts). A change of currency converts what is held, never the text.
 * - Scanned or typed item figures carry their own currency (`draft.figures`). Once the person has chosen another, or a receipt's number stands under
 *   another, nothing is saved or itemised until they have said which is meant (readCurrency.ts).
 * - Forgetting a scan drops all it brought: items, figures, notes, the itemise choice, the offer. Typed fields stay, and what was dropped can be put back.
 *   A saved expense's items are not a scan's: its photo can go and they stay.
 * - Closing never loses work silently (`closeAsks`), and a discarded draft can be brought back until the form is closed.
 * - "Use what I typed" drops nothing: the items are left aside, untouched, and wanting them again asks again.
 */
import { fromMinorUnits } from '../../../lib/money'
import type { ReceiptParseResult } from '../../../shared/contracts/receiptParseResult'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import { draftTotalMinor, computeDraftLines, itemsAsk, fromReceiptParseResult, fromExpenseLineItems, emptyItemizedDraft, itemsInCurrency, itemsNeedAsking, itemsWorth, hasPrices, type ItemizedDraft } from '../itemized/itemizedState'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import { getCurrencyExponent } from '../../../lib/money'
import { startsDirty } from './expenseFormLogic'
import { savedPeople } from './people'
import { moneyBack } from './moneyBack'
import { heldOf, heldNumber, moveHeld, readHeld, askedOf, type Held, isAmbiguous } from './heldMoney'
import { fieldsChanged, mergeScanIntoDraft, stillOffered, differs, type OwnedField, type ReceiptOffer } from './mergeScan'
import { currencyQuestion, pendingCurrency, agreement, type AnswerId } from './readCurrency'
import { draftFromExpense, draftFromParsedReceipt, hasDraftContent, withDefaultPayer, type ExpenseWizardDraft, type Figures, type RemovedReceipt, type SplitEntry } from './wizardState'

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
    values: Pick<ExpenseWizardDraft, 'amount' | 'money' | 'currency' | 'fxRateOverride' | 'figures'>
    changed: ReadonlySet<OwnedField>
  } | null
  itemiseDismissed: boolean
  /** The person set how it is split in this sitting: that answers a later receipt's question too. */
  splitChosen: boolean
  /** A receipt has been read into this form since the last photo that was not. */
  readOnce: boolean
  /** A photo was attached without being read after one that had been: the first one's items and notes are gone, and the form says so. */
  readDropped: boolean
  /** A saved expense is being edited. */
  editing: boolean
  /** Opened from an expense kept on this phone: closing loses nothing of it. */
  kept: boolean
  /** How many items the saved expense has, and how many claims: with any claim they can't be left out or split another way. */
  savedLines: number
  claimed: number
  /** The saved expense's own manual rate, which belongs to its currency. */
  savedRate: { currency: string; rate: string | null } | null
  /** Which of the editor's two screens is up. */
  screen: 'form' | 'items'
  /** A saved expense's items as the items screen was opened: "Discard" there goes back to them. */
  atOpen: ItemizedDraft | undefined
  /** A file picked on the form and not uploaded yet (the component holds the file itself). */
  picked: string | null
  /** Something was done that closing would lose. */
  dirty: boolean
  /** What "Undo" brings back: the discarded expense, or what was set aside to bring it back. Kept until the form closes. */
  discarded: { state: EditorState; was: 'discarded' | 'aside' } | null
}

export interface EditorState {
  draft: ExpenseWizardDraft
  session: EditorSession
}

export interface Step extends EditorState {
  /** `openItems` only: the items screen may be shown. */
  opened?: boolean
}

export function newSession(restored: boolean, scan: ScanData | null, over: Partial<EditorSession> = {}): EditorSession {
  return {
    changed: new Set(), editedHere: false, restored, showRestored: restored, scan, offer: null, read: null, currencyChosen: false, beforeItemise: null,
    itemiseDismissed: false, splitChosen: false, readOnce: scan !== null, readDropped: false,
    editing: false, kept: false, savedLines: 0, claimed: 0, savedRate: null, screen: 'form', atOpen: undefined, picked: null, dirty: restored, discarded: null,
    ...over,
  }
}

/** The form as it opens: a saved expense, a new blank one, or one a scan has just filled in. */
export function openingDraft(source: {
  editing: ExpenseWithDetails | null
  blank: ExpenseWizardDraft
  /** Who a saved expense with no stored list is for. */
  defaultTagged: string[]
  parsed: ParsedReceiptData | null
  receipt: ReceiptParseResult | null
  receiptPath: string | null
  /** The form opened at a mealtime, so a new expense starts as food. */
  mealtime?: boolean
  /** Who is on the trip now: somebody who has left and is on a saved expense is ticked as it opens. */
  active?: string[]
}): ExpenseWizardDraft {
  const { editing, blank, defaultTagged, parsed, receipt, receiptPath, mealtime, active = [] } = source
  if (editing) {
    const money = heldNumber(editing.amount, editing.currency)
    const itemised = editing.line_items.length > 0
    return {
      ...draftFromExpense(editing, defaultTagged),
      participantIds: savedPeople(editing, defaultTagged, active),
      amount: money.text,
      money,
      figures: itemised ? { currency: editing.currency, total: editing.amount, scanned: false } : undefined,
      items: itemised ? fromExpenseLineItems(editing.line_items, editing.currency, { printedTotalMajor: editing.amount }) : undefined,
    }
  }
  const start = mealtime ? { ...blank, category: 'food' } : blank
  const filled = parsed ? draftFromParsedReceipt(start, parsed, receiptPath) : start
  const read = receipt && receipt.line_items.length > 0 ? { ...filled, items: fromReceiptParseResult(receipt) } : filled
  return receiptPath ? { ...read, receiptPath } : read
}

/** What is known as the form opens. */
export function openingSession(source: {
  editing: ExpenseWithDetails | null
  initial: ExpenseWizardDraft
  restored: boolean
  parsed: ParsedReceiptData | null
  receipt: ReceiptParseResult | null
  receiptPath: string | null
  kept?: boolean
}): EditorSession {
  const { editing, initial, restored, parsed, receipt, receiptPath, kept = false } = source
  const scanned = !editing && (parsed || receipt) ? { parsed, receipt } : null
  return newSession(restored, scanned, {
    editing: !!editing,
    kept,
    savedLines: editing?.line_items.length ?? 0,
    claimed: editing?.claims.length ?? 0,
    savedRate: editing ? { currency: editing.currency, rate: initial.fxRateOverride } : null,
    // A record that is already itemised opens on its items: the form has no per-person boxes for that split.
    screen: initial.splitMode === 'itemized' ? 'items' : 'form',
    atOpen: initial.items,
    // A scan pre-fills the form, so closing it is already a discard (and costs the scan).
    dirty: restored || startsDirty({ parsedData: parsed, parsedReceipt: receipt, receiptPath }),
  })
}

/** What is kept in storage for a new expense: only a form with something in it. */
export const storedDraft = (draft: ExpenseWizardDraft): ExpenseWizardDraft | null => (hasDraftContent(draft) ? draft : null)

/** Does closing ask first? Anything done in this sitting, and any new expense with something in it, is not thrown away without a yes. */
export const closeAsks = ({ draft, session }: EditorState): boolean => session.dirty || (!session.editing && !session.kept && hasDraftContent(draft))

/**
 * May this be written down on the phone instead of sent? A new plain expense only: not an edit, a scan, a photo or an itemised receipt (those need signal).
 */
export const keepable = ({ draft, session }: EditorState): boolean =>
  !session.editing && !session.scan && !session.picked && !draft.receiptPath && session.screen === 'form' && draft.splitMode !== 'itemized'

/** The items screen's items: the draft's, or a blank one, in the form's currency. */
export const shownItems = (draft: ExpenseWizardDraft): ItemizedDraft => itemsInCurrency(draft.items ?? emptyItemizedDraft(draft.currency), draft.currency)

const linesRead = (session: EditorSession) => session.scan?.receipt?.line_items.length || session.scan?.parsed?.v2?.receipt.line_items.length || session.scan?.parsed?.line_items?.length || 0

/** A receipt's items were read into this new expense and are not left aside: the way to them is offered. */
export const scanRead = ({ draft, session }: EditorState): boolean => !session.editing && !!session.scan && linesRead(session) > 0 && !draft.figures?.aside
/** The step after a scan, "how to split it": two ways on, and nothing else saves from the form until one is chosen. */
export const choiceShown = (state: EditorState): boolean => scanRead(state) && !state.session.itemiseDismissed

/** What the database refuses in an itemised receipt. */
export function itemsLimits(draft: ExpenseWizardDraft, items: ItemizedDraft): string[] {
  return [
    draftTotalMinor(items) > 0 && computeDraftLines(items).some((l) => l.totalMinor < 0) ? "A discount can't be bigger than the items it applies to." : null,
    itemsAsk(items) ? 'Choose which price you meant.' : null,
    askedOf(draft.amount, draft.money, draft.currency) || isAmbiguous(heldOf(draft.amount, draft.money, draft.currency)) ? 'Go back and choose which amount you meant.' : null,
    getCurrencyExponent(draft.currency) > 2 ? `Receipts in ${draft.currency} can't be split between people here yet.` : null,
    draftTotalMinor(items) >= 100_000_000 * 10 ** getCurrencyExponent(items.currency) ? 'Enter an amount under 100,000,000.' : null,
  ].filter((m): m is string => m !== null)
}

/**
 * Which write the form's own button makes. An itemised record still split by items takes its wording only (the total belongs to the items, so a changed
 * currency is refused); one switched to another split is converted, and its items go.
 */
export function formSavePath(draft: ExpenseWizardDraft, session: Pick<EditorSession, 'editing' | 'savedLines' | 'savedRate'>): 'create' | 'details' | 'choose-items' | 'convert' | 'update' {
  if (!session.editing) return 'create'
  if (session.savedLines === 0) return 'update'
  if (draft.splitMode !== 'itemized') return 'convert'
  return draft.currency === session.savedRate?.currency ? 'details' : 'choose-items'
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

/** The amount box with what it holds. */
const boxOf = (draft: ExpenseWizardDraft): Held => heldOf(draft.amount, draft.money, draft.currency)

/** An amount typed (or rounded by an answer) after a receipt was taken off is the person's: Undo leaves it. */
const typedSince = (removed: RemovedReceipt | undefined): RemovedReceipt | undefined => removed && { ...removed, typedSince: true, earlier: typedSince(removed.earlier) }

/** "Weight by nights" and the other ways of splitting are not open to a receipt people have claimed items on. */
export const splitLocked = (draft: Pick<ExpenseWizardDraft, 'splitMode'>, claimed: number): boolean => draft.splitMode === 'itemized' && claimed > 0

/**
 * The receipt leaves the form: its items and figures go (typed items and a saved expense's stay), and can be put back. Where the amount box holds the
 * receipt's own number under another currency, still unanswered, the number goes too: nothing of a removed receipt can be saved.
 */
function drop(state: EditorState): { draft: ExpenseWizardDraft; session: EditorSession } {
  const { draft, session } = state
  const scanned = !!draft.items && draft.items.fromScan !== false
  const f = draft.figures
  const cleared = !!f?.scanned && !session.changed.has('amount') && f.currency !== draft.currency && boxNumber(draft) === f.total
  const removed: RemovedReceipt | undefined =
    (scanned && hasItems(draft.items)) || cleared
      ? { receiptPath: draft.receiptPath, scan: session.scan, items: scanned ? draft.items : undefined, figures: f, cleared, box: boxOf(draft), earlier: draft.removed }
      : draft.removed
  return {
    draft: {
      ...draft,
      ...(cleared && { amount: '', money: readHeld('', draft.currency) }),
      items: scanned ? undefined : draft.items,
      // Figures go with the receipt they were read off, and with the items that were.
      figures: f?.scanned || scanned ? undefined : f,
      removed,
    },
    session: forgotten(session),
  }
}

export type EditorEvent =
  /** The person typed, emptied or chose something on the form. */
  | { type: 'rebase'; draft: ExpenseWizardDraft; keepScreen?: boolean; saved: { lines: number; claims: number; rate: { currency: string; rate: string | null }; items: ItemizedDraft | undefined } }
  | { type: 'edit'; patch: Partial<ExpenseWizardDraft> }
  /** "How much came back?". `from` is the saved amount. */
  | { type: 'moneyBack'; from: number; text: string }
  /** A scan was read into the open form. `newId` is used when the form was restored and nobody has touched it: its own id may already have been saved. */
  | { type: 'scan'; parsed: ParsedReceiptData; receipt: ReceiptParseResult | null; path: string | null; blank: ExpenseWizardDraft; newId: string }
  /** A photo attached without being read ("Just attach it", or a scan that failed). */
  | { type: 'attachUnread'; path: string }
  /** A new file picked from the form (Replace, or the first one). It is uploaded at save. */
  | { type: 'pickFile'; name: string }
  | { type: 'removePickedFile' }
  | { type: 'removeReceipt' }
  /** Undo of the last receipt (and items) taken off the form. */
  | { type: 'undoRemove' }
  | { type: 'useReceiptValues' }
  | { type: 'justSplit' }
  /** The only way into the items screen: it takes the receipt's amount and currency where nothing says otherwise, and asks first where something does. */
  | { type: 'openItems' }
  | { type: 'undoItemise' }
  /** An answer to the currency question. `agreed` is the list of roundings the person was shown (`agreement`). */
  | { type: 'answer'; id: AnswerId; agreed?: string }
  /** Undo of "Use what I typed". */
  | { type: 'undoAside' }
  /** An edit on the items screen. */
  | { type: 'items'; items: ItemizedDraft }
  /** Back to the form from the items screen. A saved expense's item edits are thrown away with it (the screen asks first). */
  | { type: 'back' }
  /** Somebody ticked or unticked in "Who was at this meal?". */
  | { type: 'atMeal'; ids: string[] }
  /** The person says which amount an ambiguous box on the form means (`userId`: a custom share's box). */
  | { type: 'readAs'; userId?: string; text: string }
  /** Items an older version of the app stored apart from the draft. */
  | { type: 'adoptOlderItems'; items: ItemizedDraft }
  /** The signed-in person became known after the form opened. */
  | { type: 'payerKnown'; userId: string }
  | { type: 'discard'; blank: ExpenseWizardDraft }
  | { type: 'undoDiscard' }
  /** The phone lost or found signal under the open form. Neither is anything the person did: nothing changes, and nothing is sent. */
  /** The trip's day turned over (or the form opened on a stored draft): a date nobody chose moves with it. */
  | { type: 'today'; day: string }
  | { type: 'signalLost' }
  | { type: 'signalBack' }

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
  return { draft: { ...draft, ...rest, ...('paymentDate' in rest && { followsToday: undefined }) }, session: { ...state.session, changed } }
}

/** Itemising a receipt that was read into this form takes its amount and currency, and says so with Undo. */
function takeForItems(state: EditorState): EditorState {
  const { draft, session } = state
  const { read } = session
  if (!read || session.currencyChosen || draft.figures?.aside) return state
  const { amount, currency } = read
  if (draft.currency === currency && (amount === '' || !differs(draft, amount, currency))) return state
  const next = taken(state, { currency, ...(amount !== '' && { amount }) })
  const { money, fxRateOverride, figures } = draft
  const values = { amount: draft.amount, money, currency: draft.currency, fxRateOverride, figures }
  return { draft: next.draft, session: { ...next.session, beforeItemise: { values, changed: session.changed } } }
}

/** Changes to the form that are not work of the person's: closing may lose them without asking. */
const NOT_WORK: ReadonlyArray<EditorEvent['type']> = ['discard', 'adoptOlderItems', 'payerKnown', 'openItems', 'back', 'today']

/** The manual rate belonging to `currency`: the saved expense's own, otherwise none (one typed for another currency would be wrong by far). */
const rateFor = (session: EditorSession, currency: string): string | null => (session.savedRate?.currency === currency ? session.savedRate.rate : null)

/** Who "Who was at this meal?" shows ticked, and an itemised save charges. */
export const peopleAtMeal = (draft: Pick<ExpenseWizardDraft, 'atMeal' | 'participantIds'>): string[] => draft.atMeal ?? draft.participantIds

/** Would going back from the items screen throw something away? Only for a saved expense: a new one keeps what was done there. */
export function backDiscards({ draft, session }: EditorState): boolean {
  if (!session.editing) return false
  const people = draft.atMeal && [...draft.atMeal].sort().join() !== [...draft.participantIds].sort().join()
  return !!people || JSON.stringify(draft.items) !== JSON.stringify(session.atOpen)
}

/** The figures of items typed or saved: what they add up to, in their currency. */
function itemFigures(draft: ExpenseWizardDraft, items: ItemizedDraft, ask: boolean): Figures | undefined {
  const total = itemsWorth(items)
  if (total <= 0) return undefined
  const relabelled = draft.figures?.currency === items.currency ? draft.figures.relabelled : undefined
  return { currency: items.currency, total: fromMinorUnits(total, items.currency), scanned: false, ask, ...(relabelled && { relabelled }) }
}

/** Figures made from items go when the items do: there is never a figure with nothing behind it to ask about. */
function withoutEmptyFigures(draft: ExpenseWizardDraft): ExpenseWizardDraft {
  const f = draft.figures
  if (!f || f.scanned || (draft.items && draft.items.currency === f.currency && hasPrices(draft.items))) return draft
  return { ...draft, figures: undefined }
}

export function step(state: EditorState, event: EditorEvent): Step {
  const result = run(state, event)
  const next = result.draft === state.draft ? result : { ...result, draft: withoutEmptyFigures(result.draft) }
  const changed = next.draft !== state.draft
  const dirty = event.type === 'pickFile' || event.type === 'atMeal' || (changed && !NOT_WORK.includes(event.type))
  return dirty && !next.session.dirty ? { ...next, session: { ...next.session, dirty: true } } : next
}

function run(state: EditorState, event: EditorEvent): Step {
  const { draft, session } = state
  switch (event.type) {
    case 'signalLost':
    case 'signalBack':
      return state
    case 'today':
      if (session.editing || session.kept || !draft.followsToday || draft.paymentDate === event.day) return state
      return { draft: { ...draft, paymentDate: event.day }, session }
    case 'edit': {
      const { patch } = event
      // Claimed items cannot be split another way.
      if (patch.splitMode && patch.splitMode !== 'itemized' && splitLocked(draft, session.claimed)) return state
      const changed = new Set(session.changed)
      fieldsChanged(patch).forEach((f) => changed.add(f))
      const money = 'amount' in patch || 'currency' in patch || 'fxRateOverride' in patch
      const split = 'splitMode' in patch || 'splitEntries' in patch || 'participantIds' in patch
      const { currency, amount, splitEntries, ...rest } = patch
      let next: ExpenseWizardDraft = currency !== undefined ? changeCurrency(draft, currency) : draft
      // A manual rate belongs to the currency it was typed for.
      if (next !== draft) next = { ...next, fxRateOverride: rateFor(session, next.currency) }
      // Choosing who the expense is for also says who was at the meal.
      next = { ...next, ...rest, ...('participantIds' in patch && { atMeal: undefined }), ...('paymentDate' in patch && { followsToday: undefined }) }
      if (amount !== undefined) {
        const held: Held = readHeld(amount, next.currency)
        const f = next.figures
        // A number typed in the figures' own currency is what that currency's answer keeps.
        const figures = f && f.currency === next.currency ? { ...f, kept: held.minor ? held : undefined } : f
        next = { ...next, amount, money: held, figures, removed: typedSince(next.removed) }
      }
      // A figure typed over, or another currency, is no longer the saved amount less what came back.
      if (amount !== undefined || currency !== undefined) {
        next = { ...next, moneyBack: undefined }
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
    case 'moneyBack': {
      const back = moneyBack(event.from, event.text, draft.currency)
      // Exactly the event of typing that figure; refused or emptied, the saved one is back.
      const next = run(state, { type: 'edit', patch: { amount: 'amount' in back ? back.amount : heldNumber(event.from, draft.currency).text } })
      return { ...next, draft: { ...next.draft, moneyBack: event.text || undefined } }
    }
    case 'readAs': {
      const box = event.userId ? draft.splitEntries.find((e) => e.userId === event.userId) : undefined
      const text = event.userId ? box?.value : draft.amount
      const held = event.userId ? box?.money : draft.money
      const asked = text === undefined ? null : askedOf(text, held, draft.currency)
      if (!asked) return state
      // Read where it was typed, then carried over; a currency that cannot hold it asks about that in turn.
      const read = readHeld(event.text, asked.from)
      const money = moveHeld(event.text, read, asked.from, draft.currency) ?? read
      const removed = typedSince(draft.removed)
      if (!event.userId) {
        const changed = new Set(session.changed).add('amount')
        return { draft: { ...draft, amount: money.text, money, removed }, session: { ...session, changed, editedHere: true, beforeItemise: null } }
      }
      const splitEntries = draft.splitEntries.map((e) => (e.userId === event.userId ? { ...e, value: money.text, money } : e))
      return { draft: { ...draft, splitEntries, removed }, session }
    }
    case 'scan': {
      const { parsed, receipt, path, blank, newId } = event
      // An earlier receipt leaves first, with everything that was its own: nothing of it stays under the new photo.
      const left = draft.receiptPath || draft.figures?.scanned ? drop(state).draft : draft
      const current = session.restored && !session.editedHere ? { ...left, clientId: newId } : left
      const merged = mergeScanIntoDraft({ current, blank, parsed, receiptPath: path, changed: session.changed })
      let next = merged.draft
      const fromScan = parsed.total > 0 && !session.changed.has('amount')
      if (fromScan) {
        const money = heldNumber(parsed.total, next.currency)
        next = { ...next, amount: money.text, money }
      } else if (next.currency !== current.currency) {
        next = { ...next, money: moveHeld(next.amount, next.money, current.currency, next.currency) ?? heldOf(next.amount, next.money, current.currency) }
      }
      if (next.currency !== current.currency) next = { ...next, splitEntries: moveShares(current.splitEntries, current.currency, next.currency) }
      // What this receipt's figures are in. Under another currency they are asked about when that currency is the person's choice, or the amount shown
      // is the receipt's own number. (An amount they typed, in the currency the form opened with, stays theirs: the receipt's values are offered.)
      const read = draftFromParsedReceipt(blank, parsed, path).figures
      const asks = !!read && read.currency !== next.currency && (session.changed.has('currency') || fromScan || boxNumber(next) === read.total)
      const theirs = read && read.currency === next.currency && session.changed.has('amount') ? heldOf(next.amount, next.money, next.currency) : undefined
      const figures: Figures | undefined = read ? { ...read, ask: asks, ...(theirs?.minor && { kept: theirs }) } : current.figures
      // Items of an earlier receipt must not turn up under this one. A receipt with no items leaves what was typed by hand.
      const hasLines = !!receipt && receipt.line_items.length > 0
      const before = current.items
      const items = hasLines
        ? fromReceiptParseResult(receipt.currency ? receipt : { ...receipt, currency: next.currency })
        : before && before.fromScan !== false ? undefined : before && itemsInCurrency(before, next.currency)
      const lost = hasItems(before) && (hasLines || before.fromScan !== false)
      const removed = lost ? { receiptPath: draft.receiptPath, scan: session.scan, items: before, figures: draft.figures, box: boxOf(draft), earlier: next.removed } : next.removed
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
          picked: null,
          readOnce: true,
          readDropped: false,
          showRestored: session.showRestored && (kept(current.amount, next.amount) || kept(current.description, next.description)),
        },
      }
    }
    case 'attachUnread': {
      const next = drop(state)
      return { draft: { ...next.draft, receiptPath: event.path }, session: { ...next.session, picked: null, readOnce: false, readDropped: session.readDropped || session.readOnce } }
    }
    case 'pickFile': {
      const next = drop(state)
      return { draft: next.draft, session: { ...next.session, picked: event.name } }
    }
    case 'removePickedFile':
      return { draft, session: { ...session, picked: null } }
    case 'removeReceipt': {
      const next = drop(state)
      return { draft: { ...next.draft, receiptPath: null }, session: { ...next.session, editedHere: true } }
    }
    case 'undoRemove': {
      const back = draft.removed
      if (!back) return state
      // The receipt on the form now, whole, is kept in its place, so this can be undone too and nothing of it stays under the one coming back.
      const scanned = !!draft.items && draft.items.fromScan !== false
      const itemsMove = !!back.items || scanned
      const moving = itemsMove && hasItems(draft.items) ? draft.items : undefined
      const another = !!back.whole || (!!draft.receiptPath && draft.receiptPath !== back.receiptPath) || !!session.scan || !!draft.figures?.scanned || !!moving
      // What is kept in its place is the whole of what stands now, so that the next Undo brings back exactly this.
      const now: RemovedReceipt | undefined = another
        ? { receiptPath: draft.receiptPath, scan: session.scan, items: draft.items, figures: draft.figures?.scanned || moving ? draft.figures : undefined, box: boxOf(draft), earlier: back.earlier, whole: true }
        : back.earlier
      const items = back.items ? itemsInCurrency(back.items, draft.currency) : scanned || back.whole ? undefined : draft.items
      let figures = back.figures
        ? { ...back.figures, ask: back.figures.currency !== draft.currency, aside: false }
        : draft.figures?.scanned || back.items ? undefined : draft.figures
      if (!figures && items && itemsNeedAsking(items, draft.currency)) {
        figures = { currency: items.currency, total: fromMinorUnits(itemsWorth(items), items.currency), scanned: false, ask: true, aside: false }
      }
      // The amount comes back as it was with that receipt. One the person typed is theirs and stays as it is.
      let amount: Partial<ExpenseWizardDraft> = {}
      if (back.box && !back.typedSince && !session.changed.has('amount')) {
        const moved = back.box.currency === draft.currency ? back.box : moveHeld(back.box.text, back.box, back.box.currency, draft.currency)
        const money = moved ?? back.box
        amount = { amount: money.text, money }
      }
      return {
        draft: { ...draft, ...amount, receiptPath: back.receiptPath, items, figures, removed: now },
        session: { ...forgotten(session), scan: back.scan, picked: null, editedHere: true, readOnce: true, readDropped: false },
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
          total: f?.total ?? fromMinorUnits(itemsWorth(items), items.currency),
          // Figures made from the items here are not what a receipt was read as: they are what is on the items now.
          scanned: f?.scanned ?? false,
          receipt: f?.receipt,
          kept: f?.kept,
          relabelled: f?.relabelled,
          ask: true,
          aside: false,
        }
        return { draft: { ...d, items, figures }, session: after.session, opened: false }
      }
      // Items that are wanted again are no longer left aside.
      const figures = d.figures?.aside ? { ...d.figures, aside: false, ask: false } : d.figures
      // Opening the items is nothing to lose, unless the receipt's amount and currency were taken on the way.
      const dirty = after.session.dirty || d.amount !== draft.amount || d.currency !== draft.currency
      return { draft: { ...d, items, figures }, session: { ...after.session, screen: 'items', atOpen: items, dirty }, opened: true }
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
      // Shares typed since stay, in the currency that comes back.
      const splitEntries = moveShares(draft.splitEntries, draft.currency, values.currency)
      return { draft: { ...draft, ...values, figures, splitEntries }, session: { ...session, changed, beforeItemise: null, screen: 'form' } }
    }
    case 'answer': {
      const answer = currencyQuestion(draft, { claimedItems: session.claimed })?.answers.find((a) => a.id === event.id)
      if (!answer || answer.unavailable || (answer.changes.length > 0 && event.agreed !== agreement(answer.changes))) return state
      const back = answer.id === 'keepCurrency'
      const changed = new Set(session.changed)
      // Gone back to the figures' currency: the amount is theirs, not typed over.
      if (back) (['amount', 'currency', 'rate'] as const).forEach((f) => changed.delete(f))
      return {
        draft: { ...draft, ...answer.result, ...(back && { fxRateOverride: rateFor(session, answer.result.currency!) }), ...(answer.changes.length > 0 && { removed: typedSince(draft.removed) }) },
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
      return { draft: { ...draft, items, figures: itemFigures(draft, items, false) }, session }
    }
    case 'back': {
      const items = session.atOpen
      const to = { ...session, screen: 'form' as const }
      // A new expense keeps what was done on the items screen.
      if (!session.editing || !items) return { draft, session: to }
      const kept = draft.atMeal ? { ...draft, atMeal: undefined } : draft
      if (draft.figures?.scanned) return { draft: { ...kept, items }, session: to }
      return { draft: { ...kept, items, figures: itemFigures(draft, items, items.currency !== draft.currency) }, session: to }
    }
    case 'rebase':
      // Somebody else saved: the form now sits on top of what is stored, on whichever screen that is split.
      return {
        draft: event.draft,
        session: {
          // What a scan brought and offers stands: only the undo of an earlier "take" would now restore old figures.
          ...session,
          beforeItemise: null,
          savedLines: event.saved.lines,
          claimed: event.saved.claims,
          savedRate: event.saved.rate,
          atOpen: event.saved.items ?? (event.keepScreen ? session.atOpen : undefined),
          screen: event.keepScreen ? session.screen : event.draft.splitMode === 'itemized' ? 'items' : 'form',
          dirty: true,
        },
      }
    case 'atMeal':
      return { draft: { ...draft, atMeal: event.ids }, session }
    case 'adoptOlderItems':
      return draft.items ? state : { draft: { ...draft, items: event.items }, session }
    case 'payerKnown': {
      const next = withDefaultPayer(draft, event.userId)
      return next === draft ? state : { draft: next, session }
    }
    case 'discard': {
      // The discarded expense stays to hand until the form is closed.
      const kept = { state: { draft, session: { ...session, discarded: null } }, was: 'discarded' as const }
      return { draft: event.blank, session: newSession(false, null, { editing: session.editing, kept: session.kept, discarded: kept }) }
    }
    case 'undoDiscard': {
      const kept = session.discarded
      if (!kept) return state
      // What has been typed since is set aside in its place, so nothing is lost either way.
      const aside = hasDraftContent(draft) ? { state: { draft, session: { ...session, discarded: null } }, was: 'aside' as const } : null
      return { draft: kept.state.draft, session: { ...kept.state.session, dirty: true, picked: null, screen: 'form', discarded: aside } }
    }
  }
}
