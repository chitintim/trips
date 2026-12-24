import { datesUndecided } from '../../../lib/tripDates'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { readableTitle } from '../../../lib/readableTitle'
import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Disclosure, EmptyState, Icon, IconButton, Row, useToast } from '../../../components/ui'
import { usePlaces } from '../../../lib/queries/usePlaces'
import { useSections } from '../../../lib/queries/usePlanning'
import { useAuth } from '../../../hooks/useAuth'
import { useBookings } from '../../../lib/queries/useBookings'
import { useTimeline, useMaterializeMilestone } from '../../../lib/queries/useTimeline'
import { useAllParticipants, useParticipants } from '../../../lib/queries/useTrip'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { formatDayHeader, generateDateRange } from '../../timeline/lib/dayGrouping'
import { addDays, boardDays } from '../../../lib/tripWindow'
import { useTripToday } from '../../../lib/time'
import { getMyTravelEvents, travelLegSummary, isMainTravelLeg } from '../../people/lib/travelDetails'
import { isViewerOut } from '../../decisions/lib/answerModel'
import { PlanItemCard } from './PlanItemCard'
import { notScheduledHeading } from '../lib/itemSheet'
import { isTripFinished } from '../../../lib/answers/answers'
import { useElementHeight, useWindowHeight } from '../../../lib/useElementHeight'
import { maySitStuck } from '../../../lib/stickiness'
import { ConsolidatedTravelRow } from './ConsolidatedTravelRow'
import { DerivedMilestoneRow } from './DerivedMilestoneRow'
import { CompanionSuggestionCard } from './CompanionSuggestionCard'
import { EventEditorSheet } from '../../timeline/components/EventEditorSheet'
import { AddToPlanSheet } from './AddToPlanSheet'
import { RowTime } from './RowTime'
import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { ShowSheet } from '../../essentials/components/ShowSheet'
import { bookingViews, type BookingView } from '../../essentials/lib/essentialsModel'
import { showBooking, type ShowThing } from '../../essentials/lib/showThing'
import { usePlanShare } from '../lib/usePlanShare'
import { formatDay, formatTime } from '../../../lib/time/format'
import type { AnnounceChange } from './useTellGroup'
import { useAddIntents } from '../lib/useAddToPlanSave'
import { groupPlanItemsByDate } from '../lib/planItems'
import { selectDaysItems } from '../lib/questionsModel'
import {
  groupTravelForDay,
  mergeDayEntries,
  outUserIds,
  withoutOutTravel,
  type DayTravelGrouping,
  type TravelUserLike,
} from '../lib/travelGrouping'
import { useDaySwipe } from '../lib/useDaySwipe'
import {
  deriveMilestones,
  materializedDerivedKeys,
  type DerivedMilestone,
} from '../lib/derivedMilestones'
import { isItemBeyondTravelWindow } from '../lib/calendarEdgeCases'
import { dayBlocks, dayRangeLabel, type DayBlock } from '../lib/dayBlocks'
import {
  suggestTransfers,
  suggestAccommodationEvents,
  detectTimeClashes,
  loadDismissedKeys,
  dismissSuggestion,
  type CompanionSuggestion,
} from '../lib/companions'
import type { PlanItem } from '../lib/planItems'
import type { Trip } from '../../../types'
import { buildMilestoneEvent } from '../lib/planPayloads'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

const dayAnchorId = (date: string) => `plan-day-${date}`

/** Smooth-scrolls to a day's sticky header, honoring reduced-motion. */
function scrollToDay(date: string) {
  const el = document.getElementById(dayAnchorId(date))
  if (!el) return
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' })
}

export interface PlanBoardProps {
  /** "2 questions need your answer", shown as the first row; null when there is nothing to answer (or to-dos are being held). */
  questionsBanner?: string | null
  onOpenQuestions?: () => void
  trip: Trip
  items: PlanItem[]
  /** Gates organiser-only chrome on this lens (making a derived milestone a real event). */
  isOrganizer?: boolean
  onOpenItem: (item: PlanItem) => void
  /** An entry made from a suggestion was changed or removed. */
  onChanged?: AnnounceChange
  /** Pixels of bars already stuck above the day headings. */
  stuckAbove?: number
}

