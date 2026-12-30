import { PriceByParts } from '../../decisions/components/PriceByParts'
import { MetaText } from '../../../components/ui/MetaText'
import { datesUndecided } from '../../../lib/tripDates'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { readableTitle } from '../../../lib/readableTitle'
import { useTripToday } from '../../../lib/time'
import { isIdeasBucket } from '../../../lib/ideasBucket'
import { Suspense, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Modal, ActionRow, Badge, Button, Icon, SelectionAvatars, useToast, type IconName } from '../../../components/ui'
import { usePlaces } from '../../../lib/queries/usePlaces'
import { useSections, useVotes, useDeleteOption } from '../../../lib/queries/usePlanning'
import { useTimeline, useDeleteTimelineEvent } from '../../../lib/queries/useTimeline'
import { googleMapsDirectionsUrl, googleMapsPlaceUrl } from '../../places/components/PlaceChip'
import { lazyWithRetry } from '../../../lib/lazyWithRetry'
import { EventEditorSheet } from '../../timeline/components/EventEditorSheet'
import { BookingEditorSheet } from '../../organizer/components/BookingEditorSheet'
import { useBookings } from '../../../lib/queries/useBookings'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useAuth } from '../../../hooks/useAuth'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { dateNote } from '../../../lib/tripWindow'
import { formatDay, formatDeadline, tripZone } from '../../../lib/time'
import { isTravelDetailsEvent } from '../../people/lib/travelDetails'
import { isMyPlanItem, saveMyPlanItem, myPlanItemErrorMessage } from '../lib/myPlanItems'
import { actualFromExpenses, matchOptionExpenses } from '../../../lib/cost/yourCost'
import { isConfirmationEnabled } from '../../../lib/tripStatus'
import type { InScopeHeadcount } from '../../people/lib/inScopePeople'
import { computeOptionPrice } from '../../../lib/cost/optionPrice'
import { formatMoney } from '../../../lib/money'
import { OptionEditorSheet } from '../../decisions/components/OptionEditorSheet'
import { TitleLink, QuestionCard, QuestionManageSheet, DecideSheet, PutOnPlanSheet, MarkBookedSheet } from '../../decisions'
import { isTripFinished } from '../../../lib/answers/answers'
import { resolveDecidedOptionId } from '../../decisions/lib/closeDecision'
import { getDecisionShape } from '../../decisions/lib/decisionShapes'
import { formatTimeRange, CATEGORY_CONFIG } from '../../timeline/lib/categoryConfig'
import { planItemEditTarget } from '../lib/planItems'
import type { PlanItem } from '../lib/planItems'
import { planItemStatus, bookingSummaryText, liveBookedOptionIds, itemMenuActions, sheetBody, type ItemMenuAction } from '../lib/itemSheet'
import type { Trip } from '../../../types'
import { CopyText } from '../../../components/ui/CopyText'
import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { useUpdateTimelineEvent } from '../../../lib/queries/useTimeline'
import { useUpdateOption } from '../../../lib/queries/usePlanning'
import { PlacePicker } from '../../places/components/PlacePicker'
import { BookingFileLink } from '../../essentials/components/BookingFileLink'
import { ShowSheet } from '../../essentials/components/ShowSheet'
import { bookingViews, eventOfBooking } from '../../essentials/lib/essentialsModel'
import { whoLine, type ShowThing } from '../../essentials/lib/showThing'
import { usePlanShare } from '../lib/usePlanShare'
import type { AnnounceChange } from './useTellGroup'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

// The map pulls in leaflet (~2.7 MB). It loads only when a place with coordinates is actually opened.
const PlaceMapThumb = lazyWithRetry(() => import('../../places/components/PlaceMapThumb').then((m) => ({ default: m.PlaceMapThumb })))

const ACTION_LABEL: Record<ItemMenuAction, string> = {
  edit_event: 'Edit',
  edit_option: 'Edit option',
  edit_booking: 'Edit booking',
  schedule: 'Put it on the plan',
  mark_booked: 'Mark booked',
  delete: 'Delete',
}

export interface PlanItemSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  item: PlanItem | null
  isOrganizer: boolean
  /** In-scope headcount (people/lib/inScopePeople) the cost is split across. */
  headcount: InScopeHeadcount
  /** Navigate to the Money space for this item's linked expense. */
  onNavigateToExpense?: (expenseId: string) => void
  /** An organiser moved or removed an entry: offers to tell the group. */
  onChanged?: AnnounceChange
}

