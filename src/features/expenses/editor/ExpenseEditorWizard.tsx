import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Modal, Button, Skeleton, ConfirmDiscardSheet, Input, useToast } from '../../../components/ui'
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
  refreshAfterSaveError,
} from '../../../lib/queries/useExpenses'
import { reportError } from '../../../lib/reportError'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { uploadReceipt, ReceiptUploadError, getReceiptUrl, isPdfFile, RECEIPT_ACCEPT } from '../../../lib/receiptUpload'
import { todayLocal } from '../../../lib/localDate'
import { resolveExpenseFxFields, fxForExpenseEdit, FxLookupError } from '../../../lib/fx/resolveExpenseFxFields'
import { parseDecimalInput } from '../../../lib/money/parseMoneyInput'
import { toMinorUnits, fromMinorUnits } from '../../../lib/money'
import { ALL_CATEGORIES, categoryIcon, categoryLabel } from '../lib/categoryStyle'
import { newExpenseClientId } from './clientId'
import { createSubmitGuard } from './submitGuard'
import { generateLinkCode } from '../../../lib/receiptParsing'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { useFormDraft, useUnsavedChangesGuard, loadDraft, saveDraft, clearDraft as clearStoredDraft } from '../../../lib/forms'
import { findDuplicateCandidates } from '../lib/duplicateDetection'
import { isConfirmationEnabled } from '../../../lib/tripStatus'
import { defaultTaggedParticipantIds } from '../lib/participantDefaults'
import { ReceiptLightbox } from '../components/ReceiptLightbox'
import { OneScreenForm } from './OneScreenForm'
import { CurrencyQuestion } from './CurrencyQuestion'
import { pendingFigures, itemizedCurrencyProblem, currencyWords } from './readCurrency'
import { buildItemisedHeader } from './editorWrites'
import { useReitemizeExpense, previewReitemizeExpense } from './useReitemizeExpense'
import { useSendToTable } from '../../../lib/queries/useReceiptTable'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { restoreExpense, restoreRefusalMessage } from '../../../lib/queries/useExpenseUndo'
import { ExpenseHistoryNote } from './ExpenseHistoryNote'
import { peopleToTellAfterReitemise, reitemiseNoticeLine, receiptColumnsOf, type SendOutcome } from '../claims/receiptTable'
import { itemiseChoice, isFrozen, pickEditorScreen, startsDirty, draftAmountMajor, canDeleteExpense } from './expenseFormLogic'
import { useMoneyLock, MONEY_LOCKED_NOTE } from './useMoneyLock'
import { FROZEN_EXPENSES_MESSAGE } from '../quick-capture/addExpenseEntry'
import { useStaleEditBase } from './staleEdit'
import { describeWriteError } from '../../../lib/writeRefusals'
import { emptyWizardDraft, draftFromExpense, draftFromParsedReceipt, parsedLineCount, scanNotes, seedParticipantIds, participantSelectionChanged, peopleWhoLeft, withDefaultPayer, hasDraftContent, type ExpenseWizardDraft } from './wizardState'
import { emptyItemizedDraft, fromReceiptParseResult, fromExpenseLineItems, withCurrency, draftTotalMinor, itemizedWriteProblem, headerTextProblems, itemizedMissingHeader, type ItemizedDraft } from '../itemized/itemizedState'
import { ItemizedEditorScreen, type ClearClaimsPreview, type ItemizedSaveParams } from '../itemized/ItemizedEditorScreen'
import { useAllParticipants, type ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ReceiptParseResult } from '../../../shared/contracts/receiptParseResult'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import type { Trip } from '../../../types'

/** A readable message from whatever was thrown (supabase errors are plain objects, not Errors); a frozen-trip refusal gets its plain wording. */
const errorText = describeWriteError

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
}

/**
 * Expense editor: ONE screen (amount, what for, then Paid by / Split / Date
 * lines that open in place). Fresh-state guarantee:
 * remounted via `key` by the caller on every open so no previous
 * submission's values leak in (Form & Flow Standard point 2); this
 * component itself never has to reset internal state on open/close.
 */
