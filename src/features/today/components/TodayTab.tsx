import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useMemo, useState } from 'react'
import { Button, Card, Icon, Row, Section, Skeleton } from '../../../components/ui'
import { useBriefData, OrganizerMessageCard, WhosInRow } from '../../brief'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useAuth } from '../../../hooks/useAuth'
import { StatusModal } from '../../people'
import { useMyRsvpStanding } from '../../people/lib/useRsvpStanding'
import { standingReplacesAnswerButton } from '../../people/lib/peopleSummary'
import { RsvpStandingNotice } from '../../people/components/RsvpStandingNotice'
import { placesLine } from '../../people/lib/peopleWords'
import { rsvpStandingLine, tripPlaces } from '../../people/lib/rsvpStanding'
import { setOffLine } from '../../people/lib/setOffLine'
import { earliestOwnTravelDate } from '../../people/lib/travelDetails'
import type { RsvpAnswer } from '../../people/lib/rsvpAnswers'
import { usePlanItems } from '../../plan'
import { OnTripEssentials } from '../../essentials'
import { KeptExpensesRow } from '../../expenses/quick-capture/KeptExpensesRow'
import { LeftoverNoticeCard } from '../../organizer'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { useTodos } from '../../../lib/queries/useTodos'
import { daysUntil } from '../../../lib/dates'
import { useTripToday } from '../../../lib/time'
import type { Trip, TripStatus } from '../../../types'
import { areYouComing } from '../lib/areYouComing'
import { waitingLine } from '../lib/todoRows'
import { useMoneyPosition } from '../lib/useMoneyPosition'
import type { ConsoleViewName } from '../lib/organisingList'
import { AreYouComingCard } from './AreYouComingCard'
import { AnnouncementsSection } from './AnnouncementsSection'
import { CapacityCard } from './CapacityCard'
import { KeyBookingsCard } from './KeyBookingsCard'
import { MightCostSection } from './MightCostSection'
import { NowNextCard } from './NowNextCard'
import { OrganisingSection } from './OrganisingSection'
import { RecentActivitySection } from './RecentActivitySection'
import { SetupList } from './SetupList'
import { SinceYouLooked } from './SinceYouLooked'
import { MoneyNowSection, SettleStatusCard } from './SettleStatusCard'
import { TripTop } from './TripTop'
import { YourCostCard } from './YourCostCard'
import { YOUR_TODOS_ANCHOR, YourTodosCard } from './YourTodosCard'
import { YourTravelCard } from './YourTravelCard'

export interface TodayTabProps {
  trip: Trip
  /** effectiveTripStage(trip) — the shell computes it once and passes it down. */
  effectiveStage: TripStatus
  isOrganizer: boolean
  onNavigate: (spaceId: string) => void
  onOpenConsole: (view?: ConsoleViewName) => void
  onOpenRecap: () => void
  onQuickCapture: () => void
  /** Opens the Actions sheet (trip to-dos + bring list); pass 'bring' to land on the packing segment. */
  onOpenActions: (segment?: 'actions' | 'bring') => void
}

/**
 * Today: it opens with the one thing that matters to the person now, in one of five situations (not replied, coming, organiser, on the trip, after it),
 * with at most one filled button. The first that applies gets it: not replied and can be asked ("I'm in"); not replied but full or closed ("I'd still
 * like to come"; none while a freed place is held for the waitlist); on
 * the trip ("Add expense"); finished and owing ("Settle up"); questions to answer ("Answer all"). An archived trip has none.
 */
