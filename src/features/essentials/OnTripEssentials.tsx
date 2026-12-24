// one-primary: no filled button on the card; each sheet has its own one
import { useMemo, useState } from 'react'
import { Button, Card, Icon, Row, Section } from '../../components/ui'
import { CopyText } from '../../components/ui/CopyText'
import { MetaText } from '../../components/ui/MetaText'
import { useAuth } from '../../hooks/useAuth'
import { useTripPermissions } from '../../hooks/useTripPermissions'
import { useBookings } from '../../lib/queries/useBookings'
import { useEssentials, type Essential } from '../../lib/queries/useEssentials'
import { usePlaces } from '../../lib/queries/usePlaces'
import { useSections } from '../../lib/queries/usePlanning'
import { useTimeline } from '../../lib/queries/useTimeline'
import { useAllParticipants } from '../../lib/queries/useTrip'
import { useUnplacedPeople } from '../../lib/queries/useTripContacts'
import { useWindowHeight } from '../../lib/useElementHeight'
import { useTripToday } from '../../lib/time'
import { earliestOwnTravelDate } from '../people/lib/travelDetails'
import { usePlanItems } from '../plan/lib/usePlanItems'
import { outUserIds, withoutOutTravel } from '../plan/lib/travelGrouping'
import { googleMapsDirectionsUrl } from '../places/components/PlaceChip'
import { tripWriteState } from '../trip-lifecycle/lib/tripWritable'
import { AllBookingsSheet } from './components/AllBookingsSheet'
import { CodeEditor, CodeRow, CodesSheet } from './components/codes'
import { ShowSheet } from './components/ShowSheet'
import { UNPLACED_LINE } from './lib/codesWords'
import { arrivalsLine, bookingViews, bookingsSoon, stayForNight, tomorrowLine } from './lib/essentialsModel'
import { showBooking, showStay, type ShowThing } from './lib/showThing'
import type { Trip } from '../../types'

export interface OnTripEssentialsProps {
  trip: Trip
  onOpenPlan: () => void
}

const LINK =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-control px-2 text-body font-semibold text-[var(--text-action)] focus-visible:outline-2 focus-visible:outline-[var(--action)]'

