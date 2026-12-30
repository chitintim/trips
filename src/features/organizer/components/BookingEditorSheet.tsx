import { dateNote } from '../../../lib/tripWindow'
import { offerable } from '../../../lib/deletedMember'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../../lib/supabase'
import { Modal, Button, Disclosure, Icon, Input, SheetForm, TextArea, Select, useToast, ConfirmDiscardSheet, CheckRow, CheckGroup } from '../../../components/ui'
import { useFormDraft, useUnsavedChangesGuard } from '../../../lib/forms'
import { useQueryClient } from '@tanstack/react-query'
import { useUnmarkBooked, useBookings, useDeleteBooking, type Booking } from '../../../lib/queries/useBookings'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { BOOKING_GONE, saveBooking } from '../../../lib/queries/atomicSaves'
import { newClientId, useSubmitGuard } from '../../../lib/submitGuard'
import { resolveExpenseFxFields, FX_LOOKUP_MESSAGE } from '../../../lib/fx/resolveExpenseFxFields'
import { toZonedInput, tripZone, todayLocal, zoneTimeLabel } from '../../../lib/time'
import { buildBookingColumns, buildBookingEvent, buildLinkedExpense, endDateProblem } from '../lib/bookingSave'
import { readMoneyBox } from '../../../lib/money/moneyBox'
import { MoneyField } from '../../expenses/components/MoneyField'
import { MoneyQuestion } from '../../expenses/components/MoneyQuestion'
import { keepFocus, sheetTitle } from '../../people/lib/keepFocus'
import { useParticipants } from '../../../lib/queries/useTrip'
import { bookingFileOf, useBookingFiles } from '../../../lib/queries/useBookingFile'
import { describeWriteError, refreshAfterRefusal } from '../../../lib/writeRefusals'
import { BOOKING_FROZEN_NOTE, BOOKING_FROZEN_NO_EXPENSE_NOTE, bookingExpenseBlockedMessage, cancelStepNeeded, newBookingWantsExpense } from '../lib/bookingFrozen'
import { useSections } from '../../../lib/queries/usePlanning'
import { inScopePeople } from '../../people/lib/inScopePeople'
import { useAuth } from '../../../hooks/useAuth'
import { PlacePicker, PlaceChip } from '../../places'
import { ReopenDecisionDialog } from '../../decisions/components/ReopenDecisionDialog'
import { readDecidedOptionId } from '../../decisions/lib/closeDecision'
import { useTripActivityLog } from '../lib/activity'
import type { Trip } from '../../../types'
import type { Tables } from '../../../types/database.types'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

interface BookingFormValues {
  title: string
  vendor: string
  confirmationRef: string
  amount: string
  currency: string
  bookingDate: string
  endDate: string
  cancellationDeadline: string
  refundable: boolean
  status: string
  notes: string
  optionId: string
  placeId: string | null
  placeName: string | null
  /** Storage path of the ticket or PDF ('' none). Absent on drafts saved before files. */
  documentPath?: string
  /** Who paid, for the expense that goes with it ('' = the person saving). */
  paidBy?: string
  // Linked-creation choices (create mode only)
  createEvent: boolean
  createExpense: boolean
}

const EMPTY = (baseCurrency: string): BookingFormValues => ({
  title: '',
  vendor: '',
  confirmationRef: '',
  amount: '',
  currency: baseCurrency,
  bookingDate: '',
  endDate: '',
  cancellationDeadline: '',
  refundable: false,
  status: 'reserved',
  notes: '',
  optionId: '',
  placeId: null,
  placeName: null,
  documentPath: '',
  paidBy: '',
  createEvent: true,
  createExpense: true,
})

function fromBooking(booking: Booking | null, baseCurrency: string, tz: string): BookingFormValues {
  if (!booking) return EMPTY(baseCurrency)
  return {
    title: booking.title,
    vendor: booking.vendor ?? '',
    confirmationRef: booking.confirmation_ref ?? '',
    amount: booking.amount != null ? String(booking.amount) : '',
    currency: booking.currency ?? baseCurrency,
    bookingDate: booking.booking_date ?? '',
    // the generated types do not list bookings.end_date until they are regenerated
    endDate: (booking as Booking & { end_date?: string | null }).end_date ?? '',
    // shown on the trip's clock, the same clock it is saved on (it used to show the UTC time and save it back as local, moving it on every save)
    cancellationDeadline: toZonedInput(booking.cancellation_deadline, tz),
    refundable: booking.refundable ?? false,
    status: booking.status,
    notes: booking.notes ?? '',
    optionId: booking.option_id ?? '',
    placeId: booking.place_id,
    placeName: null,
    documentPath: booking.document_url ?? '',
    paidBy: '',
    createEvent: false,
    createExpense: false,
  }
}