export function TodayTab({ trip, effectiveStage, isOrganizer, onNavigate, onOpenConsole, onOpenRecap, onQuickCapture, onOpenActions }: TodayTabProps) {
  const brief = useBriefData(trip.id)
  const { user } = useAuth()
  const myStanding = useMyRsvpStanding(trip, brief.participants, brief.myParticipant?.user_id)
  const write = tripWriteState(trip)
  const readOnly = !!write.readOnly
  const firstRun = areYouComing({ trackingOn: trip.confirmation_enabled === true && !readOnly, me: brief.myParticipant, standing: myStanding })
  const [rsvpOpen, setRsvpOpen] = useState(false)
  const [rsvpPreset, setRsvpPreset] = useState<RsvpAnswer | undefined>(undefined)
  const { canManageTrip } = useTripPermissions(trip)
  const organiser = isOrganizer || canManageTrip
  const { todos: myTodos, held, info, isLoading: todosLoading, isError: todosError } = useTodos(trip.id)
  const position = useMoneyPosition(trip)
  const { data: events } = useTimeline(trip.id)
  const today = useTripToday(trip)

  if (brief.isLoading) return <TodaySkeleton />

  const me = brief.myParticipant
  const status = me?.confirmation_status
  const underway = effectiveStage === 'trip_ongoing'
  const finished = effectiveStage === 'trip_completed'
  const earlyStage = effectiveStage === 'gathering_interest' || effectiveStage === 'confirming_participants'
  const bookingStage = effectiveStage === 'booking_details' || effectiveStage === 'booked_awaiting_departure'
  const tracking = trip.confirmation_enabled === true
  // Coming = on the trip; with reply tracking on, only once confirmed.
  const isComing = !!me && (tracking ? status === 'confirmed' : status !== 'declined' && status !== 'cancelled' && status !== 'waitlist')

  const standingReplaces = !readOnly && !!myStanding && standingReplacesAnswerButton(myStanding)
  // "Are you coming?" is the thing on the page: either the question, or (full, place held, replies closed) why it is not being asked.
  const asking = !underway && !finished && tracking && !!me && me.active !== false && (status ?? 'pending') === 'pending' && (firstRun.show || standingReplaces)
  // The standing line: always when it takes the question's place; in the "Who's coming" stages also for the waitlist.
  const showStanding = !readOnly && !!myStanding && (standingReplaces || (earlyStage && !!rsvpStandingLine(myStanding, trip.name)))

  const owes = finished && !!position && position.kind === 'owe' && !position.view.square
  // "All square" is on the page: at the top of a finished trip, and under "Money" during one.
  const saysSquare = !!position?.view.square && (finished || (underway && position.hasExpenses))
  const places = tripPlaces(trip, brief.participants)
  const placesWords = places.capacity !== null ? placesLine(places) : ''
  // "Jun says they paid you" waits on this person and on nobody else: its Confirm takes the page's one filled button.
  const confirmFilled = !readOnly && !asking && myTodos.some((t) => t.kind === 'confirm_payment')
  const answerFilled = !readOnly && !asking && !underway && !owes && !confirmFilled

  const ask = (answer?: RsvpAnswer) => {
    setRsvpPreset(answer)
    setRsvpOpen(true)
  }

  const setOff =
    !underway && !finished && daysUntil(trip.start_date, today) > 0 ? setOffLine(earliestOwnTravelDate(events ?? [], user?.id), trip.start_date, today) : null

  const standingCard = showStanding && myStanding && (
    <Card data-testid="rsvp-standing-card">
      <RsvpStandingNotice standing={myStanding} tripName={trip.name} onAnswer={ask} primary={asking} />
      {asking && placesWords && <p className="mt-3 text-meta text-[var(--text-muted)]">{placesWords}</p>}
    </Card>
  )
  const todos = (
    <YourTodosCard
      tripId={trip.id}
      onOpenAll={() => onOpenActions('actions')}
      asking={asking}
      shownAbove={[...(asking && firstRun.show ? (['rsvp'] as const) : []), ...(owes ? (['pay'] as const) : [])]}
      filled={answerFilled}
      confirmFilled={confirmFilled}
      readOnly={readOnly}
      saysSquare={saysSquare}
    />
  )
  const organising = organiser && <OrganisingSection trip={trip} effectiveStage={effectiveStage} readOnly={readOnly} onOpenConsole={onOpenConsole} />
  const message = tracking && (asking || earlyStage) && <OrganizerMessageCard message={trip.confirmation_message} />
  const whos = (asking || earlyStage) && (
    <WhosInRow participants={brief.participants} trackingOn={tracking} onOpenPeople={() => onNavigate('people')}>
      <CapacityCard trip={trip} participants={brief.participants} myParticipant={me} confirmedCount={brief.confirmedCount} isOrganizer={organiser} onOpenStatusModal={ask} />
    </WhosInRow>
  )
  const notes = <AnnouncementsSection trip={trip} isOrganizer={organiser} />
  const travel = <YourTravelCard trip={trip} effectiveStage={effectiveStage} isComing={isComing} />
  const activity = <RecentActivitySection tripId={trip.id} />

  let body: React.ReactNode
  if (asking) {
    body = (
      <>
        {/* ?open=todos lands on the question: it is the to-do. */}
        <div id={YOUR_TODOS_ANCHOR} className="empty:hidden">
          {firstRun.show ? (
            <AreYouComingCard tripName={trip.name} deadline={trip.confirmation_deadline} trip={trip} late={firstRun.late} places={placesWords} onAnswer={ask} />
          ) : (
            standingCard
          )}
        </div>
        {message}
        {whos}
        <MightCostSection trip={trip} />
        {held.length > 0 && (
          <Section title="After you reply">
            <Card noPadding>
              <Row leading={<Icon name="todos" />} title={waitingLine(held.length)} meta="They only matter if you’re coming." onClick={() => onOpenActions('actions')} />
            </Card>
          </Section>
        )}
        {todos}
        {organising}
        {notes}
      </>
    )
  } else if (underway) {
    body = (
      <>
        {standingCard}
        <NowNextCard trip={trip} />
        <TodayItemsRow trip={trip} onOpenPlan={() => onNavigate('plan')} />
        <OnTripEssentials trip={trip} onOpenPlan={() => onNavigate('plan')} />
        {!write.moneyLocked && (
          <Button write fullWidth variant={confirmFilled ? 'secondary' : 'primary'} leftIcon={<Icon name="receipt" size={20} />} onClick={onQuickCapture}>
            Add expense
          </Button>
        )}
        <KeptExpensesRow trip={trip} />
        {todos}
        <MoneyNowSection trip={trip} position={position} onNavigate={onNavigate} />
        <YourCostCard trip={trip} />
        {organising}
        {notes}
        {activity}
      </>
    )
  } else if (finished) {
    body = (
      <>
        {standingCard}
        <SettleStatusCard trip={trip} position={position} onNavigate={onNavigate} filled={!readOnly && !confirmFilled} waiting={info.some((i) => i.kind === 'settle_waiting')}
          nothingLeft={!todosLoading && !todosError && myTodos.length === 0}
        />
        {todos}
        {organising}
        {travel}
        <YourCostCard trip={trip} />
        <Section title="Looking back">
          <Card noPadding>
            <Row leading={<Icon name="flag" />} title="The recap is ready" meta="Totals, superlatives and the story of the trip" onClick={onOpenRecap} />
            <AnnouncementsSection trip={trip} isOrganizer={organiser} lookingBack />
            <Row data-testid="all-todos-row" leading={<Icon name="todos" />} title="Shared to-do history" onClick={() => onOpenActions('actions')} />
          </Card>
        </Section>
        {activity}
      </>
    )
  } else {
    body = (
      <>
        {standingCard}
        {organiser && <SetupList trip={trip} readOnly={readOnly} />}
        {todos}
        {organising}
        {message}
        {whos}
        {notes}
        {travel}
        <YourCostCard trip={trip} />
        {bookingStage && (
          <KeyBookingsCard tripId={trip.id} onCheckBringList={effectiveStage === 'booked_awaiting_departure' ? () => onOpenActions('bring') : undefined} />
        )}
        {activity}
      </>
    )
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <TripTop trip={trip} stage={effectiveStage} setOff={setOff} />
      {!readOnly && <LeftoverNoticeCard tripId={trip.id} />}
      <SinceYouLooked trip={trip} />
      {body}

      {me && (
        <StatusModal
          isOpen={rsvpOpen}
          onClose={() => setRsvpOpen(false)}
          tripId={trip.id}
          participant={me}
          participants={brief.participants}
          capacityLimit={trip.capacity_limit}
          confirmedCount={brief.confirmedCount}
          initialAnswer={rsvpPreset}
        />
      )}
    </div>
  )
}

/** The same layout while the trip's people load: the top, a card, a short list. */
function TodaySkeleton() {
  return (
    <div className="mx-auto max-w-2xl space-y-6" data-testid="today-loading">
      <div className="flex items-center gap-3">
        <Skeleton variant="card" width={48} height={52} />
        <div className="flex-1">
          <Skeleton variant="text" lines={3} />
        </div>
      </div>
      <Skeleton variant="card" height={160} />
      <Card>
        <Skeleton variant="list" lines={3} />
      </Card>
    </div>
  )
}

/** The rest of today's plan is one row under Now and next: how many things, and the way to them. */
function TodayItemsRow({ trip, onOpenPlan }: { trip: Trip; onOpenPlan: () => void }) {
  const { items } = usePlanItems(trip.id)
  const iso = useTripToday(trip)
  const count = useMemo(() => items.filter((i) => i.date === iso && (i.stage === 'decided' || i.stage === 'booked')).length, [items, iso])

  if (count === 0) return null
  return (
    <Card noPadding>
      <Row leading={<Icon name="plan" />} title="Today's plan" meta={`${count} ${count === 1 ? 'thing' : 'things'} today`} onClick={onOpenPlan} />
    </Card>
  )
}