export function ExpenseEditorWizard({
  isOpen,
  onClose,
  trip,
  participants,
  allExpenses,
  draftOwnerId,
  editingExpense = null,
  initialReceiptPath = null,
  initialParsedReceipt = null,
  initialParsedData = null,
}: ExpenseEditorWizardProps) {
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
  /** After a `stale` refusal the form re-bases on the freshly loaded expense (keeping what was typed) so Save can work again. */
  const stale = useStaleEditBase(editingExpense, allExpenses)
  const saveBase = stale.base ?? editingExpense
  const staleNoticeEl = stale.notice ? (
    <div className="rounded-[var(--radius-md)] border border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] px-3 py-2.5 text-sm text-[var(--text-warn-on-soft)]" role="status">
      {stale.notice}
    </div>
  ) : null

  const isEditMode = !!editingExpense
  const draftKey = `expense-draft:${draftOwnerId ?? 'anon'}:${trip.id}:${editingExpense?.id ?? 'new'}`
  const itemizedDraftKey = `${draftKey}:itemized`
  /** Opened from a scan (or with the photo of a failed one): what the person just produced wins over anything stored. */
  const hasScanData = !!(initialReceiptPath || initialParsedData || initialParsedReceipt)
  // Items left over from an earlier receipt must not turn up under this one. Once, before the itemised screen can read them.
  useState(() => {
    if (isOpen && !isEditMode && hasScanData) clearStoredDraft(itemizedDraftKey)
  })

  // Itemized-ness of the RECORD being edited (constant for this editing
  // session, independent of whatever the user does with the split-mode
  // selector locally) -- drives both the initial itemized seed and the
  // claims guard when switching away from itemized.
  const existingLineItemCount = editingExpense?.line_items.length ?? 0
  const existingClaimCount = editingExpense?.claims.length ?? 0
  const wasItemized = isEditMode && existingLineItemCount > 0

  const withScanPrefill = (blank: ExpenseWizardDraft): ExpenseWizardDraft => {
    const hour = new Date().getHours()
    const atMealtime = (hour >= 7 && hour < 10) || (hour >= 12 && hour < 15) || (hour >= 18 && hour < 22)
    const withCategory = atMealtime ? { ...blank, category: 'food' } : blank
    return initialParsedData ? draftFromParsedReceipt(withCategory, initialParsedData, initialReceiptPath) : withCategory
  }

  // Confirmed people (everyone if nobody has confirmed yet): declined or
  // pending people are not pre-tagged into an expense or auto-chased. A saved
  // expense with no stored list is seeded from the same default.
  const defaultTaggedIds = defaultTaggedParticipantIds(participants, isConfirmationEnabled(trip))

  const initialValue = useMemo(
    () =>
      isEditMode && editingExpense
        ? {
            ...draftFromExpense(editingExpense, defaultTaggedIds),
            figures: wasItemized ? { currency: editingExpense.currency, total: editingExpense.amount, scanned: false } : undefined,
          }
        : withScanPrefill(emptyWizardDraft({
            today: todayLocal(),
            baseCurrency: trip.base_currency,
            currentUserId: user?.id ?? '',
            allParticipantIds: defaultTaggedIds,
          })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  // Draft persistence only makes sense for an OPEN fresh create. Edit mode always
  // seeds from the record (Form & Flow Standard point 2). A closed editor
  // (MoneySpace keeps one mounted) neither reads nor writes: its blank form
  // used to overwrite the next scan's pre-fill. A scan is saved as it is
  // typed over, but never replaced by an older stored draft.
  const seededInitialValue = initialReceiptPath ? { ...initialValue, receiptPath: initialReceiptPath } : initialValue
  const {
    values: draft,
    setValues: setDraft,
    clearDraft,
    isRestored,
  } = useFormDraft<ExpenseWizardDraft>(draftKey, seededInitialValue, {
    enabled: isOpen && !isEditMode,
    restore: !hasScanData,
    shouldPersist: hasDraftContent,
  })
  const [showRestored, setShowRestored] = useState(isRestored)

  // The signed-in user can arrive after the first render (the draft is seeded once): default the payer to them, never over a choice.
  useEffect(() => {
    if (isEditMode || !user?.id) return
    setDraft((prev) => withDefaultPayer(prev, user.id))
  }, [isEditMode, user?.id, setDraft])

  const [itemiseChoiceDismissed, setItemiseChoiceDismissed] = useState(false)
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null)
  const [showReceiptLightbox, setShowReceiptLightbox] = useState(false)
  // Starts already in the itemized screen when editing a record that's
  // already itemized -- otherwise "Itemized" would show selected in the
  // segmented control but land the user on the regular stepper (which has
  // no per-participant inputs for that mode).
  const [showItemized, setShowItemized] = useState(() => initialValue.splitMode === 'itemized')
  // A scan pre-fills the form, so closing it is already a discard (and costs the scan).
  const [isDirty, setIsDirty] = useState(() => isRestored || startsDirty({ parsedData: initialParsedData, parsedReceipt: initialParsedReceipt, receiptPath: initialReceiptPath }))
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
    setIsDirty(true)
    setDraft((prev) => ({ ...prev, ...patch }))
  }

  /** Unanswered "which currency?": the figures are in one and the form says another. Saving and itemising wait for the answer. */
  const unanswered = pendingFigures(draft)
  const [askedCurrency, setAskedCurrency] = useState(0)
  const askCurrency = () => setAskedCurrency((n) => n + 1)
  /** The manual rate belonging to `currency`: the saved expense's own, otherwise none (one typed for another currency would be wrong by far). */
  const rateFor = (currency: string) => (isEditMode && initialValue.currency === currency ? initialValue.fxRateOverride : null)

  const patchForm = (patch: Partial<ExpenseWizardDraft>) => {
    if (patch.currency && patch.currency !== draft.currency && draft.figures) {
      setAskedCurrency(0)
      patchDraft({ ...patch, fxRateOverride: rateFor(patch.currency) })
    } else patchDraft(patch)
  }

  const storedItems = () => (isEditMode ? null : loadDraft<ItemizedDraft>(itemizedDraftKey))

  /** "The receipt is in pounds: keep the numbers": the same figures, now in the chosen currency, including items already stored. */
  const keepNumbers = () => {
    const items = storedItems()
    if (items) saveDraft(itemizedDraftKey, withCurrency(items, draft.currency))
    if (draft.figures) patchDraft({ figures: { ...draft.figures, currency: draft.currency } })
    setAskedCurrency(0)
  }

  const keepFiguresCurrency = () => {
    if (draft.figures) patchDraft({ currency: draft.figures.currency, fxRateOverride: rateFor(draft.figures.currency) })
    setAskedCurrency(0)
  }

  /** The only way into the items screen from the form: never with figures in one currency and the form in another. */
  const openItemized = () => {
    if (unanswered) return askCurrency()
    const items = storedItems()
    if (items && items.currency !== draft.currency) {
      const totalMinor = draftTotalMinor(items)
      if (totalMinor > 0) {
        patchDraft({ figures: { currency: items.currency, total: fromMinorUnits(totalMinor, items.currency), scanned: false } })
        return askCurrency()
      }
      saveDraft(itemizedDraftKey, withCurrency(items, draft.currency)) // nothing priced yet, so nothing to ask about
    }
    setShowItemized(true)
  }

  /** Items typed on the items screen are figures in its currency. A scan keeps what it read. */
  const noteItems = (items?: ItemizedDraft) => {
    setIsDirty(true)
    if (!items || draft.figures?.scanned) return
    const totalMinor = draftTotalMinor(items)
    if (totalMinor > 0) setDraft((prev) => ({ ...prev, figures: { currency: items.currency, total: fromMinorUnits(totalMinor, items.currency), scanned: false } }))
  }

  const handleClosed = () => {
    clearDraft()
    if (!isEditMode) clearStoredDraft(itemizedDraftKey)
    setIsDirty(false)
    setShowItemized(false)
    onClose()
  }

  /** "Discard" on a restored draft: back to a blank form, staying open. */
  const discardRestored = () => {
    clearDraft()
    clearStoredDraft(itemizedDraftKey)
    setDraft(withDefaultPayer(initialValue, user?.id))
    setReceiptFile(null)
    setIsDirty(false)
    setShowRestored(false)
  }

  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty && !isSaving)
  const requestClose = () => confirmClose(handleClosed)

  const amountMajor = draftAmountMajor(draft)
  // The id this expense is saved under: made when the form opened (kept in the draft), so a retry or reopen reuses it. A draft stored by an older version has none.
  const fallbackClientId = useRef(newExpenseClientId())
  const clientId = isEditMode && editingExpense ? editingExpense.id : draft.clientId || fallbackClientId.current

  // Whether the person changed who was there. If not, an edit leaves the
  // stored list (usually NULL = "the default people") alone.
  const seededParticipantIds = useMemo(
    () => (editingExpense ? seedParticipantIds(editingExpense, defaultTaggedIds) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editingExpense?.id]
  )
  const { data: everyone = [] } = useAllParticipants(trip.id)
  // the record the form opened with, and the reloaded one after a "someone else changed this" refusal: a save may send either one's list
  const onExpense = [...new Set([editingExpense, saveBase].flatMap((e) => (e ? seedParticipantIds(e, []) : [])))]
  const leftPeople = peopleWhoLeft(onExpense, participants, everyone)
  /** Everyone the editor shows as being able to share this expense. */
  const people = [...participants, ...leftPeople]
  const participantsChanged = isEditMode && participantSelectionChanged(draft.participantIds, seededParticipantIds)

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

  const handleSubmit = async () => {
    await saveGuard.run(submitExpense)
  }

  const submitExpense = async () => {
    if (!user) return
    if (unanswered) return askCurrency()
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
      if (isEditMode && editingExpense && wasItemized && draft.splitMode === 'itemized') {
        // The record IS (and still will be) itemized -- the user backed
        // out of the itemized screen without changing the split method, so
        // this is a header-field edit (description/payer/date/receipt/etc).
        // The total belongs to the items: no amount or FX figure is sent.
        // Line items/claims/allocation link are untouched; expense_splits
        // don't apply to itemized expenses.
        // No currency is sent here either, so a changed one would be dropped without a word: it has to be saved with the items.
        if (draft.currency !== editingExpense.currency) {
          showToast({ type: 'error', message: "Couldn't save expense", description: `To change this to ${currencyWords(draft.currency)}, choose Itemised and save the items.` })
          return
        }
        await updateExpense.mutateAsync({
          kind: 'itemizedHeader',
          expenseId: editingExpense.id,
          draft,
          receiptUrl,
          includeParticipantIds: participantsChanged,
          rosterIds: people.map((p) => p.user_id),
          expectedUpdatedAt: (saveBase ?? editingExpense).updated_at,
        })
        showToast({ type: 'success', message: 'Expense updated' })
        clearDraft()
        handleClosed()
        return
      }

      if (!editingExpense) {
        // A new plain-split expense: the same shared function the trip assistant runs when its suggestion is confirmed, so the
        // screen and the chat write exactly the same rows (FX fields, expense row, split rows, rollback on a split failure).
        let created: Awaited<ReturnType<typeof createExpenseWithSplits>>
        try {
          created = await createExpenseWithSplits(trip.id, { draft, amountMajor, receiptUrl, baseCurrency: trip.base_currency, clientId })
        } catch (err) {
          refreshAfterCreateExpenseError(queryClient, trip.id, err)
          reportError(err, 'createExpense') // no longer a mutation, so the global mutation-cache reporter never sees this failure
          throw err
        }
        await invalidateAfterCreateExpense(queryClient, trip.id)
        logActivity({ verb: 'expense_added', entity: { type: 'expense', id: created.id, label: created.description } })
        showToast({ type: 'success', message: 'Expense added' })
        clearDraft()
        handleClosed()
        return
      }

      // Exchange-rate fields go in the save ONLY when the currency, amount, date or manual rate changed. When they did and no rate can be found the save stops
      // here with a plain message (FxLookupError): a failed lookup is never written over the stored rate.
      const fx = await fxForExpenseEdit({
        stored: storedFxOf(saveBase ?? editingExpense),
        currency: draft.currency,
        amountMajor,
        paymentDate: draft.paymentDate,
        baseCurrency: trip.base_currency,
        manualRate: manualRateOf(draft.fxRateOverride),
      })

      const plain = {
        expenseId: editingExpense.id,
        draft,
        amountMajor,
        receiptUrl,
        fx,
        baseCurrency: trip.base_currency,
        includeParticipantIds: participantsChanged,
        expectedUpdatedAt: (saveBase ?? editingExpense).updated_at,
      }

      if (wasItemized && draft.splitMode !== 'itemized') {
        // The record WAS itemized but the user switched the split mode
        // away from itemized in this session -- convert it back (clean
        // up line items/allocation link, write real expense_splits).
        // SplitStep's mode-change guard already refuses this switch
        // client-side when claims exist; useConvertFromItemizedExpense
        // re-checks server-side as a defensive backstop.
        await convertFromItemizedExpense.mutateAsync(plain)
      } else {
        await updateExpense.mutateAsync({ kind: 'plain', ...plain })
      }

      showToast({ type: 'success', message: 'Expense updated' })
      clearDraft()
      handleClosed()
    } catch (err) {
      stale.onSaveError(err)
      showToast({ type: 'error', message: "Couldn't save expense", description: errorText(err) })
    } finally {
      setIsSaving(false)
    }
  }

  /** A trip whose balances are frozen: only the wording, category, shop and receipt can be corrected (the database allows nothing else). */
  const handleSaveDetails = async () => {
    await saveGuard.run(submitDetails)
  }

  const submitDetails = async () => {
    if (!user || !editingExpense) return
    if (draft.description.trim().length === 0) {
      showToast({ type: 'error', message: 'Say what it was for' })
      return
    }
    setIsSaving(true)
    try {
      let receiptUrl = draft.receiptPath
      if (receiptFile) receiptUrl = (await uploadPicked(receiptFile, user.id)).path
      await updateExpense.mutateAsync({
        kind: 'details',
        expenseId: editingExpense.id,
        draft,
        receiptUrl,
        expectedUpdatedAt: (saveBase ?? editingExpense).updated_at,
      })
      showToast({ type: 'success', message: 'Details updated' })
      clearDraft()
      handleClosed()
    } catch (err) {
      stale.onSaveError(err)
      showToast({ type: 'error', message: "Couldn't save details", description: errorText(err) })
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

  const handleDelete = async () => {
    if (!editingExpense) return
    try {
      const deletedId = editingExpense.id
      await deleteExpense.mutateAsync(deletedId)
      // Undo: the database keeps the deleted expense (with its splits, and a receipt's items and claims) for 30 days; the toast offers it for a few seconds.
      showToast({ type: 'success', message: 'Expense deleted', duration: 8000, action: { label: 'Undo', onClick: () => void undoDelete(deletedId) } })
      setConfirmingDelete(false)
      handleClosed()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't delete expense", description: errorText(err) })
    }
  }

  /** What an itemised save is built from, shared by the Save-time preview and the save itself. */
  const buildItemizedWrite = async (params: ItemizedSaveParams, receiptUrl: string | null) => {
    // Same FX persistence as the regular save path -- itemized claims are
    // converted via the expense's fx_rate at balance time, so a missing
    // rate excludes the whole expense there too.
    const manualRate = manualRateOf(draft.fxRateOverride)
    let fx: Awaited<ReturnType<typeof resolveExpenseFxFields>> | null
    if (isEditMode && editingExpense) {
      // an edit sends the rate only when the currency, total, date or manual rate changed; a failed lookup stops the save (FxLookupError)
      fx = (await fxForExpenseEdit({ stored: storedFxOf(saveBase ?? editingExpense), currency: draft.currency, amountMajor: params.totalMajor, paymentDate: draft.paymentDate, baseCurrency: trip.base_currency, manualRate })).send
    } else {
      fx = await resolveExpenseFxFields({ amountMajor: params.totalMajor, currency: draft.currency, baseCurrency: trip.base_currency, paymentDate: draft.paymentDate, manualRate })
      if (fx.lookupFailed) throw new FxLookupError()
    }
    // "Who was at this meal?" decides the participants. On an edit of a receipt that did not change it, the stored value (often NULL = the default
    // people) stays. A plain split being itemised has no such answer yet (NULL would charge everyone, not the people on screen), so it is always sent.
    const rosterIds = people.map((p) => p.user_id)
    const changed = !wasItemized || participantSelectionChanged(params.participantIds, seededParticipantIds.filter((id) => rosterIds.includes(id)))
    const stored = (saveBase ?? editingExpense)?.participant_ids
    const participantIds = changed ? params.participantIds : stored?.length ? stored : null
    // An untouched stored EMPTY list is not written at all: turning it into NULL would count as a change of people and reset shared leftovers.
    const omitParticipantIds = !changed && stored?.length === 0
    return { draft, items: params, fx, participantIds, receiptUrl, rosterIds, omitParticipantIds }
  }

  /** After a refused (stale) save the form re-bases on the reloaded expense: an item somebody else removed meanwhile is then sent as a new one, not by an id that is gone. */
  const stillThere = (lines: ItemizedSaveParams['lineItems']) => {
    const known = new Set((saveBase?.line_items ?? []).map((l) => l.id))
    return lines.map((l) => (l.keepFromLineItemId && !known.has(l.keepFromLineItemId) ? { ...l, keepFromLineItemId: null } : l))
  }

  /** At Save time on a saved itemised receipt: whose claims would this clear? */
  const handlePreviewClear = async (params: ItemizedSaveParams): Promise<ClearClaimsPreview | null> => {
    if (!editingExpense || !wasItemized) return null
    const input = await buildItemizedWrite(params, draft.receiptPath)
    const stored = saveBase ?? editingExpense
    let preview: Awaited<ReturnType<typeof previewReitemizeExpense>>
    try {
      preview = await previewReitemizeExpense({ expenseId: editingExpense.id, input, lineItems: stillThere(params.lineItems), expectedUpdatedAt: stored.updated_at })
    } catch (err) {
      stale.onSaveError(err)
      refreshAfterSaveError(queryClient, trip.id, err)
      throw err
    }
    // The preview does not say that table items are split again when the payer or the people change, so work that out here.
    const header: { paid_by: string; participant_ids?: string[] | null } = buildItemisedHeader(input)
    const whoChanged =
      header.paid_by !== stored.paid_by ||
      (header.participant_ids !== undefined && participantSelectionChanged(header.participant_ids ?? [], stored.participant_ids ?? []))
    const tableResplit = whoChanged && stored.line_items.some((l) => l.shared_by_all)
    return preview.clearedUserIds.length > 0 || preview.reconfirmUserIds.length > 0 || preview.leftoversCleared || tableResplit
      ? { userIds: preview.clearedUserIds, reconfirmUserIds: preview.reconfirmUserIds, claimCount: preview.clearedClaims, leftoversCleared: preview.leftoversCleared, tableResplit }
      : null
  }

  const handleItemizedSave = async (params: ItemizedSaveParams): Promise<boolean> => {
    const outcome = await saveGuard.run(() => submitItemized(params))
    return outcome.ran ? outcome.value : false
  }

  const submitItemized = async (params: ItemizedSaveParams): Promise<boolean> => {
    if (!user) return false
    const writeProblem = itemizedWriteProblem(
      { description: draft.description.trim() || draft.vendorName, vendor_name: draft.vendorName.trim(), amount: params.totalMajor, paid_by: draft.paidBy },
      params.lineItems,
    ) ?? itemizedCurrencyProblem(draft, params)
    if (writeProblem) {
      showToast({ type: 'error', message: "Couldn't save itemised expense", description: writeProblem })
      return false
    }
    if (isFrozen(trip)) {
      showToast({ type: 'error', message: "Couldn't save itemised expense", description: FROZEN_EXPENSES_MESSAGE })
      return false
    }
    setIsSaving(true)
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
        const result = await reitemizeExpense.mutateAsync({
          expenseId: editingExpense.id,
          input: itemised,
          lineItems: stillThere(params.lineItems),
          allocationCode: code,
          expectedUpdatedAt: (saveBase ?? editingExpense).updated_at,
          onWritten: stale.noteOwnWrite,
        })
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
        logActivity({ verb: 'expense_added', entity: { type: 'expense', id: created.id, label: created.description } })
        showToast({ type: 'success', message: 'Itemised expense created' })
        goToWhoHadWhat = created.code // a retried save answers with the first link
      }
      clearDraft()
      handleClosed()
      // Straight on to "who had what" (the payer's phone at the table); the
      // claim screen shows it to the payer / organizers and the plain claim
      // list to anyone else.
      if (goToWhoHadWhat) navigate(`/claim/${encodeURIComponent(goToWhoHadWhat)}?assign=1`)
      return true
    } catch (err) {
      stale.onSaveError(err)
      showToast({ type: 'error', message: "Couldn't save itemised expense", description: errorText(err) })
      return false
    } finally {
      setIsSaving(false)
    }
  }

  // Itemized draft seed, in priority order: an already-itemized record
  // being re-edited > a freshly parsed receipt handed off from quick
  // capture > a blank manual draft. Recomputed only when the inputs that
  // matter change, NOT on every render, so in-progress edits inside
  // ItemizedEditorScreen aren't clobbered by unrelated draft field changes.
  const parsedReceipt: ReceiptParseResult | null = initialParsedReceipt ?? initialParsedData?.v2?.receipt ?? null
  const itemizedSeed = useMemo(() => {
    if (wasItemized && editingExpense) {
      return withCurrency(fromExpenseLineItems(editingExpense.line_items, editingExpense.currency, { printedTotalMajor: editingExpense.amount }), draft.currency)
    }
    if (!isEditMode && parsedReceipt && parsedReceipt.line_items.length > 0) {
      return withCurrency(fromReceiptParseResult(parsedReceipt), draft.currency)
    }
    return emptyItemizedDraft(draft.currency)
  }, [wasItemized, editingExpense, isEditMode, parsedReceipt, draft.currency])

  const noItemsParsedNotice = !isEditMode && !!parsedReceipt && parsedReceipt.line_items.length === 0

  const closedAt = isEditMode ? receiptColumnsOf(editingExpense)?.claimsClosedAt ?? null : null
  const screen = pickEditorScreen(isFrozen(trip), showItemized, !!closedAt)

  const receiptSlot = (
    <div className="pt-2 border-t border-[var(--border-subtle)]">
      <label className="block text-sm font-medium text-[var(--text-secondary)] mb-1.5">Receipt (optional)</label>
      {receiptFile && unreadable === receiptFile && keepOriginal !== receiptFile && (
        <p role="alert" className="mb-2 text-sm text-[var(--text-secondary)]">
          That photo couldn't be opened. Remove it and choose another, or{' '}
          <button type="button" className="font-medium underline" onClick={() => setKeepOriginal(receiptFile)}>
            attach the original
          </button>
          , then save again.
        </p>
      )}
      {receiptFile ? (
        <div className="flex items-center gap-3">
          {receiptPreviewUrl && !isPdfFile(receiptFile) && (
            <img src={receiptPreviewUrl} alt="New receipt preview" className="w-12 h-12 rounded-[var(--radius-sm)] object-cover border border-[var(--border-subtle)]" />
          )}
          <span className="text-sm text-[var(--text-secondary)] truncate flex-1">{receiptFile.name}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => setReceiptFile(null)}>
            Remove
          </Button>
        </div>
      ) : draft.receiptPath ? (
        <ExistingReceiptRow
          path={draft.receiptPath}
          onView={() => setShowReceiptLightbox(true)}
          onReplace={(file) => setReceiptFile(file)}
          onRemove={() => patchDraft({ receiptPath: null })}
        />
      ) : (
        <input
          type="file"
          aria-label="Receipt"
          accept={RECEIPT_ACCEPT}
          onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
          className="text-sm"
        />
      )}
    </div>
  )


  if (screen === 'frozen' && isEditMode && editingExpense) {
    // Balances are frozen: money, payer, people and split cannot change, but the wording, category, shop and receipt can still be corrected.
    return (
      <Modal isOpen={isOpen} onClose={requestClose} title="Edit details" size="lg">
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault()
            void handleSaveDetails()
          }}
        >
          <div className="rounded-[var(--radius-md)] border border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] dark:bg-warn-900 dark:border-warn-800 px-3 py-2.5 text-sm text-[var(--text-warn-on-soft)] dark:text-warn-300" role="status">
            🔒 Balances are frozen while people settle up, so the amount, who paid and the split can't change. You can still fix the details below.
          </div>
          {staleNoticeEl}
          <Input label="What was it for?" value={draft.description} onChange={(e) => patchDraft({ description: e.target.value })} required />
          <Input label="Shop or place (optional)" value={draft.vendorName} onChange={(e) => patchDraft({ vendorName: e.target.value })} />
          <div role="group" aria-label="Category" className="flex flex-wrap gap-1.5">
            {ALL_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={draft.category === c}
                onClick={() => patchDraft({ category: c })}
                className={`px-2.5 py-1.5 rounded-[var(--radius-full)] text-xs font-medium border transition-colors ${
                  draft.category === c ? 'bg-accent-600 border-accent-600 text-white' : 'bg-[var(--surface-sunken)] border-transparent text-[var(--text-secondary)]'
                }`}
              >
                {categoryIcon(c)} {categoryLabel(c)}
              </button>
            ))}
          </div>
          {receiptSlot}
          <div className="flex items-center gap-3">
            <Button type="button" variant="secondary" onClick={requestClose} disabled={isSaving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" fullWidth isLoading={isSaving} disabled={draft.description.trim().length === 0}>
              Save details
            </Button>
          </div>
        </form>
        <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
        {showReceiptLightbox && draft.receiptPath && <ReceiptLightbox path={draft.receiptPath} title={draft.description || 'Receipt'} onClose={() => setShowReceiptLightbox(false)} />}
      </Modal>
    )
  }

  if (screen === 'frozen') {
    return (
      <Modal isOpen={isOpen} onClose={onClose} title={isEditMode ? 'Edit expense' : 'Add expense'} size="lg">
        <div className="space-y-4">
          <div className="rounded-[var(--radius-md)] border border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] dark:bg-warn-900 dark:border-warn-800 px-3 py-2.5 text-sm text-[var(--text-warn-on-soft)] dark:text-warn-300" role="status">
            🔒 {FROZEN_EXPENSES_MESSAGE}
          </div>
          <Button variant="secondary" fullWidth onClick={onClose}>
            Close
          </Button>
        </div>
      </Modal>
    )
  }

  if (screen === 'closed') {
    const code = editingExpense?.allocation_link?.code
    return (
      <Modal isOpen={isOpen} onClose={onClose} title="Edit expense" size="lg">
        <div className="space-y-4">
          <div className="rounded-[var(--radius-md)] border border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] dark:bg-warn-900 dark:border-warn-800 px-3 py-2.5 text-sm text-[var(--text-warn-on-soft)] dark:text-warn-300" role="status">
            This receipt is closed, so its amount, items, payer and people can't be changed. The person who paid or an organiser can reopen it from Who had what.
          </div>
          {code && (
            <Button
              variant="primary"
              fullWidth
              onClick={() => {
                onClose()
                navigate(`/claim/${encodeURIComponent(code)}`)
              }}
            >
              Open Who had what
            </Button>
          )}
          <Button variant="secondary" fullWidth onClick={onClose}>
            Close
          </Button>
        </div>
      </Modal>
    )
  }

  if (screen === 'itemized') {
    return (
      <Modal isOpen={isOpen} onClose={requestClose} title="Itemise receipt" size="lg">
        {staleNoticeEl && <div className="mb-3">{staleNoticeEl}</div>}
        <ItemizedEditorScreen
          initialDraft={itemizedSeed}
          noItemsParsedNotice={noItemsParsedNotice}
          // Audit #3b: Back used to bypass the unsaved-changes guard
          // entirely (a direct setShowItemized(false)) -- route it through
          // the same confirmClose the modal's own onClose uses, so
          // in-progress itemized edits get the same discard confirmation.
          onBack={() => confirmClose(() => setShowItemized(false))}
          onSave={handleItemizedSave}
          onPreviewClear={handlePreviewClear}
          isSaving={isSaving}
          // Audit #3a: bridges this screen's local draft edits up into the
          // wizard's own isDirty so the guard above actually fires.
          onDirty={noteItems}
          // Audit #3c: sessionStorage draft persistence, disabled in edit
          // mode so re-editing an already-itemized expense always seeds
          // from the saved line items (Form & Flow Standard point 2).
          draftKey={itemizedDraftKey}
          draftEnabled={!isEditMode}
          // Audit #3d: lets the user check the original receipt image
          // against LineItemEditor's "ambiguous field" warnings without
          // leaving this screen.
          receiptPath={draft.receiptPath}
          participants={people}
          initialParticipantIds={draft.participantIds}
          existingLineItems={wasItemized ? editingExpense?.line_items : undefined}
          existingCurrency={editingExpense?.currency}
          headerProblems={[...itemizedMissingHeader(draft.description.trim() || draft.vendorName, draft.paidBy), ...Object.values(headerTextProblems(draft.description, draft.vendorName))]}
          existingClaims={wasItemized ? editingExpense?.claims : undefined}
          // claimDeadlineSlot: Phase 2 supplies the "Claim by ..." line here.
        />
        <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
      </Modal>
    )
  }

  const parsedCount = parsedLineCount(initialParsedData) || (parsedReceipt?.line_items.length ?? 0)
  const choice = itemiseChoice(parsedCount)
  const showChoice = !isEditMode && !!(initialParsedData || parsedReceipt) && choice.show && !itemiseChoiceDismissed
  const reconciliation = initialParsedData?.v2?.reconciliation
  const choiceSlot = showChoice ? (
    <div className="rounded-[var(--radius-md)] border border-[var(--border-accent-soft)] bg-[var(--surface-accent-soft)] dark:bg-accent-950 dark:border-accent-800 p-3 space-y-2" role="group" aria-label="How to split this receipt">
      <p className="text-sm text-[var(--text-secondary)]">We read this receipt. Everyone can pick what they had, or you can split the total.</p>
      <div className="flex flex-col sm:flex-row gap-2">
        <Button type="button" variant="primary" fullWidth onClick={openItemized}>
          {choice.label}
        </Button>
        <Button type="button" variant="secondary" fullWidth onClick={() => setItemiseChoiceDismissed(true)}>
          Just split the total
        </Button>
      </div>
      {reconciliation?.reconciled && (
        <p className="text-xs text-[var(--text-muted)]" role="status">
          ✓ Items add up to the printed total
        </p>
      )}
    </div>
  ) : undefined
  // Shown whether or not there is a split choice: a scan that read only the total still needs saying.
  const notes = scanNotes(isEditMode ? null : initialParsedData)
  const scanNoteSlot =
    notes.reconciliation || notes.check ? (
      <div className="space-y-1 rounded-[var(--radius-md)] border border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] p-3 text-sm text-warn-900" role="status">
        {notes.reconciliation && <p>{notes.reconciliation}</p>}
        {notes.check && <p>{notes.check}</p>}
      </div>
    ) : null
  const restoredSlot = showRestored ? (
    <div className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-sunken)] px-3 py-2 text-sm text-[var(--text-secondary)]" role="status">
      <span>Restored your unsaved expense</span>
      <Button type="button" variant="ghost" size="sm" onClick={discardRestored}>
        Discard
      </Button>
    </div>
  ) : null
  const topSlot =
    staleNoticeEl || scanNoteSlot || choiceSlot || restoredSlot ? (
      <div className="space-y-3">
        {restoredSlot}
        {staleNoticeEl}
        {scanNoteSlot}
        {choiceSlot}
      </div>
    ) : undefined

  return (
    <Modal isOpen={isOpen} onClose={requestClose} title={isEditMode ? 'Edit expense' : 'Add expense'} size="lg">
      {isEditMode && editingExpense && (
        <ExpenseHistoryNote
          tripId={trip.id}
          expenseId={editingExpense.id}
          currency={editingExpense.currency}
          tripTimeZone={(trip as { time_zone?: string | null }).time_zone}
          nameOf={(id) => participants.find((p) => p.user_id === id)?.user.full_name || 'someone'}
        />
      )}
      <OneScreenForm
        draft={draft}
        onChange={patchForm}
        currencyQuestion={
          unanswered ? <CurrencyQuestion figures={unanswered} chosen={draft.currency} asked={askedCurrency} onKeepNumbers={keepNumbers} onKeepCurrency={keepFiguresCurrency} /> : null
        }
        participants={participants}
        leftPeople={leftPeople}
        baseCurrency={trip.base_currency}
        today={todayLocal()}
        amountLockedNote={wasItemized && draft.splitMode === 'itemized' ? 'Edit the items to change the total.' : undefined}
        moneyLockedNote={moneyLocked ? MONEY_LOCKED_NOTE : undefined}
        isEdit={isEditMode}
        isSaving={isSaving}
        onSubmit={() => void handleSubmit()}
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
            description: `${existingClaimCount} item claim(s) already exist — remove those claims first.`,
          })
        }
        receiptSlot={receiptSlot}
        topSlot={topSlot}
        duplicateNote={duplicates.length > 0 ? `Possible duplicate: "${duplicates[0].expense.description}" on the same day for a similar amount.` : null}
        currentUserId={user?.id ?? ''}
      />

      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />

      {showReceiptLightbox && draft.receiptPath && (
        <ReceiptLightbox path={draft.receiptPath} title={draft.description || 'Receipt'} onClose={() => setShowReceiptLightbox(false)} />
      )}

      {confirmingDelete && editingExpense && (
        <Modal isOpen onClose={() => setConfirmingDelete(false)} size="sm" title="Delete this expense?">
          <div className="space-y-4">
            <p className="text-sm text-[var(--text-secondary)]">
              You can undo this for a few seconds afterwards.
              {existingClaimCount > 0 && ` ${existingClaimCount} item claim(s) on this expense will also be removed.`}
            </p>
            <div className="flex items-center gap-3">
              <Button variant="ghost" onClick={() => setConfirmingDelete(false)} disabled={deleteExpense.isPending}>
                Cancel
              </Button>
              <Button variant="danger" fullWidth onClick={handleDelete} isLoading={deleteExpense.isPending}>
                Delete expense
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </Modal>
  )
}