const FILE_LIMIT = 3 * 1024 * 1024

/** One fresh read of the trip's frozen flag (the sheet's own copy can be older than a freeze that just happened). A failed read counts as not frozen: the database refuses the write anyway. */
async function tripFrozenNow(tripId: string): Promise<boolean> {
  const { data } = await supabase.from('trips').select('settlement_snapshot').eq('id', tripId).maybeSingle()
  return !!data?.settlement_snapshot
}

export interface BookingEditorSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  booking: Booking | null
  /** New bookings only: pre-select this option in "Linked option" (e.g. "Mark booked" on a decided question). */
  initialOptionId?: string | null
  /** Editing a booking that has an amount but no expense: start with "Log as an expense" ticked (Mark booked's follow-up). */
  initialLogExpense?: boolean
  /** The booking's saved place, when the caller has it: it is then named, with its map links. */
  place?: Tables<'places'>
}

/**
 * Booking create/edit sheet (plan §9, Form & Flow Standard §5). The
 * "clever linking": creating a booking offers to auto-create the linked
 * timeline event and expense draft in the same submit — one action
 * populates three systems consistently, via the shared src/lib/queries
 * hooks (never reaching into the expenses feature's internals).
 */
export function BookingEditorSheet({ isOpen, onClose, trip, booking: given, initialOptionId = null, initialLogExpense = false, place }: BookingEditorSheetProps) {
  // The booking being edited is held while the sheet is open: a caller that looks it up in the live list loses it (or finds another one) when somebody
  // deletes it, and the form must not turn into "Add a booking" under the person's hands.
  const [held, setHeld] = useState(given)
  if (isOpen ? !!given && given !== held && (!held || given.id === held.id) : given !== held) setHeld(given)
  const booking = isOpen ? (held ?? given) : given
  const { user } = useAuth()
  const { showToast } = useToast()
  const tripId = trip.id
  const baseCurrency = trip.base_currency || 'GBP'
  // Frozen balances: the database refuses every expense write, so "log expense" and "remove the linked expense" are not offered.
  const isFrozen = !!trip.settlement_snapshot

  const queryClient = useQueryClient()
  const guard = useSubmitGuard()
  // database.types.ts does not carry trips.time_zone until the coordinator regenerates it after the live apply
  const tz = tripZone(trip as unknown as { time_zone?: string | null })
  const [saving, setSaving] = useState(false)
  // Made when the sheet opens and kept across retries: a second tap or a retry after a dropped connection sends the SAME ids, so the booking, its plan entry
  // and its expense can only ever be made once (save_booking answers a repeat with "replayed").
  const [ids, setIds] = useState(() => ({ event: newClientId(), expense: newClientId(), booking: newClientId() }))
  const { data: participants } = useParticipants(tripId)
  const logActivity = useTripActivityLog(tripId)
  const unmarkBooked = useUnmarkBooked(tripId)
  const deleteBooking = useDeleteBooking()
  const files = useBookingFiles(tripId)
  // A file picked now is uploaded when the booking is saved; a retry reuses what was already uploaded.
  const [picked, setPicked] = useState<File | null>(null)
  const [fileProblem, setFileProblem] = useState<string | null>(null)
  const [openProblem, setOpenProblem] = useState<string | null>(null)
  const uploaded = useRef<{ file: File; path: string } | null>(null)
  const { data: allBookings } = useBookings(tripId)
  const { data: sections } = useSections(tripId)
  // Options the booking can be linked to (so the plan card turns "Booked"
  // for the decided option). Closed decisions first.
  const optionChoices = (sections ?? [])
    .slice()
    .sort((a, b) => Number(b.status === 'completed') - Number(a.status === 'completed'))
    .flatMap((s) =>
      s.options
        .filter((o) => o.status !== 'cancelled')
        .map((o) => ({ value: o.id, label: `${s.title} — ${o.title}${s.status === 'completed' ? ' (decided)' : ''}` }))
    )
  // Cancel-booking confirm step: shown on save when the status is being
  // switched to cancelled and the booking has a linked expense/event.
  const [cancelStep, setCancelStep] = useState(false)
  const [removeExpense, setRemoveExpense] = useState(false)
  const [removeEvent, setRemoveEvent] = useState(false)
  const [logExpense, setLogExpense] = useState(false)
  // Delete (for a booking added by mistake): its own confirm step, with the same two ticks as cancelling.
  const [deleteStep, setDeleteStep] = useState(false)
  // After cancelling the booking of a decided option: offer to reopen the question.
  const [reopenOffer, setReopenOffer] = useState<{ sectionId: string; optionTitle: string } | null>(null)
  const [reopenOpen, setReopenOpen] = useState(false)

  const isEditing = !!booking
  const draftKey = isEditing ? `booking-editor:${booking!.id}` : `booking-editor:new:${tripId}`
  // Edit mode always seeds from the booking record -- draft persistence is
  // disabled so a stale autosave can never leak in (Form & Flow Standard
  // §5.2). Create mode keeps draft persistence.
  const { values, setValues, updateField, clearDraft } = useFormDraft<BookingFormValues>(
    draftKey,
    EMPTY(baseCurrency),
    { enabled: !isEditing }
  )
  const [placePickerOpen, setPlacePickerOpen] = useState(false)
  const [pickedPlace, setPickedPlace] = useState<Tables<'places'> | null>(null)

  // A new booking may start on an option; one being edited has its own.
  const startOption = booking ? null : initialOptionId

  useEffect(() => {
    if (isOpen) {
      const seeded = fromBooking(booking, baseCurrency, tz)
      setIds({ event: newClientId(), expense: newClientId(), booking: newClientId() })
      setValues(startOption ? { ...seeded, optionId: startOption } : seeded)
      setPickedPlace(null)
      setPicked(null)
      setFileProblem(null)
      setOpenProblem(null)
      setLogExpense(initialLogExpense)
      setDeleteStep(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, booking?.id, startOption])

  const seed = fromBooking(booking, baseCurrency, tz)
  const isDirty = !!picked || JSON.stringify(values) !== JSON.stringify(seed)
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(onClose)

  const isSaving = saving || unmarkBooked.isPending || deleteBooking.isPending
  // The booking was in the list and is not any more: somebody deleted it (here, or elsewhere and the list has been read again). Say so and close.
  // Not while this sheet is saving or deleting it: its own delete finishes first and closes by itself.
  const listed = useRef<string | null>(null)
  // A save this sheet made was refused because the booking is gone. The sheet then stays, with what was typed, until the person closes it: the message tells
  // them to add it again.
  const keptAfterSave = useRef<string | null>(null)
  const closeAsGone = () => {
    listed.current = null
    clearDraft()
    setCancelStep(false)
    setDeleteStep(false)
    showToast({ type: 'info', message: 'That booking was already deleted' })
    onClose()
  }
  useEffect(() => {
    if (!isOpen || !booking) {
      listed.current = null
      keptAfterSave.current = null
      return
    }
    if (!allBookings) return
    if (allBookings.some((b) => b.id === booking.id)) listed.current = booking.id
    else if (listed.current === booking.id && !isSaving && keptAfterSave.current !== booking.id) closeAsGone()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, booking?.id, allBookings, isSaving])

  // Optional parts open by themselves when they already hold something (read once, as the sheet opens).
  const [filled] = useState(() => {
    const v = booking ? seed : values
    return { reference: !!(v.vendor || v.confirmationRef), cancellation: !!(v.cancellationDeadline || v.refundable), links: !!(v.placeId || v.optionId || initialOptionId), notes: !!v.notes }
  })
  // The amount is read in the booking's own currency, the way the expense editor reads one. A saved amount nobody touched is kept as it is.
  const amountCurrency = values.currency || baseCurrency
  const storedAmount = booking ? { text: seed.amount, currency: seed.currency || baseCurrency } : undefined
  const amount = readMoneyBox(values.amount, amountCurrency, storedAmount)
  const amountNumber = amount.value
  const canCreateExpense = amountNumber != null && amountNumber > 0
  const canCreateEvent = !!values.bookingDate
  const canLogExpenseOnEdit = isEditing && !booking!.expense_id && canCreateExpense && !isFrozen && values.status !== 'cancelled'
  const cancelling = isEditing && values.status === 'cancelled' && booking!.status !== 'cancelled'

  const payers = offerable(participants ?? [])
  const payerId = values.paidBy && payers.some((p) => p.user_id === values.paidBy) ? values.paidBy : (user?.id ?? '')
  const payerSelect = (
    <Select
      label="Paid by"
      fullWidth
      value={payerId}
      onChange={(e) => updateField('paidBy', e.target.value)}
      options={payers.map((p) => ({ value: p.user_id, label: p.user_id === user?.id ? 'You' : p.user?.full_name || 'Someone' }))}
    />
  )
  const attached = bookingFileOf({ document_url: values.documentPath })

  const pickFile = (file: File | undefined) => {
    if (!file) return
    if (file.size > FILE_LIMIT) return setFileProblem('That file is over 3 MB. Pick a smaller one.')
    setFileProblem(null)
    setPicked(file)
  }
  const openFile = async (path: string) => {
    setOpenProblem(null)
    // the tab is opened inside the tap, or the browser blocks it
    const tab = window.open('', '_blank')
    try {
      const url = await files.open(path)
      if (tab) {
        tab.opener = null
        tab.location.href = url
      } else window.location.assign(url)
    } catch (err) {
      tab?.close()
      setOpenProblem(friendlyMessage(err))
    }
  }

  /** The expense that goes with the booking: paid by whoever is picked (you unless changed), split equally among everyone who is in. A foreign-currency booking brings its exchange rate; null when the rate cannot be found. */
  const buildExpense = async (amount: number, currency: string, title: string, vendor: string | null) => {
    // Same in-scope rule as new-expense defaults, cost per person and vote counts.
    const activeIds = inScopePeople(offerable(participants ?? []), trip.confirmation_enabled === true).map((p) => p.user_id)
    const date = values.bookingDate || todayLocal()
    const fx = await resolveExpenseFxFields({ amountMajor: amount, currency, baseCurrency, paymentDate: date })
    if (fx.lookupFailed) return null
    return buildLinkedExpense({
      id: ids.expense,
      description: title,
      amount,
      currency,
      date,
      placeId: values.placeId,
      vendor,
      paidBy: payerId,
      splitUserIds: activeIds,
      fx: currency === baseCurrency ? null : fx,
    })
  }

  const afterSaved = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.bookings(tripId) })
    void queryClient.invalidateQueries({ queryKey: queryKeys.timeline(tripId) })
    void queryClient.invalidateQueries({ queryKey: queryKeys.expenses(tripId) })
  }

  // What still has to be put right, in the order of the form.
  const dateProblem = endDateProblem(values.bookingDate, values.endDate ?? '')
  const missing = !values.title.trim()
    ? { text: 'Say what you booked.', field: 'booking-title' }
    : amount.problem
      ? { text: amount.problem, field: 'booking-amount' }
      : dateProblem
        ? { text: dateProblem, field: values.bookingDate ? 'booking-end-date' : 'booking-date' }
        : null

  const handleSave = async (followUps?: { removeExpense: boolean; removeEvent: boolean }) => {
    if (!user || missing) return

    let documentPath = values.documentPath ?? ''
    if (picked && files.available) {
      setSaving(true)
      try {
        if (uploaded.current?.file !== picked) uploaded.current = { file: picked, path: await files.upload(picked) }
        documentPath = uploaded.current.path
      } catch {
        setSaving(false)
        showToast({ type: 'error', message: 'Nothing was saved', description: "Couldn't add the file. Check your connection and try again." })
        return
      }
      setSaving(false)
    }

    const bookingFields = buildBookingColumns({ ...values, amount: amountNumber == null ? '' : String(amountNumber), documentPath }, { baseCurrency, tripZone: tz, tripId, editing: isEditing, seedDeadline: seed.cancellationDeadline, seedEndDate: seed.endDate, seedDocumentPath: seed.documentPath })
    const title = values.title.trim()
    const vendor = values.vendor.trim() || null
    const currency = values.currency || baseCurrency

    // Frozen balances: a save that needs an expense write stops before anything is written (a booking with no expense, or a cancelled
    // booking whose expense is still counted, would be a half-finished save). The sheet already hides those options; this also catches a
    // freeze that happened after the sheet opened, by asking the database once more.
    const wantsExpense = isEditing ? logExpense && canLogExpenseOnEdit : newBookingWantsExpense({ createExpense: values.createExpense, canCreateExpense, frozen: isFrozen })
    const removesExpense = !!followUps?.removeExpense
    if (wantsExpense || removesExpense) {
      const frozenNow = isFrozen || (await tripFrozenNow(tripId))
      const blocked = bookingExpenseBlockedMessage({ frozen: frozenNow, wantsExpense, removesExpense })
      if (blocked) {
        showToast({ type: 'error', message: 'Nothing was saved', description: blocked })
        void queryClient.invalidateQueries({ queryKey: queryKeys.tripDetail(tripId) })
        return
      }
    }

    // Cancelling a booking with linked records: ask first, never silently.
    if (
      isEditing &&
      !followUps &&
      values.status === 'cancelled' &&
      booking!.status !== 'cancelled' &&
      cancelStepNeeded(booking!, isFrozen)
    ) {
      setRemoveExpense(false)
      setRemoveEvent(false)
      setCancelStep(true)
      return
    }

    setSaving(true)
    try {
      // ONE call: the booking, the plan entry, the expense and the links are saved together or not at all.
      let expense: Awaited<ReturnType<typeof buildExpense>> = null
      if (wantsExpense && amountNumber != null) {
        expense = await buildExpense(amountNumber, currency, title, vendor)
        if (!expense) {
          showToast({ type: 'error', message: 'Nothing was saved', description: FX_LOOKUP_MESSAGE })
          return
        }
      }
      const wantsEvent = !isEditing && values.createEvent && canCreateEvent
      const result = await saveBooking({
        clientId: isEditing ? booking!.id : ids.booking,
        booking: bookingFields,
        event: wantsEvent ? buildBookingEvent(ids.event, values, pickedPlace?.name ?? null) : null,
        expense,
        expectedUpdatedAt: isEditing ? booking!.updated_at : null,
        options: followUps && (followUps.removeExpense || followUps.removeEvent) ? { remove_expense: followUps.removeExpense, remove_event: followUps.removeEvent } : null,
      })
      afterSaved()

      if (isEditing) {
        logActivity({ verb: 'booking_updated', entity: { type: 'booking', id: booking!.id, label: title } })
        if (expense) logActivity({ verb: 'expense_added', entity: { type: 'expense', id: expense.id, label: title } })
        showToast({ type: 'success', message: expense ? 'Booking updated and expense logged' : 'Booking updated' })

        // Cancelled the booking of a booked option: clear Booked and bring the "Book: ..." to-do
        // back ("Booking cancelled - needs rebooking"), then offer to reopen the question.
        if (cancelling && booking!.option_id) {
          const optionId = booking!.option_id
          const otherLive = (allBookings ?? []).some((b) => b.option_id === optionId && b.id !== booking!.id && b.status !== 'cancelled')
          if (!otherLive) {
            try {
              await unmarkBooked.mutateAsync({ optionId, cancelBooking: false, reopenQuestion: false })
            } catch (err) {
              showToast({ type: 'error', message: "The booking is cancelled, but Booked couldn't be cleared", description: friendlyMessage(err) })
            }
            const owner = (sections ?? []).find((sec) => sec.options.some((o) => o.id === optionId))
            if (owner && owner.status === 'completed' && readDecidedOptionId(owner.metadata) === optionId) {
              setReopenOffer({ sectionId: owner.id, optionTitle: owner.options.find((o) => o.id === optionId)?.title ?? title })
              setReopenOpen(true)
            }
          }
        }
      } else {
        if (result.timeline_event_id) logActivity({ verb: 'event_added', entity: { type: 'timeline_event', id: result.timeline_event_id, label: title } })
        if (result.expense_id) logActivity({ verb: 'expense_added', entity: { type: 'expense', id: result.expense_id, label: title } })
        logActivity({ verb: 'booking_added', entity: { type: 'booking', id: result.id, label: title } })
        showToast({
          type: 'success',
          message: 'Booking added',
          description:
            result.timeline_event_id && result.expense_id
              ? 'Added to the plan and expense created too.'
              : result.timeline_event_id
                ? 'Added to the plan too.'
                : result.expense_id
                  ? 'Expense created too.'
                  : undefined,
        })
      }
      clearDraft()
      onClose()
    } catch (err) {
      refreshAfterRefusal(queryClient, tripId, err)
      if ((err as { hint?: string }).hint === 'stale') afterSaved()
      if (isEditing && (err as Error).message === BOOKING_GONE) {
        keptAfterSave.current = booking!.id
        afterSaved()
      }
      showToast({ type: 'error', message: "Couldn't save booking", description: describeWriteError(err) })
    } finally {
      setSaving(false)
    }
  }

  /** Is this the only live booking behind an option that shows as Booked? Then deleting it clears Booked, as cancelling it does. */
  const clearsBooked = () => {
    const optionId = booking?.option_id
    if (!optionId || booking.status === 'cancelled') return false
    if ((allBookings ?? []).some((b) => b.option_id === optionId && b.id !== booking.id && b.status !== 'cancelled')) return false
    return (sections ?? []).some((sec) => sec.options.some((o) => o.id === optionId && o.status === 'booked'))
  }

  const askDelete = () => {
    setRemoveExpense(false)
    setRemoveEvent(false)
    setDeleteStep(true)
  }

  const handleDelete = async () => {
    if (!booking) return
    const alsoExpense = removeExpense && !!booking.expense_id && !isFrozen
    const alsoEvent = removeEvent && !!booking.timeline_event_id
    const unmark = clearsBooked()
    // Somebody deleting it wants it gone: the sheet need not be kept any longer.
    keptAfterSave.current = null
    setSaving(true)
    // True once the ticked records are gone, so a failed delete after it can say what did happen.
    let removedLinked = false
    try {
      if (alsoExpense && (await tripFrozenNow(tripId))) {
        showToast({ type: 'error', message: 'Nothing was deleted', description: BOOKING_FROZEN_NOTE })
        void queryClient.invalidateQueries({ queryKey: queryKeys.tripDetail(tripId) })
        return
      }
      // The ticked records go first, in one all-or-nothing call (the one cancelling uses). If the delete then fails, the booking is still there, marked cancelled.
      if (alsoExpense || alsoEvent) {
        await saveBooking({ clientId: booking.id, booking: { status: 'cancelled' }, expectedUpdatedAt: booking.updated_at, options: { remove_expense: alsoExpense, remove_event: alsoEvent } })
        removedLinked = true
      }
      await deleteBooking.mutateAsync(booking.id)
      logActivity({ verb: 'booking_deleted', entity: { type: 'booking', id: booking.id, label: booking.title } })
      setDeleteStep(false)
      showToast({ type: 'success', message: 'Booking deleted' })
      onClose()
      // The row or button this sheet was opened from goes with the booking: the focus goes to the heading of what is left, not back to it.
      const heading = () => sheetTitle() ?? document.querySelector('main')
      setTimeout(() => heading()?.focus({ preventScroll: true }), 0)
      // Two sheets are closing, and WebKit drops the focus again as the second one goes.
      keepFocus(heading)
      if (unmark) {
        try {
          await unmarkBooked.mutateAsync({ optionId: booking.option_id!, cancelBooking: false, reopenQuestion: false })
        } catch (err) {
          showToast({ type: 'error', message: "The booking is deleted, but Booked couldn't be cleared", description: friendlyMessage(err) })
        }
      }
      afterSaved()
    } catch (err) {
      refreshAfterRefusal(queryClient, tripId, err)
      // Said at once: nothing here waits for a read, which is paused while there is no signal. The lists are read again in the background, and where somebody
      // else had deleted the booking first the effect above closes the sheet and says that instead.
      afterSaved()
      const why = describeWriteError(err)
      showToast({ type: 'error', message: "Couldn't delete the booking", description: removedLinked ? `What you ticked was removed and the booking is now marked cancelled. ${why ?? ''}`.trim() : why })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
    <Modal isOpen={isOpen} onClose={handleClose} closeDisabled={isSaving} size="lg" title={isEditing ? 'Edit booking' : 'Add a booking'}>
      <SheetForm
        onSubmit={() => guard.run(() => handleSave())}
        submitLabel={isEditing ? 'Save booking' : 'Add booking'}
        pending={isSaving}
        missing={missing}
        autoFocusSingleField={false}
        extraActions={
          isEditing ? (
            <Button write variant="danger-quiet" aria-haspopup="dialog" onClick={askDelete} disabled={isSaving}>
              Delete
            </Button>
          ) : undefined
        }
      >
        <Input
          id="booking-title"
          label="What did you book?"
          value={values.title}
          onChange={(e) => updateField('title', e.target.value)}
          placeholder="e.g. Chalet Les Marmottes"
          autoFocus
        />
        <div className="grid [&_input]:px-[4px] grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
          <MoneyField id="booking-amount" label={values.status === 'paid' ? 'Amount paid' : 'Amount'} currency={amountCurrency} stored={storedAmount} ask={false} value={values.amount} onValueChange={(v) => updateField('amount', v)} />
          <Input
            label="Currency"
            value={values.currency}
            onChange={(e) => updateField('currency', e.target.value.toUpperCase().slice(0, 3))}
            placeholder={baseCurrency}
          />
        </div>
        <MoneyQuestion text={values.amount} currency={amountCurrency} stored={storedAmount} onPick={(text) => updateField('amount', text)} />
        <div className="grid [&_input]:px-[4px] grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] items-start gap-3">
          <Input
            id="booking-date"
            label="Date of stay / travel"
            type="date"
            value={values.bookingDate}
            onChange={(e) => updateField('bookingDate', e.target.value)}
            helperText={values.bookingDate ? dateNote(values.bookingDate, trip.start_date, trip.end_date)?.text : undefined}
          />
          <Input id="booking-end-date" label="End date (optional)" type="date" value={values.endDate ?? ''} onChange={(e) => updateField('endDate', e.target.value)} helperText="Check-out or return day" />
        </div>
        <Select
          label="Status"
          value={values.status}
          onChange={(e) => updateField('status', e.target.value)}
          options={[
            { value: 'reserved', label: 'Not paid yet' },
            { value: 'paid', label: 'Paid' },
            { value: 'cancelled', label: 'Cancelled' },
          ]}
        />

        {files.available && (
          <div className="space-y-2">
            {(picked || attached) && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 break-all text-body text-[var(--text-primary)]">{picked ? picked.name : attached!.isPdf ? 'PDF attached' : 'Photo attached'}</span>
                {!picked && (
                  <Button variant="secondary" size="sm" onClick={() => void openFile(attached!.path)}>
                    {openProblem ? 'Try opening again' : 'Open'}
                  </Button>
                )}
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() => {
                    if (picked) setPicked(null)
                    else updateField('documentPath', '')
                  }}
                >
                  Remove
                </Button>
              </div>
            )}
            {!picked && !attached && (
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control text-body font-medium text-[var(--action-text)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--action)]">
                <Icon name="upload" size={20} />
                <span>Add a ticket or PDF</span>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  className="sr-only"
                  onChange={(e) => {
                    pickFile(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </label>
            )}
            <p className="text-meta text-[var(--text-muted)]">Everyone on the trip can open this. Don&apos;t add passports.</p>
            {openProblem && !picked && attached && (
              <p role="alert" className="text-meta text-[var(--text-danger)]">
                {openProblem}
              </p>
            )}
            {fileProblem && (
              <p role="alert" className="text-meta text-[var(--text-danger)]">
                {fileProblem}
              </p>
            )}
          </div>
        )}

        <div className="-mx-[16px] divide-y divide-[var(--border-subtle)]">
          <Disclosure title="Free cancellation" defaultOpen={filled.cancellation}>
            <div className="space-y-3 px-4 pb-4">
              <Input
                label="Free cancellation until"
                type="datetime-local"
                helperText={`On the trip's clock (${zoneTimeLabel(tz)})`}
                value={values.cancellationDeadline}
                onChange={(e) => updateField('cancellationDeadline', e.target.value)}
              />
              <CheckRow type="checkbox" checked={values.refundable} onChange={(checked) => updateField('refundable', checked)} title="Refundable" />
            </div>
          </Disclosure>
          <Disclosure title="Vendor and reference" defaultOpen={filled.reference}>
            <div className="space-y-3 px-4 pb-4">
              <Input label="Vendor" value={values.vendor} onChange={(e) => updateField('vendor', e.target.value)} placeholder="e.g. Booking.com" />
              <Input label="Confirmation ref" value={values.confirmationRef} onChange={(e) => updateField('confirmationRef', e.target.value)} placeholder="e.g. ABC123" />
            </div>
          </Disclosure>
          <Disclosure title={optionChoices.length > 0 ? 'Place and question' : 'Place'} defaultOpen={filled.links}>
            <div className="space-y-3 px-4 pt-2 pb-4">
              {pickedPlace || (values.placeId && place && place.id === values.placeId) ? (
                <div className="flex flex-wrap items-center gap-2">
                  <PlaceChip place={(pickedPlace ?? place)!} compact />
                  <Button variant="quiet" size="sm" onClick={() => { setPickedPlace(null); updateField('placeId', null) }}>
                    Remove
                  </Button>
                </div>
              ) : values.placeId ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body text-[var(--text-primary)]">A place is linked.</span>
                  <Button variant="quiet" size="sm" onClick={() => updateField('placeId', null)}>
                    Remove
                  </Button>
                </div>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => setPlacePickerOpen(true)}>
                  Attach a place
                </Button>
              )}
              {optionChoices.length > 0 && (
                <Select
                  label="Booking for which option?"
                  value={values.optionId}
                  onChange={(e) => updateField('optionId', e.target.value)}
                  placeholder="Not linked to a question"
                  fullWidth
                  options={optionChoices}
                />
              )}
            </div>
          </Disclosure>
          <Disclosure title="Notes" defaultOpen={filled.notes}>
            <div className="px-4 pb-4">
              <TextArea label="Notes" value={values.notes} onChange={(e) => updateField('notes', e.target.value)} rows={2} />
            </div>
          </Disclosure>
        </div>

        {isEditing && isFrozen && !booking!.expense_id && canCreateExpense && values.status !== 'cancelled' && (
          <p className="rounded-control bg-[var(--surface-sunken)] p-3 text-meta text-[var(--text-muted)]" role="status">
            {BOOKING_FROZEN_NOTE}
          </p>
        )}
        {canLogExpenseOnEdit && (
          <CheckRow type="checkbox" checked={logExpense} onChange={setLogExpense} title="Log this as an expense" hint="Split equally among everyone who's in (editable later)." />
        )}
        {canLogExpenseOnEdit && logExpense && payerSelect}

        {!isEditing && (
          <CheckGroup legend="Also create">
            <CheckRow
              type="checkbox"
              checked={values.createEvent && canCreateEvent}
              disabled={!canCreateEvent}
              onChange={(checked) => updateField('createEvent', checked)}
              title="Add to the plan on that date"
              hint={!canCreateEvent ? 'Add a date first' : undefined}
            />
            {isFrozen ? (
              <p className="text-meta text-[var(--text-muted)]" role="status">
                {BOOKING_FROZEN_NO_EXPENSE_NOTE}
              </p>
            ) : (
              <CheckRow
                type="checkbox"
                checked={values.createExpense && canCreateExpense}
                disabled={!canCreateExpense}
                onChange={(checked) => updateField('createExpense', checked)}
                title="Expense, split equally among everyone who's in (editable later)"
                hint={!canCreateExpense ? 'Add an amount first' : undefined}
              />
            )}
            {!isFrozen && values.createExpense && canCreateExpense && payerSelect}
          </CheckGroup>
        )}
      </SheetForm>

      <PlacePicker
        isOpen={placePickerOpen}
        onClose={() => setPlacePickerOpen(false)}
        tripId={tripId}
        title="Where is this booking?"
        onPicked={(place) => {
          setPickedPlace(place)
          updateField('placeId', place.id)
          setPlacePickerOpen(false)
        }}
      />

      <Modal isOpen={cancelStep} onClose={() => setCancelStep(false)} size="sm" title="Booking cancelled">
        <div className="space-y-3">
          <p className="text-body text-[var(--text-secondary)]">
            This booking has linked records. Nothing is removed unless you tick it.
          </p>
          {booking?.expense_id && isFrozen && (
            <p className="text-meta text-[var(--text-muted)]" role="status">
              The linked expense stays: {BOOKING_FROZEN_NOTE}
            </p>
          )}
          {booking?.expense_id && !isFrozen && (
            <CheckRow
              type="checkbox"
              checked={removeExpense}
              onChange={setRemoveExpense}
              title="Remove the linked expense"
              hint="It will no longer count in anybody's money. Only the payer or an organiser can do this."
            />
          )}
          {booking?.timeline_event_id && (
            <CheckRow type="checkbox" checked={removeEvent} onChange={setRemoveEvent} title="Remove the linked entry from the plan" hint="It will disappear from the plan." />
          )}
          <div className="flex flex-wrap justify-end gap-3 inset-line pt-3">
            <Button variant="secondary" onClick={() => setCancelStep(false)} disabled={isSaving}>
              Not now
            </Button>
            <Button
              isLoading={isSaving}
              onClick={async () => {
                await guard.run(() => handleSave({ removeExpense, removeEvent }))
                setCancelStep(false)
              }}
            >
              Mark cancelled
            </Button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={deleteStep} onClose={() => setDeleteStep(false)} closeDisabled={isSaving} size="sm" title="Delete this booking?">
        <div className="space-y-3">
          <p className="text-body text-[var(--text-secondary)]">
            &quot;{booking?.title}&quot; will be deleted for everyone, with its reference and notes{booking?.document_url ? ', and the file attached to it' : ''}. This can&apos;t be undone.
          </p>
          {booking?.status !== 'cancelled' && (
            <p className="text-meta text-[var(--text-muted)]">If it was booked and then called off, set Status to Cancelled instead, so it stays on the list.</p>
          )}
          {booking?.expense_id && isFrozen && (
            <p className="text-meta text-[var(--text-muted)]" role="status">
              The linked expense stays: {BOOKING_FROZEN_NOTE}
            </p>
          )}
          {booking?.expense_id && !isFrozen && (
            <CheckRow
              type="checkbox"
              checked={removeExpense}
              onChange={setRemoveExpense}
              title="Remove the linked expense"
              hint="Unticked, it stays in everybody's money."
            />
          )}
          {booking?.timeline_event_id && (
            <CheckRow type="checkbox" checked={removeEvent} onChange={setRemoveEvent} title="Remove the linked entry from the plan" hint="Unticked, it stays on the plan." />
          )}
          <div className="flex flex-wrap justify-end gap-3 inset-line pt-3">
            <Button variant="secondary" onClick={() => setDeleteStep(false)} disabled={isSaving}>
              Keep it
            </Button>
            <Button write variant="danger" isLoading={isSaving} onClick={() => void guard.run(handleDelete)}>
              Delete booking
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDiscardSheet
        isOpen={guardProps.showConfirm}
        onKeep={guardProps.onKeep}
        onDiscard={() => {
          clearDraft()
          guardProps.onDiscard()
        }}
      />
    </Modal>

    <ReopenDecisionDialog
      isOpen={reopenOpen}
      onClose={() => setReopenOpen(false)}
      tripId={tripId}
      section={reopenOffer ? (sections ?? []).find((sec) => sec.id === reopenOffer.sectionId) ?? null : null}
      decidedTitle={reopenOffer?.optionTitle ?? null}
      heading="Reopen the question?"
      intro="The booking was cancelled. If the group should choose again, reopen the question."
      confirmLabel="Reopen the question"
      cancelLabel="Keep it decided"
    />
    </>
  )
}
