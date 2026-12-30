import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Icon, Row, Section, Skeleton } from '../../../components/ui'
import { useBriefData, OrganizerMessageCard, WhosInRow } from '../../brief'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useAuth } from '../../../hooks/useAuth'
import { StatusModalLater } from '../../people/components/StatusModalLater'
import { PlanNextTripRow } from '../../organizer'
import { useMyRsvpStanding } from '../../people/lib/useRsvpStanding'
import { standingReplacesAnswerButton } from '../../people/lib/peopleSummary'
import { RsvpStandingNotice } from '../../people/components/RsvpStandingNotice'
import { placesLine } from '../../people/lib/peopleWords'
import { rsvpStandingLine, tripPlaces } from '../../people/lib/rsvpStanding'
import { setOffLine } from '../../people/lib/setOffLine'
import { earliestOwnTravelDate } from '../../people/lib/travelDetails'
import type { RsvpAnswer } from '../../people/lib/rsvpAnswers'
import { OnTripEssentials } from '../../essentials'
import { showsEssentials } from '../../essentials/lib/essentialsModel'
import { useOnline } from '../../../lib/useOnline'
import { KeptExpensesRow } from '../../expenses/quick-capture/KeptExpensesRow'
import { LeftoverNoticeCard } from '../../organizer'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { useTodos } from '../../../lib/queries/useTodos'
import { tripZone, useNow, useTripToday } from '../../../lib/time'
import { useSections, useVotes } from '../../../lib/queries/usePlanning'
import { parseChaseSettings } from '../../organizer/lib/chaseSettings'
import { getWaitlistQueue, type QueueParticipant } from '../../people/lib/waitlist'
import { keepFocusWhenItLeaves } from '../../actions/lib/keepFocus'
import { TellTheGroup } from '../../notes'
import { datesUndecided, datesYouSaid } from '../lib/datesWords'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import { daysToStart, nextThing, remindersReach, standingLine, type NextThing } from '../lib/whereYouStand'
import { useSetupListShown } from '../lib/setupList'
import { useTickTodo } from '../lib/useTickTodo'
import { useUrgentOrganiserRow } from '../lib/useUrgentOrganiserRow'
import { useShownTogether } from '../lib/useShownTogether'
import { WhereYouStandCard } from './WhereYouStandCard'
import type { Trip, TripStatus } from '../../../types'
import { areYouComing } from '../lib/areYouComing'
import { waitingLine } from '../lib/todoRows'
import { useMoneyPosition } from '../lib/useMoneyPosition'
import type { ConsoleViewName } from '../lib/organisingList'
import { AreYouComingCard } from './AreYouComingCard'
import { useUnplacedPeople } from '../../../lib/queries/useTripContacts'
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
 * Today: its first card says how the person stands and the one thing to do next ("Where you stand"; while "Are you coming?" is asked, or once the trip
 * is over, that question or the money card is it). At most one filled button: the first card's, except on the trip, where it is "Add expense" unless a
 * place is offered or a payment waits to be confirmed. An archived trip has none.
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
  const unplacedIds = useUnplacedPeople(trip.id).ids
  const { todos: myTodos, held, info, isLoading: todosLoading, snapshot } = useTodos(trip.id)
  const position = useMoneyPosition(trip)
  const { data: events } = useTimeline(trip.id)
  const today = useTripToday(trip)
  const now = useNow()
  const online = useOnline()
  const navigate = useNavigate()
  const { tick } = useTickTodo(trip.id)
  const { data: sections = [] } = useSections(trip.id)
  const { data: votes = [] } = useVotes(trip.id)
  const setupListShown = useSetupListShown(trip)
  const shown = useShownTogether(trip.id)
  // The shell scrolls to this as soon as it exists, so it is given only once it can be scrolled to.
  const todosAnchor = shown ? YOUR_TODOS_ANCHOR : undefined

  const me = brief.myParticipant
  // What changed while the page was open: an offer that went away, and an "I'm in" just said.
  const liveOffer = trip.confirmation_enabled === true && me?.confirmation_status === 'waitlist' && me.active !== false && !!me.waitlist_offer_expires_at && new Date(me.waitlist_offer_expires_at) > now
  const [hadOffer, setHadOffer] = useState(false)
  if (liveOffer && !hadOffer) setHadOffer(true)
  const [seenStatus, setSeenStatus] = useState<string | null | undefined>(undefined)
  const [justJoined, setJustJoined] = useState(false)
  if (me && (me.confirmation_status ?? null) !== seenStatus) {
    setSeenStatus(me.confirmation_status ?? null)
    if (seenStatus !== undefined) setJustJoined(me.confirmation_status === 'confirmed')
  }

  const underway = effectiveStage === 'trip_ongoing'
  const finished = effectiveStage === 'trip_completed'
  const isAsked = !underway && !finished && trip.confirmation_enabled === true && !!me && me.active !== false && (me.confirmation_status ?? 'pending') === 'pending' && (firstRun.show || (!readOnly && !!myStanding && standingReplacesAnswerButton(myStanding)))
  // "Where you stand" is the first card on every live trip, unless the question or the money card already is.
  const hasCard = !readOnly && !!me && !isAsked && !finished
  const setupShown = setupListShown && organiser && !underway && !finished
  const setupRows = setupShown ? ['org_setup:invite', 'org_setup:question'] : []
  const urgent = useUrgentOrganiserRow(trip, hasCard && organiser, setupRows)

  if (brief.isLoading) return <TodaySkeleton />

  const status = me?.confirmation_status
  const earlyStage = effectiveStage === 'gathering_interest' || effectiveStage === 'confirming_participants'
  const bookingStage = effectiveStage === 'booking_details' || effectiveStage === 'booked_awaiting_departure'
  const tracking = trip.confirmation_enabled === true
  // Coming = on the trip; with reply tracking on, only once confirmed.
  const isComing = !!me && (tracking ? status === 'confirmed' : status !== 'declined' && status !== 'cancelled' && status !== 'waitlist')

  // "Good to have" from a week before (or the day before an earlier arrival of one's own), for who is coming and for active organisers.
  const activeOrganiser = me?.role === 'organizer' && me.active !== false
  const essentialsEarly = !underway && showsEssentials(trip, today, earliestOwnTravelDate(events ?? [], user?.id)) && ((isComing && me?.active !== false) || activeOrganiser)
  const goodToHave = essentialsEarly && <OnTripEssentials trip={trip} onOpenPlan={() => onNavigate('plan')} />
  const addCodes = activeOrganiser && !readOnly && !underway && !essentialsEarly && today <= trip.end_date

  const standingReplaces = !readOnly && !!myStanding && standingReplacesAnswerButton(myStanding)
  // "Are you coming?" is the thing on the page: either the question, or (full, place held, replies closed) why it is not being asked.
  const asking = isAsked
  // The standing line: always when it takes the question's place; in the "Who's coming" stages too, except for the waitlist, which the first card says.
  const showStanding = !readOnly && !!myStanding && (standingReplaces || (earlyStage && !!rsvpStandingLine(myStanding, trip.name))) && !(hasCard && myStanding.kind === 'waitlist')

  const owes = finished && !!position && position.kind === 'owe' && !position.view.square
  // "All square" is on the page: at the top of a finished trip, and under "Money" during one.
  const saysSquare = !!position?.view.square && (finished || (underway && position.hasExpenses))
  const places = tripPlaces(trip, brief.participants)
  const placesWords = places.capacity !== null ? placesLine(places) : ''
  // On a finished trip, "Jun says they paid you" waits on this person and on nobody else: its Confirm takes the page's one filled button.
  const confirmFilled = !readOnly && finished && myTodos.some((t) => t.kind === 'confirm_payment')

  const offerEndsAt = liveOffer ? (me?.waitlist_offer_expires_at ?? null) : null
  const zone = tripZone(trip)
  const waitlisted = status === 'waitlist'
  const offerEnded =
    hasCard && waitlisted && !offerEndsAt && (hadOffer || !!me?.waitlist_offer_expires_at || !!(me as { waitlist_offer_lapsed_at?: string | null }).waitlist_offer_lapsed_at)
  const willEmail = remindersReach(
    parseChaseSettings(trip.chase_settings),
    me as { reminders_muted?: boolean | null } | null,
    (user as { email_notifications_enabled?: boolean | null } | null)?.email_notifications_enabled
  )
  const standing =
    hasCard && me
      ? standingLine({
          trackingOn: tracking && me.active !== false,
          status,
          waitlistPosition: waitlisted ? (getWaitlistQueue(brief.participants as QueueParticipant[], now.getTime()).find((e) => e.participant.user_id === me.user_id)?.position ?? null) : null,
          offerEndsAt,
          tripZone: zone,
          now,
          unplaced: !canManageTrip && unplacedIds.includes(me.user_id),
        })
      : null
  const next: NextThing | null = !hasCard
    ? null
    : snapshot
      ? nextThing({
          todos: myTodos,
          offer: !!offerEndsAt,
          justJoined: justJoined && status === 'confirmed' && !underway && earliestOwnTravelDate(events ?? [], user?.id) === null,
          daysToStart: daysToStart(today, trip.start_date),
          organiser: urgent ? { id: urgent.id, title: urgent.title, meta: urgent.meta, button: urgent.button ?? 'Open' } : null,
          willEmail,
        })
      : offerEndsAt
        ? { kind: 'offer', ids: [] }
        : null
  // One filled button: on the trip it is "Add expense", except for an offer or a payment to confirm.
  const cardFilled = !underway || !!write.moneyLocked || next?.kind === 'offer' || next?.kind === 'confirm'
  const addOutlined = hasCard && !!next && cardFilled

  const ask = (answer?: RsvpAnswer) => {
    setRsvpPreset(answer)
    setRsvpOpen(true)
  }

  const undecided = datesUndecided(trip.chase_settings, sections, zone)
  const setOff = setOffLine({ events: events ?? [], userId: user?.id, start: trip.start_date, end: trip.end_date, undecided: !!undecided, stage: effectiveStage, today })

  const act = (thing: NextThing) => {
    if (thing.kind === 'offer') ask('in')
    else if (thing.tick) {
      keepFocusWhenItLeaves(() => document.querySelector<HTMLElement>('[data-testid="where-you-stand"] h2, [data-testid="where-you-stand"] button'))
      tick(thing.tick, 0)
    } else if (thing.kind === 'organiser' && urgent) {
      if (urgent.action.type === 'console') onOpenConsole(urgent.action.view)
      else if (urgent.action.type === 'link') navigate({ search: urgent.action.link }, { replace: true })
    } else if (thing.link) navigate({ search: thing.link }, { replace: true })
  }

  const standingCard = showStanding && myStanding && (
    <Card data-testid="rsvp-standing-card">
      <RsvpStandingNotice standing={myStanding} tripName={trip.name} onAnswer={ask} primary={asking} />
      {asking && placesWords && <p className="mt-3 text-meta text-[var(--text-muted)]">{placesWords}</p>}
    </Card>
  )
  const todos = (
    <YourTodosCard
      tripId={trip.id}
      hidden={!shown}
      onOpenAll={() => onOpenActions('actions')}
      asking={asking}
      cardAbove={hasCard || asking}
      shownAbove={[...(asking && firstRun.show ? (['rsvp'] as const) : []), ...(owes ? (['pay'] as const) : [])]}
      taken={next?.ids}
      willEmail={willEmail}
      confirmFilled={confirmFilled}
      readOnly={readOnly}
      saysSquare={saysSquare}
    />
  )
  const organising = organiser && <OrganisingSection trip={trip} effectiveStage={effectiveStage} readOnly={readOnly} onOpenConsole={onOpenConsole} codes={addCodes} omit={[...setupRows, ...(next?.kind === 'organiser' ? next.ids : [])]} />
  const message = tracking && (asking || earlyStage) && <OrganizerMessageCard message={trip.confirmation_message} />
  const whos = (asking || earlyStage) && (
    <WhosInRow participants={brief.participants} trackingOn={tracking} onOpenPeople={() => onNavigate('people')}>
      <CapacityCard trip={trip} participants={brief.participants} myParticipant={me} confirmedCount={brief.confirmedCount} isOrganizer={organiser} placesSaidAbove={asking && !!placesWords} onOpenStatusModal={ask} />
    </WhosInRow>
  )
  const notes = <AnnouncementsSection trip={trip} isOrganizer={organiser} onTrip={underway} />
  const travel = <YourTravelCard trip={trip} effectiveStage={effectiveStage} isComing={isComing} />
  const activity = <RecentActivitySection tripId={trip.id} />

  const whereCard = hasCard && (
    // ?open=todos lands here: the card is the top of the to-dos.
    <div id={todosAnchor} className="empty:hidden">
      <WhereYouStandCard
        standing={standing}
        note={offerEnded ? 'The offer of a place has ended.' : null}
        next={next}
        loading={todosLoading}
        filled={cardFilled}
        onAct={act}
        onDeclineOffer={() => ask('out')}
      />
    </div>
  )

  // The first card, then what follows it: "New since you looked" goes between the two on every version.
  let first: React.ReactNode = whereCard
  let body: React.ReactNode
  if (asking) {
    first = (
      // ?open=todos lands on the question: it is the to-do.
      <div id={todosAnchor} className="empty:hidden">
        {firstRun.show ? (
          <AreYouComingCard tripName={trip.name} deadline={trip.confirmation_deadline} trip={trip} late={firstRun.late} places={placesWords} free={places.free} youSaid={datesYouSaid(trip, sections, votes, user?.id)} onAnswer={ask} />
        ) : (
          standingCard
        )}
      </div>
    )
    body = (
      <>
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
        {goodToHave}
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
        {!write.moneyLocked && (
          <div className="space-y-2">
            <Button fullWidth variant={addOutlined ? 'secondary' : 'primary'} leftIcon={<Icon name="receipt" size={20} />} onClick={onQuickCapture}>
              Add expense
            </Button>
            {/* The banner over the page says "No signal", so this line does not say it again (142 section 5.1). */}
            {!online && <p className="text-center text-meta text-[var(--text-muted)]">A new expense is saved on this phone. Add it to the trip later.</p>}
          </div>
        )}
        {!readOnly && <KeptExpensesRow trip={trip} />}
        <OnTripEssentials trip={trip} onOpenPlan={() => onNavigate('plan')} />
        <MoneyNowSection trip={trip} position={position} onNavigate={onNavigate} />
        {todos}
        {notes}
        {organising}
        <YourCostCard trip={trip} />
        {activity}
      </>
    )
  } else if (finished) {
    first = (
      <>
        {standingCard}
        <SettleStatusCard trip={trip} position={position} onNavigate={onNavigate} filled={!readOnly && !confirmFilled} waiting={info.some((i) => i.kind === 'settle_waiting')}
          nothingLeft={!!snapshot && myTodos.length === 0}
          willEmail={willEmail}
        />
      </>
    )
    body = (
      <>
        {goodToHave}
        {todos}
        {organising}
        {travel}
        <YourCostCard trip={trip} />
        <Section title="Looking back">
          <Card noPadding>
            <Row leading={<Icon name="flag" />} title="The recap is ready" meta="What it cost, the biggest day and the story of the trip" onClick={onOpenRecap} />
            <PlanNextTripRow trip={trip} bare />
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
        {goodToHave}
        {todos}
        {organising}
        {message}
        {whos}
        {notes}
        {travel}
        <YourCostCard trip={trip} />
        {bookingStage && (
          <KeyBookingsCard tripId={trip.id} listedAbove={essentialsEarly} onCheckBringList={effectiveStage === 'booked_awaiting_departure' ? () => onOpenActions('bring') : undefined} />
        )}
        {activity}
      </>
    )
  }

  return (
    <>
      {!shown && <TodaySkeleton />}
      <div className="mx-auto max-w-2xl space-y-6" hidden={!shown}>
        <TripTop trip={trip} stage={effectiveStage} setOff={setOff} onChangeTravel={readOnly ? undefined : () => navigate({ search: DEEP_LINKS.travelDetails() })} undecided={undecided} />
        {first}
        <SinceYouLooked trip={trip} />
        {!readOnly && <LeftoverNoticeCard tripId={trip.id} />}
        {/* On the trip it sits under "Add expense"; at every other stage here, so a deposit written down early is seen. */}
        {!readOnly && !underway && <KeptExpensesRow trip={trip} />}
        {body}

        {me && (
          <StatusModalLater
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
        <TellTheGroup tripId={trip.id} />
      </div>
    </>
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
