import { datesUndecided } from '../../../lib/tripDates'
import { useEffect, useState } from 'react'
import { offerable } from '../../../lib/deletedMember'
import { Banner, Modal, Button, SheetForm, Icon, Input, TextArea, Select, Chip, useToast, ConfirmDiscardSheet, CheckRow } from '../../../components/ui'
import { useFormDraft, useUnsavedChangesGuard } from '../../../lib/forms'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { dateNote } from '../../../lib/tripWindow'
import { isMyPlanItem, saveMyPlanItem, myPlanItemErrorMessage } from '../../plan/lib/myPlanItems'
import { useCreateTimelineEvent, useUpdateTimelineEvent, useDeleteTimelineEvent } from '../../../lib/queries/useTimeline'
import { useAllParticipants, useParticipants } from '../../../lib/queries/useTrip'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { PlacePicker, PlaceChip } from '../../places'
import { formatMoney } from '../../../lib/money'
import { MoneyField } from '../../expenses/components/MoneyField'
import { MoneyQuestion } from '../../expenses/components/MoneyQuestion'
import { readMoneyBox } from '../../../lib/money/moneyBox'
import { EVENT_COST_BASES, costFormFromEvent, validateEventCost, type EventCostFormValues } from '../lib/eventCostForm'
import { CATEGORY_OPTIONS } from '../lib/categoryConfig'
import type { Trip, TimelineEvent, TimelineEventCategory } from '../../../types'
import type { Tables } from '../../../types/database.types'
import { buildEventFields } from '../lib/eventFields'
import type { AnnounceChange } from '../../plan/components/useTellGroup'
import { formatDay, formatTime } from '../../../lib/time/format'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

interface EventFormValues extends EventCostFormValues {
  title: string
  category: TimelineEventCategory
  eventDate: string
  allDay: boolean
  startTime: string
  endTime: string
  location: string
  placeId: string | null
  description: string
  /** null = everyone (the default). Non-null = explicit subset. */
  participantIds: string[] | null
}

/** Optional prefill for a brand-new event — the companion-suggestions "accept" flow (UX_REDESIGN.md Part 3 "Ambient AI" #3) uses this to seed title/category/time from the suggestion instead of an entirely blank form. */
export interface EventEditorDefaults {
  title?: string
  category?: TimelineEventCategory
  startTime?: string | null
}

function emptyValues(defaultDate: string, currency: string, defaults?: EventEditorDefaults): EventFormValues {
  return {
    title: defaults?.title ?? '',
    category: defaults?.category ?? 'other',
    eventDate: defaultDate,
    allDay: false,
    startTime: defaults?.startTime ?? '',
    endTime: '',
    location: '',
    placeId: null,
    description: '',
    participantIds: null,
    ...costFormFromEvent(null, currency),
  }
}

function fromEvent(event: TimelineEvent | null, defaultDate: string, currency: string, defaults?: EventEditorDefaults): EventFormValues {
  if (!event) return emptyValues(defaultDate, currency, defaults)
  return {
    title: event.title,
    category: event.category as TimelineEventCategory,
    eventDate: event.event_date,
    allDay: event.all_day ?? false,
    startTime: (event.start_time ?? '').slice(0, 5),
    endTime: (event.end_time ?? '').slice(0, 5),
    location: event.location ?? '',
    placeId: event.place_id,
    description: event.description ?? '',
    participantIds: event.participant_ids ?? null,
    ...costFormFromEvent(event.metadata, currency),
  }
}

export interface EventEditorSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  /** Null = creating a new event. Non-null = editing this event. */
  event: TimelineEvent | null
  /** When creating, pre-fill the date (e.g. the day header's "+" tap). */
  defaultDate?: string
  /** When creating, pre-fill title/category/time (the companion-suggestions "accept" flow). Ignored when editing. */
  defaults?: EventEditorDefaults
  /** An organiser moved or removed an entry: offers to tell the group, and says so itself. */
  onChanged?: AnnounceChange
}

/** Everything of an entry that this form writes, to tell whether somebody else changed it. */
const written = (e: TimelineEvent) =>
  JSON.stringify([e.title, e.category, e.event_date, e.all_day ?? false, e.start_time, e.end_time, e.location, e.place_id, e.description, e.participant_ids, e.metadata])

const momentOf = (e: TimelineEvent) => ({ date: e.event_date, startTime: e.start_time, endTime: e.end_time, allDay: e.all_day ?? false })