/**
 * The Days lens: the trip in order. First one card of what still needs placing, then "Before the trip", a section per day with something on it
 * (runs of empty days share one heading), and "After the trip". On the trip the past days fold away and today is first. Questions live in the
 * Questions lens. Day headings stick under the Plan control (z-20: header, control, day).
 */
export function PlanBoard({ trip, items, isOrganizer = false, onOpenItem, questionsBanner = null, onOpenQuestions, onChanged, stuckAbove = 0 }: PlanBoardProps) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const secrets = useTripSecrets(trip.id)
  const { showToast } = useToast()
  const { intents } = useAddIntents(trip)
  const canAddHappening = intents.includes('happening')
  const { data: places } = usePlaces(trip.id)
  const { data: sections } = useSections(trip.id)
  const { data: bookings } = useBookings(trip.id)
  const { data: events } = useTimeline(trip.id)
  const { data: participants } = useParticipants(trip.id)
  const materializeMilestone = useMaterializeMilestone(trip.id)
  const logActivity = useTripActivityLog(trip.id)
  // A Set (not a single string) so two different rows materializing at once
  // each keep their own spinner/disabled state instead of the second click
  // clobbering the first row's in-flight indicator.
  const [materializingKeys, setMaterializingKeys] = useState<Set<string>>(() => new Set())
  const [dismissedSuggestionKeys, setDismissedSuggestionKeys] = useState<Set<string>>(() => loadDismissedKeys(trip.id))
  const [acceptingSuggestion, setAcceptingSuggestion] = useState<CompanionSuggestion | null>(null)
  // The date the Add sheet opens on (a day's "+", or "before"/"after the trip"); null = closed.
  const [addOnDate, setAddOnDate] = useState<string | null>(null)

  const placesById = useMemo(() => new Map((places || []).map((p) => [p.id, p])), [places])

  // The raw timeline rows by id: the plan items carry no metadata or travellers, so travel is read from these.
  const eventsById = useMemo(() => new Map((events || []).map((e) => [e.id, e])), [events])

  // What is happening: events, booked items and decided winners. Options of
  // open questions never show here. People who are out (declined, cancelled,
  // removed) keep no travel rows on the plan: "Dana arrives" for someone who
  // is not coming is noise, and counts towards a transfer nobody needs.
  // The full roster: `participants` holds only active rows, so it can never say that someone was removed.
  const { data: everyone } = useAllParticipants(trip.id)
  const outIds = useMemo(() => outUserIds(everyone ?? participants ?? []), [everyone, participants])
  const days = useMemo(() => {
    const decidedIds = new Set((sections || []).filter((s) => s.status === 'completed').map((s) => s.id))
    return selectDaysItems(withoutOutTravel(items, eventsById, outIds), decidedIds)
  }, [items, sections, eventsById, outIds])
  const shown = days.scheduled

  const byDate = useMemo(() => groupPlanItemsByDate(shown), [shown])
  // Same-flight/same-minute travel consolidation (travelGrouping.ts):
  // display-level only — the per-person DB rows are untouched, each day
  // just swaps N near-identical "X arrives" cards for one grouped row.
  const travelUsersById = useMemo<Map<string, TravelUserLike>>(
    () =>
      new Map(
        (participants || []).map((p) => [p.user_id, { full_name: p.user?.full_name ?? null, email: p.user?.email ?? null }])
      ),
    [participants]
  )
  const travelByDate = useMemo(() => {
    const map = new Map<string, DayTravelGrouping>()
    for (const [date, dateItems] of byDate) map.set(date, groupTravelForDay(dateItems, eventsById))
    return map
  }, [byDate, eventsById])

  // Date-derived presets (UX_REDESIGN.md Part 3): rendered, never stored.
  // Recomputed from trip + bookings + already-materialized events every
  // render — no separate query, no cache to invalidate.
  // Stays and flights from bookings only. The list's "Arrival day" and "Departure day" markers are left out here (the day headings say the first and
  // last day, and people's own travel says when they arrive); the list itself keeps them, being mirrored under supabase/.
  const milestones = useMemo(
    () => deriveMilestones({ trip, bookings: bookings || [], events: events || [] }).filter((m) => m.kind !== 'arrival_day' && m.kind !== 'departure_day'),
    [trip, bookings, events]
  )
  // Every derived row shows on its day.
  const milestonesByDate = useMemo(() => {
    const map = new Map<string, DerivedMilestone[]>()
    for (const m of milestones) map.set(m.date, [...(map.get(m.date) ?? []), m])
    return map
  }, [milestones])
  const views = useMemo(() => bookingViews({ bookings: bookings || [], events: events || [], places: places || [], sections: sections || [] }), [bookings, events, places, sections])
  // A booking on no plan entry is still on its day, once: not where a stay or flight row above already is it.
  const looseByDate = useMemo(() => {
    const drawn = new Set(milestones.map((m) => m.sourceBookingId))
    const map = new Map<string, BookingView[]>()
    for (const v of views) if (v.date && !v.eventId && !v.optionId && !drawn.has(v.id)) map.set(v.date, [...(map.get(v.date) ?? []), v])
    return map
  }, [views, milestones])
  const dayDates = useMemo(
    () => boardDays([...shown.filter((i) => i.date).map((i) => i.date as string), ...milestones.map((m) => m.date), ...looseByDate.keys()], trip.start_date, trip.end_date),
    [shown, milestones, looseByDate, trip.start_date, trip.end_date]
  )
  const share = usePlanShare(trip, items)
  const [sharing, setSharing] = useState<string | null>(null)
  const [showing, setShowing] = useState<ShowThing | null>(null)
  const nameOf = (id: string) => everyone?.find((p) => p.user_id === id)?.user?.full_name || 'Someone'
  const open = (v: BookingView) => () => setShowing(showBooking(v, nameOf))

  // Companion suggestions (UX_REDESIGN.md Part 3 "Ambient AI" #3): a
  // conservative rule engine over data already loaded here — no AI calls.
  // Flight/accommodation times for the transfer-window rule come from
  // whichever item is linked to that booking (its own event or option),
  // when one exists.
  const flightTimesByBookingId = useMemo(() => {
    const map = new Map<string, string | null>()
    for (const item of items) {
      if (item.bookingId) map.set(item.bookingId, item.startTime)
    }
    return map
  }, [items])

  // "Your travel isn't on the plan yet": a coming viewer with no main arrival or departure.
  const iAmComing = !!user && (participants ?? []).some((p) => p.user_id === user.id) && !isViewerOut(user.id, participants ?? [])
  const myTravel = getMyTravelEvents(events || [], user?.id)
  const readOnly = !!tripWriteState(trip).readOnly
  const showTravelRow = !readOnly && iAmComing && !!events && !isTripFinished(trip) && !myTravel.arrival && !myTravel.departure

  const materializedKeys = useMemo(() => materializedDerivedKeys(events || []), [events])

  // Accepting a suggestion creates a timeline event, which only organisers may do (row-level security), so
  // members are not shown the cards at all rather than a button that would be refused.
  const companionSuggestions = useMemo(() => {
    if (!isOrganizer || readOnly) return []
    const transferSuggestions = suggestTransfers(bookings || [], items, flightTimesByBookingId)
    const accommodationSuggestions = suggestAccommodationEvents(bookings || [], items, materializedKeys)
    return [...transferSuggestions, ...accommodationSuggestions].filter((s) => !dismissedSuggestionKeys.has(s.key))
  }, [isOrganizer, readOnly, bookings, items, flightTimesByBookingId, materializedKeys, dismissedSuggestionKeys])

  // What each item overlaps, by name.
  const clashes = useMemo(() => {
    const titles = new Map(shown.map((i) => [i.id, i.title]))
    const map = new Map<string, string[]>()
    for (const { itemIds: [a, c] } of detectTimeClashes(shown)) {
      map.set(a, [...(map.get(a) ?? []), titles.get(c) ?? ''])
      map.set(c, [...(map.get(c) ?? []), titles.get(a) ?? ''])
    }
    return map
  }, [shown])

  const handleDismissSuggestion = (suggestion: CompanionSuggestion) => {
    dismissSuggestion(trip.id, suggestion.key)
    setDismissedSuggestionKeys((prev) => new Set(prev).add(suggestion.key))
  }

  const handleMaterialize = async (milestone: DerivedMilestone) => {
    // Creating an event is organiser-only (the button is hidden for members; this is the backstop).
    if (!user || !isOrganizer) return
    // Guard against a second click on the same row while its own request is
    // still in flight (e.g. a slow connection) — a different row is fine,
    // each tracked independently in the Set above.
    if (materializingKeys.has(milestone.derivedKey)) return
    setMaterializingKeys((prev) => new Set(prev).add(milestone.derivedKey))
    try {
      await materializeMilestone.mutateAsync(buildMilestoneEvent(trip.id, user.id, milestone))
      logActivity({
        verb: 'milestone_materialized',
        entity: { type: 'timeline_event', label: milestone.title },
        metadata: { derived_key: milestone.derivedKey },
      })
      showToast({ type: 'success', message: `"${readableTitle(milestone.title).text}" is now a real event` })
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't create this event", description: friendlyMessage(err) })
    } finally {
      setMaterializingKeys((prev) => {
        const next = new Set(prev)
        next.delete(milestone.derivedKey)
        return next
      })
    }
  }


  // "Today" is the trip's own calendar day, and rolls over by itself at midnight.
  const today = useTripToday({ time_zone: (trip as { time_zone?: string | null }).time_zone ?? null })
  const finished = isTripFinished(trip)
  // While the group is choosing the dates the stored ones are a placeholder: no day is drawn, numbered or split from them.
  const undecided = datesUndecided(trip)
  const onTrip = !undecided && !finished && today >= trip.start_date && today <= trip.end_date
  const hasContent = (date: string) => !!byDate.get(date)?.length || !!milestonesByDate.get(date)?.length || !!looseByDate.get(date)?.length

  const before = undecided ? [] : dayDates.filter((d) => d < trip.start_date)
  const after = undecided ? [] : dayDates.filter((d) => d > trip.end_date)
  const during: DayBlock[] = undecided
    ? dayDates.filter(hasContent).map((date) => ({ kind: 'day', date }))
    : dayBlocks(generateDateRange(trip.start_date, trip.end_date), hasContent, onTrip ? today : null)
  const isPast = (block: DayBlock) => onTrip && (block.kind === 'day' ? block.date : block.to) < today
  const pastBlocks = during.filter(isPast)
  const blocks = during.filter((b) => !isPast(b))

  const canAdd = canAddHappening && !readOnly

  const itemRow = (item: PlanItem, date: string | null) => {
    const event = item.eventId ? eventsById.get(item.eventId) : undefined
    return (
      <PlanItemCard
        key={item.id}
        item={item}
        date={date}
        place={item.placeId ? placesById.get(item.placeId) : undefined}
        where={event?.location}
        onOpen={onOpenItem}
        checkDate={!undecided && isItemBeyondTravelWindow(item, trip.start_date, trip.end_date)}
        subline={event && isMainTravelLeg(event) ? travelLegSummary(event) : null}
        timeClash={clashes.has(item.id)}
        clashesWith={clashes.get(item.id)}
      />
    )
  }

  /** The rows of one day; `showDate` where the heading does not name the day. */
  const rowsFor = (date: string, showDate: boolean) => {
    const dayItems = byDate.get(date) || []
    const grouping = travelByDate.get(date)
    const grouped = grouping?.groupedItemIds
    const ungrouped = grouped ? dayItems.filter((i) => !grouped.has(i.id)) : dayItems
    // On a stay's first night the check-in entry of the same booking is not a second row: its time goes on the stay's row, which opens it (142 U13).
    const checkIns = new Map<string, PlanItem>()
    for (const m of milestonesByDate.get(date) || []) {
      const item = m.kind === 'accommodation_span' ? ungrouped.find((i) => i.bookingId === m.sourceBookingId && i.startTime) : undefined
      if (item) checkIns.set(m.derivedKey, item)
    }
    const stood = new Set([...checkIns.values()].map((i) => i.id))
    const entries = mergeDayEntries(ungrouped.filter((i) => !stood.has(i.id)), grouping?.groups ?? [])
    const rowDate = showDate ? date : null
    return [
      ...(milestonesByDate.get(date) || []).map((m) => {
        const view = views.find((v) => v.id === m.sourceBookingId)
        const checkIn = checkIns.get(m.derivedKey)
        return (
        <DerivedMilestoneRow
          reference={view?.reference}
          onOpen={checkIn ? () => onOpenItem(checkIn) : view && open(view)}
          time={checkIn?.startTime ? formatTime(checkIn.startTime) : null}
          key={m.derivedKey}
          milestone={m}
          date={rowDate}
          onMaterialize={handleMaterialize}
          isMaterializing={materializingKeys.has(m.derivedKey)}
          canMaterialize={isOrganizer && !readOnly}
        />
        )
      }),
      ...(looseByDate.get(date) || []).map((v) => (
        <Row
          key={v.id}
          leading={<RowTime date={rowDate} icon="ticket" />}
          title={v.title}
          meta={v.reference ? `Ref ${v.reference}` : undefined}
          chevron={false}
          aria-haspopup="dialog"
          onClick={open(v)}
        />
      )),
      ...entries.map((entry) =>
        entry.kind === 'group' ? (
          <ConsolidatedTravelRow key={entry.group.key} date={rowDate} group={entry.group} usersById={travelUsersById} onOpenMember={onOpenItem} />
        ) : (
          itemRow(entry.item, rowDate)
        )
      ),
    ]
  }

  const addButton = (date: string, label: string) =>
    canAdd ? <IconButton icon="add" label={`Add to ${label}`} onClick={() => setAddOnDate(date)} /> : undefined

  const outsideSection = (title: string, dates: string[]) =>
    dates.some(hasContent) ? (
      <DaySection key={title} id={dayAnchorId(dates[0])} title={title} stuckAbove={stuckAbove}>
        <Card noPadding>{dates.flatMap((d) => rowsFor(d, true))}</Card>
      </DaySection>
    ) : null

  const renderBlock = (block: DayBlock, index: number, list: DayBlock[]) => {
    if (block.kind === 'gap') {
      const label = dayRangeLabel(block.from, block.to)
      return <DaySection key={block.from} id={dayAnchorId(block.from)} title={`${label}: nothing planned`} stuckAbove={stuckAbove} quiet action={addButton(block.from, label)} />
    }
    const { date } = block
    const header = undecided ? formatDayHeader(date, date, date) : formatDayHeader(date, trip.start_date, trip.end_date)
    const dateOf = (b: DayBlock | undefined) => (b ? (b.kind === 'day' ? b.date : b.from) : undefined)
    return (
      <DaySection
        key={date}
        id={dayAnchorId(date)}
        stuckAbove={stuckAbove}
        title={header.label}
        note={undecided ? undefined : `${header.dayLabel}${onTrip && date === today ? ', today' : ''}`}
        action={
          ((share.hasDay(date) && !readOnly) || canAdd) && (
            <div className="flex items-center gap-2">
              {share.hasDay(date) && !readOnly && <IconButton icon="share" label={`Share ${formatDay(date)}`} onClick={() => setSharing(date)} />}
              {addButton(date, header.label)}
            </div>
          )
        }
      >
        <SwipeCard previous={dateOf(list[index - 1])} next={dateOf(list[index + 1])}>
          {hasContent(date) ? rowsFor(date, false) : <p className="p-4 text-body text-[var(--text-muted)]">Nothing planned today.</p>}
        </SwipeCard>
      </DaySection>
    )
  }

  // People travel and plan things a few days either side of the trip: a way in at each end of the list, whether or not anything is there yet.
  // The Add sheet opens on the day just outside, and any date can be picked from there.
  const addBefore = canAdd && !undecided ? (
    <Button write variant="quiet" fullWidth onClick={() => setAddOnDate(addDays(trip.start_date, -1))}>
      Add something before the trip
    </Button>
  ) : null
  const addAfter = canAdd && !undecided ? (
    <Button write variant="quiet" fullWidth onClick={() => setAddOnDate(addDays(trip.end_date, 1))}>
      Add something after the trip
    </Button>
  ) : null

  const unplaced = days.notScheduled
  /** A thing with no day: its name, and its price (the one the sheet shows) on a line under it. */
  const named = (item: PlanItem) => (
    <>
      <span className="block">{readableTitle(item.title).text}</span>
      {item.price?.headline && <span className="block">{item.price.headline}</span>}
    </>
  )
  const unplacedTitle = notScheduledHeading(finished, unplaced.length)
  const placing =
    questionsBanner || unplaced.length > 0 || companionSuggestions.length > 0 || showTravelRow ? (
      <Card noPadding>
        {questionsBanner && <Row leading={<Icon name="question" />} title={questionsBanner} onClick={onOpenQuestions} />}
        {unplaced.length === 1 && (
          <Row leading={<Icon name="clock" />} title={unplacedTitle} meta={named(unplaced[0])} aria-haspopup="dialog" onClick={() => onOpenItem(unplaced[0])} />
        )}
        {unplaced.length > 1 && (
          <div className="row-line">
            <Disclosure title={unplacedTitle}>
              <div className="border-t border-[var(--border-subtle)]">
                {unplaced.map((item) => (
                  <Row key={item.id} title={readableTitle(item.title).text} meta={item.price?.headline} aria-haspopup="dialog" onClick={() => onOpenItem(item)} />
                ))}
              </div>
            </Disclosure>
          </div>
        )}
        {companionSuggestions.map((s) => (
          <CompanionSuggestionCard key={s.key} suggestion={s} onAccept={setAcceptingSuggestion} onDismiss={handleDismissSuggestion} />
        ))}
        {showTravelRow && (
          <Row
            leading={<Icon name="plane" />}
            title="Your travel isn’t on the plan yet"
            action={
              <span className="mr-2">
                <Button variant="secondary" size="sm" onClick={() => navigate(`/${trip.id}?open=travel-details`)}>
                  Add your travel
                </Button>
              </span>
            }
            onClick={() => navigate(`/${trip.id}?open=travel-details`)}
          />
        )}
      </Card>
    ) : null

  const empty = shown.length === 0 && unplaced.length === 0 && milestones.length === 0 && looseByDate.size === 0
  const pastCount = pastBlocks.length + (onTrip && before.some(hasContent) ? 1 : 0)

  return (
    <div className="space-y-6">
      {empty ? (
        <>
          {placing}
          {addBefore}
          <EmptyState
            title="Nothing planned yet."
            headingLevel={2}
            action={canAdd ? <Button write onClick={() => setAddOnDate(onTrip ? today : trip.start_date)}>Add something</Button> : undefined}
          />
          {addAfter}
        </>
      ) : (
        <>
          {onTrip ? (
            pastCount > 0 && (
              <div className="[&>div>button]:rounded-control [&>div>button]:bg-[var(--surface-raised)]">
                <Disclosure title="Past days">
                  <div className="space-y-6 pt-4">
                    {outsideSection('Before the trip', before)}
                    {pastBlocks.map(renderBlock)}
                  </div>
                </Disclosure>
              </div>
            )
          ) : (
            placing
          )}
          {addBefore}
          {!onTrip && outsideSection('Before the trip', before)}
          {blocks.map((block, i) => (
            // On the trip today comes first; what still needs placing follows it.
            <Fragment key={block.kind === 'day' ? block.date : block.from}>
              {renderBlock(block, i, blocks)}
              {onTrip && i === 0 && placing}
            </Fragment>
          ))}
          {outsideSection('After the trip', after)}
          {addAfter}
        </>
      )}

      {sharing && <ShareMessageSheet key={sharing} title={`Share ${formatDay(sharing)}`} message={share.day(sharing)} secrets={secrets} onClose={() => setSharing(null)} />}
      {showing && <ShowSheet tripId={trip.id} thing={showing} onClose={() => setShowing(null)} />}

      {canAdd && <AddToPlanSheet isOpen={addOnDate !== null} onClose={() => setAddOnDate(null)} trip={trip} defaultDate={addOnDate ?? undefined} />}

      {/* Accepting a suggestion opens the ordinary event form, filled in: nothing is saved without the organiser. */}
      {isOrganizer && (
        <EventEditorSheet
          isOpen={!!acceptingSuggestion}
          onClose={() => {
            // Whether saved or cancelled, the suggestion has been acted on —
            // treat it like a dismissal so it doesn't linger (if the event
            // was actually created, the underlying data change also makes
            // the suggestion's own "not already present" condition false on
            // next compute; this dismissal is the fast-path for the cancel
            // case, where nothing changed).
            if (acceptingSuggestion) handleDismissSuggestion(acceptingSuggestion)
            setAcceptingSuggestion(null)
          }}
          trip={trip}
          event={null}
          onChanged={onChanged}
          defaultDate={acceptingSuggestion?.prefill.event_date}
          defaults={
            acceptingSuggestion
              ? {
                  title: acceptingSuggestion.prefill.title,
                  category: acceptingSuggestion.prefill.category,
                  startTime: acceptingSuggestion.prefill.start_time,
                }
              : undefined
          }
        />
      )}
    </div>
  )
}

