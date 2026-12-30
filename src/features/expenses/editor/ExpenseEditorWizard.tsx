import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Modal, Banner, Button, Chip, ConfirmDiscardSheet, Icon, IconButton, Input, Row, useToast } from '../../../components/ui'
import { useStayPut } from '../../../components/ui/useStayPut'
import { ReceiptScanContext } from '../quick-capture/receiptScanContext'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import {
  createExpenseWithSplits,
  invalidateAfterCreateExpense,
  refreshAfterCreateExpenseError,
  useUpdateExpense,
  useCreateItemizedExpense,
  useConvertFromItemizedExpense,
  useDeleteExpense,
} from '../../../lib/queries/useExpenses'
import { reportError } from '../../../lib/reportError'
import { useAllParticipants } from '../../../lib/queries/useTrip'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { uploadReceipt, ReceiptUploadError, isPdfFile, RECEIPT_ACCEPT } from '../../../lib/receiptUpload'
import { expenseDay } from '../../../lib/expenseDay'
import { useTripToday, useTodayLocal } from '../../../lib/time/useNow'
import { resolveExpenseFxFields, fxForExpenseEdit, FxLookupError } from '../../../lib/fx/resolveExpenseFxFields'
import { parseDecimalInput } from '../../../lib/money/parseMoneyInput'
import { toMinorUnits, fromMinorUnits } from '../../../lib/money'
import { ALL_CATEGORIES, categoryIcon, categoryLabel } from '../lib/categoryStyle'
import { newExpenseClientId } from './clientId'
import { lastTime, namesList, notThereOn, leaveOutPatch, partOfItPatch } from './whoWasThere'
import { keepExpense, removeKept } from '../lib/keptExpenses'
import { keptWords } from '../quick-capture/keptWords'
import { KEPT_BLOCKED } from '../quick-capture/keptBlocked'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { formatDay } from '../../../lib/time/format'
import { useOnline } from '../../../lib/useOnline'
import { fromNewAmount, moneyBack } from './moneyBack'
import { answerWithin, isNoAnswer } from './noAnswer'
import { replayDifference, type Sent } from './replay'
import { AlreadyAdded } from './AlreadyAdded'
import { buildExpensePayload, buildSplitRows } from './expenseSavePayload'
import { openingCurrency, currencyChips, lastCurrency, rememberCurrency } from './opening'
import { createSubmitGuard } from './submitGuard'
import { generateLinkCode } from '../../../lib/receiptParsing'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { useFormDraft, useUnsavedChangesGuard, loadDraft, clearDraft as clearStoredDraft } from '../../../lib/forms'
import { findDuplicateCandidates } from '../lib/duplicateDetection'
import { isConfirmationEnabled } from '../../../lib/tripStatus'
import { defaultTaggedParticipantIds } from '../lib/participantDefaults'
import { ReceiptLightbox } from '../components/ReceiptLightbox'
import { ReceiptRow } from '../components/ReceiptPreview'
import { OneScreenForm } from './OneScreenForm'
import { NOBODY_CHOSEN, asSeen, itemisedPeople, onTrip, leftTheTrip, allowedPeople, retainedPeople, savedPeople, refusedPeople } from './people'
import { checkReceiptSave, checkSplitSave, owedList, plainBases, summaryLines, ownShareNote, RATE_CHANGES, changedSince, clearedUnsaid, CHANGED_WHILE_DECIDING, GONE, differsFromSaid, type Check, type Snapshot } from './saveCheck'
import { readFresh } from './freshReceipt'
import { OwedList, type Owed } from './OwedList'
import { owedTitle } from './owedWords'
import { plainName } from './plainName'
import { displayNames } from '../claims/claimNames'
import { stillOffered } from './mergeScan'
import { step, hasItems, openingDraft, openingSession, storedDraft, closeAsks, shownItems, scanRead, choiceShown, itemsLimits, formSavePath, backDiscards, peopleAtMeal, keepable, type EditorEvent, type EditorState } from './editorState'
import { CurrencyQuestion } from './CurrencyQuestion'
import { currencyQuestion, itemizedCurrencyProblem, currencyWords, CURRENCY_FIRST, CURRENCY_ANSWER_ID, type AnswerId } from './readCurrency'
import { buildExpenseEditWrite, buildItemisedHeader, buildNewItemisedWrite, buildPlainEdit, type ItemisedInput } from './editorWrites'
import { formatMoney } from '../lib/formatMoney'
import { useReitemizeExpense, previewReitemizeExpense } from './useReitemizeExpense'
import { useSendToTable } from '../../../lib/queries/useReceiptTable'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { restoreExpense, restoreRefusalMessage } from '../../../lib/queries/useExpenseUndo'
import { ExpenseHistoryNote } from './ExpenseHistoryNote'
import { peopleToTellAfterReitemise, reitemiseNoticeLine, receiptColumnsOf, type SendOutcome } from '../claims/receiptTable'
import { itemiseChoice, isFrozen, pickEditorScreen, draftAmountMajor, canDeleteExpense } from './expenseFormLogic'
import { useMoneyLock, MONEY_LOCKED_NOTE } from './useMoneyLock'
import { FROZEN_EXPENSES_MESSAGE } from '../quick-capture/addExpenseEntry'
import { rebase, contentKey, moneyKey, type Choices } from './rebase'
import { RebaseSheet } from './RebaseSheet'
import { savedBy } from './savedBy'
import { useExpenseHistory } from '../../../lib/queries/useExpenseUndo'
import { tripZone } from '../../../lib/time'
import { datesUndecided } from '../../../lib/tripDates'
import { saveFailureWords } from './saveFailureWords'
import { emptyWizardDraft, parsedLineCount, scanNotes, participantSelectionChanged, withDefaultPayer, type ExpenseWizardDraft } from './wizardState'
import { fromReceiptParseResult, emptyItemizedDraft, itemizedWriteProblem, headerTextProblems, itemizedMissingHeader, type ItemizedDraft } from '../itemized/itemizedState'
import { ItemizedEditorScreen, type ClearClaimsPreview, type ItemizedSaveParams } from '../itemized/ItemizedEditorScreen'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ReceiptParseResult } from '../../../shared/contracts/receiptParseResult'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import type { Trip } from '../../../types'

/** Stands for a photo picked on the form and not uploaded yet, when the form is compared with what somebody else saved. */
const PICKED_HERE = 'picked-here'

/** The manual exchange rate typed on the form, read with comma decimals allowed; null when blank or unreadable (the form shows the reason under the field). */
function manualRateOf(text: string | null): number | null {
  if (!text) return null
  const r = parseDecimalInput(text, { maxDecimals: 8 })
  return r.ok && r.value > 0 ? r.value : null
}

/** The exchange-rate side of a saved expense, in the shape `fxForExpenseEdit` compares against. */
function storedFxOf(e: ExpenseWithDetails) {
  return { currency: e.currency, amountMinor: toMinorUnits(e.amount, e.currency), payment_date: e.payment_date, fx_rate: e.fx_rate, fx_rate_date: e.fx_rate_date, base_currency_amount: e.base_currency_amount, rate_source: e.rate_source }
}

export interface ExpenseEditorWizardProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  participants: ParticipantWithUser[]
  allExpenses: ExpenseWithDetails[]
  /** The signed-in person, from the caller (already loaded there): an unsaved new expense is stored under their id, so nobody else is offered it. */
  draftOwnerId: string | undefined
  /** Present -> edit mode, seeded from this record. Absent -> fresh create. */
  editingExpense?: ExpenseWithDetails | null
  /** Pre-attached receipt (from quick capture's "refine later" hand-off). */
  initialReceiptPath?: string | null
  /** The v2 parse result from quick capture's receipt scan (if any) -- seeds the itemized editor with real line items instead of a blank draft. */
  initialParsedReceipt?: ReceiptParseResult | null
  /** The whole scan result: vendor, total, currency, date and category pre-fill the form, and the itemise choice counts its lines. */
  initialParsedData?: ParsedReceiptData | null
  /** An expense kept on this phone, opened to check and add: it starts from this, under its own draft, and is saved under its own id. */
  kept?: ExpenseWizardDraft | null
  /** "Remove from this phone", for a kept expense: the caller removes it and offers Undo. */
  onRemoveKept?: () => void
}

/**
 * Expense editor: ONE screen (amount, what for, then Paid by / Split / Date
 * lines that open in place). Fresh-state guarantee:
 * remounted via `key` by the caller on every open so no previous
 * submission's values leak in (Form & Flow Standard point 2); this
 * component itself never has to reset internal state on open/close.
 */
const listWords = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)

