// one-primary: the header button is filled only with no current trip, and never shows beside the empty state button
import { useCallback, useMemo, useState } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { Banner, Button, Card, EmptyState, Section, Skeleton } from '../../../components/ui'
import { useTrips } from '../../../lib/queries/useTrip'
import { TripCard } from './TripCard'
import { TripRow } from './TripRow'
import { CreateTripWizard } from './CreateTripWizard'
import { PutAwayTrips } from './PutAwayTrips'
import { isArchived } from '../../trip-lifecycle/lib/lifecycle'
import { isMyTrip, orderDashboardTrips } from '../lib/landing'
import { tripToday, useClockKey } from '../../../lib/time'

/**
 * "Your trips", for somebody who is not the site admin: the next trip first (under way, else the nearest upcoming one),
 * then the other current trips, then past trips, always visible. A card is the way into its trip, so "New trip" is
 * outlined while a current trip is listed and filled only when there is none. Nothing here moves the person on by itself.
 */
export function MemberDashboard() {
  const { user } = useAuth()
  const { data: trips, isLoading, isError, refetch } = useTrips()
  const [createOpen, setCreateOpen] = useState(false)

  // Re-sorts when any listed trip's own date turns (midnight there), not every minute.
  const dayKey = useClockKey(useCallback((nowMs: number) => (trips ?? []).map((t) => tripToday(t, nowMs)).join(), [trips]))

  const { myTrips, publicTrips, archivedTrips, hiddenTrips } = useMemo(() => {
    if (!trips || !user) return { myTrips: [], publicTrips: [], archivedTrips: [], hiddenTrips: [] }
    const mine = trips.filter((t) => isMyTrip(t, user.id))
    return {
      // Archived and hidden trips are out of the main list, each in its own section below (hidden wins).
      myTrips: mine.filter((t) => !t.hidden && !isArchived(t)),
      archivedTrips: mine.filter((t) => !t.hidden && isArchived(t)),
      hiddenTrips: mine.filter((t) => t.hidden),
      publicTrips: trips
        .filter((t) => !isMyTrip(t, user.id) && !isArchived(t) && t.start_date >= tripToday(t))
        .sort((a, b) => a.start_date.localeCompare(b.start_date)),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trips, user, dayKey])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ordered = useMemo(() => orderDashboardTrips(myTrips), [myTrips, dayKey])

  const loadFailed = isError && !trips
  const noTrips = !isLoading && !loadFailed && myTrips.length === 0
  const putAway = archivedTrips.length > 0 || hiddenTrips.length > 0
  // From 1024px the trips that are over or out of the way get a column of their own, when there is something for both columns.
  const hasAside = ordered.past.length > 0 || putAway || publicTrips.length > 0
  const twoColumns = !isLoading && !loadFailed && hasAside && (ordered.active.length > 0 || noTrips)

  return (
    <div
      data-two-columns={twoColumns ? '' : undefined}
      className={`mx-auto max-w-[44rem] space-y-6 px-4 pb-8 ${twoColumns ? 'lg:grid lg:max-w-[65.5rem] lg:grid-cols-[minmax(0,42rem)_20rem] lg:items-start lg:gap-6 lg:space-y-0' : ''}`}
    >
      <div className="space-y-3">
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-3">
          <h2 className="text-title text-[var(--text-primary)]">Your trips</h2>
          {/* With no trips at all the empty state holds the button. */}
          {!isLoading && !(noTrips && !putAway) && (
            <Button size="sm" variant={ordered.active.length > 0 ? 'secondary' : 'primary'} onClick={() => setCreateOpen(true)}>
              New trip
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="space-y-3">
            <Skeleton variant="card" height={180} />
            <Card>
              <Skeleton variant="list" lines={3} />
            </Card>
          </div>
        ) : loadFailed ? (
          <Banner
            tone="danger"
            role="alert"
            action={
              <Button variant="secondary" size="sm" onClick={() => void refetch()}>
                Try again
              </Button>
            }
          >
            Couldn't load your trips.
          </Banner>
        ) : noTrips && putAway ? (
          <Card>
            <EmptyState compact title="No current trips" description="Your other trips are archived or hidden. Open the list below to see them." />
          </Card>
        ) : noTrips ? (
          <Card>
            <EmptyState compact title="No trips yet" description="Start one, then invite your friends." action={<Button onClick={() => setCreateOpen(true)}>New trip</Button>} />
          </Card>
        ) : (
          ordered.active.map((trip) => <TripCard key={trip.id} trip={trip} />)
        )}
      </div>

      {hasAside && (
        <div className="space-y-6">
        {ordered.past.length > 0 && (
          <Section title="Past trips">
            <Card noPadding>
              {ordered.past.map((trip) => (
                <TripRow key={trip.id} trip={trip} />
              ))}
            </Card>
          </Section>
        )}

        <PutAwayTrips title="Archived" trips={archivedTrips} />
        <PutAwayTrips title="Hidden from your list" trips={hiddenTrips} unhide />

        {publicTrips.length > 0 && (
          <Section title="Other public trips">
            <Card noPadding>
              {publicTrips.map((trip) => (
                <TripRow key={trip.id} trip={trip} going />
              ))}
            </Card>
          </Section>
        )}
        </div>
      )}

      <CreateTripWizard isOpen={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  )
}