/** Existing-receipt row for edit mode: thumbnail + view (lightbox) + replace + remove, so editing an expense that already has a receipt doesn't look like a blank/no-receipt state (it silently did before). */
function ExistingReceiptRow({
  path,
  onView,
  onReplace,
  onRemove,
}: {
  path: string
  onView: () => void
  onReplace: (file: File) => void
  onRemove: () => void
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    getReceiptUrl(path)
      .then((url) => !cancelled && setThumbUrl(url))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [path])

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={onView}
        aria-label="View receipt"
        className="shrink-0 rounded-[var(--radius-sm)] overflow-hidden border border-[var(--border-subtle)]"
      >
        {thumbUrl ? (
          <img src={thumbUrl} alt="Receipt" className="w-12 h-12 object-cover" />
        ) : (
          <Skeleton variant="card" width={48} height={48} className="rounded-none" />
        )}
      </button>
      <span className="text-sm text-[var(--text-secondary)] flex-1">Receipt attached</span>
      {/* Hidden input triggered by a real, focusable <button> (not a <label>
          wrapping a hidden input, which is unreachable by keyboard) --
          mirrors QuickCaptureSheet's file-picker pattern (audit #9). */}
      <input
        ref={replaceInputRef}
        type="file"
        accept={RECEIPT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onReplace(file)
        }}
      />
      <button
        type="button"
        onClick={() => replaceInputRef.current?.click()}
        className="text-sm font-medium text-accent-700 dark:text-accent-400 press-scale"
      >
        Replace
      </button>
      <Button variant="ghost" size="sm" onClick={onRemove}>
        Remove
      </Button>
    </div>
  )
}