const LINK =
  'inline-flex min-h-11 items-center gap-2 rounded-control text-body font-medium text-[var(--text-action)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]'

/** One fact about the item: an icon that names it, then the words. */
function Fact({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <Icon name={icon} label={label} className="text-[var(--text-muted)]" />
      <div className="min-w-0 flex-1 break-words text-body text-[var(--text-primary)]">{children}</div>
    </div>
  )
}

/**
 * One detail sheet for any PlanItem: when, where, cost, who is going, notes, then what can be done with it. For an option that belongs to a question
 * it shows that question's card (open: the shared AnswerControl; decided: the
 * outcome; booked: the booking state), so there is no separate Vote button.
 * Organiser actions for the QUESTION sit behind the card's "Manage"; the
 * item-level ones (edit, booking, schedule, delete) are at the foot of the sheet.
 * Reactions and comments are hidden (both tables are empty; the redesign
 * retires them).
 */
export function PlanItemSheet({
  isOpen,
  onClose,
  trip,
  item,
  isOrganizer,
  headcount,
  onNavigateToExpense,
  onChanged,
}: PlanItemSheetProps) {
  const today = useTripToday(trip)
  const tripId = trip.id
  const secrets = useTripSecrets(trip.id)
  const { showToast } = useToast()
  const { data: places } = usePlaces(tripId)
  const { data: sections } = useSections(tripId)
  const { data: votes } = useVotes(tripId)
  const { data: events } = useTimeline(tripId)
  const { data: bookings } = useBookings(tripId)
  const { data: money } = useExpenses(tripId)
  const { data: ledgerPeople = [] } = useParticipants(tripId)
  const { user: viewer } = useAuth()

  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [deletingOwn, setDeletingOwn] = useState(false)
  const deleteOption = useDeleteOption(tripId)
  const deleteEvent = useDeleteTimelineEvent(tripId)

  const [manageOpen, setManageOpen] = useState(false)
  const [editEventOpen, setEditEventOpen] = useState(false)
  const [editOptionOpen, setEditOptionOpen] = useState(false)
  const [editBookingOpen, setEditBookingOpen] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [markBookedOpen, setMarkBookedOpen] = useState(false)
  const [sharing, setSharing] = useState<string | null>(null)
  const [showing, setShowing] = useState<ShowThing | null>(null)
  const [pickingPlace, setPickingPlace] = useState(false)
  const updateEvent = useUpdateTimelineEvent(tripId)
  const updateOption = useUpdateOption(tripId)
  const share = usePlanShare(trip, item ? [item] : [])

  // Closed with its item (deleted elsewhere): the booking editor must not come back with the next item.
  if (!item && editBookingOpen) setEditBookingOpen(false)

  if (!item) return null

  const place = item.placeId ? (places || []).find((p) => p.id === item.placeId) : undefined
  const section = item.sectionId ? (sections || []).find((s) => s.id === item.sectionId) : undefined
  const option = section?.options.find((o) => o.id === item.optionId)
  const event = item.eventId ? (events || []).find((e) => e.id === item.eventId) : undefined
  const booking = item.bookingId ? (bookings || []).find((b) => b.id === item.bookingId) : undefined
  const editTarget = planItemEditTarget(item, isOrganizer)
  // An entry made from a booking with "Make it an event" carries its reference and file too.
  const madeFrom = !booking && event ? (bookings || []).find((b) => b.status !== 'cancelled' && eventOfBooking(b, [event]) === event) : undefined
  const paper = booking ?? madeFrom
  const view = paper ? bookingViews({ bookings: [paper], events: event ? [event] : [], places: places ?? [], sections: sections ?? [] })[0] : undefined
  const reference = item.booking?.confirmationRef ?? view?.reference ?? null

  const bookingForPrice = booking && booking.status !== 'cancelled' ? { amount: booking.amount, currency: booking.currency, status: booking.status } : null
  const optionPrice = option
    ? computeOptionPrice(option, trip, headcount, {
        decided: !!section && resolveDecidedOptionId(section, votes ?? [], ledgerPeople) === option.id,
        booking: bookingForPrice,
        booked: option.status === 'booked',
        confirmationEnabled: isConfirmationEnabled(trip),
        actual: actualFromExpenses(
          matchOptionExpenses(option.id, bookings ?? [], money?.expenses ?? []),
          ledgerPeople.map((p) => p.user_id),
          trip.base_currency || 'GBP',
          viewer?.id
        ),
      })
    : null

  // "Other" says nothing, so it is not said.
  const category = event && event.category !== 'other' ? CATEGORY_CONFIG[event.category] : null
  const timeRange = event ? formatTimeRange(event.all_day, event.start_time, event.end_time) : null

  // The section that owns this item's option, even for a timeline event that
  // absorbed it (events carry source_option_id but no sectionId).
  const decisionSection = item.optionId ? (sections || []).find((s) => s.options.some((o) => o.id === item.optionId)) : undefined
  const decisionIsPersonal = decisionSection ? getDecisionShape(decisionSection.metadata) === 'personal' : false
  const body = sheetBody({ item, section: decisionSection })
  const questionOpen = !!decisionSection && decisionSection.status !== 'completed'
  const status = planItemStatus(item, today)
  const bookedIds = liveBookedOptionIds(bookings || [])
  const bookedSummary = bookingSummaryText(item.booking)
  // "Put it on the plan" on a still-open vote is the Decide sheet (one step: record the winner and give it a day).
  // An idea on the Ideas list is never decided: "Put it on the plan" just schedules THAT idea.
  const isIdea = !!decisionSection && isIdeasBucket(decisionSection)
  const scheduleClosesVote = !!section && !isIdea && section.status !== 'completed' && !decisionIsPersonal
  const tripFinished = isTripFinished(trip)
  const canSchedule = !tripFinished && !item.date && (isIdea ? !item.eventId && !!item.optionId : item.stage === 'decided' || item.stage === 'booked' || item.isUnscheduledWinner)
  const canMarkBooked = !tripFinished && item.stage === 'decided' && !!item.optionId && !!decisionSection && decisionSection.status === 'completed' && !decisionIsPersonal && !isIdea
  // Organiser actions (RLS: timeline INSERT/UPDATE/DELETE, booking edits and deletes are organiser-only
  // server-side). The one exception is a member's own "just me" item, which they edit and delete through
  // save_my_plan_item (EventEditorSheet and handleDelete below), never by writing the table.
  const viewerId = viewer?.id ?? ''
  const readOnly = !!tripWriteState(trip).readOnly
  const ownJustMe = !readOnly && !isOrganizer && !!event && !!viewerId && isMyPlanItem(event, viewerId)
  // A travel row belongs to its traveller's travel sheet; the generic editor cannot edit its journey fields.
  const ownTravel =
    !readOnly && !!event && !!viewerId && isTravelDetailsEvent(event) && !event.source_option_id && event.participant_ids?.length === 1 && event.participant_ids[0] === viewerId
  const menuActions: ItemMenuAction[] = readOnly
    ? []
    : ownJustMe
    ? ['edit_event', 'delete']
    : itemMenuActions({ isOrganizer, editTarget, hasBooking: !!booking, canSchedule, canMarkBooked }).filter((a) => !(ownTravel && a === 'edit_event'))
  const canEditDate = ownJustMe || (!ownTravel && menuActions.some((a) => a === 'edit_event' || a === 'edit_option'))
  const note = item.date && !datesUndecided(trip) ? dateNote(item.date, trip.start_date, trip.end_date) : null
  const runMenuAction = (action: ItemMenuAction) => {
    if (action === 'edit_event') setEditEventOpen(true)
    else if (action === 'edit_option') setEditOptionOpen(true)
    else if (action === 'edit_booking') setEditBookingOpen(true)
    // No "already on the plan" check here: PutOnPlanSheet and the server own that.
    else if (action === 'schedule') setScheduleOpen(true)
    else if (action === 'mark_booked') setMarkBookedOpen(true)
    else if (action === 'delete') setConfirmingDelete(true)
  }

  // Deleting the option a closed question decided would silently promote the
  // runner-up (the tally fallback), so it is blocked until the decision is reopened.
  const deletingDecidedOption =
    item.idKind === 'option' && !!item.optionId && !!section && resolveDecidedOptionId(section, votes || [], ledgerPeople) === item.optionId

  const handleDelete = async () => {
    try {
      if (ownJustMe && item.eventId) {
        setDeletingOwn(true)
        try {
          await saveMyPlanItem(tripId, item.eventId, null)
          await queryClient.invalidateQueries({ queryKey: queryKeys.timeline(tripId) })
        } finally {
          setDeletingOwn(false)
        }
      } else if (item.idKind === 'event' && item.eventId) {
        await deleteEvent.mutateAsync(item.eventId)
        if (event && onChanged) {
          const before = { date: event.event_date, startTime: event.start_time, endTime: event.end_time, allDay: event.all_day ?? false }
          onChanged({ eventId: event.id, title: event.title, participantIds: event.participant_ids, before, after: null })
        }
      } else if (item.idKind === 'option' && item.optionId) {
        if (deletingDecidedOption) {
          showToast({ type: 'error', message: 'This option is the answer', description: 'Reopen the question first, then delete the option.' })
          return
        }
        await deleteOption.mutateAsync(item.optionId)
      }
      setConfirmingDelete(false)
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't delete", description: ownJustMe ? myPlanItemErrorMessage(err) : friendlyMessage(err) })
    }
  }

  // Who it is for: an event names its people (nobody named means everyone); an option lists who chose it.
  const nameOf = new Map(ledgerPeople.map((p) => [p.user_id, p.user?.full_name || 'Someone']))
  const going = event ? (event.participant_ids ? event.participant_ids.map((id) => nameOf.get(id) ?? 'Someone').join(', ') : 'Everyone') : null
  const where = place?.name ?? event?.location ?? null
  const name = readableTitle(item.title).text
  const price = body === 'question' ? null : (optionPrice ?? item.price)
  const editDate = () => (item.idKind === 'event' ? setEditEventOpen(true) : setEditOptionOpen(true))
  const message = readOnly ? null : share.item(item)
  // A booking's own place is kept on the phone with it, so the address is there without signal.
  const address = (place ?? view?.place)?.address?.trim() || null
  const canAddPlace = isOrganizer && !readOnly && !place && !event?.location?.trim() && (!!event || !!option)
  const showAtDoor = () =>
    setShowing({
      name: place?.name ?? name,
      address,
      reference,
      place: place ?? null,
      where,
      when: item.date ? `${formatDay(item.date)}${timeRange ? `, ${timeRange}` : ''}` : null,
      who: whoLine(event ? event.participant_ids : undefined, (id) => nameOf.get(id) ?? 'Someone'),
      file: view?.file ?? null,
      link: view?.link ?? null,
    })
  const addPlace = async (picked: { id: string; name: string }) => {
    setPickingPlace(false)
    // Somebody else may have given it one while the picker was open.
    const key = event ? queryKeys.timeline(tripId) : queryKeys.sections(tripId)
    await queryClient.refetchQueries({ queryKey: key }).catch(() => undefined)
    const theirs = event
      ? queryClient.getQueryData<{ id: string; place_id: string | null }[]>(key)?.find((e) => e.id === event.id)
      : queryClient.getQueryData<{ options: { id: string; place_id: string | null }[] }[]>(key)?.flatMap((s) => s.options).find((o) => o.id === option?.id)
    if (theirs?.place_id) {
      showToast({ type: 'info', message: 'Someone else added a place first', description: 'Theirs is kept.' })
      return
    }
    try {
      if (event) await updateEvent.mutateAsync({ id: event.id, update: { place_id: picked.id, location: picked.name } })
      else if (option) await updateOption.mutateAsync({ id: option.id, update: { place_id: picked.id } })
      showToast({ type: 'success', message: 'Place added' })
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't add the place", description: friendlyMessage(err) })
    }
  }

  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} size="md" title={name}>
        <div className="space-y-4">
          {/* A question's own card draws its options' links; everything else gets the link here. */}
          {body !== 'question' && <TitleLink title={item.title} />}
          {status && <Badge variant={status.label === 'Booked' || status.label === 'Decided' ? 'success' : 'neutral'}>{status.label}</Badge>}

          <Fact icon="plan" label="When">
            <p>
              {item.date ? formatDay(item.date) : 'No day yet'}
              {timeRange ? `, ${timeRange === 'All day' ? 'all day' : timeRange}` : ''}
            </p>
            {(category || item.sectionTitle) && (
              <p className="text-meta text-[var(--text-muted)]">
                <MetaText parts={[category?.label, item.sectionTitle]} />
              </p>
            )}
            {note && <p className={`text-meta ${note.tone === 'check' ? 'text-[var(--text-warn)]' : 'text-[var(--text-muted)]'}`}>{note.text}</p>}
            {note?.tone === 'check' && canEditDate && (
              <Button variant="secondary" size="sm" className="mt-2" onClick={editDate}>
                Change date
              </Button>
            )}
          </Fact>

          {!where && canAddPlace && (
            <Fact icon="pin" label="Where">
              <Button write variant="secondary" size="sm" onClick={() => setPickingPlace(true)}>
                Add a place
              </Button>
            </Fact>
          )}

          {where && (
            <Fact icon="pin" label="Where">
              <p>{where}</p>
              {address && address !== where && (
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 select-text break-words pt-2">{address}</p>
                  <CopyText text={address} what="address" />
                </div>
              )}
              <div className="flex flex-wrap gap-4 pt-2">
                <a className={LINK} href={googleMapsDirectionsUrl(place ?? { name: where, lat: null, lng: null, google_place_url: null, google_maps_link: null })} target="_blank" rel="noopener noreferrer">
                  Directions
                </a>
                <a className={LINK} href={googleMapsPlaceUrl(place ?? { name: where, lat: null, lng: null, google_place_url: null, google_maps_link: null })} target="_blank" rel="noopener noreferrer">
                  Open in Maps
                </a>
              </div>
              {place && place.lat != null && place.lng != null && (
                <Suspense fallback={<div style={{ height: 140 }} aria-hidden="true" />}>
                  <PlaceMapThumb lat={place.lat} lng={place.lng} height={140} />
                </Suspense>
              )}
            </Fact>
          )}

          {(price || item.booking || reference) && (
            <Fact icon="cash" label="Cost">
              {price && <PriceByParts price={price} size="detail" />}
              {item.booking && (
                <div className="text-meta text-[var(--text-secondary)]">
                  {item.booking.amount != null && (
                    <p>Booked for {formatMoney(item.booking.amount, item.booking.currency || trip.base_currency || 'GBP', { mode: 'exact' })}</p>
                  )}
                  {item.booking.vendor && <p>Booked with {item.booking.vendor}</p>}
                  {item.booking.cancellationDeadline && (
                    <p>Free cancellation until {formatDeadline(item.booking.cancellationDeadline, tripZone({ time_zone: (trip as { time_zone?: string | null }).time_zone ?? null }))}</p>
                  )}
                  {item.booking.cancelled && <p className="font-medium text-[var(--text-danger)]">Booking cancelled, needs rebooking</p>}
                </div>
              )}
              {reference && (
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 select-text break-words text-meta text-[var(--text-secondary)]">Ref {reference}</p>
                  <CopyText text={reference} what="reference" />
                </div>
              )}
            </Fact>
          )}

          {view && (view.file || view.link) && <BookingFileLink tripId={tripId} file={view.file} link={view.link} />}

          {going && (
            <Fact icon="people" label="Who is going">
              {going}
            </Fact>
          )}

          {/* Who chose this option (planItems.ts rule 7): legacy picks and decided or personal-order options that carry `selections`. */}
          {body === 'plain' && item.selections.length > 0 && (
            <Fact icon="people" label="Who chose this">
              <div className="flex flex-wrap items-center gap-2">
                <SelectionAvatars
                  selections={item.selections.map((s) => ({
                    id: s.id,
                    selected_at: s.selected_at ?? undefined,
                    user: s.user
                      ? {
                          full_name: s.user.full_name ?? undefined,
                          email: s.user.email ?? undefined,
                          avatar_url: s.user.avatar_url ?? undefined,
                          avatar_data: (s.user.avatar_data as { emoji: string; bgColor: string } | null) ?? undefined,
                        }
                      : undefined,
                  }))}
                  maxAvatars={6}
                  size="sm"
                />
                <span>
                  {item.selections.length} {item.selections.length === 1 ? 'person has' : 'people have'} chosen this
                </span>
              </div>
            </Fact>
          )}

          {item.description && (
            <Fact icon="note" label="Notes">
              <p className="whitespace-pre-wrap">{item.description}</p>
            </Fact>
          )}

          {/* The question this option belongs to: open -> the shared answer control; decided -> the outcome; booked -> the booking state.
              Its "Manage" (organisers) is the only way to question-level actions. */}
          {body === 'question' && decisionSection && (
            <QuestionCard
              trip={trip}
              section={decisionSection}
              defaultExpanded={questionOpen ? true : undefined}
              focusOptionId={item.optionId}
              bookedOptionIds={bookedIds}
              bookedSummary={bookedSummary ? <MetaText text={bookedSummary} /> : undefined}
              onManage={isOrganizer ? () => setManageOpen(true) : undefined}
            />
          )}

          {(message || address || reference || menuActions.length > 0 || ownTravel || (item.expenseId && onNavigateToExpense)) && (
            <ActionRow
              className="border-t border-[var(--border-subtle)] pt-4"
              danger={
                menuActions.includes('delete') && (
                  <Button variant="danger-quiet" onClick={() => runMenuAction('delete')}>
                    {ACTION_LABEL.delete}
                  </Button>
                )
              }
            >
              {(address || reference) && (
                <Button variant="secondary" onClick={showAtDoor}>
                  Show at the door
                </Button>
              )}
              {message && (
                <Button variant="secondary" onClick={() => setSharing(message)}>
                  Share
                </Button>
              )}
              {ownTravel && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    onClose()
                    navigate(`/${tripId}?open=travel-details`)
                  }}
                >
                  Edit your travel
                </Button>
              )}
              {item.expenseId && onNavigateToExpense && (
                <Button variant="secondary" onClick={() => onNavigateToExpense(item.expenseId!)}>
                  View linked expense
                </Button>
              )}
              {menuActions
                .filter((action) => action !== 'delete')
                .map((action) => (
                  <Button key={action} variant="secondary" onClick={() => runMenuAction(action)}>
                    {action === 'schedule' && scheduleClosesVote ? 'Decide and put it on the plan' : ACTION_LABEL[action]}
                  </Button>
                ))}
            </ActionRow>
          )}
        </div>
      </Modal>

      {item.idKind === 'event' && event && (
        <EventEditorSheet isOpen={editEventOpen} onClose={() => setEditEventOpen(false)} trip={trip} event={event} onChanged={onChanged} />
      )}

      {item.idKind === 'option' && section && option && (
        <OptionEditorSheet
          isOpen={editOptionOpen}
          onClose={() => setEditOptionOpen(false)}
          tripId={tripId}
          sectionId={section.id}
          option={option}
          decisionShape={getDecisionShape(section.metadata)}
        />
      )}

      {sharing && <ShareMessageSheet title="Share" message={sharing} secrets={secrets} onClose={() => setSharing(null)} />}
      {showing && <ShowSheet tripId={tripId} thing={showing} onClose={() => setShowing(null)} />}
      {pickingPlace && <PlacePicker isOpen onClose={() => setPickingPlace(false)} tripId={tripId} title="Where is it?" onPicked={addPlace} />}

      {/* Kept while open even if the booking goes: the editor says it was deleted and closes itself. */}
      {(booking || editBookingOpen) && <BookingEditorSheet isOpen={editBookingOpen} onClose={() => setEditBookingOpen(false)} trip={trip} booking={booking ?? null} />}

      {isOrganizer && decisionSection && (
        <QuestionManageSheet isOpen={manageOpen} onClose={() => setManageOpen(false)} tripId={tripId} sectionId={decisionSection.id} />
      )}

      {isOrganizer && scheduleClosesVote && section && (
        <DecideSheet isOpen={scheduleOpen} onClose={() => setScheduleOpen(false)} trip={trip} section={section} initialOptionId={item.optionId} />
      )}
      {isOrganizer && !scheduleClosesVote && item.optionId && (
        <PutOnPlanSheet
          isOpen={scheduleOpen}
          onClose={() => setScheduleOpen(false)}
          trip={trip}
          target={{ optionId: item.optionId, title: item.title, description: item.description, placeId: item.placeId, category: item.category }}
        />
      )}
      {isOrganizer && item.optionId && (
        <MarkBookedSheet isOpen={markBookedOpen} onClose={() => setMarkBookedOpen(false)} trip={trip} option={{ id: item.optionId, title: item.title }} mode="mark" />
      )}

      {confirmingDelete && (
        <Modal isOpen onClose={() => setConfirmingDelete(false)} size="sm" title={`Delete "${name}"?`}>
          <div className="space-y-4">
            <p className="text-body text-[var(--text-secondary)]">
              {deletingDecidedOption
                ? 'This option is what the group decided. Reopen the question first, then delete it, otherwise the runner-up would silently become the answer.'
                : "This can't be undone."}
            </p>
            <div className="flex flex-wrap justify-end gap-3">
              <Button variant="secondary" onClick={() => setConfirmingDelete(false)}>
                Keep it
              </Button>
              <Button variant="danger" onClick={handleDelete} blocked={deletingDecidedOption ? { text: 'Reopen the question first.' } : null} isLoading={deleteEvent.isPending || deleteOption.isPending || deletingOwn}>
                Delete
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