/**
 * A day's heading, which sticks under the Plan control, and what is under it. `quiet` is a run of empty days. Where the words need the width (large
 * text) the buttons drop to their own line, and a heading too tall to keep on screen scrolls away with its day (stickiness.ts).
 */
function DaySection({ id, title, note, action, quiet = false, stuckAbove, children }: { id: string; title: string; note?: string; action?: ReactNode; quiet?: boolean; stuckAbove: number; children?: ReactNode }) {
  const [ref, height] = useElementHeight()
  const sticks = maySitStuck(height, stuckAbove, useWindowHeight())
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-[calc(var(--header-h,0px)+var(--subheader-h,0px))]">
      <div
        ref={ref}
        data-plan-day-header
        className={`${sticks ? 'sticky top-[calc(var(--header-h,0px)+var(--subheader-h,0px))]' : 'relative'} z-20 flex min-h-[3.25rem] flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-[var(--surface-page)] pb-2`}
      >
        <h2 id={`${id}-title`} className={`min-w-[min(8rem,100%)] flex-1 ${quiet ? 'text-body font-medium text-[var(--text-muted)]' : 'text-heading text-[var(--text-primary)]'}`}>
          {title}
          {note && <span className="text-body font-normal text-[var(--text-muted)]"> {note}</span>}
        </h2>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  )
}

/** A day's rows. A sideways swipe on them jumps to the next or previous heading (useDaySwipe); vertical scrolling is left alone. */
function SwipeCard({ previous, next, children }: { previous?: string; next?: string; children: ReactNode }) {
  const swipe = useDaySwipe(
    () => next && scrollToDay(next),
    () => previous && scrollToDay(previous)
  )
  return (
    <div className="touch-pan-y" onTouchStart={swipe.onTouchStart} onTouchMove={swipe.onTouchMove} onTouchEnd={swipe.onTouchEnd} style={swipe.style}>
      <Card noPadding>{children}</Card>
    </div>
  )
}