// one-primary: the frozen and closed screens are different sheets, never on screen together.
export function ExpenseEditorWizard({
  isOpen,
  onClose,
  trip,
  participants,
  allExpenses,
  draftOwnerId,
  editingExpense: listed = null,
  initialReceiptPath = null,
  initialParsedReceipt = null,
  initialParsedData = null,
  kept = null,
  onRemoveKept,
}: ExpenseEditorWizardProps) {
  /**
   * The saved expense the form sits on: the copy it opened with, however the list behind it moves on, until somebody else's change is taken into the
   * form. Every "was" below is this one.
   */
  const [held, setHeld] = useState(listed)
  if (!held && listed) setHeld(listed)
  const editingExpense = held ?? listed
  const { user } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const { data: timelineEvents = [] } = useTimeline(trip.id)
  const queryClient = useQueryClient()
  const updateExpense = useUpdateExpense(trip.id)
  const createItemizedExpense = useCreateItemizedExpense(trip.id)
  const reitemizeExpense = useReitemizeExpense(trip.id)
  const sendToTable = useSendToTable(trip.id)
  const convertFromItemizedExpense = useConvertFromItemizedExpense(trip.id)
  const deleteExpense = useDeleteExpense(trip.id)
  const logActivity = useTripActivityLog(trip.id)
  const { isTripOrganizer, isSiteAdmin } = useTripPermissions(trip)
  const moneyLocked = useMoneyLock(editingExpense, { userId: user?.id, isTripOrganizer, isSiteAdmin })
  /** One save at a time: a double tap (two clicks before the screen re-renders) can never start two saves. */
  const saveGuard = useRef(createSubmitGuard()).current
  const isEditMode = !!editingExpense
  const draftKey = `expense-draft:${draftOwnerId ?? 'anon'}:${trip.id}:${editingExpense?.id ?? (kept ? `kept-${kept.clientId}` : 'new')}`
  const itemizedDraftKey = `${draftKey}:itemized`
  /** Opened from a scan (or with the photo of a failed one): what the person just produced wins over anything stored. */
  const hasScanData = !!(initialReceiptPath || initialParsedData || initialParsedReceipt)
  // Items are part of the draft. Older versions of the app kept them apart: such a copy is adopted once below, unless a scan has just replaced it.
  const [olderItems] = useState(() => {
    if (!isOpen || isEditMode) return null
    const older = hasScanData ? null : loadDraft<ItemizedDraft>(itemizedDraftKey)
    const stored = older && Array.isArray(older.lineItems) ? older : null
    clearStoredDraft(itemizedDraftKey)
    return stored
  })

  // Itemized-ness of the RECORD being edited (constant for this editing
  // session, independent of whatever the user does with the split-mode
  // selector locally) -- drives both the initial itemized seed and the
  // claims guard when switching away from itemized.
  const existingLineItemCount = editingExpense?.line_items.length ?? 0
  const existingClaimCount = editingExpense?.claims.length ?? 0
  const wasItemized = isEditMode && existingLineItemCount > 0

  const scannedReceipt = initialParsedReceipt ?? initialParsedData?.v2?.receipt ?? null

  // Confirmed people (everyone if nobody has confirmed yet): declined or
  // pending people are not pre-tagged into an expense or auto-chased. A saved
  // expense with no stored list is seeded from the same default.
  const defaultTaggedIds = defaultTaggedParticipantIds(participants, isConfirmationEnabled(trip))

  /** The currency of this person's last expense here, as the form opened. */
  const [remembered] = useState(() => lastCurrency(draftOwnerId, trip.id))

  const initialValue = useMemo(
    () => {
      if (kept) return kept
      const hour = new Date().getHours()
      return openingDraft({
        editing: editingExpense,
        blank: emptyWizardDraft({
          today: expenseDay(trip),
          baseCurrency: editingExpense ? trip.base_currency : openingCurrency({ remembered, trip, expenses: allExpenses, today: expenseDay(trip) }),
          currentUserId: user?.id ?? '',
          allParticipantIds: defaultTaggedIds,
        }),
        defaultTagged: defaultTaggedIds,
        active: participants.map((p) => p.user_id),
        parsed: initialParsedData,
        receipt: scannedReceipt,
        receiptPath: initialReceiptPath,
        mealtime: (hour >= 7 && hour < 10) || (hour >= 12 && hour < 15) || (hour >= 18 && hour < 22),
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  // Draft persistence only makes sense for an OPEN fresh create. Edit mode always
  // seeds from the record (Form & Flow Standard point 2). A closed editor
  // (MoneySpace keeps one mounted) neither reads nor writes: its blank form
  // used to overwrite the next scan's pre-fill. A scan is saved as it is
  // typed over, but never replaced by an older stored draft.
  const {
    values: draft,
    setValues: setDraft,
    clearDraft,
    isRestored,
  } = useFormDraft<ExpenseWizardDraft>(draftKey, initialValue, {
    enabled: isOpen && !isEditMode,
    restore: !hasScanData,
    shouldPersist: (d) => storedDraft(d) !== null,
  })
  // What is known only in this sitting. Every change to it, and to the form, is one step of editorState.
  const [session, setSession] = useState(() =>
    openingSession({ editing: editingExpense, initial: initialValue, restored: isRestored, parsed: initialParsedData, receipt: scannedReceipt, receiptPath: initialReceiptPath, kept: !!kept })
  )
  const latest = useRef<EditorState>({ draft, session })
  latest.current = { draft, session }
  const run = (event: EditorEvent) => {
    const next = step(latest.current, event)
    latest.current = { draft: next.draft, session: next.session }
    setDraft(next.draft)
    setSession(next.session)
    return next
  }

  /** The day a new expense is saved with when nobody picks one: today on the trip's calendar. */
  const today = useTripToday(trip)
  const phoneDay = useTodayLocal()
  useEffect(() => {
    run({ type: 'today', day: today })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, draft.followsToday, draft.paymentDate])
  /** The form's values as they are saved at this moment: a date nobody chose is the trip's day now. */
  const datedNow = () => run({ type: 'today', day: expenseDay(trip) }).draft

  useEffect(() => {
    if (olderItems) run({ type: 'adoptOlderItems', items: olderItems })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [olderItems])

  // The signed-in user can arrive after the first render (the draft is seeded once): default the payer to them, never over a choice.
  useEffect(() => {
    if (isEditMode || !user?.id) return
    run({ type: 'payerKnown', userId: user.id })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditMode, user?.id])

  /** The file itself; whether the form holds one is the session's (`picked`). */
  const [pickedFile, setReceiptFile] = useState<File | null>(null)
  const receiptFile = session.picked ? pickedFile : null
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null)
  const [showReceiptLightbox, setShowReceiptLightbox] = useState(false)
  const showItemized = session.screen === 'items'
  const [confirmingBack, setConfirmingBack] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  // Local preview for a NEWLY picked receipt file (not yet uploaded) --
  // separate from the existing-receipt thumbnail below.
  useEffect(() => {
    if (!receiptFile) {
      setReceiptPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(receiptFile)
    setReceiptPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [receiptFile])

  const patchDraft = (patch: Partial<ExpenseWizardDraft>) => {
    run({ type: 'edit', patch })
  }

  /** Unanswered "which currency?": saving and itemising wait for the answer. */
  const questionOptions = { claimedItems: existingClaimCount, nameOf: (id: string) => participants.find((p) => p.user_id === id)?.user.full_name || 'A share' }
  const question = currencyQuestion(draft, questionOptions)
  const waiting = question ? { text: CURRENCY_FIRST, field: CURRENCY_ANSWER_ID } : null
  const showQuestion = () => document.getElementById(CURRENCY_ANSWER_ID)?.focus()
  const answer = (id: AnswerId, agreed?: string) => {
    run({ type: 'answer', id, agreed })
  }

  const undoRemove = () => {
    run({ type: 'undoRemove' })
  }

  // A scan read while the form is open is merged into it, once per photo. (A form opened with one already starts from it.)
  const takenScan = useRef(initialParsedData ? initialReceiptPath : null)
  useEffect(() => {
    if (isEditMode || !initialParsedData || takenScan.current === initialReceiptPath) return
    takenScan.current = initialReceiptPath
    run({
      type: 'scan',
      parsed: initialParsedData,
      receipt: initialParsedReceipt ?? initialParsedData.v2?.receipt ?? null,
      path: initialReceiptPath,
      blank: withDefaultPayer(initialValue, user?.id),
      newId: newExpenseClientId(),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialParsedData, initialReceiptPath])

  // A photo the scan sheet hands over without reading it: attach it to the form as it stands.
  const scan = useContext(ReceiptScanContext)
  const attachedPath = scan?.attachedPath
  useEffect(() => {
    if (!attachedPath) return
    takenScan.current = null
    run({ type: 'attachUnread', path: attachedPath })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachedPath])

  const handleClosed = () => {
    clearDraft()
    onClose()
  }

  /** "Discard" on a restored draft: back to a blank form, staying open. */
  const discardRestored = () => {
    clearDraft()
    run({ type: 'discard', blank: withDefaultPayer(initialValue, user?.id) })
  }

  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && closeAsks({ draft, session }) && !isSaving)
  const requestClose = () => confirmClose(handleClosed)

  const amountMajor = draftAmountMajor(draft)
  // The id this expense is saved under: made when the form opened (kept in the draft), so a retry or reopen reuses it. A draft stored by an older version has none.
  const fallbackClientId = useRef(newExpenseClientId())
  const clientId = isEditMode && editingExpense ? editingExpense.id : draft.clientId || fallbackClientId.current

  // Whether the person changed who was there. If not, an edit leaves the
  // stored list (usually NULL = "the default people") alone.
  const seededParticipantIds = useMemo(
    () => (editingExpense ? savedPeople(editingExpense, defaultTaggedIds, participants.map((p) => p.user_id)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editingExpense]
  )
  /** Who is on the trip now, and who has left but is on this expense: those are shown, marked, and kept unless unticked. */
  const active = participants.map((p) => p.user_id)
  const allowed = allowedPeople(editingExpense, active)
  const { data: everyone = [] } = useAllParticipants(trip.id)
  /** On the expense with no record on the trip at all any more. */
  const former = everyone.length ? retainedPeople(editingExpense, active).filter((id) => !everyone.some((p) => p.user_id === id)) : []
  /** A payer who has left stays choosable on their own expense. */
  const formerPayer = editingExpense && active.length && !active.includes(editingExpense.paid_by) ? editingExpense.paid_by : null
  const shownPeople: ParticipantWithUser[] = [
    ...participants,
    ...retainedPeople(editingExpense, active).map((id) => {
      const known = everyone.find((p) => p.user_id === id)
      return { ...(known ?? ({ user_id: id, user: { id, full_name: 'Former member', email: '' } } as ParticipantWithUser)), active: false }
    }),
  ]
  const nameOf = (id: string) => shownPeople.find((p) => p.user_id === id)?.user.full_name || everyone.find((p) => p.user_id === id)?.user.full_name || 'Someone'
  /** First names, told apart where two people on the trip share one. */
  const firstNames = displayNames(shownPeople.map((p) => ({ id: p.user_id, fullName: p.user.full_name })))
  const firstName = (id: string) => firstNames.get(id)?.label ?? nameOf(id)
  const seen = asSeen(draft, allowed)
  const participantsChanged = isEditMode && participantSelectionChanged(onTrip(draft.participantIds, allowed), onTrip(seededParticipantIds, allowed))
  const hadShares = (editingExpense?.splits ?? []).map((s) => s.user_id)
  /** A new expense only: somebody ticked who left before it was saved. */
  const leftOut = leftTheTrip(draft.participantIds, allowed)
  /** Why the database would refuse the split on the form, said as soon as it is so. */
  const splitRefusal = draft.splitMode === 'itemized' ? null : refusedPeople({ shares: seen.participantIds, hadShares, active, former, nameOf })
  /** Who an itemised save names for these ticks. */
  const itemisedFor = (ticked: string[]) =>
    itemisedPeople({
      ticked,
      allowed,
      saved: wasItemized && editingExpense ? { seeded: seededParticipantIds, stored: editingExpense.participant_ids ?? null } : null,
      defaults: editingExpense ? savedPeople({ ...editingExpense, participant_ids: null }, defaultTaggedIds, active) : defaultTaggedIds,
    })
  const itemsRefusal = refusedPeople({ named: itemisedFor(onTrip(peopleAtMeal(draft), allowed)), hadShares, active, former, nameOf })
  const formerTicked = former.filter((id) => (session.screen === 'items' ? peopleAtMeal(draft) : draft.participantIds).includes(id))
  const peopleNote = (
    <>
      {leftOut.length > 0 && (
        <p role="status" className="text-meta text-[var(--text-secondary)]">
          {leftOut.map(nameOf).join(' and ')} {leftOut.length === 1 ? 'is' : 'are'} no longer on this trip and {leftOut.length === 1 ? 'is' : 'are'} left out.
        </p>
      )}
      {session.screen === 'form' && splitRefusal && (
        <p role="alert" className="text-meta text-[var(--text-danger)]">
          {splitRefusal}
        </p>
      )}
      {formerTicked.length > 0 && (
        <p role="status" className="text-meta text-[var(--text-secondary)]">
          Former member is no longer in this trip's records. Unticking them moves their share of anything shared to the others.
        </p>
      )}
    </>
  )
  /** The saved expense as it stood when the form opened, to say what others have done since. */
  const opened = useRef<Promise<Snapshot | null> | null>(null)
  if (isOpen && editingExpense && !opened.current) opened.current = readFresh(editingExpense.id, trip.id).catch(() => null)
  /** What others should owe after the receipt save now being made. */
  const said = useRef<Check | null>(null)
  const openedSnapshot = async (now: Snapshot): Promise<Snapshot> => {
    const at = await opened.current
    // Without that first read, the copy the form opened with stands in (and nobody can be said to have answered since).
    return at ?? { expense: editingExpense!, people: now.people, done: now.done, notThere: now.notThere }
  }
  /** What a receipt's warning was worked out from: checked again before the write. */
  const checked = useRef<string | null>(null)
  /** Somebody else's saved change, waiting to be taken into the form. */
  const [theirs, setTheirs] = useState<{ stored: Snapshot; choices: Choices } | null>(null)
  const draftOf = (expense: ExpenseWithDetails) =>
    openingDraft({ editing: expense, blank: initialValue, defaultTagged: defaultTaggedIds, active: participants.map((p) => p.user_id), parsed: null, receipt: null, receiptPath: null })
  /** The expense as stored this moment; null (and the other person's change put up) when somebody has saved it since. */
  const readStored = async (): Promise<Snapshot | null> => {
    const now = await readFresh(editingExpense!.id, trip.id)
    if (!now) throw Object.assign(new Error(GONE), { plain: true })
    const about = chosen.current
    const moved = !!about && shapeOf(latest.current) !== about.shape
    if (!moved && contentKey(now.expense) === contentKey(editingExpense!)) return now
    // What "keep yours" was said about is no longer what is on the screen: compare from before that choice, with what is stored now.
    if (moved) setHeld(about.base)
    chosen.current = null
    setConfirming(null)
    setTheirs({ stored: now, choices: {} })
    return null
  }
  /** A save that did not go through. Refused as out of date (somebody acted between the last read and the write): theirs is put up at once. */
  const saveFailed = async (err: unknown, message: string) => {
    const stale = (err as { hint?: unknown } | null)?.hint === 'stale' && !!editingExpense
    const now = stale ? await readStored().catch(() => undefined) : undefined
    if (now === null) return // what they saved is on the screen
    showToast({ type: 'error', message, description: now ? CHANGED_WHILE_DECIDING : saveFailureWords(err) })
  }
  const stateKey = (s: Snapshot) =>
    JSON.stringify([contentKey(s.expense), s.expense.updated_at, (s.expense.claims ?? []).map((c) => JSON.stringify([c.line_item_id, c.user_id, c.quantity_claimed, c.amount_owed, c.leftover_quantity, c.leftover_amount])).sort(), [...s.done].sort(), [...s.notThere].sort(), s.people.filter((p) => p.active !== false).map((p) => p.user_id).sort()])
  /** "Keep yours" on the amount or split: what it was said about, and the copy the form sat on before. Anything else on screen is a new question. */
  const chosen = useRef<{ base: ExpenseWithDetails; shape: string } | null>(null)
  const shapeOf = ({ draft: d, session: s }: EditorState) => {
    const lines = shownItems(d).lineItems.filter((l) => l.nameOriginal || l.lineTotal).map((l) => [l.nameOriginal, Number(l.lineTotal)])
    return JSON.stringify([s.screen, moneyKey(d), [...d.participantIds].sort(), [...peopleAtMeal(d)].sort(), lines])
  }
  const merged = theirs && editingExpense
    ? rebase(draftOf(editingExpense), fromNewAmount(session.picked ? { ...draft, receiptPath: PICKED_HERE } : draft, draftOf(editingExpense), theirs.stored.expense), draftOf(theirs.stored.expense), theirs.choices, (id) => nameOf(id), (id) => theirs.stored.people.some((p) => p.user_id === id && p.active === false))
    : null
  /** Who saved it, read as the sheet opens; the sheet never waits for this. */
  const openedAt = useRef(new Date().toISOString())
  const history = useExpenseHistory(trip.id, editingExpense?.id, !!theirs)
  const refetchHistory = history.refetch
  const showing = !!theirs
  useEffect(() => {
    if (showing) void refetchHistory()
  }, [showing, refetchHistory])
  /** The form now sits on `next`, holding `values`. `keepScreen`: the person stays where they are (their own split is kept). */
  const sitOn = (next: ExpenseWithDetails, values: ExpenseWizardDraft, keepScreen: boolean) => {
    const shape = draftOf(next)
    run({ type: 'rebase', draft: values, keepScreen, saved: { lines: next.line_items.length, claims: next.claims.length, rate: { currency: next.currency, rate: shape.fxRateOverride }, items: shape.items } })
    setHeld(next)
  }
  const takeTheirs = () => {
    if (!theirs || !merged || !editingExpense) return
    const keptMine = theirs.choices.money === 'mine' && merged.conflicts.some((c) => c.id === 'money')
    // "Use their photo": the one picked here goes. Otherwise the form sits on theirs, and the pick is uploaded over it at Save.
    const picked = merged.draft.receiptPath === PICKED_HERE
    if (session.picked && !picked) run({ type: 'removePickedFile' })
    sitOn({ ...editingExpense, ...theirs.stored.expense }, picked ? { ...merged.draft, receiptPath: theirs.stored.expense.receipt_url } : merged.draft, !merged.theirSplit)
    chosen.current = keptMine ? { base: editingExpense, shape: shapeOf(latest.current) } : null
    setTheirs(null)
  }
  const rebaseSheet = merged && theirs && (
    <RebaseSheet
      result={{ ...merged, changes: merged.changes }}
      choices={theirs.choices}
      by={savedBy(history.data, { since: openedAt.current, me: user?.id, nameOf, zone: tripZone({ time_zone: trip.time_zone ?? null }) })}
      onChoose={(id, side) => setTheirs({ ...theirs, choices: { ...theirs.choices, [id]: side } })}
      onApply={takeTheirs}
      onClose={() => setTheirs(null)}
    />
  )
  /** A save that moves what other people owe, said before it is made. */
  const [confirming, setConfirming] = useState<(Owed & { go: () => void }) | null>(null)

  // Offered on a new expense only, and never applied by itself.
  const again = isEditMode || !user ? null : lastTime(allExpenses, user.id, active, seen.participantIds)
  const away =
    isEditMode || !user
      ? null
      : notThereOn(timelineEvents, draft.paymentDate, seen.participantIds, { me: user.id, payer: draft.paidBy, answered: draft.leftOutAsked, start: trip.start_date, end: trip.end_date, undecided: datesUndecided(trip) })

  const duplicates = useMemo(
    () =>
      draft.vendorName && amountMajor > 0
        ? findDuplicateCandidates(
            { vendor_name: draft.vendorName, amount: amountMajor, currency: draft.currency, payment_date: draft.paymentDate },
            allExpenses,
            editingExpense?.id
          )
        : [],
    [draft.vendorName, amountMajor, draft.currency, draft.paymentDate, allExpenses, editingExpense?.id]
  )

  // A picked HEIC photo that cannot be converted: offer to store it as it is (it cannot be shown everywhere).
  const [unreadable, setUnreadable] = useState<File | null>(null)
  const [keepOriginal, setKeepOriginal] = useState<File | null>(null)
  const uploadPicked = async (file: File, userId: string) => {
    try {
      return await uploadReceipt(file, userId, undefined, { keepOriginal: keepOriginal === file })
    } catch (err) {
      if (err instanceof ReceiptUploadError && err.canKeepOriginal) setUnreadable(file)
      throw err
    }
  }

  /** Nothing differs from what is stored: nothing is written, and nothing is called saved. */
  const closeUnchanged = () => {
    showToast({ type: 'info', message: 'Nothing to change' })
    clearDraft()
    handleClosed()
  }

  const online = useOnline()
  // The table's two events: neither changes the form, and nothing is sent when the signal returns.
  const hadSignal = useRef(online)
  useEffect(() => {
    if (hadSignal.current === online) return
    hadSignal.current = online
    run({ type: online ? 'signalBack' : 'signalLost' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online])
  /** A plain new expense the server did not answer for: offered to be kept. */
  const [noAnswer, setNoAnswer] = useState(false)
  const [notKept, setNotKept] = useState(false)
  /** A repeated create found something else stored (see replay.ts). */
  const [already, setAlready] = useState<{ stored: Snapshot; sent: Sent; items?: { params: ItemizedSaveParams; code: string } } | null>(null)
  const [changingStored, setChangingStored] = useState(false)

  /** The server has it: the currency is the one this person is in, and the copy on the phone has done its work. */
  const confirmed = (currency: string) => {
    if (!user) return
    rememberCurrency(user.id, trip.id, currency)
    removeKept(user.id, trip.id, clientId)
  }

  /** Written down on this phone, under the id it will be saved with. */
  const keep = () => {
    if (!user || question) return showQuestion()
    // A kept expense keeps the day it was written down on.
    if (!keepExpense(user.id, trip.id, { ...asSeen(datedNow(), allowed), clientId, followsToday: undefined })) return setNotKept(true)
    showToast(
      online
        // No answer to a save: it may be in the trip already, so "only here" is not said.
        ? { type: 'success', message: 'Kept on this phone', description: "Add it when you have signal. It won't be added twice." }
        : { type: 'success', message: 'On this phone only', description: 'Add it when you have signal.' },
    )
    clearDraft()
    handleClosed()
  }

  /** What is stored under this id, where it is not what was just sent: asked about. True = nothing may be called saved yet. */
  const askIfDifferent = async (sent: Sent, items?: { params: ItemizedSaveParams; code: string }): Promise<boolean> => {
    const stored = await readFresh(clientId, trip.id)
    if (!stored) throw Object.assign(new Error(GONE), { plain: true })
    if (replayDifference(stored.expense, sent).length === 0) return false
    setAlready({ stored, sent, items })
    return true
  }

  /** "Change it": the ordinary edit of what is stored, with its version check. */
  const changeStored = async () => {
    if (!already || !user) return
    const { stored, sent, items } = already
    const was = stored.expense
    setChangingStored(true)
    try {
      if (items) {
        // Somebody has picked what they had, or it is no longer a receipt: changed from the expense itself, which warns them.
        if ((was.claims ?? []).length > 0 || was.line_items.length === 0) {
          clearDraft()
          handleClosed()
          navigate(`/claim/${encodeURIComponent(items.code)}?assign=1`) // copy-ok: a route, not words
          return
        }
        const fx = (await fxForExpenseEdit({ stored: storedFxOf(was), currency: draft.currency, amountMajor: items.params.totalMajor, paymentDate: draft.paymentDate, baseCurrency: trip.base_currency, manualRate: sent.manualRate })).send
        const input = { draft, items: items.params, fx, participantIds: itemisedFor(items.params.participantIds), receiptUrl: sent.expense.receipt_url ?? null }
        await reitemizeExpense.mutateAsync({ expenseId: clientId, input, lineItems: items.params.lineItems, stored: was, expectedUpdatedAt: was.updated_at, allocationCode: items.code, onWritten: () => {} })
      } else {
        const fx = await fxForExpenseEdit({ stored: storedFxOf(was), currency: draft.currency, amountMajor, paymentDate: draft.paymentDate, baseCurrency: trip.base_currency, manualRate: sent.manualRate })
        await updateExpense.mutateAsync({ kind: 'plain', expenseId: clientId, draft: seen, amountMajor, receiptUrl: sent.expense.receipt_url ?? null, fx, baseCurrency: trip.base_currency, includeParticipantIds: true, expectedUpdatedAt: was.updated_at, stored: was, sharing: true })
      }
      setAlready(null)
      showToast({ type: 'success', message: 'Expense updated' })
      confirmed(draft.currency)
      clearDraft()
      handleClosed()
    } catch (err) {
      // Somebody changed it while the question was up: asked again, with their figure.
      if ((err as { hint?: unknown }).hint === 'stale') {
        const now = await readFresh(clientId, trip.id).catch(() => null)
        if (now) {
          setAlready({ stored: now, sent, items })
          showToast({ type: 'info', message: 'Someone else changed it. Check the figure again.' })
          return
        }
      }
      showToast({ type: 'error', message: "Couldn't save the expense", description: saveFailureWords(err) })
    } finally {
      setChangingStored(false)
    }
  }

  const leaveStored = () => {
    if (!already) return
    setAlready(null)
    showToast({ type: 'info', message: 'Left as it was' })
    confirmed(already.stored.expense.currency)
    clearDraft()
    handleClosed()
  }

  const handleSubmit = async (agreed = false) => {
    await saveGuard.run(() => submitExpense(agreed))
  }

  const submitExpense = async (agreed = false) => {
    if (!user) return
    // Nothing saves before the people have loaded, on any of the editor's screens.
    if (participants.length === 0) return
    if (question) return showQuestion()
    const draft = datedNow()
    const seen = asSeen(draft, allowed)
    setIsSaving(true)
    try {
      let receiptUrl = draft.receiptPath
      if (receiptFile) {
        const uploaded = await uploadPicked(receiptFile, user.id)
        receiptUrl = uploaded.path
      }

      // Persist the FX rate the ReviewStep previewed (bug fix: the preview's
      // auto-fetched rate lived only in ReviewStep local state, so fx_rate
      // saved as null for foreign-currency expenses and computeBalances
      // excluded them entirely). fetchRate's memory cache makes this an
      // instant re-read of the rate the preview just fetched; on fetch
      // failure the fields stay null (previous behavior, warning stays).
      const path = formSavePath(draft, session)
      if (editingExpense && (path === 'details' || path === 'choose-items')) {
        // The record IS (and still will be) itemized -- the user backed
        // out of the itemized screen without changing the split method, so
        // this is a header-field edit (description/payer/date/receipt/etc).
        // The total belongs to the items: no amount or FX figure is sent.
        // Line items/claims/allocation link are untouched; expense_splits
        // don't apply to itemized expenses.
        // No currency is sent here either, so a changed one would be dropped without a word: it has to be saved with the items.
        if (path === 'choose-items') {
          showToast({ type: 'error', message: "Couldn't save the expense", description: `To change this to ${currencyWords(draft.currency)}, choose Itemised and save the items.` })
          return
        }
        const stored = await readStored()
        if (!stored) return
        const header = {
          kind: 'itemizedHeader' as const,
          expenseId: editingExpense.id,
          draft: seen,
          receiptUrl,
          includeParticipantIds: participantsChanged,
          expectedUpdatedAt: stored.expense.updated_at,
          stored: stored.expense,
        }
        if (Object.keys(buildExpenseEditWrite(header).expense).length === 0) return closeUnchanged()
        await updateExpense.mutateAsync(header)
        showToast({ type: 'success', message: 'Expense updated' })
        clearDraft()
        handleClosed()
        return
      }

      if (path === 'create' || !editingExpense) {
        // A new plain-split expense: the same shared function the trip assistant runs when its suggestion is confirmed, so the
        // screen and the chat write exactly the same rows (FX fields, expense row, split rows, rollback on a split failure).
        // A new plain expense with no photo can be kept on the phone, so it is not left waiting for a network that never answers.
        const canKeep = !editingExpense && !receiptFile && keepable(latest.current)
        setNoAnswer(false)
        setNotKept(false)
        const sent: Sent = {
          expense: buildExpensePayload(seen, amountMajor, receiptUrl, null, { includeParticipantIds: true }),
          splits: buildSplitRows(seen, amountMajor, { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }),
          manualRate: seen.currency === trip.base_currency ? null : manualRateOf(seen.fxRateOverride),
        }
        try {
          const sending = createExpenseWithSplits(trip.id, { draft: seen, amountMajor, receiptUrl, baseCurrency: trip.base_currency, clientId, today: expenseDay(trip) })
          // An answer that comes after all still shows up in the list.
          if (canKeep) void sending.then(() => invalidateAfterCreateExpense(queryClient, trip.id), () => {})
          const created = await (canKeep ? answerWithin(sending) : sending)
          await invalidateAfterCreateExpense(queryClient, trip.id)
          if (created.replayed && (await (canKeep ? answerWithin(askIfDifferent(sent)) : askIfDifferent(sent)))) return
          logActivity({ verb: 'expense_added', entity: { type: 'expense', id: created.id, label: created.description } })
        } catch (err) {
          refreshAfterCreateExpenseError(queryClient, trip.id, err)
          reportError(err, 'createExpense') // no longer a mutation, so the global mutation-cache reporter never sees this failure
          if (canKeep && isNoAnswer(err)) {
            setNoAnswer(true)
            if (!(err instanceof FxLookupError)) return
          }
          throw err
        }
        showToast({ type: 'success', message: 'Expense added' })
        confirmed(seen.currency)
        clearDraft()
        handleClosed()
        return
      }

      // Everything below is worked out against the expense as stored now, which is the one the form sits on, or nothing is written.
      const stored = await readStored()
      if (!stored) return
      const was = stored.expense

      // Exchange-rate fields go in the save ONLY when the currency, amount, date or manual rate changed. When they did and no rate can be found the save stops
      // here with a plain message (FxLookupError): a failed lookup is never written over the stored rate.
      const fx = await fxForExpenseEdit({
        stored: storedFxOf(was),
        currency: draft.currency,
        amountMajor,
        paymentDate: draft.paymentDate,
        baseCurrency: trip.base_currency,
        manualRate: manualRateOf(draft.fxRateOverride),
      })

      // The split is written only when the person changed the amount or the split, or the rate it is converted at moves; otherwise what is stored stands.
      const plain = {
        expenseId: editingExpense.id,
        draft: seen,
        amountMajor,
        receiptUrl,
        fx,
        baseCurrency: trip.base_currency,
        includeParticipantIds: participantsChanged,
        expectedUpdatedAt: was.updated_at,
        stored: was,
        sharing: path === 'convert' || participantsChanged || moneyKey(draft) !== moneyKey(draftOf(editingExpense)),
      }
      const { splits: splitRows, writeSplits } = buildPlainEdit(plain)

      // A share for somebody who has left can only be kept where they already have one: the database refuses a new one.
      const refused = writeSplits ? refusedPeople({ shares: splitRows.map((r) => r.user_id), hadShares, active, former, nameOf }) : null
      if (refused) {
        showToast({ type: 'error', message: "Couldn't save the expense", description: refused })
        return
      }
      // A saved split written again: what it does to other people's shares is said, and agreed to, first. "Was" is what is stored.
      const warning = writeSplits
        ? checkSplitSave({
            before: was.splits ?? [],
            after: splitRows,
            me: user.id,
            wasCurrency: was.currency,
            currency: seen.currency,
            baseCurrency: trip.base_currency,
            oldRate: was.fx_rate,
            newRate: fx.forSplits.fx_rate,
            nameOf,
          })
        : null
      if (warning && !agreed) {
        const minor = (list: Array<{ user_id: string; amount: number }>, id: string, currency: string) => toMinorUnits(Number(list.find((s) => s.user_id === id)?.amount ?? 0), currency)
        const ids = [...new Set([...(was.splits ?? []), ...splitRows].map((s) => s.user_id))]
        const amounts = ids.map((userId) => ({ userId, was: minor(was.splits ?? [], userId, was.currency), now: minor(splitRows, userId, seen.currency) }))
        // In the trip's currency, as the ledger will share it out (over everyone, the person saving included).
        const bases = (list: Array<{ user_id: string; amount: number }>, total: number, currency: string, rate: number | null | undefined, payer: string) =>
          currency === trip.base_currency ? null : plainBases({ total: toMinorUnits(total, currency), splits: list.map((s) => ({ userId: s.user_id, minor: toMinorUnits(Number(s.amount), currency) })), payer, currency, base: trip.base_currency, rate })
        const [before, after] = [bases(was.splits ?? [], Number(was.amount), was.currency, was.fx_rate, was.paid_by), bases(splitRows, amountMajor, seen.currency, fx.forSplits.fx_rate, seen.paidBy)]
        const listed = owedList({
          amounts: amounts.filter((a) => a.userId !== user.id).map((a) => ({ ...a, ...(before && { wasBase: before.get(a.userId) ?? 0 }), ...(after && { nowBase: after.get(a.userId) ?? 0 }) })),
          people: stored.people,
          payer: seen.paidBy,
          nameOf,
          wasCurrency: was.currency,
          currency: seen.currency,
          baseCurrency: trip.base_currency,
          oldRate: was.fx_rate,
          newRate: fx.forSplits.fx_rate,
        })
        const mine = amounts.find((a) => a.userId === user.id && a.was !== a.now)
        const rateMoves = seen.currency !== trip.base_currency && !!was.fx_rate && !!fx.forSplits.fx_rate && Number(was.fx_rate) !== Number(fx.forSplits.fx_rate)
        const totals = {
          was: toMinorUnits(Number(was.amount), was.currency),
          wasCurrency: was.currency,
          now: toMinorUnits(amountMajor, seen.currency),
          currency: seen.currency,
          sharesMoved: amounts.some((a) => a.was !== a.now),
          rateMoves,
          payer: seen.paidBy !== was.paid_by ? { from: plainName(nameOf(was.paid_by)), to: plainName(nameOf(seen.paidBy)) } : undefined,
        }
        const summary = path === 'convert' ? ['The list of items is replaced by a split.', summaryLines({ ...totals, rateMoves: false, payer: undefined })[0]] : summaryLines(totals)
        const notes = [
          mine ? ownShareNote(formatMoney(fromMinorUnits(mine.was, was.currency), was.currency), formatMoney(fromMinorUnits(mine.now, seen.currency), seen.currency)) : null,
          rateMoves && !summary.some((s) => s.includes('exchange rate')) ? RATE_CHANGES : null,
        ].filter((n): n is string => !!n)
        setConfirming({ summary, rows: listed, notes, money: true, go: () => void handleSubmit(true) })
        return
      }
      if (path === 'convert') {
        // The record WAS itemized but the user switched the split mode
        // away from itemized in this session -- convert it back (clean
        // up line items/allocation link, write real expense_splits).
        // SplitStep's mode-change guard already refuses this switch
        // client-side when claims exist; useConvertFromItemizedExpense
        // re-checks server-side as a defensive backstop.
        await convertFromItemizedExpense.mutateAsync(plain)
      } else {
        // The splits sent are the WHOLE new split: anyone left out is removed by the same all-or-nothing call.
        const write = buildExpenseEditWrite({ kind: 'plain', ...plain })
        if (Object.keys(write.expense).length === 0 && !writeSplits) return closeUnchanged()
        await updateExpense.mutateAsync({ kind: 'plain', ...plain })
      }

      showToast({ type: 'success', message: 'Expense updated' })
      clearDraft()
      handleClosed()
    } catch (err) {
      await saveFailed(err, "Couldn't save the expense")
    } finally {
      setIsSaving(false)
    }
  }

  /** A trip whose balances are frozen: only the wording, category, shop and receipt can be corrected (the database allows nothing else). */
  const handleSaveDetails = async () => {
    await saveGuard.run(submitDetails)
  }

  const submitDetails = async () => {
    if (!user || !editingExpense || participants.length === 0) return
    if (draft.description.trim().length === 0) {
      showToast({ type: 'error', message: 'Say what it was for' })
      return
    }
    setIsSaving(true)
    try {
      let receiptUrl = draft.receiptPath
      if (receiptFile) receiptUrl = (await uploadPicked(receiptFile, user.id)).path
      const stored = await readStored()
      if (!stored) return
      const details = { kind: 'details' as const, expenseId: editingExpense.id, draft, receiptUrl, expectedUpdatedAt: stored.expense.updated_at, stored: stored.expense }
      if (Object.keys(buildExpenseEditWrite(details).expense).length === 0) return closeUnchanged()
      await updateExpense.mutateAsync(details)
      showToast({ type: 'success', message: 'Details updated' })
      clearDraft()
      handleClosed()
    } catch (err) {
      await saveFailed(err, "Couldn't save details")
    } finally {
      setIsSaving(false)
    }
  }

  /** Put a just-deleted expense back (the Undo on the "Expense deleted" toast). Runs after this screen has closed, so it touches no screen state. */
  const undoDelete = async (expenseId: string) => {
    try {
      await restoreExpense(expenseId)
      showToast({ type: 'success', message: 'Expense put back' })
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't put the expense back", description: restoreRefusalMessage(err) })
    } finally {
      void queryClient.invalidateQueries({ queryKey: queryKeys.expenses(trip.id) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.activityFeed(trip.id) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.actions(trip.id) })
    }
  }

  /** What the person was last told about before deleting. The delete function takes no version, so the expense is read again first. */
  const deleteSeen = useRef<string | null>(null)
  const [deleteNote, setDeleteNote] = useState<string | null>(null)
  const handleDelete = async () => {
    if (!editingExpense) return
    try {
      const now = await readFresh(editingExpense.id, trip.id)
      if (now) {
        const at = await openedSnapshot(now)
        const known = (s: Snapshot, expense: ExpenseWithDetails) =>
          JSON.stringify([contentKey(expense), (s.expense.claims ?? []).map((c) => JSON.stringify([c.line_item_id, c.user_id, c.quantity_claimed, c.leftover_quantity, c.leftover_amount])).sort(), [...s.done].sort(), [...s.notThere].sort()])
        const seen = deleteSeen.current ?? known(at, editingExpense)
        const stored = known(now, now.expense)
        if (stored !== seen) {
          deleteSeen.current = stored
          const edited = contentKey(now.expense) === contentKey(editingExpense) ? [] : rebase(draftOf(editingExpense), draftOf(editingExpense), draftOf(now.expense), {}, nameOf).changes
          const acted = changedSince({ ...at, expense: { ...now.expense, claims: at.expense.claims } }, now, user?.id ?? '', nameOf).notices
          setDeleteNote([...edited, ...acted].join(' ') || 'It has changed since you opened it.')
          return
        }
      }
      const deletedId = editingExpense.id
      await deleteExpense.mutateAsync(deletedId)
      // Undo: the database keeps the deleted expense (with its splits, and a receipt's items and claims) for 30 days; the toast offers it for a few seconds.
      showToast({ type: 'success', message: 'Expense deleted', duration: 8000, action: { label: 'Undo', onClick: () => void undoDelete(deletedId) } })
      setConfirmingDelete(false)
      handleClosed()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't delete the expense", description: saveFailureWords(err) })
    }
  }

  /** What an itemised save is built from, shared by the Save-time preview and the save itself. */
  const buildItemizedWrite = async (params: ItemizedSaveParams, receiptUrl: string | null) => {
    const draft = datedNow()
    // Same FX persistence as the regular save path -- itemized claims are
    // converted via the expense's fx_rate at balance time, so a missing
    // rate excludes the whole expense there too.
    const manualRate = manualRateOf(draft.fxRateOverride)
    let fx: Awaited<ReturnType<typeof resolveExpenseFxFields>> | null
    if (isEditMode && editingExpense) {
      // an edit sends the rate only when the currency, total, date or manual rate changed; a failed lookup stops the save (FxLookupError)
      fx = (await fxForExpenseEdit({ stored: storedFxOf(editingExpense), currency: draft.currency, amountMajor: params.totalMajor, paymentDate: draft.paymentDate, baseCurrency: trip.base_currency, manualRate })).send
    } else {
      fx = await resolveExpenseFxFields({ amountMajor: params.totalMajor, currency: draft.currency, baseCurrency: trip.base_currency, paymentDate: draft.paymentDate, manualRate, today: expenseDay(trip) })
      if (fx.lookupFailed) throw new FxLookupError()
    }
    // "Who was at this meal?" decides the participants, by name; a saved receipt nothing was changed on keeps its own list.
    const people = itemisedFor(params.participantIds)
    const refused = refusedPeople({ named: people, hadShares, active, former, nameOf })
    if (refused) throw new Error(refused)
    return { draft, items: params, fx, participantIds: people, receiptUrl }
  }

  /** At Save time on a saved expense: what have others done since it was opened, and what will this change for them? Read afresh, never from the opening copy. */
  const handlePreviewClear = async (params: ItemizedSaveParams): Promise<ClearClaimsPreview | null> => {
    said.current = null
    if (!editingExpense || !user || params.currency !== draft.currency) return null
    checked.current = null
    const now = await readStored()
    if (!now) throw Object.assign(new Error(GONE), { silent: true })
    checked.current = stateKey(now)
    const at = await openedSnapshot(now)
    const input: ItemisedInput = await buildItemizedWrite(params, draft.receiptPath)
    const header = buildItemisedHeader(input)
    const check = checkReceiptSave({
      // What was saved by others is in the form already (readStored): only what they claimed or answered since it opened is left to say.
      opened: { ...at, expense: { ...editingExpense, claims: at.expense.claims } },
      now,
      write: { header, lines: params.lineItems },
      me: user.id,
      baseCurrency: trip.base_currency,
      confirmationEnabled: isConfirmationEnabled(trip),
      nameOf,
    })
    if (check.blocked) throw Object.assign(new Error(check.blocked), { plain: true })
    if (!wasItemized) {
      // A plain split turned into items: nobody owes anything for it until they say what they had.
      const others = (now.expense.splits ?? []).filter((r) => r.user_id !== user.id)
      const held = plainBases({
        total: toMinorUnits(Number(now.expense.amount), now.expense.currency),
        splits: (now.expense.splits ?? []).map((r) => ({ userId: r.user_id, minor: toMinorUnits(Number(r.amount), now.expense.currency) })),
        payer: now.expense.paid_by,
        currency: now.expense.currency,
        base: trip.base_currency,
        rate: now.expense.fx_rate,
      })
      const rows = owedList({
        amounts: others.map((r) => ({ userId: r.user_id, was: toMinorUnits(Number(r.amount), now.expense.currency), now: 0, ...(now.expense.currency !== trip.base_currency && held && { wasBase: held.get(r.user_id) ?? 0, nowBase: 0 }) })),
        people: now.people,
        payer: header.paid_by,
        nameOf,
        currency: now.expense.currency,
        baseCurrency: trip.base_currency,
        oldRate: now.expense.fx_rate,
        newRate: now.expense.fx_rate,
      })
      const money = rows.length > 0
      const summary = money ? ['The equal or custom split is replaced by a list of items.', 'They owe nothing for this until they say what they had.'] : []
      return money || check.notices.length ? { userIds: [], owed: { summary, rows, notes: check.notices, money } } : null
    }
    said.current = check
    let preview: Awaited<ReturnType<typeof previewReitemizeExpense>>
    try {
      preview = await previewReitemizeExpense({ expenseId: editingExpense.id, input, lineItems: params.lineItems, stored: now.expense, expectedUpdatedAt: now.expense.updated_at })
    } catch (err) {
      if ((err as { hint?: unknown }).hint !== 'stale') throw err
      // Somebody acted a moment ago: what they saved is put up, or (a claim, an answer) Save is asked for again.
      if ((await readStored()) === null) throw Object.assign(new Error(GONE), { silent: true })
      throw Object.assign(new Error(CHANGED_WHILE_DECIDING), { plain: true })
    }
    // Only what happens to other people is asked about.
    const userIds = preview.clearedUserIds.filter((id) => id !== user.id)
    const reconfirmUserIds = preview.reconfirmUserIds.filter((id) => id !== user.id)
    // The database says leftovers go: said even where the figures above name nobody for it.
    const unnamed = preview.leftoversCleared && !check.changes.some((c) => c.leftovers) && (now.expense.claims ?? []).some((c) => c.user_id !== user.id && Number(c.leftover_quantity ?? 0) + Number(c.leftover_amount ?? 0) > 0)
    const tell = check.text || unnamed
    if (!(userIds.length > 0 || reconfirmUserIds.length > 0 || tell)) return null
    const base = check.owed ?? { summary: [], rows: [], notes: [], money: false }
    const owed = unnamed ? { ...base, notes: [...base.notes, 'Leftovers that were shared out will be taken off.'], money: true } : base
    return { userIds, reconfirmUserIds, claimCount: preview.clearedClaims, owed }
  }

  const handleItemizedSave = async (params: ItemizedSaveParams): Promise<boolean> => {
    const outcome = await saveGuard.run(() => submitItemized(params))
    return outcome.ran ? outcome.value : false
  }

  const submitItemized = async (params: ItemizedSaveParams): Promise<boolean> => {
    if (!user) return false
    // The last guard: the items are never saved under another currency than the one they were shown in.
    const writeProblem = itemizedWriteProblem(
      { description: draft.description.trim() || draft.vendorName, vendor_name: draft.vendorName.trim(), amount: params.totalMajor, paid_by: draft.paidBy },
      params.lineItems,
    ) ?? itemizedCurrencyProblem(draft, params)
    if (writeProblem) {
      showToast({ type: 'error', message: "Couldn't save the receipt", description: writeProblem })
      return false
    }
    if (isFrozen(trip)) {
      showToast({ type: 'error', message: "Couldn't save the receipt", description: FROZEN_EXPENSES_MESSAGE })
      return false
    }
    setIsSaving(true)
    let wrote = false
    try {
      // A receipt picked on the form but not uploaded yet goes up now.
      let receiptUrl = draft.receiptPath
      if (receiptFile) receiptUrl = (await uploadPicked(receiptFile, user.id)).path

      const itemised = await buildItemizedWrite(params, receiptUrl)

      let goToWhoHadWhat: string | null = null
      if (isEditMode && editingExpense) {
        // UPDATE the record being edited -- never insert a new one. Claims on
        // items that did not change survive (reitemize_expense); the screen
        // already warned about any that will be cleared.
        const code = editingExpense.allocation_link?.code ?? generateLinkCode()
        // The dialog may have stood open a while: what it was worked out from has to be what is still there.
        const still = await readStored()
        if (!still) return false
        if (checked.current !== null && stateKey(still) !== checked.current) throw new Error(CHANGED_WHILE_DECIDING)
        const result = await reitemizeExpense.mutateAsync({
          expenseId: editingExpense.id,
          input: itemised,
          lineItems: params.lineItems,
          stored: still.expense,
          // The version the warning was worked out from: the database refuses the write if anything has moved it since.
          expectedUpdatedAt: still.expense.updated_at,
          allocationCode: code,
          onWritten: () => {
            wrote = true
          },
        })
        // Nothing the database takes says which state the warning was worked out from, so look at what it did.
        if (said.current) {
          try {
            const saved = await readFresh(editingExpense.id, trip.id)
            const off =
              clearedUnsaid(said.current.changes, result.clearedUserIds, user.id, nameOf) ?? (saved && differsFromSaid(said.current.expected, saved, user.id, nameOf))
            // Somebody's amount is not the one that was agreed to: it stays up until it is read.
            if (off) showToast({ type: 'warning', message: 'Check what people owe', description: off, duration: 0, action: { label: 'Open the expense', onClick: () => navigate(`/claim/${encodeURIComponent(result.code)}?assign=1`) } }) // copy-ok: a route, not words
          } catch {
            // The save is made; only the check of it was lost.
          }
        }
        // A receipt already out at the table: the people whose claims were cleared must look again, so ask for the "what changed" email for
        // them (the function enforces the caps) and tell the payer what happened.
        const cols = receiptColumnsOf(editingExpense)
        let notice: SendOutcome | null = null
        // Both groups look again: claims cleared, and "That's everything" answers deleted.
        // The person editing is not emailed or counted: they see their own cleared claim in the toast.
        const told = peopleToTellAfterReitemise(result.clearedUserIds, result.reconfirmUserIds, user.id)
        const lookAgain = [...new Set([...told.clearedOthers, ...told.reconfirmOthers])]
        if (lookAgain.length > 0 && cols?.claimsSentAt && !cols.claimsClosedAt) {
          notice = await sendToTable.mutateAsync({ expenseId: editingExpense.id, resendUserIds: lookAgain })
        }
        showToast({
          type: notice && (!notice.ok || notice.failed > 0) ? 'warning' : 'success',
          message: 'Itemised expense updated',
          description: reitemiseNoticeLine(told, notice),
        })
        goToWhoHadWhat = result.code
      } else {
        const code = generateLinkCode()
        const created = await createItemizedExpense.mutateAsync({
          ...itemised,
          allocationCode: code,
          clientId,
        })
        if (created.replayed) {
          const { expense, lineItems } = buildNewItemisedWrite(itemised)
          const sent: Sent = { expense, lines: lineItems, manualRate: draft.currency === trip.base_currency ? null : manualRateOf(draft.fxRateOverride) }
          if (await askIfDifferent(sent, { params, code: created.code })) return false
        }
        logActivity({ verb: 'expense_added', entity: { type: 'expense', id: created.id, label: created.description } })
        showToast({ type: 'success', message: 'Itemised expense created' })
        confirmed(params.currency)
        goToWhoHadWhat = created.code // a retried save answers with the first link
      }
      clearDraft()
      handleClosed()
      // Straight on to "who had what" (the payer's phone at the table); the
      // claim screen shows it to the payer / organizers and the plain claim
      // list to anyone else.
      if (goToWhoHadWhat) navigate(`/claim/${encodeURIComponent(goToWhoHadWhat)}?assign=1`) // copy-ok: a route, not words
      return true
    } catch (err) {
      // The receipt itself was saved and a later step failed: the form now sits on what was written, or the next Save would call it somebody else's.
      if (wrote && editingExpense) {
        const now = await readFresh(editingExpense.id, trip.id).catch(() => null)
        if (!now) {
          // Saved, and it cannot be read back: the form is closed rather than left on a copy from before the write.
          showToast({ type: 'error', message: "Couldn't open the receipt", description: saveFailureWords(err) })
          clearDraft()
          handleClosed()
          return false
        }
        const next = { ...editingExpense, ...now.expense }
        sitOn(next, draftOf(next), false)
        // What that write did to claims and answers is this person's doing: "while you were editing" starts from here.
        opened.current = Promise.resolve(now)
        chosen.current = null
      }
      await saveFailed(err, "Couldn't save the receipt")
      return false
    } finally {
      setIsSaving(false)
    }
  }

  const parsedData = session.scan?.parsed ?? null
  const parsedReceipt: ReceiptParseResult | null = session.scan?.receipt ?? null
  /** What the items screen shows: the draft's items, or a blank one. */
  const items = useMemo(() => shownItems(draft), [draft])
  /** The prices as they were read, for the words "as printed". */
  const printed = useMemo(
    () =>
      wasItemized && editingExpense
        ? draftOf(editingExpense).items!
        : parsedReceipt && parsedReceipt.line_items.length > 0 ? fromReceiptParseResult(parsedReceipt) : emptyItemizedDraft(items.currency),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [wasItemized, parsedReceipt, editingExpense]
  )
  /** The only way into the items screen from the form: never with figures in one currency and the form in another. */
  const openItemized = () => {
    if (question) return showQuestion()
    run({ type: 'openItems' })
  }
  // Back to the form as it was: the items are in the receipt's currency, so undoing also leaves the items screen.
  const undoItemiseTake = () => {
    run({ type: 'undoItemise' })
  }
  const editItems = (next: ItemizedDraft) => {
    run({ type: 'items', items: next })
  }
  const leaveItems = () => {
    run({ type: 'back' })
  }
  const noItemsParsedNotice = !isEditMode && !!parsedReceipt && parsedReceipt.line_items.length === 0

  const closedAt = isEditMode ? receiptColumnsOf(editingExpense)?.claimsClosedAt ?? null : null
  // A kept expense is never offered to an archived trip either (the database refuses it).
  const keptBlocked = kept ? tripWriteState(trip).moneyLocked : null
  const screen = pickEditorScreen(isFrozen(trip) || keptBlocked === 'archived', showItemized, !!closedAt)
  /** Its stored form goes with it; the caller takes the kept copy and offers Undo. */
  const removeKeptHere =
    kept && onRemoveKept
      ? () => {
          clearDraft()
          onRemoveKept()
        }
      : undefined

  const itemWord = (n: number) => `${n} item${n === 1 ? '' : 's'}`
  const lineCount = (held: ItemizedDraft | undefined) => (hasItems(held) ? held.lineItems.length : 0)
  const scannedLines = !isEditMode && draft.items?.fromScan !== false ? lineCount(draft.items) : 0
  const typedItems = !isEditMode && draft.items?.fromScan === false && hasItems(draft.items)

  const pickInput = useRef<HTMLInputElement>(null)
  // Removing or replacing a receipt swaps its row for another: the focus stays there.
  const stayPut = useStayPut()
  const receiptSlot = (
    <div ref={stayPut} data-stay="">
      <input
        ref={pickInput}
        type="file"
        aria-label="Receipt"
        accept={RECEIPT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          run({ type: 'pickFile', name: file.name })
          setReceiptFile(file)
        }}
      />
      {receiptFile && unreadable === receiptFile && keepOriginal !== receiptFile && (
        <p role="alert" className="px-4 pt-2 text-meta text-[var(--text-secondary)]">
          That photo couldn't be opened. Remove it and choose another, or{' '}
          <button type="button" className="font-medium underline" onClick={() => setKeepOriginal(receiptFile)}>
            attach the original
          </button>
          , then save again.
        </p>
      )}
      {receiptFile ? (
        <Row
          leading={
            receiptPreviewUrl && !isPdfFile(receiptFile) ? (
              <img src={receiptPreviewUrl} alt="New receipt preview" className="w-12 h-12 rounded-badge object-cover" />
            ) : (
              <Icon name="file" />
            )
          }
          title={receiptFile.name}
          meta={online ? 'Attached when you save' : isEditMode ? 'Needs signal' : "Attaching needs a connection. Remove the receipt to keep the expense on this phone, or save it once you're back online."}
          action={<IconButton icon="delete" label="Remove receipt" onClick={() => run({ type: 'removePickedFile' })} />}
        />
      ) : draft.receiptPath ? (
        <ReceiptRow
          path={draft.receiptPath}
          meta="Receipt attached"
          warning={scannedLines > 0 ? `Receipt attached. Removing or replacing it also removes its ${itemWord(scannedLines)}.` : undefined}
          onClick={() => setShowReceiptLightbox(true)}
          chevron={false}
          action={
            <>
              <IconButton icon="upload" label="Replace receipt" onClick={() => pickInput.current?.click()} />
              <IconButton icon="delete" label="Remove receipt" onClick={() => run({ type: 'removeReceipt' })} className="ml-2" />
            </>
          }
        />
      ) : scan ? (
        <Row leading={<Icon name="camera" />} title="Scan or attach a receipt" write meta={!online ? 'Needs signal' : typedItems ? 'A scan replaces the items you typed' : 'A scan fills in the amount and the items'} onClick={scan.onScan} />
      ) : (
        <Row leading={<Icon name="camera" />} title="Attach a receipt" write meta={online ? undefined : 'Needs signal'} onClick={() => pickInput.current?.click()} />
      )}
    </div>
  )

  if (screen === 'frozen' && isEditMode && editingExpense) {
    // Balances are frozen: money, payer, people and split cannot change, but the wording, category, shop and receipt can still be corrected.
    return (
      <Modal isOpen={isOpen} onClose={requestClose} title="Edit details" size="lg">
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void handleSaveDetails()
          }}
        >
          <Banner tone="warn" role="status">
            Balances are frozen while people settle up, so the amount, who paid and the split can't change. You can still fix the details below.
          </Banner>
          <Input id="expense-title" label="What was it for?" value={draft.description} onChange={(e) => patchDraft({ description: e.target.value })} required />
          <Input label="Shop or place (optional)" value={draft.vendorName} onChange={(e) => patchDraft({ vendorName: e.target.value })} />
          <div role="group" aria-label="Category" className="flex flex-wrap gap-2">
            {ALL_CATEGORIES.map((c) => (
              <Chip key={c} selected={draft.category === c} icon={<Icon name={categoryIcon(c)} size={20} />} onClick={() => patchDraft({ category: c })}>
                {categoryLabel(c)}
              </Chip>
            ))}
          </div>
          <div className="-mx-[16px]">{receiptSlot}</div>
          <Button type="submit" variant="primary" fullWidth write isLoading={isSaving} blocked={participants.length === 0 ? { text: NOBODY_CHOSEN } : null} missing={draft.description.trim().length === 0 ? { text: 'Say what it was for', field: 'expense-title' } : null}>
            Save details
          </Button>
        </form>
        <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
        {showReceiptLightbox && draft.receiptPath && <ReceiptLightbox path={draft.receiptPath} title={draft.description || 'Receipt'} onClose={() => setShowReceiptLightbox(false)} />}
        {rebaseSheet}
      </Modal>
    )
  }

  if (screen === 'frozen') {
    return (
      <Modal isOpen={isOpen} onClose={onClose} title={isEditMode ? 'Edit expense' : 'Add expense'} size="lg">
        {kept ? (
          // What was written stays readable and removable, with no "Add": the trip takes nothing now.
          <div className="space-y-4">
            <Banner tone="warn" role="status">
              {KEPT_BLOCKED[keptBlocked ?? 'frozen']}
            </Banner>
            <div>
              <p className="break-words text-body font-medium text-[var(--text-primary)]">{draft.description}</p>
              <p className="break-words text-meta text-[var(--text-secondary)]">{`${keptWords(draft, user?.id, nameOf)} · ${formatDay(draft.paymentDate)}`}</p>
            </div>
            {removeKeptHere && (
              <Button type="button" variant="danger-quiet" fullWidth onClick={removeKeptHere}>
                Remove from this phone
              </Button>
            )}
          </div>
        ) : (
          <Banner tone="warn" role="status">
            {FROZEN_EXPENSES_MESSAGE}
          </Banner>
        )}
      </Modal>
    )
  }

  if (screen === 'closed') {
    const code = editingExpense?.allocation_link?.code
    return (
      <Modal isOpen={isOpen} onClose={onClose} title="Edit expense" size="lg">
        <div className="space-y-4">
          <Banner tone="warn" role="status">
            This receipt is closed, so its amount, items, payer and people can't be changed. The person who paid or an organiser can reopen it from Who had what.
          </Banner>
          {code && (
            <Button
              variant="primary"
              fullWidth
              onClick={() => {
                onClose()
                navigate(`/claim/${encodeURIComponent(code)}`) // copy-ok: a route, not words
              }}
            >
              Open Who had what
            </Button>
          )}
        </div>
      </Modal>
    )
  }

  const alreadyAdded = already && (
    <AlreadyAdded
      was={formatMoney(Number(already.stored.expense.amount), already.stored.expense.currency)}
      now={formatMoney(already.sent.expense.amount, already.sent.expense.currency)}
      differs={replayDifference(already.stored.expense, already.sent)}
      blocked={already.items && ((already.stored.expense.claims ?? []).length > 0 || already.stored.expense.line_items.length === 0) ? 'People have already picked what they had, or it is split another way now. Change it from the expense itself.' : undefined}
      isSaving={changingStored}
      onChange={() => void saveGuard.run(changeStored)}
      onLeave={leaveStored}
      onClose={() => setAlready(null)}
    />
  )

  if (screen === 'itemized') {
    return (
      <Modal isOpen={isOpen} onClose={requestClose} title="Itemise receipt" size="lg">
        <ItemizedEditorScreen
          items={items}
          printed={printed}
          onChange={editItems}
          noItemsParsedNotice={noItemsParsedNotice}
          notice={
            session.beforeItemise ? (
              <Banner
                role="status"
                action={
                  <Button type="button" variant="quiet" size="sm" onClick={undoItemiseTake}>
                    Undo
                  </Button>
                }
              >
                The amount and currency now come from the receipt.
              </Banner>
            ) : null
          }
          // Audit #3b: Back used to bypass the unsaved-changes guard
          // entirely (a direct setShowItemized(false)) -- route it through
          // the same confirmClose the modal's own onClose uses, so
          // in-progress itemized edits get the same discard confirmation.
          onBack={() => (backDiscards({ draft, session }) ? setConfirmingBack(true) : leaveItems())}
          onSave={handleItemizedSave}
          onPreviewClear={isEditMode ? handlePreviewClear : undefined}
          nameOf={nameOf}
          isSaving={isSaving}
          // Who is unticked is this screen's own, and counts as something to lose.
          participantIds={peopleAtMeal(draft)}
          leftNote={peopleNote}
          onParticipants={(ids) => run({ type: 'atMeal', ids })}
          // Audit #3d: lets the user check the original receipt image
          // against LineItemEditor's "ambiguous field" warnings without
          // leaving this screen.
          receiptPath={receiptFile ? null : draft.receiptPath}
          participants={shownPeople}
          existingLineItems={wasItemized ? editingExpense?.line_items : undefined}
          existingCurrency={editingExpense?.currency}
          headerProblems={[...itemsLimits(draft, items), ...(itemsRefusal ? [itemsRefusal] : []), ...itemizedMissingHeader(draft.description.trim() || draft.vendorName, draft.paidBy), ...Object.values(headerTextProblems(draft.description, draft.vendorName))]}
          existingClaims={wasItemized ? editingExpense?.claims : undefined}
          // claimDeadlineSlot: Phase 2 supplies the "Claim by ..." line here.
        />
        <ConfirmDiscardSheet
          isOpen={confirmingBack}
          message="Your changes to the items will be discarded."
          onKeep={() => setConfirmingBack(false)}
          onDiscard={() => {
            setConfirmingBack(false)
            leaveItems()
          }}
        />
        <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
        {rebaseSheet}
        {alreadyAdded}
      </Modal>
    )
  }

  const parsedCount = parsedLineCount(parsedData) || (parsedReceipt?.line_items.length ?? 0)
  const choice = itemiseChoice(parsedCount)
  const aside = !!draft.figures?.aside
  const receiptRead = scanRead({ draft, session })
  // While the question stands, the two answers are pinned at the foot and there is no "Add": one filled button, and it is the question's.
  const showChoice = choiceShown({ draft, session })
  const reconciled = showChoice && parsedData?.v2?.reconciliation?.reconciled
  const choiceSlot = showChoice ? (
    <div className="space-y-2">
      <p className="text-body text-[var(--text-secondary)]">We read this receipt. How should it be split?</p>
      {reconciled && (
        <p className="text-meta text-[var(--text-muted)]" role="status">
          Items add up to the printed total
        </p>
      )}
    </div>
  ) : undefined
  // Shown whether or not there is a split choice: a scan that read only the total still needs saying.
  const notes = scanNotes(isEditMode ? null : parsedData)
  const scanNoteSlot =
    notes.reconciliation || notes.check ? (
      <Banner tone="warn" role="status">
        {notes.reconciliation && <p>{notes.reconciliation}</p>}
        {notes.check && <p>{notes.check}</p>}
      </Banner>
    ) : null
  const offered = session.offer ? stillOffered(draft, session.offer) : {}
  const offeredWords = [
    offered.description !== undefined || offered.vendorName !== undefined ? 'name' : null,
    offered.paymentDate !== undefined ? 'day' : null,
    offered.category !== undefined ? 'category' : null,
    offered.amount === undefined && offered.currency !== undefined ? 'currency' : null,
  ].filter((word): word is string => word !== null)
  // Only an amount, currency, name or day is worth interrupting for: a category is guessed.
  const offerSlot =
    offered.amount !== undefined || offered.currency !== undefined || offered.description !== undefined || offered.paymentDate !== undefined ? (
      <Banner
        tone="warn"
        role="status"
        action={
          <Button type="button" variant="secondary" size="sm" onClick={() => run({ type: 'useReceiptValues' })}>
            Use receipt values
          </Button>
        }
      >
        {offered.amount !== undefined && <p>The receipt says {formatMoney(Number(offered.amount), offered.currency ?? draft.currency)}.</p>}
        {offeredWords.length > 0 && <p>Its {listWords(offeredWords)} {offeredWords.length > 1 ? 'differ' : 'differs'} from yours.</p>}
      </Banner>
    ) : null
  const droppedSlot = session.readDropped ? (
    <Banner tone="warn" role="status">
      This photo wasn't read, so the first receipt's items and notes were cleared.
    </Banner>
  ) : null
  const undoNotice = (words: string, onUndo: () => void) => (
    <Banner
      role="status"
      action={
        <Button type="button" variant="quiet" size="sm" onClick={onUndo}>
          Undo
        </Button>
      }
    >
      {words}
    </Banner>
  )
  const asideLines = lineCount(draft.items)
  const asideSlot = aside
    ? undoNotice(
        asideLines > 0 ? `The ${itemWord(asideLines)} in ${currencyWords(draft.figures!.currency)} ${asideLines === 1 ? 'is' : 'are'} left out.` : `The receipt's ${currencyWords(draft.figures!.currency)} total is left out.`,
        () => run({ type: 'undoAside' }),
      )
    : null
  const gone = draft.removed?.items?.lineItems.length ?? 0
  const removedWords = [gone > 0 ? `The earlier ${itemWord(gone)} ${gone === 1 ? 'was' : 'were'} removed.` : null, draft.removed?.cleared ? "The receipt's amount went with it." : null]
  const removedSlot = draft.removed ? undoNotice(removedWords.filter(Boolean).join(' ') || 'The earlier receipt was removed.', undoRemove) : null
  const discardedSlot = session.discarded
    ? undoNotice(session.discarded.was === 'discarded' ? 'The restored expense was discarded.' : 'What you typed since was set aside.', () => run({ type: 'undoDiscard' }))
    : null
  const savedLines = wasItemized && draft.splitMode !== 'itemized' ? existingLineItemCount : 0
  const convertSlot =
    savedLines > 0 ? (
      <Banner tone="warn" role="status">
        Saving like this removes the {itemWord(savedLines)} saved on this expense.
      </Banner>
    ) : null
  const restoredSlot = session.showRestored ? (
    <Banner
      role="status"
      action={
        <Button type="button" variant="quiet" size="sm" onClick={discardRestored}>
          Discard
        </Button>
      }
    >
      Restored your unsaved expense
    </Banner>
  ) : null
  const topSlot =
    scanNoteSlot || offerSlot || droppedSlot || asideSlot || removedSlot || discardedSlot || convertSlot || choiceSlot || restoredSlot ? (
      <div className="space-y-3">
        {restoredSlot}
        
        {scanNoteSlot}
        {offerSlot}
        {droppedSlot}
        {asideSlot}
        {removedSlot}
        {discardedSlot}
        {convertSlot}
        {choiceSlot}
      </div>
    ) : undefined

  return (
    <Modal isOpen={isOpen} onClose={requestClose} title={isEditMode ? 'Edit expense' : 'Add expense'} size="lg">
      <OneScreenForm
        draft={seen}
        leftNote={peopleNote}
        onChange={patchDraft}
        currencyQuestion={question ? <CurrencyQuestion question={question} onAnswer={answer} /> : null}
        waiting={waiting}
        participants={shownPeople}
        goingIds={defaultTaggedIds}
        lastTime={again && { label: namesList(again.ids, user!.id, firstName, 'you'), onUse: () => patchDraft(again.patch) }}
        awayNote={away && { text: away.words(plainName(firstName(away.userId))), button: `Leave ${plainName(firstName(away.userId))} out`, onLeaveOut: () => patchDraft(leaveOutPatch(draft, away.userId)), onKeep: () => patchDraft(partOfItPatch(draft, away.userId)) }}
        formerPayer={
          formerPayer
            ? { ...(everyone.find((p) => p.user_id === formerPayer) ?? ({ user_id: formerPayer, user: { id: formerPayer, full_name: 'Former member', email: '' } } as ParticipantWithUser)), active: false }
            : undefined
        }
        baseCurrency={trip.base_currency}
        storedRate={editingExpense ? { currency: editingExpense.currency, date: editingExpense.payment_date, amount: Number(editingExpense.amount), rate: editingExpense.fx_rate } : undefined}
        moneyBack={
          editingExpense && !moneyLocked && draft.currency === editingExpense.currency && !(wasItemized && draft.splitMode !== 'itemized')
            ? {
                itemised: wasItemized,
                text: draft.moneyBack ?? '',
                result: moneyBack(Number(editingExpense.amount), draft.moneyBack ?? '', draft.currency),
                onChange: (text: string) => run({ type: 'moneyBack', from: Number(editingExpense.amount), text }),
              }
            : undefined
        }
        currencyChips={isEditMode ? [] : currencyChips(draft.currency, remembered, trip.base_currency)}
        // "Today" only where the phone agrees what day it is; a traveller's phone is shown the date.
        today={today === phoneDay ? today : ''}
        rateDay={today}
        amountLockedNote={wasItemized && draft.splitMode === 'itemized' ? 'Edit the items to change the total.' : undefined}
        moneyLockedNote={moneyLocked ? MONEY_LOCKED_NOTE : undefined}
        peopleLoaded={participants.length > 0}
        isEdit={isEditMode}
        isSaving={isSaving}
        onSubmit={() => void handleSubmit()}
        keep={keepable({ draft, session }) && !receiptFile && (!online || noAnswer) ? { offline: !online, onKeep: keep, onTryAgain: () => void handleSubmit() } : undefined}
        notKept={notKept}
        onDelete={isEditMode && editingExpense && canDeleteExpense({ userId: user?.id, paidBy: editingExpense.paid_by, isTripOrganizer, isSiteAdmin }) ? () => setConfirmingDelete(true) : undefined}
        timelineEvents={timelineEvents}
        tripStartDate={trip.start_date}
        tripEndDate={trip.end_date}
        onGoToItemized={openItemized}
        existingItemizedInfo={wasItemized ? { lineItemCount: existingLineItemCount, claimCount: existingClaimCount } : undefined}
        onItemizedSwitchBlocked={() =>
          showToast({
            type: 'error',
            message: "Can't switch off itemised split",
            description: 'People have already picked items here. Take those off first.',
          })
        }
        receiptSlot={receiptSlot}
        historySlot={
          isEditMode && editingExpense ? (
            <ExpenseHistoryNote
              tripId={trip.id}
              expenseId={editingExpense.id}
              currency={editingExpense.currency}
              tripTimeZone={(trip as { time_zone?: string | null }).time_zone}
              nameOf={nameOf}
            />
          ) : undefined
        }
        topSlot={topSlot}
        onReadAs={(text, userId, then) => {
          run({ type: 'readAs', text, userId })
          // A rounded choice, or the old currency: the person has read exactly what it leaves.
          if (then) answer(then.id, then.agreed)
        }}
        afterRead={(text, userId) => currencyQuestion(step(latest.current, { type: 'readAs', text, userId }).draft, questionOptions)}
        choice={showChoice ? { label: choice.label, onItemise: openItemized, onJustSplit: () => run({ type: 'justSplit' }) } : undefined}
        itemiseRow={receiptRead && !showChoice ? { label: choice.label, onClick: openItemized } : undefined}
        duplicateNote={duplicates.length > 0 ? `Possible duplicate: "${duplicates[0].expense.description}" on the same day for a similar amount.` : null}
        currentUserId={user?.id ?? ''}
        onRemoveKept={removeKeptHere}
      />

      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />

      {rebaseSheet}
      {alreadyAdded}

      {confirming && (
        <Modal
          isOpen
          onClose={() => setConfirming(null)}
          title={owedTitle(confirming)}
          size="sm"
          showCloseButton={false}
          closeOnBackdropClick={false}
          footer={
            <div className="flex flex-col gap-2">
              <Button
                variant={confirming.money ? 'danger' : 'primary'}
                fullWidth
                write
                onClick={() => {
                  const { go } = confirming
                  setConfirming(null)
                  go()
                }}
              >
                {confirming.money ? 'Save anyway' : 'Save'}
              </Button>
              <Button variant="ghost" fullWidth onClick={() => setConfirming(null)}>
                Keep editing
              </Button>
            </div>
          }
        >
          <OwedList summary={confirming.summary} rows={confirming.rows} notes={confirming.notes} />
        </Modal>
      )}

      {showReceiptLightbox && draft.receiptPath && (
        <ReceiptLightbox path={draft.receiptPath} title={draft.description || 'Receipt'} onClose={() => setShowReceiptLightbox(false)} />
      )}

      {confirmingDelete && editingExpense && (
        <Modal isOpen onClose={() => setConfirmingDelete(false)} size="sm" title="Delete this expense?">
          <div className="space-y-4">
            {deleteNote && (
              <p role="alert" className="text-body text-[var(--text-primary)]">
                {deleteNote} Delete it anyway?
              </p>
            )}
            <p className="text-body text-[var(--text-secondary)]">
              You can undo this for a few seconds afterwards.
              {existingClaimCount > 0 && ' What people picked on it goes too.'}
            </p>
            <div className="flex flex-col gap-2">
              <Button variant="danger" fullWidth write onClick={handleDelete} isLoading={deleteExpense.isPending}>
                Delete expense
              </Button>
              <Button variant="secondary" fullWidth onClick={() => setConfirmingDelete(false)} disabled={deleteExpense.isPending}>
                Keep it
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </Modal>
  )
}