/**
 * Create/edit/delete sheet for a timeline event. Organisers write the table directly; anyone else can only
 * edit or delete their own "just me" item (`isMyPlanItem`), through the `save_my_plan_item` RPC, with no
 * attendees or cost. Everything else is refused by row-level security, so it is never offered to members. Form & Flow Standard compliant: draft persistence for create
 * (disabled for edit, which always seeds from the record), dirty-close
 * guard, fresh state on every open.
 */
export function EventEditorSheet({ isOpen, onClose, trip, event, defaultDate, defaults, onChanged }: EventEditorSheetProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const tripId = trip.id
  const tripCurrency = trip.base_currency || trip.accommodation_cost_currency || 'GBP'
  const isEditing = !!event
  const { canManageTrip, isLoading: permissionsLoading } = useTripPermissions(trip)
  const queryClient = useQueryClient()
  // A member's own just-me item (or a new one): saved through the RPC, no attendees, no cost.
  // While who-can-do-what is still loading `canManageTrip` is false for everyone, which would send an organiser's first save down the "just me" path
  // (an own-only row, no cost, no attendees). Saving waits for the answer instead.
  const memberMode = !canManageTrip
  const memberMayEdit = !memberMode || !event || (!!user && isMyPlanItem(event, user.id))
  const [memberBusy, setMemberBusy] = useState(false)

  const createEvent = useCreateTimelineEvent(tripId)
  const updateEvent = useUpdateTimelineEvent(tripId)
  const deleteEvent = useDeleteTimelineEvent(tripId)
  const { data: participants } = useParticipants(tripId)
  const { data: everyone } = useAllParticipants(tripId)
  const logActivity = useTripActivityLog(tripId)

  // Prefilled creates (companion suggestions) get their own draft key per
  // suggestion title so accepting suggestion A never leaks a draft into
  // suggestion B's form.
  const draftKey = isEditing
    ? `timeline-event-editor:${event!.id}`
    : `timeline-event-editor:new:${tripId}${defaults?.title ? `:${defaults.title}` : ''}`
  const seed = fromEvent(event, defaultDate || trip.start_date, tripCurrency, defaults)
  const { values: draftValues, setValues, updateField, clearDraft } = useFormDraft<EventFormValues>(draftKey, seed, {
    // Edit forms must always seed from the record, never restore a stale
    // autosaved draft (Form & Flow Standard §5.2).
    enabled: !isEditing,
  })

  // Drafts saved before the cost fields existed lack them; fill from the seed.
  const values: EventFormValues = { ...seed, ...draftValues }

  const [placePickerOpen, setPlacePickerOpen] = useState(false)
  const [pickedPlace, setPickedPlace] = useState<Tables<'places'> | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  /** The entry as this form was filled from it. */
  const [opened, setOpened] = useState(event)
  const [overtaken, setOvertaken] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  // Fresh-state guarantee: reset to a clean seed every time the sheet opens.
  useEffect(() => {
    if (isOpen) {
      setValues(fromEvent(event, defaultDate || trip.start_date, tripCurrency, defaults))
      setPickedPlace(null)
      setConfirmingDelete(false)
      setOpened(event)
      setOvertaken(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, event?.id, defaults?.title])

  const isDirty = JSON.stringify(values) !== JSON.stringify(seed)
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(onClose)

  const isSaving = createEvent.isPending || updateEvent.isPending || memberBusy || checking
  // someone already on the entry stays on the list (and can be taken off); a deleted member is offered nowhere else
  const activeParticipants = offerable(participants ?? [], event?.participant_ids ?? []).filter((p) => p.active !== false)
  const allSelected = values.participantIds === null
  // Someone who has left the trip but is on this event stays on it, shown and ticked, unless unticked.
  const leftPeople = participants
    ? (event?.participant_ids ?? [])
        .filter((id) => !activeParticipants.some((p) => p.user_id === id))
        .map((id) => ({ user_id: id, name: everyone?.find((p) => p.user_id === id)?.user?.full_name || 'Former member' }))
    : []
  const currencyChoices = Array.from(new Set([values.costCurrency, tripCurrency, 'GBP', 'EUR', 'USD', 'JPY', 'CHF', 'AUD', 'CAD']))
  // A saved cost nobody has touched is kept as it is.
  const storedCost = isEditing ? { text: seed.costAmount, currency: seed.costCurrency } : undefined
  const costAmountNumber = readMoneyBox(values.costAmount, values.costCurrency, storedCost).value ?? 0
  const costPreview =
    costAmountNumber > 0
      ? values.costBasis === 'each'
        ? `${formatMoney(costAmountNumber, values.costCurrency)} each`
        : `${formatMoney(costAmountNumber, values.costCurrency)} total, split between everyone going`
      : null

  const dateHelp = values.eventDate && !datesUndecided(trip) ? dateNote(values.eventDate, trip.start_date, trip.end_date)?.text : undefined

  const toggleParticipant = (userId: string) => {
    setValues((prev) => {
      const current = prev.participantIds ?? activeParticipants.map((p) => p.user_id)
      const next = current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]
      // If every active participant ends up selected, collapse back to "everyone" (null).
      // "Everyone" does not include someone who has left, so keep the list while one of them is on it.
      const isEveryone = activeParticipants.every((p) => next.includes(p.user_id)) && !leftPeople.some((p) => next.includes(p.user_id))
      return { ...prev, participantIds: isEveryone ? null : next }
    })
  }

  // What still has to be filled in, in the order of the form: the button says it and goes there.
  const costProblem = validateEventCost(values, storedCost)
  const missing = !values.title.trim()
    ? { text: 'Add a title.', field: 'event-title' }
    : !values.eventDate
      ? { text: 'Pick a date.', field: 'event-date' }
      : costProblem
        ? { text: costProblem, field: 'event-cost' }
        : null

  /**
   * Somebody else changed it while this was open: what was not touched here takes theirs, it is said, and nothing is written until Save is pressed
   * again.
   */
  const changedMeanwhile = async () => {
    if (!event || !opened) return false
    setChecking(true)
    await queryClient.refetchQueries({ queryKey: queryKeys.timeline(tripId) }).catch(() => undefined)
    setChecking(false)
    const theirs = queryClient.getQueryData<TimelineEvent[]>(queryKeys.timeline(tripId))?.find((e) => e.id === event.id) ?? event
    if (written(theirs) === written(opened)) return false
    const was = fromEvent(opened, opened.event_date, tripCurrency)
    const now = fromEvent(theirs, theirs.event_date, tripCurrency)
    setValues((mine) => {
      const merged = { ...now, ...mine } as Record<keyof EventFormValues, unknown>
      for (const k of Object.keys(now) as (keyof EventFormValues)[]) if (JSON.stringify(merged[k]) === JSON.stringify(was[k])) merged[k] = now[k]
      return merged as unknown as EventFormValues
    })
    setPickedPlace(null)
    setOpened(theirs)
    setOvertaken(`${formatDay(theirs.event_date)}${!theirs.all_day && theirs.start_time ? `, ${formatTime(theirs.start_time)}` : ''}`)
    return true
  }

  const handleSave = async () => {
    if (!user || permissionsLoading || checking) return
    if (!values.title.trim()) {
      showToast({ type: 'error', message: 'Please enter a title' })
      return
    }
    if (!values.eventDate) {
      showToast({ type: 'error', message: 'Please pick a date' })
      return
    }

    if (costProblem) {
      showToast({ type: 'error', message: costProblem })
      return
    }

    // An empty list would be read as "everyone" (the event's cost is split across the whole trip) while no name is ticked.
    // One already stored that way is left untouched (its title and time can still be changed).
    const storedEmpty = event?.participant_ids?.length === 0
    if (!memberMode && values.participantIds?.length === 0 && !storedEmpty) {
      showToast({ type: 'error', message: "Choose who it's for" })
      return
    }

    if (isEditing && (await changedMeanwhile())) return

    if (memberMode) {
      if (!memberMayEdit) {
        showToast({ type: 'error', message: 'Only organisers can change this one' })
        return
      }
      setMemberBusy(true)
      try {
        await saveMyPlanItem(tripId, event?.id ?? null, {
          title: values.title.trim(),
          date: values.eventDate,
          startTime: values.allDay ? null : values.startTime || null,
          endTime: values.allDay ? null : values.endTime || null,
          notes: values.description.trim() || null,
          placeId: values.placeId,
          location: values.location.trim() || null,
          category: values.category,
        })
        await queryClient.invalidateQueries({ queryKey: queryKeys.timeline(tripId) })
        showToast({ type: 'success', message: isEditing ? 'Event updated' : 'Event added' })
        clearDraft()
        onClose()
      } catch (err) {
        showToast({ type: 'error', message: "Couldn't save event", description: myPlanItemErrorMessage(err) })
      } finally {
        setMemberBusy(false)
      }
      return
    }

    const fields = buildEventFields(values, opened?.metadata ?? event?.metadata)

    try {
      if (isEditing) {
        const untouchedEmpty = storedEmpty && values.participantIds?.length === 0
        const { participant_ids, ...others } = fields
        await updateEvent.mutateAsync({ id: event!.id, update: untouchedEmpty ? others : { ...others, participant_ids } })
        logActivity({ verb: 'event_updated', entity: { type: 'timeline_event', id: event!.id, label: fields.title } })
        const before = opened ?? event!
        const said = onChanged?.({
          eventId: event!.id,
          title: fields.title,
          participantIds: fields.participant_ids ?? null,
          before: momentOf(before),
          after: momentOf({ ...before, ...fields } as TimelineEvent),
        })
        if (!said) showToast({ type: 'success', message: 'Event updated' })
      } else {
        await createEvent.mutateAsync({ ...fields, trip_id: tripId, created_by: user.id })
        logActivity({ verb: 'event_added', entity: { type: 'timeline_event', label: fields.title } })
        showToast({ type: 'success', message: 'Event added' })
      }
      clearDraft()
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't save event", description: friendlyMessage(err) })
    }
  }

  const handleDelete = async () => {
    if (!event) return
    if (memberMode) {
      if (!memberMayEdit) return
      setMemberBusy(true)
      try {
        await saveMyPlanItem(tripId, event.id, null)
        await queryClient.invalidateQueries({ queryKey: queryKeys.timeline(tripId) })
        showToast({ type: 'success', message: 'Event deleted' })
        clearDraft()
        onClose()
      } catch (err) {
        showToast({ type: 'error', message: "Couldn't delete event", description: myPlanItemErrorMessage(err) })
      } finally {
        setMemberBusy(false)
      }
      return
    }
    try {
      await deleteEvent.mutateAsync(event.id)
      const said = onChanged?.({ eventId: event.id, title: event.title, participantIds: event.participant_ids, before: momentOf(event), after: null })
      if (!said) showToast({ type: 'success', message: 'Event deleted' })
      clearDraft()
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't delete event", description: friendlyMessage(err) })
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="lg" title={isEditing ? 'Edit event' : 'Add event'}>
      <SheetForm
        onSubmit={handleSave}
        submitLabel={isEditing ? 'Save event' : 'Add event'}
        pending={isSaving || permissionsLoading}
        missing={missing}
        autoFocusSingleField={false}
        extraActions={
          isEditing ? (
            <Button type="button" variant="danger-quiet" onClick={() => setConfirmingDelete(true)} disabled={isSaving || deleteEvent.isPending}>
              Delete
            </Button>
          ) : undefined
        }
      >
        {overtaken && (
          <Banner tone="warn" role="alert" title={`Someone else changed this while you were editing: it is now ${overtaken}.`}>
            What you had not changed now shows theirs. Check it, then save again.
          </Banner>
        )}

        <Input
          id="event-title"
          label="Title"
          value={values.title}
          onChange={(e) => updateField('title', e.target.value)}
          placeholder="e.g. Lunch at Mountain Hut"
          required
          autoFocus
        />

        <div className="grid grid-cols-2 items-start gap-3 [&>*]:min-w-0">
          <Input
            id="event-date"
            label="Date"
            type="date"
            value={values.eventDate}
            onChange={(e) => updateField('eventDate', e.target.value)}
            helperText={dateHelp}
          />
          <Select
            label="Category"
            value={values.category}
            onChange={(e) => updateField('category', e.target.value as TimelineEventCategory)}
            options={CATEGORY_OPTIONS}
          />
        </div>

        <CheckRow type="checkbox" checked={values.allDay} onChange={(v) => updateField('allDay', v)} title="All day event" />

        {!values.allDay && (
          <div className="grid grid-cols-2 gap-3">
            <Input label="Start time" type="time" value={values.startTime} onChange={(e) => updateField('startTime', e.target.value)} />
            <Input label="End time" type="time" value={values.endTime} onChange={(e) => updateField('endTime', e.target.value)} />
          </div>
        )}

        <Input
          label="Location"
          value={values.location}
          onChange={(e) => updateField('location', e.target.value)}
          placeholder="e.g. Chalet Restaurant, Verbier"
        />

        <div>
          <span className="block text-meta font-medium text-[var(--text-primary)]">Place</span>
          {pickedPlace || values.placeId ? (
            <div className="flex flex-wrap items-center gap-2">
              {pickedPlace ? (
                <PlaceChip place={pickedPlace} compact />
              ) : (
                <span className="inline-flex items-center gap-2 text-body text-[var(--text-primary)]">
                  <Icon name="pin" size={20} />
                  Linked place
                </span>
              )}
              <Button type="button" variant="quiet" size="sm" onClick={() => { setPickedPlace(null); updateField('placeId', null) }}>
                Remove
              </Button>
            </div>
          ) : (
            <Button type="button" variant="secondary" size="sm" className="mt-1" onClick={() => setPlacePickerOpen(true)}>
              Attach a place
            </Button>
          )}
        </div>

        <TextArea
          label="Description"
          value={values.description}
          onChange={(e) => updateField('description', e.target.value)}
          placeholder="Additional details, booking references..."
          rows={3}
        />

        {memberMode && <p className="text-body text-[var(--text-muted)]">Just for you. Everyone can see it on the plan.</p>}

        {!memberMode && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <MoneyField
              id="event-cost"
              label="Cost (optional)"
              currency={values.costCurrency}
              stored={storedCost}
              ask={false}
              value={values.costAmount}
              onValueChange={(v) => updateField('costAmount', v)}
              placeholder="0.00"
            />
            <Select
              label="Currency"
              value={values.costCurrency}
              onChange={(e) => updateField('costCurrency', e.target.value)}
              options={currencyChoices.map((c) => ({ value: c, label: c }))}
            />
          </div>
          {/* Under the whole row: the two readings are too wide for half of it. */}
          <MoneyQuestion boxId="event-cost" text={values.costAmount} currency={values.costCurrency} stored={storedCost} onPick={(v) => updateField('costAmount', v)} />
          {values.costAmount.trim() !== '' && (
            <>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Who pays this cost">
                {EVENT_COST_BASES.map((b) => (
                  <Chip key={b.value} selected={values.costBasis === b.value} onClick={() => updateField('costBasis', b.value)}>
                    {b.label}
                  </Chip>
                ))}
              </div>
              {costPreview && <p className="text-meta text-[var(--text-muted)]">{costPreview}</p>}
            </>
          )}
        </div>

        )}

        {!memberMode && (
        <div>
          <span className="mb-2 block text-meta font-medium text-[var(--text-primary)]">Who's this for?</span>
          <div className="flex flex-wrap gap-2">
            <Chip selected={allSelected} onClick={() => setValues((prev) => ({ ...prev, participantIds: null }))}>
              Everyone
            </Chip>
            {user && (
              <Chip
                selected={values.participantIds?.length === 1 && values.participantIds[0] === user.id}
                onClick={() => setValues((prev) => ({ ...prev, participantIds: [user.id] }))}
              >
                Just me
              </Chip>
            )}
            {activeParticipants.map((p) => {
              const selected = allSelected || (values.participantIds?.includes(p.user_id) ?? false)
              return (
                <Chip mark key={p.user_id} selected={selected} onClick={() => toggleParticipant(p.user_id)}>
                  {p.user?.full_name || 'Participant'}
                </Chip>
              )
            })}
            {leftPeople.map((p) => (
              <Chip key={p.user_id} selected={values.participantIds?.includes(p.user_id) ?? false} onClick={() => toggleParticipant(p.user_id)}>
                {p.name} (left the trip)
              </Chip>
            ))}
          </div>
        </div>
        )}
      </SheetForm>

      <PlacePicker
        isOpen={placePickerOpen}
        onClose={() => setPlacePickerOpen(false)}
        tripId={tripId}
        title="Where is this event?"
        onPicked={(place) => {
          setPickedPlace(place)
          updateField('placeId', place.id)
          updateField('location', place.name)
          setPlacePickerOpen(false)
        }}
      />

      <ConfirmDiscardSheet
        isOpen={guardProps.showConfirm}
        onKeep={guardProps.onKeep}
        onDiscard={() => {
          clearDraft()
          guardProps.onDiscard()
        }}
      />

      {confirmingDelete && (
        <Modal isOpen onClose={() => setConfirmingDelete(false)} size="sm" title="Delete this event?">
          <div className="space-y-4">
            <p className="text-body text-[var(--text-secondary)]">
              "{event?.title}" will be removed from the plan. This can't be undone.
            </p>
            <div className="flex flex-wrap justify-end gap-3">
              <Button variant="secondary" onClick={() => setConfirmingDelete(false)}>
                Keep it
              </Button>
              <Button variant="danger" onClick={handleDelete} isLoading={deleteEvent.isPending}>
                Delete event
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </Modal>
  )
}