/** In the last week and on the trip: where we're staying, bookings and references, codes, tomorrow. */
export function OnTripEssentials({ trip, onOpenPlan }: OnTripEssentialsProps) {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const { canManageTrip } = useTripPermissions(trip)
  const readOnly = !!tripWriteState(trip).readOnly
  const { data: bookings = [] } = useBookings(trip.id)
  const { data: events = [] } = useTimeline(trip.id)
  const { data: places = [] } = usePlaces(trip.id)
  const { data: sections = [] } = useSections(trip.id)
  const { data: people = [] } = useAllParticipants(trip.id)
  const { items } = usePlanItems(trip.id)
  const essentials = useEssentials(trip.id)
  const unplacedIds = useUnplacedPeople(trip.id).ids
  // Going, but without a place from an organiser: no codes. An organiser reads them whatever their own place.
  const unplaced = !canManageTrip && !!userId && unplacedIds.includes(userId)
  const today = useTripToday(trip as unknown as { time_zone?: string | null })

  const [showing, setShowing] = useState<ShowThing | null>(null)
  const [allOpen, setAllOpen] = useState(false)
  const [codesOpen, setCodesOpen] = useState(false)
  /** `null` = closed; `{ item: null }` = a new one. */
  const [editing, setEditing] = useState<{ item: Essential | null } | null>(null)

  const views = useMemo(() => bookingViews({ bookings, events, places, sections }), [bookings, events, places, sections])
  const stay = useMemo(() => stayForNight({ trip, views, events, places, today, userId }), [trip, views, events, places, today, userId])
  const tomorrow = useMemo(() => {
    const byId = new Map(events.map((e) => [e.id, e]))
    return tomorrowLine({
      items: withoutOutTravel(items, byId, outUserIds(people)),
      events,
      loose: views.filter((v) => !v.eventId && !v.optionId),
      today,
      userId,
      firstDay: [trip.start_date, earliestOwnTravelDate(events, userId ?? undefined) ?? trip.start_date].sort()[0],
    })
  }, [items, events, people, views, today, userId, trip.start_date])
  const arrivals = useMemo(() => arrivalsLine({ events, people, today, userId }), [events, people, today, userId])

  const nameOf = (id: string) => people.find((p) => p.user_id === id)?.user?.full_name || 'Someone'
  const codes = essentials.available && !unplaced ? essentials.items : []
  const canAddCode = essentials.available && canManageTrip && !readOnly
  const onEdit = canAddCode ? (item: Essential) => setEditing({ item }) : undefined
  const inlineCodes = codes.length <= 2 ? codes : []
  const allBookings = `All bookings (${views.length})`
  // The card stays under half a phone's screen: with many codes and something said about tomorrow, or arrivals, the rest is behind "All bookings".
  const crowded = codes.length > 2 && !!(arrivals || tomorrow)
  const soon = bookingsSoon(views, today)
    .filter((v) => v.id !== stay?.booking?.id)
    .slice(0, crowded ? 0 : codes.length > 0 || (arrivals && tomorrow) ? 1 : 2)
  // Under 600px of window height the card keeps where you sleep and how you get in, and gives up what is said elsewhere (142 section 5.5):
  // bookings are behind "All bookings" in the heading, tomorrow and arrivals are on Plan and People.
  const windowHeight = useWindowHeight()
  const short = windowHeight < 600 && !!stay && codes.length > 0

  if (!stay && views.length === 0 && codes.length === 0 && !canAddCode && !tomorrow && !arrivals && !unplaced) return null

  return (
    <Section
      title="Good to have"
      // In the heading, not a row of the card: with a booked stay and two codes a row took the card past 45% of a phone.
      action={
        views.length > 0 && (
          <Button variant="quiet" size="sm" aria-haspopup="dialog" onClick={() => setAllOpen(true)}>
            {allBookings}
          </Button>
        )
      }
    >
      <Card noPadding>
        {stay && (
          // 8px below the address, and between it and "Directions" and "Copy address", so a thumb hits one of them.
          <div className={short ? 'mb-1' : 'mb-2'}>
            {/* The links' own empty top is taken back from the card's edge, which pays for the gaps: the card stays under half a phone.
                Not under the heading's "All bookings", which needs its 8px. */}
            <div className={`flex flex-wrap items-center justify-between gap-x-2 pl-4 pr-2 ${stay.place || stay.where || stay.address ? (views.length > 0 ? '' : '-mt-2') : 'pt-3'}`}>
              <p className={`text-meta text-[var(--text-muted)] ${!short && (stay.place || stay.where || stay.address) ? 'pt-2' : ''}`}>Where we’re staying</p>
              <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
                {(stay.place || stay.where) && (
                  <a
                    className={LINK}
                    href={googleMapsDirectionsUrl(stay.place ?? { name: stay.where!, lat: null, lng: null, google_place_url: null, google_maps_link: null })}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Directions
                  </a>
                )}
                {stay.address && <CopyText text={stay.address} what="address" />}
              </div>
            </div>
            {/* Tighter than a Row, so the whole card stays short. */}
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setShowing(showStay(stay, nameOf))}
              className="mt-2 flex min-h-11 w-full gap-3 px-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)]"
            >
              <Icon name="bed" />
              <span className="min-w-0 flex-1 break-words">
                <span className="block text-body text-[var(--text-primary)]">{stay.name}</span>
                <span className="block select-text text-meta text-[var(--text-muted)]">{stay.address ?? 'No address saved'}</span>
              </span>
            </button>
          </div>
        )}
        {(short ? [] : soon).map((v) => (
          <Row
            key={v.id}
            leading={<Icon name="ticket" />}
            title={v.title}
            meta={<MetaText parts={[<span className="select-text">Ref {v.reference}</span>, v.date === today ? 'Today' : v.date && v.date > today ? 'Tomorrow' : null]} />}
            chevron={false}
            aria-haspopup="dialog"
            onClick={() => setShowing(showBooking(v, nameOf))}
            action={<CopyText text={v.reference!} what={`reference for ${v.title}`} />}
          />
        ))}
        {codes.length > 2 && <Row title={`Codes and numbers (${codes.length})`} chevron={false} aria-haspopup="dialog" onClick={() => setCodesOpen(true)} />}
        {inlineCodes.map((item) => (
          <CodeRow key={item.id} item={item} onEdit={onEdit} compact={short} />
        ))}
        {unplaced && <p className="inset-line px-4 py-3 text-body text-[var(--text-primary)]">{UNPLACED_LINE}</p>}
        {canAddCode && codes.length <= 2 && <Row write data-testid="add-code" leading={<Icon name="add" />} title="Add a code or number" aria-haspopup="dialog" chevron={false} onClick={() => setEditing({ item: null })} />}
        {/* Who is coming today and what is first tomorrow, in one row. */}
        {!short && (arrivals || tomorrow) && (
          <Row
            leading={<Icon name={tomorrow ? 'plan' : 'arrive'} />}
            title={tomorrow?.text ?? <MetaText text={arrivals!} />}
            meta={
              tomorrow && (tomorrow.note || arrivals) ? (
                <>
                  {tomorrow.note && <span className="block">{tomorrow.note}</span>}
                  {arrivals && (
                    <span className="block">
                      <MetaText text={arrivals} />
                    </span>
                  )}
                </>
              ) : undefined
            }
            onClick={tomorrow ? onOpenPlan : undefined}
          />
        )}
      </Card>

      {allOpen && <AllBookingsSheet views={views} onClose={() => setAllOpen(false)} onShow={(v) => setShowing(showBooking(v, nameOf))} />}
      {showing && <ShowSheet tripId={trip.id} thing={showing} onClose={() => setShowing(null)} />}
      {codesOpen && <CodesSheet items={codes} onClose={() => setCodesOpen(false)} onEdit={onEdit} onAdd={canAddCode ? () => setEditing({ item: null }) : undefined} />}
      {editing && <CodeEditor trip={trip} essentials={essentials} editing={editing.item} onClose={() => setEditing(null)} />}
    </Section>
  )
}
